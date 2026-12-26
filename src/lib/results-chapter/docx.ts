/**
 * ResultsChapter → Word, in the layout Indian universities ask of an MD/MS/DNB
 * thesis, and ResultsChapter → Tiptap for editing in the Studio.
 *
 * Runs in the browser and in Node. Figures are SVG; the caller supplies a
 * function that draws an SVG as PNG, for versions of Word that cannot show SVG.
 */
import {
  AlignmentType,
  Document,
  Footer,
  Header,
  HeadingLevel,
  LevelFormat,
  LevelSuffix,
  PageNumber,
  PageOrientation,
  Paragraph,
  TextRun,
  convertInchesToTwip,
  type IParagraphOptions,
  type ISectionOptions,
  type Table,
} from "docx";
import type { JSONContent } from "@tiptap/core";
import {
  createImageRun,
  encodeDataUri,
  fitWithin,
  normalizeSvg,
  printSize,
  type SvgRasterizer,
} from "@/components/export/docx-images";
import { packDocx } from "@/components/export/docx-pack";
import {
  fitColumns,
  keepRowWithNext,
  lineSpacing,
  squareRows,
  threeLineTable,
  type ColumnFit,
} from "@/components/export/docx-table";
import { stripEntryNumber } from "@/components/export/reference-text";
import { cleanText } from "@/components/export/tiptap-to-docx";
import { firstSection } from "./opening";
import type { ChapterBlock, ResultFigure, ResultTable, ResultsChapter, TableCell } from "./types";

export type { SvgRasterizer } from "@/components/export/docx-images";
export { rasterizeSvgInBrowser } from "@/components/export/docx-images";

/** What goes into the chapter and how it is numbered. */
export interface ChapterContentOptions {
  /** Used in "CHAPTER 5", "5.1", "Table 5.1" and "Figure 5.1". Default 5. */
  chapterNumber?: number;
  /** Print "CHAPTER 5" above the title. Default true. */
  showChapterNumber?: boolean;
  /** Number the sections 5.1, 5.1.1 ... Default true. */
  numberHeadings?: boolean;
  /** Open with the statistical methods paragraph. Default false. */
  includeMethods?: boolean;
  /** Printed as a numbered list under "REFERENCES". */
  references?: readonly string[];
}

export interface ChapterDocxOptions extends ChapterContentOptions {
  /** Draws a figure as PNG. In the browser pass `rasterizeSvgInBrowser`. */
  rasterizeSvg: SvgRasterizer;
  /** Default "a4". */
  pageSize?: "a4" | "letter";
  /** Inches. Default 1.5 on the left (binding side) and 1 elsewhere. */
  margins?: { top?: number; right?: number; bottom?: number; left?: number };
  /** Default "Times New Roman". */
  font?: string;
  /** Body text, in points. Default 12. */
  fontSize?: number;
  /** Default 1.5. */
  lineSpacing?: number;
  /** Largest size used in tables, in points; wide tables step down. Default 11. */
  tableFontSize?: number;
  /** Straight right edge for body text. Default true. */
  justify?: boolean;
  /** Default "bottom-center". */
  pageNumbers?: "bottom-center" | "bottom-right" | "top-right" | "none";
  /** Number printed on the first page. Default 1. */
  firstPageNumber?: number;
  /** Turn the page for a table too wide to read upright. Default true. */
  landscapeWideTables?: boolean;
}

// ---------------------------------------------------------------------------
// Inline text: superscripts, italic P
// ---------------------------------------------------------------------------

export interface TextPiece {
  text: string;
  bold?: boolean;
  italic?: boolean;
  script?: "super" | "sub";
}

const SUPERSCRIPTS: Record<string, string> = {
  "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6",
  "⁷": "7", "⁸": "8", "⁹": "9", "⁺": "+", "⁻": "−", "⁼": "=", "⁽": "(",
  "⁾": ")", "ⁿ": "n",
};
const SUBSCRIPTS: Record<string, string> = {
  "₀": "0", "₁": "1", "₂": "2", "₃": "3", "₄": "4", "₅": "5", "₆": "6",
  "₇": "7", "₈": "8", "₉": "9", "₊": "+", "₋": "−", "₌": "=", "₍": "(",
  "₎": ")",
};

