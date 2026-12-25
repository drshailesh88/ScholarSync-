/**
 * The one Tiptap → Word converter. /editor calls it in the browser and the
 * Studio's export route calls it on the server.
 */
import {
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  PageNumber,
  Paragraph,
  TextRun,
  HeadingLevel,
  AlignmentType,
  BorderStyle,
  LevelFormat,
  convertInchesToTwip,
  type IBorderOptions,
  type IParagraphOptions,
  type IRunOptions,
  type Table as DocxTable,
} from "docx";
import type { JSONContent } from "@tiptap/core";
import type { FormattedBibliographyEntry } from "@/types/citation";
import { packDocx } from "./docx-pack";
import {
  createImageRun,
  decodeDataUri,
  rasterizeImageInBrowser,
  toEmbeddable,
  type EmbeddableImage,
  type ImageBytes,
  type ImageRasterizer,
} from "./docx-images";
import {
  fitColumns,
  keepRowWithNext,
  lineSpacing,
  squareRows,
  threeLineTable,
  columnCount,
  columnStarts,
  type TableCellSpec,
} from "./docx-table";
import {
  formatAuthorYear,
  formatVancouver,
  isNumericStyle,
  readReference,
  stripEntryNumber,
  type ReferenceDetails,
} from "./reference-text";

export interface ExportOptions {
  title?: string;
  /** Print the title at the top of the first page. */
  showTitle?: boolean;
  /** Small italic line at the top right of every page. */
  runningTitle?: string;
  doubleSpaced?: boolean;
  /** Space after a paragraph, in points. Default 0 double spaced, else 6. */
  paragraphGap?: number;
  includePageNumbers?: boolean;
  pageSize?: "letter" | "a4";
  /** Points, for heading levels 1 to 4. */
  headingSizes?: readonly [number, number, number, number];
  citationStyle?: string;
  /** References by id. Anything readable as a reference is accepted. */
  references?: ReadonlyMap<string, unknown>;
  referenceNumberMap?: ReadonlyMap<string, number>;
  /** Ready-made list; otherwise it is built from the citations in the text. */
  bibliographyEntries?: FormattedBibliographyEntry[];
  /** Ready-made list whose entries are printed exactly as given. */
  referenceList?: readonly string[];
  /** Read a picture that is not a data: address. Null when it cannot be read. */
  loadImage?: (src: string) => Promise<ImageBytes | null>;
  /** Needed for SVG, WebP and AVIF pictures outside the browser. */
  rasterizeImage?: ImageRasterizer;
}

type Block = Paragraph | DocxTable;
type Inline = NonNullable<IParagraphOptions["children"]>[number];
type Mark = NonNullable<JSONContent["marks"]>[number];

const FONT = "Times New Roman";

const HEADING_LEVEL_MAP: Record<number, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
  1: HeadingLevel.HEADING_1,
  2: HeadingLevel.HEADING_2,
  3: HeadingLevel.HEADING_3,
  4: HeadingLevel.HEADING_4,
};

const solidBorder: IBorderOptions = {
  style: BorderStyle.SINGLE,
  size: 3,
  color: "000000",
};

const PAGE_SIZES = {
  letter: { width: 8.5, height: 11 },
  a4: { width: 8.27, height: 11.69 },
};

/** Tallest picture, in pixels at 96 per inch, leaving room for its caption. */
const MAX_IMAGE_HEIGHT = 720;
const LIST_INDENT = 0.5;

/** Where a block sits, which decides its indent and spacing. */
interface Place {
  /** Depth of the enclosing list, 0 outside lists. */
  listDepth: number;
  quote: boolean;
  cell?: { keepNext: boolean; header: boolean; align?: string };
}
const BODY: Place = { listDepth: 0, quote: false };

/**
 * Convert Tiptap JSON content to a DOCX buffer.
 */
export async function tiptapToDocx(
  content: JSONContent,
  options: ExportOptions = {}
): Promise<Uint8Array> {
  const page = PAGE_SIZES[options.pageSize ?? "letter"];
  const images = await loadImages(content, (page.width - 2) * 96, options);
  const converter = new Converter(options, images, convertInchesToTwip(page.width - 2));
  const doc = converter.build(content, page);
  return packDocx(doc);
}

// ---------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------

const imageKey = (node: JSONContent) =>
  [node.attrs?.src, node.attrs?.width, node.attrs?.height].join("|");

