import { describe, expect, it, vi } from "vitest";
import { getSchema, type JSONContent } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { Superscript } from "@tiptap/extension-superscript";
import { Subscript } from "@tiptap/extension-subscript";
import { TextAlign } from "@tiptap/extension-text-align";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableCell } from "@tiptap/extension-table-cell";
import { Image as TiptapImage } from "@tiptap/extension-image";
import {
  openDocx,
  paragraphWith,
  PNG_BYTES,
  runWith,
  textOf,
} from "@/components/export/__tests__/docx-test-utils";
import { tiptapToDocx } from "@/components/export/tiptap-to-docx";
import { chapterNumbers, chapterToDocx, chapterToTiptap, parseInline } from "../docx";
import type { ResultsChapter } from "../types";

const row = (...cells: string[]) => cells.map((text) => ({ text }));
const NBSP = "\u00a0";

function makeChapter(overrides: Partial<ResultsChapter> = {}): ResultsChapter {
  return {
    title: "Results",
    blocks: [
      { type: "heading", level: 1, text: "Results" },
      { type: "heading", level: 2, text: "Baseline" },
      {
        type: "paragraph",
        text: "See {{table:t1}} and {{figure:f1}}. BMI was 24.1 kg/m2 (P = 0.03).\n1. First finding\n2. Second finding",
      },
      { type: "table", tableId: "t1" },
      { type: "heading", level: 3, text: "Survival" },
      { type: "figure", figureId: "f1" },
      { type: "table", tableId: "t2" },
    ],
    tables: [
      {
        id: "t1",
        title: "Table 1. Baseline characteristics",
        header: [
          [{ text: "" }, { text: "Group", colSpan: 2 }, { text: "" }],
          row("Variable", "A", "B", "P"),
        ],
        rows: [
          row("Age", "54.2 ± 11.8", "55.6 ± 12.4", "0.53†"),
          [{ text: "Male", indent: 1 }, { text: "34" }, { text: "36", align: "right" }],
        ],
        footnotes: ["† Welch's t test.", "Values are mean ± SD."],
      },
      { id: "t2", title: "Other", header: [row("X", "Y")], rows: [row("a", "1")], footnotes: [] },
    ],
    figures: [
      {
        id: "f1",
        title: "Survival curves",
        legend: "Log-rank test.",
        svg: '<svg viewBox="0 0 720 360"><text x="5" y="20">χ²</text></svg>',
        width: 720,
        height: 360,
      },
    ],
    methodsParagraph: "P < 0.05 was significant.",
    teaching: [],
    rScript: "",
    warnings: [],
    ...overrides,
  };
}

const rasterizeSvg = async () => PNG_BYTES;
const open = async (
  chapter = makeChapter(),
  options: Partial<Parameters<typeof chapterToDocx>[1]> = {}
) => openDocx(await chapterToDocx(chapter, { rasterizeSvg, ...options }));

describe("parseInline", () => {
  const marked = (text: string) =>
    parseInline(text)
      .map((p) =>
        p.script === "super" ? `^${p.text}^` : p.script === "sub" ? `~${p.text}~` : p.italic ? `_${p.text}_` : p.text
      )
      .join("");

  it.each([
    ["24 kg/m2, 5 mm3.", "24 kg/m^2^, 5 mm^3^."],
    ["10⁻⁵ and 10^-5 and x^{12}", "10^−5^ and 10^−5^ and x^12^"],
    ["H₂O and CO<sub>2</sub>", "H~2~O and CO~2~"],
    ["P < 0.001, p-value, P for trend", "_P_ < 0.001, _p_-value, _P_ for trend"],
    ["P", "_P_"],
    ["P†", "_P_^†^"],
    ["0.04†", "0.04^†^"],
    // left alone
    ["Group P, VitaminP = 3, item2, room5, PM2.5", "Group P, VitaminP = 3, item2, room5, PM2.5"],
    ["a < b and <0.001 and <angle>", "a < b and <0.001 and <angle>"],
  ])("%s", (input, expected) => {
    expect(marked(input)).toBe(expected);
  });
});