const TAG = /(<\/?(?:sup|sub|i|em|b|strong)>)/i;
const SPECIAL = new RegExp(
  [
    `(?<sup>[${Object.keys(SUPERSCRIPTS).join("")}]+)`,
    `(?<sub>[${Object.keys(SUBSCRIPTS).join("")}]+)`,
    // 10^-3, m^2, 10^{9}
    "\\^(?:\\{(?<braced>[^{}]+)\\}|(?<caret>[-−+]?\\d+))",
    // kg/m2, mm3: a unit, not part of a longer word
    "(?<unit>(?:mm|cm|m))(?<power>[23])(?![A-Za-z0-9]|\\.\\d)",
    // P = 0.03, P value, P for trend
    "(?<p>[Pp])(?=\\s*[<>=≤≥]|[\\s-]?values?\\b|\\s+for\\s+(?:trend|interaction|heterogeneity)|\\s+0?\\.\\d)",
    // footnote markers
    "(?<marker>[†‡]+)",
  ].join("|"),
  "g"
);

/** Split text into runs, reading <sup>, <i> and the usual typed shorthands. */
export function parseInline(source: string): TextPiece[] {
  const pieces: TextPiece[] = [];
  const open = { bold: 0, italic: 0, super: 0, sub: 0 };

  const push = (text: string, extra: Omit<TextPiece, "text"> = {}) => {
    if (!text) return;
    const script = open.super > 0 ? "super" : open.sub > 0 ? "sub" : extra.script;
    const piece: TextPiece = {
      text,
      ...(open.bold > 0 || extra.bold ? { bold: true } : {}),
      ...(open.italic > 0 || extra.italic ? { italic: true } : {}),
      ...(script ? { script } : {}),
    };
    const last = pieces.at(-1);
    if (
      last &&
      last.bold === piece.bold &&
      last.italic === piece.italic &&
      last.script === piece.script
    ) {
      last.text += text;
    } else {
      pieces.push(piece);
    }
  };

  for (const part of cleanText(source).split(TAG)) {
    const tag = TAG.exec(part)?.[0] === part ? part.toLowerCase() : null;
    if (tag) {
      const step = tag.startsWith("</") ? -1 : 1;
      const name = tag.replace(/[</>]/g, "");
      const key =
        name === "sup" ? "super" : name === "sub" ? "sub" : /^(b|strong)$/.test(name) ? "bold" : "italic";
      open[key] = Math.max(0, open[key] + step);
      continue;
    }
    // A cell that holds only "P" is a column heading.
    if (/^\s*[Pp]\s*[*†‡§]*\s*$/.test(part)) {
      const at = part.search(/[Pp]/);
      push(part.slice(0, at));
      push(part[at], { italic: true });
      push(part.slice(at + 1).trimEnd(), /[†‡§]/.test(part) ? { script: "super" } : {});
      continue;
    }

    let from = 0;
    for (const match of part.matchAll(SPECIAL)) {
      const groups = match.groups ?? {};
      const before = part[match.index - 1] ?? "";
      const inWord = /[A-Za-zµμ]/.test(before);
      if ((groups.p || groups.unit) && inWord) continue;
      push(part.slice(from, match.index));
      from = match.index + match[0].length;
      if (groups.sup) {
        push(Array.from(groups.sup, (c) => SUPERSCRIPTS[c]).join(""), { script: "super" });
      } else if (groups.sub) {
        push(Array.from(groups.sub, (c) => SUBSCRIPTS[c]).join(""), { script: "sub" });
      } else if (groups.unit) {
        push(groups.unit);
        push(groups.power, { script: "super" });
      } else if (groups.p) {
        push(groups.p, { italic: true });
      } else if (groups.marker) {
        push(groups.marker, { script: "super" });
      } else {
        push((groups.braced ?? groups.caret).replace(/^-/, "−"), { script: "super" });
      }
    }
    push(part.slice(from));
  }
  return pieces;
}

const plain = (text: string) => parseInline(text).map((piece) => piece.text).join("");

// ---------------------------------------------------------------------------
// Chapter → numbered items, shared by Word and the Studio
// ---------------------------------------------------------------------------

type ChapterItem =
  | { kind: "heading"; level: 1 | 2 | 3; number: string; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "table"; label: string; title: string; table: ResultTable }
  | { kind: "figure"; label: string; title: string; figure: ResultFigure };

interface ChapterLayout {
  /** "Chapter 5", or null when not wanted. */
  chapterLabel: string | null;
  title: string;
  items: ChapterItem[];
  references: string[];
}

export interface ChapterNumbers {
  /** Table id → "Table 5.1", in order of appearance. */
  tables: Map<string, string>;
  /** Figure id → "Figure 5.1", in order of appearance. */
  figures: Map<string, string>;
}