export function collectNodes(node: JSONContent, type: string): JSONContent[] {
  return [
    ...(node.type === type ? [node] : []),
    ...(node.content ?? []).flatMap((child) => collectNodes(child, type)),
  ];
}

/** Read a picture the way the page itself would: only possible in a browser. */
export async function loadImageInBrowser(src: string): Promise<ImageBytes | null> {
  if (typeof document === "undefined") return null;
  const response = await fetch(src);
  if (!response.ok) return null;
  const blob = await response.blob();
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mimeType: blob.type };
}

async function loadImages(
  content: JSONContent,
  maxWidth: number,
  options: ExportOptions
): Promise<Map<string, EmbeddableImage>> {
  const images = new Map<string, EmbeddableImage>();
  const load = options.loadImage ?? loadImageInBrowser;
  const rasterize =
    options.rasterizeImage ??
    (typeof document === "undefined" ? undefined : rasterizeImageInBrowser);

  for (const node of collectNodes(content, "image")) {
    const src: unknown = node.attrs?.src;
    const key = imageKey(node);
    if (typeof src !== "string" || !src || images.has(key)) continue;
    try {
      const picture = src.startsWith("data:") ? decodeDataUri(src) : await load(src);
      if (!picture) continue;
      const fallback: unknown = node.attrs?.pngFallback;
      const image = await toEmbeddable(picture, {
        width: Number(node.attrs?.width) || undefined,
        height: Number(node.attrs?.height) || undefined,
        max: { width: maxWidth, height: MAX_IMAGE_HEIGHT },
        pngFallback:
          typeof fallback === "string" ? decodeDataUri(fallback)?.bytes : undefined,
        rasterize,
      });
      if (image) images.set(key, image);
    } catch {
      // The document says where the picture is missing; see `convertImage`.
    }
  }
  return images;
}

// ---------------------------------------------------------------------------
// Conversion
// ---------------------------------------------------------------------------

type NumberingConfig = {
  reference: string;
  levels: {
    level: number;
    format: (typeof LevelFormat)[keyof typeof LevelFormat];
    text: string;
    alignment: (typeof AlignmentType)[keyof typeof AlignmentType];
    start?: number;
    style: { paragraph: { indent: { left: number; hanging: number } } };
  }[];
};

class Converter {
  private readonly line: number;
  private readonly after: number;
  private readonly footnotes: { number: number; text: string }[] = [];
  private readonly numbering: NumberingConfig[] = [];
  private readonly references = new Map<string, ReferenceDetails>();
  private citationNumbers: ReadonlyMap<string, number>;

  constructor(
    private readonly options: ExportOptions,
    private readonly images: ReadonlyMap<string, EmbeddableImage>,
    private readonly textWidth: number
  ) {
    const doubleSpaced = options.doubleSpaced ?? true;
    this.line = doubleSpaced ? 480 : 276;
    this.after = options.paragraphGap === undefined ? (doubleSpaced ? 0 : 120) : options.paragraphGap * 20;
    this.citationNumbers = options.referenceNumberMap ?? new Map<string, number>();
  }