describe("chapterToDocx", () => {
  it("uses the thesis page: A4, 1.5 inch binding margin, Times New Roman 12, 1.5 spacing", async () => {
    const { xml, files } = await open();
    expect(xml).toMatch(/<w:pgSz w:w="1190\d" w:h="1683\d"/);
    expect(xml).toMatch(/<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="2160"/);
    const defaults = files["word/styles.xml"].match(/<w:docDefaults>[^]*<\/w:docDefaults>/)?.[0];
    expect(defaults).toContain('w:ascii="Times New Roman"');
    expect(defaults).toContain('<w:sz w:val="24"/>');
    expect(defaults).toContain('w:line="360"');
    expect(files["word/footer1.xml"]).toContain("PAGE");
  });

  it("states a line rule with every line height, or pictures are clipped", async () => {
    const { files } = await open();
    for (const name of ["word/document.xml", "word/styles.xml"]) {
      for (const [tag] of files[name].matchAll(/<w:spacing [^>]*w:line=[^>]*>/g)) {
        expect(tag).toContain('w:lineRule="auto"');
      }
    }
  });

  it("prints the chapter heading once, centred, in capitals", async () => {
    const { xml, files, paragraphs } = await open();
    expect(paragraphs[0]).toBe("Chapter 5Results");
    expect(paragraphs.filter((p) => /results/i.test(p))).toHaveLength(1);
    expect(paragraphWith(xml, "Chapter 5Results")).toContain('w:val="Heading1"');
    const style = files["word/styles.xml"].match(/<w:style [^>]*w:styleId="Heading1"[^]*?<\/w:style>/)?.[0];
    expect(style).toContain("<w:caps/>");
    expect(style).toContain('<w:jc w:val="center"/>');
  });

  it("puts numbered captions above tables and below figures", async () => {
    const { xml, paragraphs } = await open();
    expect(paragraphs).toContain("Table 5.1: Baseline characteristics");
    expect(paragraphs).toContain("Table 5.2: Other");
    expect(paragraphs).toContain("Figure 5.1: Survival curves");
    expect(xml.indexOf("Baseline characteristics")).toBeLessThan(xml.indexOf("<w:tbl>"));
    expect(xml.indexOf("Survival curves<")).toBeGreaterThan(xml.indexOf("</w:drawing>"));
    expect(paragraphs[2]).toBe(
      `See Table${NBSP}5.1 and Figure${NBSP}5.1. BMI was 24.1 kg/m2 (P${NBSP}=${NBSP}0.03).`
    );
  });

  it("writes three-line tables whose headings repeat and rows stay whole", async () => {
    const { xml } = await open();
    const table = xml.match(/<w:tbl>[^]*?<\/w:tbl>/)?.[0] ?? "";
    const rows = table.match(/<w:tr>[^]*?<\/w:tr>/g) ?? [];
    expect(rows).toHaveLength(4);
    expect(rows.map((r) => r.includes("<w:tblHeader/>"))).toEqual([true, true, false, false]);
    expect(rows.every((r) => r.includes("<w:cantSplit/>"))).toBe(true);
    expect(rows[0]).toMatch(/<w:top w:val="single"/);
    expect(rows[1]).toMatch(/<w:bottom w:val="single"/);
    expect(rows[2]).not.toContain('"single"');
    expect(rows[3]).toMatch(/<w:bottom w:val="single"/);
    expect(table).not.toMatch(/<w:(left|right|start|end) w:val="single"/);
    // A short row is filled out, so every row spans the same four columns.
    expect(rows[3].match(/<w:tc>/g)).toHaveLength(4);
    expect(rows[2]).toContain('<w:vertAlign w:val="superscript"/>');
    expect(runWith(rows[1], "P")).toContain("<w:i/>");
    expect(xml.indexOf("Welch")).toBeGreaterThan(xml.indexOf("</w:tbl>"));
  });

  it("turns the page for a table too wide to read upright, and back again", async () => {
    const cells = ["Variable", ...Array.from({ length: 8 }, (_, i) => `142.${i} ± 12.6`)];
    const chapter = makeChapter({
      blocks: [
        { type: "paragraph", text: "Before" },
        { type: "table", tableId: "w" },
        { type: "paragraph", text: "After" },
      ],
      tables: [{ id: "w", title: "Wide", header: [row(...cells)], rows: [row(...cells)], footnotes: [] }],
    });
    const { xml } = await open(chapter);
    const sizes = xml.match(/<w:pgSz [^>]*>/g) ?? [];
    expect(sizes.map((s) => s.includes('w:orient="landscape"'))).toEqual([false, true, false]);
    // The binding edge of a turned page is its top.
    expect(xml.match(/<w:pgMar [^>]*>/g)?.[1]).toContain('w:top="2160"');
    expect((await open(chapter, { landscapeWideTables: false })).xml).not.toContain("landscape");
  });

  it("embeds each figure as SVG with a PNG drawn at 300 dots per inch", async () => {
    const draw = vi.fn(rasterizeSvg);
    const { xml, names } = await open(makeChapter(), { rasterizeSvg: draw });
    expect(names.some((n) => n.endsWith(".svg"))).toBe(true);
    expect(names.some((n) => n.endsWith(".png"))).toBe(true);
    expect(xml).toContain("svgBlip");
    const [svg, size] = draw.mock.calls[0] as unknown as [string, { width: number; height: number }];
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(size.width).toBeGreaterThan(1700); // 5.77 inch text width
    expect(size.width / size.height).toBeCloseTo(2, 1);
  });

  it("numbers lists and references with Word's own numbering", async () => {
    const { xml, files } = await open(makeChapter(), {
      references: ["1. Rao A. One.", "[2] Iyer B. Two."],
    });
    for (const text of ["First finding", "Second finding", "Rao A. One.", "Iyer B. Two."]) {
      expect(paragraphWith(xml, text), text).toContain("<w:numPr>");
    }
    expect(paragraphWith(xml, "Baseline")).toContain("<w:numPr>");
    expect(files["word/numbering.xml"]).toContain('w:val="5.%1"');
    expect(paragraphWith(xml, "References")).toContain("<w:pageBreakBefore/>");
  });

  it("can open with the statistical methods, at the level of the other sections", async () => {
    const { xml } = await open(makeChapter(), { includeMethods: true });
    expect(paragraphWith(xml, "Statistical analysis")).toContain('w:val="Heading2"');
    expect(paragraphWith(xml, "Baseline")).toContain('w:val="Heading2"');
    expect((await open()).paragraphs).not.toContain("Statistical analysis");
  });

  it("puts every opening notice above the statistical methods, in Word and in Studio", async () => {
    for (const title of [[], [{ type: "heading" as const, level: 1 as const, text: "Results" }]]) {
      const chapter = makeChapter({
        blocks: [
          ...title,
          { type: "paragraph", text: "<b>This chapter is not complete.</b> 1 of the 2 planned analyses could not be run:" },
          { type: "paragraph", text: "• Survival: nobody died." },
          { type: "paragraph", text: "<b>Rows left out.</b> One row looks like a patient." },
          { type: "heading", level: 2, text: "Study participants" },
          { type: "paragraph", text: "There were 90 patients." },
        ],
      });
      const order = ["This chapter is not complete.", "Survival", "Rows left out.", "Statistical analysis", "was significant", "Study participants", "There were 90"];
      const inOrder = (texts: string[]) => order.map((word) => texts.findIndex((text) => text.includes(word)));
      const word = inOrder((await open(chapter, { includeMethods: true })).paragraphs);
      const studio = inOrder((chapterToTiptap(chapter, { includeMethods: true }).content ?? []).map((node) => JSON.stringify(node)));
      for (const places of [word, studio]) {
        expect(places).not.toContain(-1);
        expect([...places].sort((a, b) => a - b)).toEqual(places);
      }
    }
  });

  it("shows what is missing and survives characters Word cannot store", async () => {
    const { paragraphs } = await open(
      makeChapter({
        blocks: [
          { type: "table", tableId: "gone" },
          { type: "figure", figureId: "lost" },
          { type: "paragraph", text: "Bad\u0002 & <b>good</b> {{table:nowhere}}" },
        ],
      })
    );
    expect(paragraphs).toEqual([
      "Chapter 5Results",
      '[Table "gone" is missing]',
      '[Figure "lost" is missing]',
      'Bad & good [table "nowhere" is not in this chapter]',
    ]);
  });
});