/** The numbers the export will print, for text that has to point at them. */
export function chapterNumbers(chapter: ResultsChapter, chapterNumber = 5): ChapterNumbers {
  const tables = new Map<string, string>();
  const figures = new Map<string, string>();
  for (const block of chapter.blocks) {
    if (block.type === "table" && !tables.has(block.tableId)) {
      tables.set(block.tableId, `Table ${chapterNumber}.${tables.size + 1}`);
    }
    if (block.type === "figure" && !figures.has(block.figureId)) {
      figures.set(block.figureId, `Figure ${chapterNumber}.${figures.size + 1}`);
    }
  }
  return { tables, figures };
}

const TYPED_CAPTION_NUMBER = /^\s*(?:table|figure|fig\.?)\s*\d+(?:[.-]\d+)*\s*(?:[:.–—-]\s*|\s+(?=[A-Z]))/i;
const TYPED_HEADING_NUMBER = /^\s*(?:\d+(?:\.\d+)+\.?|\d+\.)\s+/;
const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function layOut(chapter: ResultsChapter, options: ChapterContentOptions): ChapterLayout {
  const chapterNumber = options.chapterNumber ?? 5;
  const numbers = chapterNumbers(chapter, chapterNumber);
  const title =
    chapter.title.replace(/^\s*chapter\s+[\dIVXivx]+\s*[:.–—-]?\s*/i, "").trim() || "Results";

  // {{table:id}} and {{figure:id}} in the prose become the printed numbers.
  const resolve = (text: string) =>
    text.replace(/\{\{\s*(table|figure)\s*:\s*([^{}\s]+)\s*\}\}/g, (_, kind: string, id: string) => {
      const label = (kind === "table" ? numbers.tables : numbers.figures).get(id);
      return label ?? `[${kind} "${id}" is not in this chapter]`;
    });

  const blocks = [...chapter.blocks];
  // The writer may repeat the chapter title as the first heading.
  if (blocks[0]?.type === "heading" && sameText(blocks[0].text, title)) blocks.shift();
  if (options.includeMethods && chapter.methodsParagraph.trim()) {
    const level = highestLevel(blocks);
    // Below the notices: what is wrong with the chapter is read before how it was made.
    blocks.splice(
      firstSection({ title, blocks }),
      0,
      { type: "heading", level, text: "Statistical analysis" },
      { type: "paragraph", text: chapter.methodsParagraph }
    );
  }

  const topLevel = highestLevel(blocks);
  const counters = [0, 0, 0];
  const items: ChapterItem[] = [];
  let lines: string[] = [];
  const flush = () => {
    items.push(...groupLists(lines));
    lines = [];
  };

  for (const block of blocks) {
    if (block.type === "paragraph") {
      lines.push(...resolve(block.text).split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
      continue;
    }
    flush();
    if (block.type === "heading") {
      const deepest = counters.findIndex((count) => count === 0);
      const wanted = block.level - topLevel + 1;
      // Never skip a level: 5.1 is followed by 5.1.1, not 5.1.0.1.
      const level = Math.min(wanted, deepest === -1 ? 3 : deepest + 1) as 1 | 2 | 3;
      counters[level - 1] += 1;
      counters.fill(0, level);
      items.push({
        kind: "heading",
        level,
        number: [chapterNumber, ...counters.slice(0, level)].join("."),
        text: resolve(block.text).replace(TYPED_HEADING_NUMBER, "").trim(),
      });
    } else if (block.type === "table") {
      const table = chapter.tables.find(({ id }) => id === block.tableId);
      if (!table) {
        items.push({ kind: "paragraph", text: `[Table "${block.tableId}" is missing]` });
        continue;
      }
      items.push({
        kind: "table",
        label: numbers.tables.get(table.id) ?? "Table",
        title: resolve(table.title).replace(TYPED_CAPTION_NUMBER, "").trim(),
        table: { ...table, footnotes: table.footnotes.map(resolve).filter((note) => note.trim()) },
      });
    } else {
      const figure = chapter.figures.find(({ id }) => id === block.figureId);
      if (!figure) {
        items.push({ kind: "paragraph", text: `[Figure "${block.figureId}" is missing]` });
        continue;
      }
      items.push({
        kind: "figure",
        label: numbers.figures.get(figure.id) ?? "Figure",
        title: resolve(figure.title).replace(TYPED_CAPTION_NUMBER, "").trim(),
        figure: { ...figure, legend: resolve(figure.legend).trim() },
      });
    }
  }
  flush();

  return {
    chapterLabel: (options.showChapterNumber ?? true) ? `Chapter ${chapterNumber}` : null,
    title,
    items,
    references: (options.references ?? []).map(stripEntryNumber).filter(Boolean),
  };
}

function highestLevel(blocks: readonly ChapterBlock[]): 1 | 2 | 3 {
  const levels = blocks.flatMap((block) => (block.type === "heading" ? [block.level] : []));
  return levels.includes(1) ? 1 : levels.includes(2) ? 2 : levels.length > 0 ? 3 : 1;
}

/** Lines typed as "1. ... 2. ..." or "- ..." become real lists. */
function groupLists(lines: string[]): ChapterItem[] {
  const items: ChapterItem[] = [];
  for (let at = 0; at < lines.length; ) {
    const numbered = takeWhile(lines, at, (line, index) => {
      const match = /^\(?(\d{1,2})[.)]\s+(.+)$/.exec(line);
      return match && Number(match[1]) === index + 1 ? match[2] : null;
    });
    const bulleted = takeWhile(lines, at, (line) => /^[•–-]\s+(.+)$/.exec(line)?.[1] ?? null);
    if (numbered.length > 1) {
      items.push({ kind: "list", ordered: true, items: numbered });
      at += numbered.length;
    } else if (bulleted.length > 0) {
      items.push({ kind: "list", ordered: false, items: bulleted });
      at += bulleted.length;
    } else {
      items.push({ kind: "paragraph", text: lines[at] });
      at += 1;
    }
  }
  return items;
}

function takeWhile(
  lines: string[],
  from: number,
  read: (line: string, index: number) => string | null
): string[] {
  const taken: string[] = [];
  for (let i = from; i < lines.length; i++) {
    const text = read(lines[i], i - from);
    if (text === null) break;
    taken.push(text);
  }
  return taken;
}

interface GridCell {
  cell: TableCell;
  text: string;
  colSpan?: number;
}

/** Heading and body rows of a table with every row filled out to full width. */
function tableGrid(table: ResultTable): { rows: GridCell[][]; headerRows: number; columns: number } {
  const header = table.header.filter((row) => row.length > 0);
  const body = table.rows.filter((row) => row.length > 0);
  const rows = squareRows(
    [...header, ...body].map((row) =>
      row.map((cell) => ({
        cell,
        text: plain(cell.text),
        colSpan: Math.max(1, Math.floor(cell.colSpan ?? 1)),
        children: [],
      }))
    ),
    () => ({ cell: { text: "" }, text: "", colSpan: 1, children: [] })
  );
  const columns = (rows[0] ?? []).reduce((sum, cell) => sum + (cell.colSpan ?? 1), 0);
  return { rows, headerRows: header.length, columns };
}

/** Words on the left, results centred, unless the cell says otherwise. */
const cellAlign = (cell: TableCell, column: number) =>
  cell.align ?? (column === 0 ? "left" : "center");

// ---------------------------------------------------------------------------
// Word
// ---------------------------------------------------------------------------

const PAGE_SIZES = {
  a4: { width: 8.27, height: 11.69 },
  letter: { width: 8.5, height: 11 },
};
const ALIGN = {
  left: AlignmentType.LEFT,
  center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT,
};
const HEADINGS = {
  1: HeadingLevel.HEADING_2,
  2: HeadingLevel.HEADING_3,
  3: HeadingLevel.HEADING_4,
};
const SINGLE_LINE = 240;
/** Smallest table type a printed thesis can carry. */
const MIN_TABLE_FONT = 9;

type Block = Paragraph | Table;

/** Keep "P = 0.03" and "Table 5.1" from breaking across two lines. */
function unbroken(text: string): string {
  return text
    .replace(/\b([Pp]) ([<>=≤≥]) (?=[\d.])/g, "$1\u00a0$2\u00a0")
    .replace(/\b(Table|Figure) (?=\d)/g, "$1\u00a0");
}

function runs(text: string, base: { bold?: boolean; size?: number } = {}): TextRun[] {
  return parseInline(unbroken(text)).map(
    (piece) =>
      new TextRun({
        text: piece.text,
        ...(base.size ? { size: base.size } : {}),
        ...(piece.bold || base.bold ? { bold: true } : {}),
        ...(piece.italic ? { italics: true } : {}),
        ...(piece.script === "super" ? { superScript: true } : {}),
        ...(piece.script === "sub" ? { subScript: true } : {}),
      })
  );
}

/** Build the chapter as a .docx file. */
export async function chapterToDocx(
  chapter: ResultsChapter,
  options: ChapterDocxOptions
): Promise<Uint8Array> {
  const layout = layOut(chapter, options);
  const font = options.font ?? "Times New Roman";
  const fontSize = options.fontSize ?? 12;
  const line = Math.round((options.lineSpacing ?? 1.5) * SINGLE_LINE);
  const chapterNumber = options.chapterNumber ?? 5;
  const numberHeadings = options.numberHeadings ?? true;
  const page = PAGE_SIZES[options.pageSize ?? "a4"];
  const margins = { top: 1, right: 1, bottom: 1, left: 1.5, ...options.margins };
  // A turned page is still bound on its long edge, which is then its top.
  const turned = {
    top: margins.left,
    right: margins.top,
    bottom: margins.right,
    left: margins.bottom,
  };
  const uprightWidth = page.width - margins.left - margins.right;
  const turnedWidth = page.height - turned.left - turned.right;
  const textHeight = page.height - margins.top - margins.bottom;

  const sections: { landscape: boolean; children: Block[] }[] = [
    { landscape: false, children: [] },
  ];
  const addTo = (landscape: boolean, ...blocks: Block[]) => {
    const current = sections[sections.length - 1];
    if (current.landscape === landscape) {
      current.children.push(...blocks);
    } else if (current.children.length === 0) {
      current.landscape = landscape;
      current.children.push(...blocks);
    } else {
      sections.push({ landscape, children: blocks });
    }
  };

  addTo(
    false,
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [
        ...(layout.chapterLabel
          ? [new TextRun({ text: layout.chapterLabel }), new TextRun({ break: 1 })]
          : []),
        ...runs(layout.title),
      ],
    })
  );

  let listCount = 0;
  for (const item of layout.items) {
    switch (item.kind) {
      case "heading":
        addTo(
          false,
          new Paragraph({
            heading: HEADINGS[item.level],
            ...(numberHeadings
              ? { numbering: { reference: "headings", level: item.level - 1 } }
              : {}),
            children: runs(item.text),
          })
        );
        break;

      case "paragraph":
        addTo(
          false,
          new Paragraph({
            alignment: (options.justify ?? true) ? AlignmentType.JUSTIFIED : undefined,
            children: runs(item.text),
          })
        );
        break;

      case "list":
        listCount += 1;
        addTo(
          false,
          ...item.items.map(
            (text) =>
              new Paragraph({
                numbering: {
                  reference: item.ordered ? "numbers" : "bullets",
                  level: 0,
                  instance: listCount,
                },
                spacing: { after: 60 },
                children: runs(text),
              })
          )
        );
        break;

      case "table": {
        const grid = tableGrid(item.table);
        const upright = fitTable(grid, uprightWidth, options.tableFontSize ?? 11);
        const landscape =
          !upright.fits && (options.landscapeWideTables ?? true) && turnedWidth > uprightWidth;
        const fit = landscape
          ? fitTable(grid, turnedWidth, options.tableFontSize ?? 11)
          : upright;
        addTo(
          landscape,
          ...tableBlocks(item, grid, fit, landscape ? turnedWidth : uprightWidth)
        );
        break;
      }

      case "figure":
        addTo(
          false,
          ...(await figureBlocks(
            item,
            { width: uprightWidth * 96, height: textHeight * 96 * 0.68 },
            options.rasterizeSvg
          ))
        );
        break;
    }
  }

  if (layout.references.length > 0) {
    addTo(
      false,
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        pageBreakBefore: sections[sections.length - 1].landscape ? undefined : true,
        children: [new TextRun({ text: "References" })],
      }),
      ...layout.references.map(
        (reference) =>
          new Paragraph({
            numbering: { reference: "references", level: 0 },
            spacing: { ...lineSpacing(SINGLE_LINE), after: 120 },
            keepLines: true,
            children: runs(reference),
          })
      )
    );
  }

  const heading = (size: number, extra: { italics?: boolean; allCaps?: boolean } = {}) => ({
    run: { font, size: size * 2, bold: true, color: "000000", ...extra },
  });
  const doc = new Document({
    title: cleanText(plain(chapter.title)),
    creator: "ScholarSync",
    styles: {
      default: {
        document: {
          run: { font, size: fontSize * 2, language: { value: "en-GB" } },
          paragraph: { spacing: { ...lineSpacing(line), after: 120 } },
        },
        heading1: {
          ...heading(fontSize + 2, { allCaps: true }),
          paragraph: {
            alignment: AlignmentType.CENTER,
            spacing: { before: 0, after: 360, ...lineSpacing(line) },
            keepNext: true,
          },
        },
        heading2: {
          ...heading(fontSize + 1),
          paragraph: { spacing: { before: 280, after: 120, ...lineSpacing(line) }, keepNext: true, keepLines: true },
        },
        heading3: {
          ...heading(fontSize),
          paragraph: { spacing: { before: 240, after: 80, ...lineSpacing(line) }, keepNext: true, keepLines: true },
        },
        heading4: {
          ...heading(fontSize, { italics: true }),
          paragraph: { spacing: { before: 200, after: 80, ...lineSpacing(line) }, keepNext: true, keepLines: true },
        },
      },
      paragraphStyles: [
        // Separate styles, so Word can build a List of Tables and of Figures.
        {
          id: "TableCaption",
          name: "Table Caption",
          basedOn: "Normal",
          next: "Normal",
          paragraph: {
            alignment: AlignmentType.CENTER,
            spacing: { before: 240, after: 100, ...lineSpacing(SINGLE_LINE) },
            keepNext: true,
            keepLines: true,
          },
        },
        {
          id: "FigureCaption",
          name: "Figure Caption",
          basedOn: "Normal",
          next: "Normal",
          paragraph: {
            alignment: AlignmentType.CENTER,
            spacing: { before: 60, after: 240, ...lineSpacing(SINGLE_LINE) },
            keepLines: true,
          },
        },
        {
          id: "TableNote",
          name: "Table Note",
          basedOn: "Normal",
          run: { size: Math.max(MIN_TABLE_FONT, fontSize - 2) * 2 },
          paragraph: { spacing: { before: 0, after: 20, ...lineSpacing(SINGLE_LINE) }, keepLines: true },
        },
      ],
    },
    numbering: {
      config: [
        {
          reference: "headings",
          levels: [0, 1, 2].map((level) => ({
            level,
            format: LevelFormat.DECIMAL,
            text: [chapterNumber, "%1", "%2", "%3"].slice(0, level + 2).join("."),
            suffix: LevelSuffix.SPACE,
            alignment: AlignmentType.START,
            style: { paragraph: { indent: { left: 0, hanging: 0 } } },
          })),
        },
        ...(["numbers", "references"] as const).map((reference) => ({
          reference,
          levels: [
            {
              level: 0,
              format: LevelFormat.DECIMAL,
              text: "%1.",
              alignment: AlignmentType.START,
              style: {
                paragraph: {
                  indent:
                    reference === "numbers"
                      ? { left: 720, hanging: 360 }
                      : { left: 540, hanging: 540 },
                },
              },
            },
          ],
        })),
        {
          reference: "bullets",
          levels: [
            {
              level: 0,
              format: LevelFormat.BULLET,
              text: "•",
              alignment: AlignmentType.START,
              style: { paragraph: { indent: { left: 720, hanging: 360 } } },
            },
          ],
        },
      ],
    },
    sections: sections.map((section, index): ISectionOptions => {
      const edge = section.landscape ? turned : margins;
      return {
        properties: {
          page: {
            // docx swaps the two sides itself when the page is landscape.
            size: {
              width: convertInchesToTwip(page.width),
              height: convertInchesToTwip(page.height),
              orientation: section.landscape
                ? PageOrientation.LANDSCAPE
                : PageOrientation.PORTRAIT,
            },
            margin: {
              top: convertInchesToTwip(edge.top),
              right: convertInchesToTwip(edge.right),
              bottom: convertInchesToTwip(edge.bottom),
              left: convertInchesToTwip(edge.left),
            },
            ...(index === 0
              ? { pageNumbers: { start: options.firstPageNumber ?? 1 } }
              : {}),
          },
        },
        ...pageNumberParts(options.pageNumbers ?? "bottom-center"),
        children: section.children,
      };
    }),
  });

  return packDocx(doc);
}