  build(content: JSONContent, page: { width: number; height: number }): Document {
    const { options } = this;
    this.readCitations(content);

    const children: Block[] = [
      ...this.titleBlock(content),
      ...this.blocks(content.content ?? [], BODY),
      ...this.notesSection(),
      ...this.referencesSection(),
    ];

    const sizes = options.headingSizes ?? [28, 24, 20, 16];
    const heading = (index: 0 | 1 | 2 | 3, before: number, after: number) => ({
      run: {
        size: sizes[index] * 2,
        bold: true,
        color: "000000",
        font: FONT,
        ...(index === 3 ? { italics: true } : {}),
      },
      paragraph: { spacing: { before, after }, keepNext: true },
    });

    return new Document({
      ...(options.title ? { title: cleanText(options.title) } : {}),
      creator: "ScholarSync",
      styles: {
        default: {
          heading1: heading(0, 400, 200),
          heading2: heading(1, 360, 160),
          heading3: heading(2, 280, 120),
          heading4: heading(3, 200, 100),
          document: {
            run: { size: 12 * 2, font: FONT },
            paragraph: { spacing: { ...lineSpacing(this.line), after: this.after } },
          },
        },
      },
      ...(this.numbering.length > 0 ? { numbering: { config: this.numbering } } : {}),
      sections: [
        {
          properties: {
            page: {
              size: {
                width: convertInchesToTwip(page.width),
                height: convertInchesToTwip(page.height),
              },
              margin: {
                top: convertInchesToTwip(1),
                right: convertInchesToTwip(1),
                bottom: convertInchesToTwip(1),
                left: convertInchesToTwip(1),
              },
            },
          },
          ...(options.runningTitle
            ? {
                headers: {
                  default: new Header({
                    children: [
                      new Paragraph({
                        alignment: AlignmentType.RIGHT,
                        spacing: { ...lineSpacing(240) },
                        children: [
                          new TextRun({
                            text: cleanText(options.runningTitle),
                            italics: true,
                            size: 20,
                          }),
                        ],
                      }),
                    ],
                  }),
                },
              }
            : {}),
          ...(options.includePageNumbers
            ? {
                footers: {
                  default: new Footer({
                    children: [
                      new Paragraph({
                        alignment: AlignmentType.CENTER,
                        spacing: { ...lineSpacing(240) },
                        children: [
                          new TextRun({ children: [PageNumber.CURRENT], size: 20 }),
                        ],
                      }),
                    ],
                  }),
                },
              }
            : {}),
          children,
        },
      ],
    });
  }

  // ── Sections ─────────────────────────────────────────────────────────────