describe("chapterNumbers", () => {
  it("numbers in order of appearance", () => {
    const { tables, figures } = chapterNumbers(makeChapter(), 4);
    expect([...tables]).toEqual([["t1", "Table 4.1"], ["t2", "Table 4.2"]]);
    expect([...figures]).toEqual([["f1", "Figure 4.1"]]);
  });
});

describe("chapterToTiptap", () => {
  const schema = getSchema([
    StarterKit.configure({ heading: { levels: [1, 2, 3, 4] } }),
    Superscript,
    Subscript,
    TextAlign.configure({ types: ["heading", "paragraph"] }),
    Table.configure({ resizable: true }),
    TableRow,
    TableHeader,
    TableCell,
    TiptapImage.configure({ inline: false, allowBase64: true }),
  ]);
  const json = chapterToTiptap(makeChapter(), { references: ["Rao A. One."] });

  it("opens in the Studio editor with nothing dropped", () => {
    const node = schema.nodeFromJSON(json);
    expect(() => node.check()).not.toThrow();
    const counts: Record<string, number> = {};
    node.descendants((child) => {
      counts[child.type.name] = (counts[child.type.name] ?? 0) + 1;
    });
    expect(counts).toMatchObject({
      table: 2,
      tableRow: 6,
      image: 1,
      orderedList: 2,
      heading: 4,
    });
    expect(node.textContent).toContain("Table 5.1: Baseline characteristics");
    expect(node.textContent).toContain("5.1.1 Survival");
  });

  it("carries the figure inside the document, with its Greek letters intact", () => {
    const image = json.content?.find((node) => node.type === "image");
    const [, base64] = String(image?.attrs?.src).split("base64,");
    expect(Buffer.from(base64, "base64").toString("utf8")).toContain("χ²");
  });

  it("exports to Word from the Studio with tables, figure and superscripts", async () => {
    const saved = schema.nodeFromJSON(json).toJSON() as JSONContent;
    const { xml, names, paragraphs } = await openDocx(
      await tiptapToDocx(saved, { rasterizeImage: async () => PNG_BYTES })
    );
    expect(xml.match(/<w:tbl>/g)).toHaveLength(2);
    expect(names.some((n) => n.endsWith(".svg"))).toBe(true);
    expect(paragraphs).toContain("Figure 5.1: Survival curvesLog-rank test.");
    expect(xml).toContain('<w:vertAlign w:val="superscript"/>');
    expect(textOf(xml)).toContain("Rao A. One.");
  });
});