function pageNumberParts(
  where: NonNullable<ChapterDocxOptions["pageNumbers"]>
): Pick<ISectionOptions, "headers" | "footers"> {
  if (where === "none") return {};
  const children = [
    new Paragraph({
      alignment: where === "bottom-center" ? AlignmentType.CENTER : AlignmentType.RIGHT,
      spacing: { ...lineSpacing(SINGLE_LINE), after: 0 },
      children: [new TextRun({ children: [PageNumber.CURRENT] })],
    }),
  ];
  return where === "top-right"
    ? { headers: { default: new Header({ children }) } }
    : { footers: { default: new Footer({ children }) } };
}

type Grid = ReturnType<typeof tableGrid>;
type TableFit = ColumnFit & { points: number };

/** The largest type at which no word or result has to break. */
function fitTable(grid: Grid, inches: number, largest: number): TableFit {
  const width = convertInchesToTwip(inches);
  const cells = grid.rows.map((row, r) =>
    row.map(({ cell, text, colSpan }) => ({
      text,
      colSpan,
      bold: r < grid.headerRows || cell.bold,
      indent: indentTwips(cell),
    }))
  );
  for (let points = largest; ; points -= 1) {
    const fit = fitColumns(cells, width, points);
    if (fit.fits || points - 1 < MIN_TABLE_FONT) return { ...fit, points };
  }
}