  private titleBlock(content: JSONContent): Block[] {
    const { title, showTitle, headingSizes } = this.options;
    if (!title || !showTitle) return [];
    // The writer may have typed the title as the first heading already.
    const first = content.content?.find((node) => plainText(node).trim());
    if (first?.type === "heading" && sameText(plainText(first), title)) return [];
    return [
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after: 480 },
        children: [
          new TextRun({ text: cleanText(title), size: (headingSizes?.[0] ?? 28) * 2 }),
        ],
      }),
    ];
  }

  private notesSection(): Block[] {
    if (this.footnotes.length === 0) return [];
    return [
      new Paragraph({
        children: [new TextRun({ text: "Notes", bold: true, size: 24, font: FONT })],
        spacing: { before: 400 },
        keepNext: true,
        border: { top: solidBorder },
      }),
      ...this.footnotes.map(
        ({ number, text }) =>
          new Paragraph({
            children: [
              new TextRun({ text: `${number}. `, superScript: true, font: FONT, size: 20 }),
              new TextRun({ text: cleanText(text), font: FONT, size: 20 }),
            ],
            spacing: { after: 100, ...lineSpacing(240) },
          })
      ),
    ];
  }

  private referencesSection(): Block[] {
    const entries = this.referenceEntries();
    if (entries.length === 0) return [];
    return [
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        children: [new TextRun({ text: "References" })],
        spacing: { before: 480, after: 200 },
      }),
      ...entries.map(
        ({ number, text }) =>
          new Paragraph({
            children: [
              ...(number === null ? [] : [new TextRun({ text: `${number}. ` })]),
              new TextRun({ text: cleanText(text) }),
            ],
            spacing: { after: 80 },
            indent: { left: 480, hanging: 480 },
          })
      ),
    ];
  }

  private referenceEntries(): { number: number | null; text: string }[] {
    const { referenceList = [], bibliographyEntries: given = [] } = this.options;
    if (referenceList.length > 0) {
      return referenceList.map((text) => ({ number: null, text }));
    }
    if (given.length > 0) {
      return given
        .map((entry, index) => ({
          rank: this.citationNumbers.get(entry.id) ?? Number.MAX_SAFE_INTEGER,
          number: this.citationNumbers.get(entry.id) ?? index + 1,
          text: stripEntryNumber(entry.text || entry.html?.replace(/<[^>]+>/g, "") || ""),
        }))
        .sort((a, b) => a.rank - b.rank);
    }

    const numeric = isNumericStyle(this.options.citationStyle);
    const cited = [...this.citationNumbers]
      .sort(([, a], [, b]) => a - b)
      .map(([id, number]) => ({
        number: numeric ? number : null,
        text: this.references.has(id)
          ? formatVancouver(this.references.get(id) as ReferenceDetails)
          : "[Reference details not available]",
      }));
    return numeric ? cited : cited.sort((a, b) => a.text.localeCompare(b.text));
  }

  // ── Citations ────────────────────────────────────────────────────────────

  /** Collect what is known of each cited paper, and number them in order. */
  private readCitations(content: JSONContent): void {
    const numbers = new Map<string, number>();
    for (const node of collectNodes(content, "citation")) {
      const snapshots: unknown = node.attrs?.referenceSnapshots;
      for (const snapshot of Array.isArray(snapshots) ? snapshots : []) {
        const reference = readReference(snapshot);
        if (reference) this.references.set(reference.id, reference);
      }
      for (const id of citedIds(node)) {
        if (!numbers.has(id)) numbers.set(id, numbers.size + 1);
      }
    }
    for (const [id, value] of this.options.references ?? []) {
      const reference = readReference(value);
      if (reference) this.references.set(id, reference);
    }
    if (this.citationNumbers.size === 0) this.citationNumbers = numbers;
  }

  private citationText(node: JSONContent): string {
    const ids = citedIds(node);
    if (!isNumericStyle(this.options.citationStyle)) {
      const known = ids.flatMap((id) => this.references.get(id) ?? []);
      if (known.length > 0) return `(${known.map(formatAuthorYear).join("; ")})`;
    }
    const numbers = ids
      .map((id) => this.citationNumbers.get(id))
      .filter((n): n is number => n !== undefined)
      .sort((a, b) => a - b);
    if (numbers.length > 0) return `[${formatCitationNumbers(numbers)}]`;
    const shown: unknown = node.attrs?.displayText;
    return typeof shown === "string" && shown ? shown : "[?]";
  }

  // ── Blocks ───────────────────────────────────────────────────────────────

  private blocks(nodes: JSONContent[], place: Place): Block[] {
    return nodes.flatMap((node, index) => {
      const next = nodes[index + 1];
      if (node.type === "paragraph" && next?.type === "table" && isCaption(node, "table")) {
        return [
          this.paragraph(node, place, { keepNext: true, spacing: { ...lineSpacing(276), before: 240, after: 80 } }),
        ];
      }
      if (node.type === "image") {
        const captioned = next?.type === "paragraph" && isCaption(next, "figure");
        return [this.image(node, place, captioned)];
      }
      return this.block(node, place);
    });
  }

  private block(node: JSONContent, place: Place): Block[] {
    switch (node.type) {
      case "paragraph":
        return [this.paragraph(node, place)];
      case "heading":
        return [this.heading(node)];
      case "bulletList":
      case "orderedList":
        return this.list(node, place);
      case "taskList":
        return this.taskList(node, place);
      case "blockquote":
        return this.blocks(node.content ?? [], { ...place, quote: true });
      case "codeBlock":
        return [this.codeBlock(node)];
      case "horizontalRule":
        return [
          new Paragraph({
            border: { bottom: solidBorder },
            spacing: { before: 200, after: 200 },
          }),
        ];
      case "table":
        return this.table(node, place);
      case "bibliography": // printed at the end, see `referencesSection`
        return [];
      default: {
        // Unknown block: keep its words rather than drop them silently.
        const content = node.content ?? [];
        if (content.length === 0) return [];
        return content.some((child) => child.type === "text")
          ? [this.paragraph(node, place)]
          : this.blocks(content, place);
      }
    }
  }

  private paragraph(
    node: JSONContent,
    place: Place,
    extra: Partial<IParagraphOptions> = {},
    prefix: Inline[] = []
  ): Paragraph {
    const { cell } = place;
    const left = convertInchesToTwip(place.listDepth * LIST_INDENT + (place.quote ? 0.5 : 0));
    const tight = place.listDepth > 0 || place.quote;
    return new Paragraph({
      children: [...prefix, ...this.inline(node.content ?? [], cell?.header)],
      alignment: getAlignment((node.attrs?.textAlign as string | undefined) ?? cell?.align),
      spacing: cell
        ? { ...lineSpacing(240), after: 0 }
        : { ...lineSpacing(this.line), after: tight ? 60 : this.after },
      ...(cell?.keepNext ? { keepNext: true } : {}),
      ...(left > 0
        ? { indent: { left, ...(place.quote ? { right: convertInchesToTwip(0.5) } : {}) } }
        : {}),
      ...(place.quote
        ? { border: { left: { style: BorderStyle.SINGLE, size: 6, color: "CCCCCC", space: 8 } } }
        : {}),
      ...extra,
    });
  }

  private heading(node: JSONContent): Paragraph {
    const level = Number(node.attrs?.level) || 2;
    return new Paragraph({
      children: this.inline(node.content ?? []),
      heading: HEADING_LEVEL_MAP[level] ?? HeadingLevel.HEADING_4,
      alignment: getAlignment(node.attrs?.textAlign as string | undefined),
    });
  }

  private list(node: JSONContent, place: Place): Block[] {
    const ordered = node.type === "orderedList";
    const level = Math.min(place.listDepth, 8);
    const reference = ordered
      ? this.orderedNumbering(level, Number(node.attrs?.start) || 1)
      : this.bulletNumbering();
    const inside: Place = { ...place, listDepth: place.listDepth + 1 };

    return (node.content ?? []).flatMap((item) => {
      const [first, ...rest] = item.content ?? [];
      const startsWithText = first?.type === "paragraph";
      return [
        this.paragraph(startsWithText ? first : { type: "paragraph" }, inside, {
          numbering: { reference, level },
          indent: undefined, // the list level carries the indent
        }),
        ...this.blocks(startsWithText ? rest : (item.content ?? []), inside),
      ];
    });
  }

  private levels(
    describe: (level: number) => Pick<NumberingConfig["levels"][number], "format" | "text">,
    startLevel = 0,
    start = 1
  ): NumberingConfig["levels"] {
    return Array.from({ length: 9 }, (_, level) => ({
      level,
      ...describe(level),
      alignment: AlignmentType.START,
      start: level === startLevel ? start : 1,
      style: {
        paragraph: {
          indent: {
            left: convertInchesToTwip((level + 1) * LIST_INDENT),
            hanging: convertInchesToTwip(0.3),
          },
        },
      },
    }));
  }

  private bulletNumbering(): string {
    const reference = "bullets";
    if (!this.numbering.some((config) => config.reference === reference)) {
      const symbols = ["\u2022", "\u25E6", "\u25AA"];
      this.numbering.push({
        reference,
        levels: this.levels((level) => ({
          format: LevelFormat.BULLET,
          text: symbols[level % 3],
        })),
      });
    }
    return reference;
  }

  /** Every ordered list is numbered on its own, so each starts where it should. */
  private orderedNumbering(level: number, start: number): string {
    const reference = `ordered-${this.numbering.length + 1}`;
    const formats = [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN];
    this.numbering.push({
      reference,
      levels: this.levels(
        (at) => ({ format: formats[at % 3], text: `%${at + 1}.` }),
        level,
        start
      ),
    });
    return reference;
  }

  private taskList(node: JSONContent, place: Place): Block[] {
    const inside: Place = { ...place, listDepth: place.listDepth + 1 };
    return (node.content ?? []).flatMap((item) => {
      const box = item.attrs?.checked ? "\u2611 " : "\u2610 ";
      const [first, ...rest] = item.content ?? [];
      const startsWithText = first?.type === "paragraph";
      return [
        this.paragraph(startsWithText ? first : { type: "paragraph" }, inside, {}, [
          new TextRun({ text: box }),
        ]),
        ...this.blocks(startsWithText ? rest : (item.content ?? []), inside),
      ];
    });
  }

  private codeBlock(node: JSONContent): Paragraph {
    return new Paragraph({
      children: textRuns(plainText(node), { font: "Courier New", size: 10 * 2 }),
      spacing: { before: 100, after: 100, ...lineSpacing(240) },
      shading: { fill: "F5F5F5" },
    });
  }

  private image(node: JSONContent, place: Place, captioned: boolean): Paragraph {
    const image = this.images.get(imageKey(node));
    const alt = cleanText(String(node.attrs?.alt || node.attrs?.title || ""));
    const spacing = place.cell ? { ...lineSpacing(240) } : { before: 200, after: 100, ...lineSpacing(240) };
    return new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing,
      ...(captioned || place.cell?.keepNext ? { keepNext: true } : {}),
      children: image
        ? [createImageRun(image, alt)]
        : [
            new TextRun({
              text: `[Picture could not be included${alt ? `: ${alt}` : ""}]`,
              italics: true,
              color: "C00000",
            }),
          ],
    });
  }

  private table(node: JSONContent, place: Place): Block[] {
    type SourceCell = { source: JSONContent; colSpan: number; rowSpan: number; text: string };
    const source = (node.content ?? [])
      .filter((row) => row.type === "tableRow")
      .map((row) =>
        (row.content ?? [])
          .filter((cell) => cell.type === "tableCell" || cell.type === "tableHeader")
          .map(
            (cell): SourceCell => ({
              source: cell,
              colSpan: Math.max(1, Number(cell.attrs?.colspan) || 1),
              rowSpan: Math.max(1, Number(cell.attrs?.rowspan) || 1),
              text: plainText(cell).trim(),
            })
          )
      )
      .filter((row) => row.length > 0);
    if (source.length === 0) return [];

    // Heading rows: those made of heading cells, else the first row.
    let headerRows = source.findIndex((row) =>
      row.some((cell) => cell.source.type !== "tableHeader")
    );
    if (headerRows === -1) headerRows = 1;
    headerRows = Math.max(1, headerRows);

    const width = this.textWidth - convertInchesToTwip(place.listDepth * LIST_INDENT);
    const cellPlace = (rowIndex: number, cell?: JSONContent): Place => ({
      listDepth: 0,
      quote: false,
      cell: {
        header: rowIndex < headerRows || cell?.type === "tableHeader",
        keepNext: keepRowWithNext(rowIndex, source.length, headerRows, false),
        align: (cell?.attrs?.textAlign ?? cell?.attrs?.align) as string | undefined,
      },
    });
    const empty = (rowIndex: number): SourceCell & TableCellSpec => ({
      source: { type: "tableCell" },
      colSpan: 1,
      rowSpan: 1,
      text: "",
      children: [this.paragraph({ type: "paragraph" }, cellPlace(rowIndex))],
    });
    const rows = squareRows(
      source.map((cells, rowIndex) =>
        cells.map((cell) => {
          const children = this.blocks(
            cell.source.content ?? [],
            cellPlace(rowIndex, cell.source)
          );
          return {
            ...cell,
            children: children.at(-1) instanceof Paragraph ? children : [...children, ...empty(rowIndex).children],
          };
        })
      ),
      empty
    );

    return [
      threeLineTable({
        rows,
        headerRows,
        width,
        columnWidths:
          chosenColumnWidths(rows, width) ??
          fitColumns(
            rows.map((cells, r) => cells.map((cell) => ({ ...cell, bold: r < headerRows }))),
            width,
            12
          ).widths,
      }),
      // Keep the text that follows clear of the closing rule.
      ...(place.cell || place.listDepth > 0
        ? []
        : [new Paragraph({ children: [], spacing: { ...lineSpacing(120), after: 0 } })]),
    ];
  }

  // ── Inline ───────────────────────────────────────────────────────────────

  private inline(content: JSONContent[], bold = false): Inline[] {
    if (content.length === 0) return [new TextRun({ text: "" })];
    return content.flatMap((node): Inline[] => {
      switch (node.type) {
        case "hardBreak":
          return [new TextRun({ break: 1 })];

        case "citation": {
          const text = this.citationText(node);
          return [
            text.startsWith("(")
              ? new TextRun({ text })
              : new TextRun({ text, superScript: true }),
          ];
        }

        case "footnote": {
          const number = Number(node.attrs?.number) || undefined;
          const text: unknown = node.attrs?.text;
          if (
            number !== undefined &&
            typeof text === "string" &&
            text &&
            !this.footnotes.some((footnote) => footnote.number === number)
          ) {
            this.footnotes.push({ number, text });
          }
          return [
            new TextRun({ text: String(number ?? "?"), superScript: true, font: FONT, size: 20 }),
          ];
        }

        case "hashtag":
          return [new TextRun({ text: `#${String(node.attrs?.tag ?? "")}`, bold })];

        default:
          return node.content
            ? this.inline(node.content, bold)
            : markedText(node.text ?? "", node.marks ?? [], bold);
      }
    });
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function markedText(text: string, marks: readonly Mark[], forceBold: boolean): Inline[] {
  const run: { -readonly [K in keyof IRunOptions]: IRunOptions[K] } = {};
  if (forceBold) run.bold = true;
  let href: string | undefined;

  for (const mark of marks) {
    switch (mark.type) {
      case "bold":
        run.bold = true;
        break;
      case "italic":
        run.italics = true;
        break;
      case "underline":
        run.underline = {};
        break;
      case "strike":
        run.strike = true;
        break;
      case "code":
        run.font = "Courier New";
        run.size = 10 * 2;
        break;
      case "superscript":
        run.superScript = true;
        break;
      case "subscript":
        run.subScript = true;
        break;
      case "highlight":
        run.shading = { fill: hexColor(mark.attrs?.color) ?? "FFF59D" };
        break;
      case "textStyle": {
        const color = hexColor(mark.attrs?.color);
        if (color) run.color = color;
        break;
      }
      case "link": {
        run.color = "0563C1";
        run.underline = {};
        const target: unknown = mark.attrs?.href;
        if (typeof target === "string" && /^(https?:|mailto:)/i.test(target)) href = target;
        break;
      }
    }
  }

  const runs = textRuns(text, run);
  return href ? [new ExternalHyperlink({ link: href, children: runs })] : runs;
}

/** One run per line, so typed line breaks survive. */
function textRuns(text: string, options: IRunOptions): TextRun[] {
  return cleanText(text)
    .split("\n")
    .map((line, index) =>
      new TextRun({ ...options, text: line, ...(index > 0 ? { break: 1 } : {}) })
    );
}

/** Drop characters XML forbids; one of them makes Word call the file corrupt. */
export function cleanText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[^\t\n\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "");
}

export function plainText(node: JSONContent): string {
  if (node.type === "hardBreak") return "\n";
  if (typeof node.text === "string") return node.text;
  const children = node.content ?? [];
  // Words split by formatting join up; separate blocks do not.
  const inline = children.some((child) => child.type === "text");
  return children.map(plainText).join(inline ? "" : " ");
}

const sameText = (a: string, b: string) =>
  a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();

function isCaption(node: JSONContent, kind: "table" | "figure"): boolean {
  const pattern = kind === "table" ? /^\s*table\s+[\dIVX]/i : /^\s*fig(ure|\.)?\s*[\dIVX]/i;
  return pattern.test(plainText(node));
}

function citedIds(node: JSONContent): string[] {
  const ids: unknown = node.attrs?.referenceIds;
  return Array.isArray(ids)
    ? ids.filter((id): id is string => typeof id === "string" && id !== "")
    : [];
}

function hexColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const hex = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(value.trim())?.[1];
  if (hex) {
    return (hex.length === 3 ? hex.replace(/./g, "$&$&") : hex).toUpperCase();
  }
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(value.trim());
  if (!rgb) return undefined;
  return rgb
    .slice(1, 4)
    .map((part) => Math.min(255, Number(part)).toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

/** Widths the writer dragged in the editor, scaled to the page. */
function chosenColumnWidths(
  rows: readonly (readonly { source: JSONContent; colSpan?: number; rowSpan?: number }[])[],
  width: number
): number[] | null {
  const chosen = new Array<number>(columnCount(rows)).fill(0);
  const starts = columnStarts(rows);
  rows.forEach((cells, r) =>
    cells.forEach((cell, c) => {
      const widths: unknown = cell.source.attrs?.colwidth;
      if (!Array.isArray(widths)) return;
      widths.forEach((value: unknown, i) => {
        if (typeof value === "number" && value > 0) chosen[starts[r][c] + i] = value;
      });
    })
  );
  if (chosen.some((value) => value === 0)) return null;
  const total = chosen.reduce((sum, value) => sum + value, 0);
  return chosen.map((value) => Math.floor((value * width) / total));
}

export function formatCitationNumbers(numbers: number[]): string {
  if (numbers.length === 0) return "?";
  if (numbers.length === 1) return String(numbers[0]);

  const ranges: string[] = [];
  let rangeStart = numbers[0];
  let rangeEnd = numbers[0];

  for (let i = 1; i < numbers.length; i++) {
    if (numbers[i] === rangeEnd + 1) {
      rangeEnd = numbers[i];
    } else {
      ranges.push(
        rangeStart === rangeEnd ? String(rangeStart) : `${rangeStart}-${rangeEnd}`
      );
      rangeStart = numbers[i];
      rangeEnd = numbers[i];
    }
  }

  ranges.push(
    rangeStart === rangeEnd ? String(rangeStart) : `${rangeStart}-${rangeEnd}`
  );

  return ranges.join(",");
}

function getAlignment(
  textAlign?: string
): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  switch (textAlign) {
    case "center":
      return AlignmentType.CENTER;
    case "right":
      return AlignmentType.RIGHT;
    case "justify":
      return AlignmentType.JUSTIFIED;
    case "left":
    default:
      return undefined;
  }
}