const indentTwips = (cell: TableCell) => Math.max(0, cell.indent ?? 0) * 200;

function tableBlocks(
  item: Extract<ChapterItem, { kind: "table" }>,
  grid: Grid,
  fit: TableFit,
  inches: number
): Block[] {
  const { rows, headerRows } = grid;
  const notes = item.table.footnotes;
  const caption = new Paragraph({
    style: "TableCaption",
    children: [
      new TextRun({ text: item.title ? `${item.label}: ` : item.label, bold: true }),
      ...runs(item.title, { bold: true }),
    ],
  });
  if (rows.length === 0) return [caption];

  const table = threeLineTable({
    headerRows,
    width: convertInchesToTwip(inches),
    columnWidths: fit.widths,
    rows: rows.map((row, r) => {
      let column = 0;
      return row.map(({ cell, text, colSpan = 1 }) => {
        const start = column;
        column += colSpan;
        const isHeader = r < headerRows;
        const indent = indentTwips(cell);
        const paragraph: IParagraphOptions = {
          alignment: ALIGN[cellAlign(cell, start)],
          spacing: { ...lineSpacing(SINGLE_LINE), before: 0, after: 0 },
          keepNext: keepRowWithNext(r, rows.length, headerRows, notes.length > 0),
          ...(indent > 0 ? { indent: { left: indent } } : {}),
          children: runs(cell.text, { size: fit.points * 2, bold: isHeader || cell.bold }),
        };
        return { text, colSpan, children: [new Paragraph(paragraph)] };
      });
    }),
  });

  return [
    caption,
    table,
    ...notes.map(
      (note, index) =>
        new Paragraph({
          style: "TableNote",
          ...(index === 0 ? { spacing: { before: 60, after: 20, ...lineSpacing(SINGLE_LINE) } } : {}),
          ...(index === notes.length - 1
            ? { spacing: { before: index === 0 ? 60 : 0, after: 240, ...lineSpacing(SINGLE_LINE) } }
            : { keepNext: true }),
          children: runs(note),
        })
    ),
    // Without notes the next paragraph would sit on the closing rule.
    ...(notes.length === 0
      ? [new Paragraph({ children: [], spacing: { ...lineSpacing(160), after: 0 } })]
      : []),
  ];
}

async function figureBlocks(
  item: Extract<ChapterItem, { kind: "figure" }>,
  max: { width: number; height: number },
  rasterizeSvg: SvgRasterizer
): Promise<Block[]> {
  const { figure } = item;
  const size = figureSize(figure);
  const shown = fitWithin(size, max);
  const svg = normalizeSvg(figure.svg, size);
  const fallback = await rasterizeSvg(svg, printSize(shown));
  const legend = sameText(figure.legend, item.title) ? "" : figure.legend;

  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      keepNext: true,
      spacing: { before: 240, after: 60, ...lineSpacing(SINGLE_LINE) },
      children: [
        createImageRun(
          { type: "svg", data: new TextEncoder().encode(svg), fallback, ...shown },
          cleanText(`${item.label}. ${plain(item.title)}`)
        ),
      ],
    }),
    new Paragraph({
      style: "FigureCaption",
      ...(legend
        ? { keepNext: true, spacing: { before: 60, after: 40, ...lineSpacing(SINGLE_LINE) } }
        : {}),
      children: [
        new TextRun({ text: item.title ? `${item.label}: ` : item.label, bold: true }),
        ...runs(item.title, { bold: true }),
      ],
    }),
    ...(legend
      ? [
          new Paragraph({
            style: "TableNote",
            alignment: AlignmentType.CENTER,
            spacing: { before: 0, after: 240, ...lineSpacing(SINGLE_LINE) },
            children: runs(legend),
          }),
        ]
      : []),
  ];
}

const figureSize = (figure: ResultFigure) => ({
  width: figure.width > 0 ? figure.width : 640,
  height: figure.height > 0 ? figure.height : 420,
});

// ---------------------------------------------------------------------------
// Studio
// ---------------------------------------------------------------------------

/** The chapter as a document the Studio editor opens with nothing dropped. */
export function chapterToTiptap(
  chapter: ResultsChapter,
  options: ChapterContentOptions = {}
): JSONContent {
  const layout = layOut(chapter, options);
  const numberHeadings = options.numberHeadings ?? true;
  const centered = { textAlign: "center" };

  const content: JSONContent[] = [
    {
      type: "heading",
      attrs: { level: 1, ...centered },
      content: textNodes(
        layout.chapterLabel ? `${layout.chapterLabel}: ${layout.title}` : layout.title
      ),
    },
  ];

  for (const item of layout.items) {
    switch (item.kind) {
      case "heading":
        content.push({
          type: "heading",
          attrs: { level: item.level + 1 },
          content: textNodes(numberHeadings ? `${item.number} ${item.text}` : item.text),
        });
        break;
      case "paragraph":
        content.push(paragraphNode(textNodes(item.text)));
        break;
      case "list":
        content.push(listNode(item.items, item.ordered));
        break;
      case "table":
        content.push(
          paragraphNode(captionNodes(item.label, item.title), centered),
          ...tableNodes(item.table)
        );
        if (item.table.footnotes.length > 0) {
          content.push(
            paragraphNode(
              item.table.footnotes.flatMap((note, index) => [
                ...(index > 0 ? [{ type: "hardBreak" }] : []),
                ...textNodes(note),
              ])
            )
          );
        }
        break;
      case "figure": {
        const { figure } = item;
        const legend = sameText(figure.legend, item.title) ? "" : figure.legend;
        content.push(
          {
            type: "image",
            attrs: {
              src: encodeDataUri({
                mimeType: "image/svg+xml",
                bytes: new TextEncoder().encode(normalizeSvg(figure.svg, figureSize(figure))),
              }),
              alt: `${item.label}. ${plain(item.title)}`,
              title: null,
            },
          },
          paragraphNode(
            [
              ...captionNodes(item.label, item.title),
              ...(legend ? [{ type: "hardBreak" }, ...textNodes(legend)] : []),
            ],
            centered
          )
        );
        break;
      }
    }
  }

  if (layout.references.length > 0) {
    content.push(
      { type: "heading", attrs: { level: 2 }, content: textNodes("References") },
      listNode(layout.references, true)
    );
  }
  return { type: "doc", content };
}

function textNodes(text: string, bold = false): JSONContent[] {
  return parseInline(text).map((piece) => {
    const marks = [
      ...(bold || piece.bold ? [{ type: "bold" }] : []),
      ...(piece.italic ? [{ type: "italic" }] : []),
      ...(piece.script === "super" ? [{ type: "superscript" }] : []),
      ...(piece.script === "sub" ? [{ type: "subscript" }] : []),
    ];
    return { type: "text", text: piece.text, ...(marks.length > 0 ? { marks } : {}) };
  });
}

const captionNodes = (label: string, title: string) =>
  textNodes(title ? `${label}: ${title}` : label, true);

function paragraphNode(content: JSONContent[], attrs?: JSONContent["attrs"]): JSONContent {
  return {
    type: "paragraph",
    ...(attrs ? { attrs } : {}),
    ...(content.length > 0 ? { content } : {}),
  };
}

function listNode(items: string[], ordered: boolean): JSONContent {
  return {
    type: ordered ? "orderedList" : "bulletList",
    ...(ordered ? { attrs: { start: 1 } } : {}),
    content: items.map((text) => ({
      type: "listItem",
      content: [paragraphNode(textNodes(text))],
    })),
  };
}

function tableNodes(table: ResultTable): JSONContent[] {
  const { rows, headerRows } = tableGrid(table);
  if (rows.length === 0) return [];
  return [
    {
      type: "table",
      content: rows.map((row, r) => {
        let column = 0;
        return {
          type: "tableRow",
          content: row.map(({ cell, colSpan = 1 }) => {
            const start = column;
            column += colSpan;
            const isHeader = r < headerRows;
            const indent = "\u00a0".repeat(Math.max(0, cell.indent ?? 0) * 4);
            return {
              type: isHeader ? "tableHeader" : "tableCell",
              attrs: { colspan: colSpan, rowspan: 1, colwidth: null },
              content: [
                paragraphNode(
                  [
                    ...(indent && cell.text ? [{ type: "text", text: indent }] : []),
                    ...textNodes(cell.text, isHeader || cell.bold),
                  ],
                  { textAlign: cellAlign(cell, start) }
                ),
              ],
            };
          }),
        };
      }),
    },
  ];
}
