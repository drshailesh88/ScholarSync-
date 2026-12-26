import { describe, expect, it, vi } from "vitest";
import { Packer } from "docx";
import JSZip from "jszip";
import type { JSONContent } from "@tiptap/core";
import { tiptapToDocx } from "../tiptap-to-docx";
import {
  openDocx,
  paragraphWith,
  PNG_BYTES,
  PNG_DATA_URI,
  runWith,
} from "./docx-test-utils";

const text = (value: string, ...marks: string[]): JSONContent => ({
  type: "text",
  text: value,
  ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}),
});
const p = (...content: (string | JSONContent)[]): JSONContent => ({
  type: "paragraph",
  content: content.map((c) => (typeof c === "string" ? text(c) : c)),
});
const doc = (...content: JSONContent[]): JSONContent => ({ type: "doc", content });
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><text x="1" y="9">χ²</text></svg>';
const svgUri = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;

describe("tiptapToDocx", () => {
  it("embeds a picture instead of printing [Image: ...]", async () => {
    const { xml, names, paragraphs } = await openDocx(
      await tiptapToDocx(
        doc({ type: "image", attrs: { src: PNG_DATA_URI, alt: "Flow chart" } })
      )
    );
    expect(paragraphs.join()).not.toContain("[Image");
    expect(xml).toContain("<w:drawing>");
    expect(xml).toContain('descr="Flow chart"');
    expect(names.some((n) => n.endsWith(".png"))).toBe(true);
  });

  it("embeds an SVG with a PNG made at print resolution, scaled to the page", async () => {
    const rasterizeImage = vi.fn(async () => PNG_BYTES);
    const wide = svg.replace('width="200" height="100"', 'viewBox="0 0 1248 624"');
    const { xml, names, files } = await openDocx(
      await tiptapToDocx(
        doc({
          type: "image",
          attrs: { src: `data:image/svg+xml,${encodeURIComponent(wide)}` },
        }),
        { rasterizeImage }
      )
    );
    expect(names.some((n) => n.endsWith(".svg"))).toBe(true);
    expect(names.some((n) => n.endsWith(".png"))).toBe(true);
    expect(files["[Content_Types].xml"]).toMatch(/Extension="svg"/i);
    // 6.5 inch text width, aspect ratio kept
    expect(xml).toMatch(/<wp:extent cx="5943600" cy="2971800"\/>/);
    expect(rasterizeImage).toHaveBeenCalledWith(
      expect.objectContaining({ mimeType: "image/svg+xml" }),
      { width: 1950, height: 975 }
    );
  });

  it("uses a PNG the browser already drew for an SVG", async () => {
    const { names } = await openDocx(
      await tiptapToDocx(
        doc({ type: "image", attrs: { src: svgUri, pngFallback: PNG_DATA_URI } })
      )
    );
    expect(names.filter((n) => n.startsWith("word/media/"))).toHaveLength(2);
  });

  it("says plainly when a picture could not be included", async () => {
    const { paragraphs } = await openDocx(
      await tiptapToDocx(
        doc({ type: "image", attrs: { src: "https://x.test/a.png", alt: "Scan" } }),
        { loadImage: async () => null }
      )
    );
    expect(paragraphs).toContain("[Picture could not be included: Scan]");
  });

  it("keeps nested lists, later paragraphs, tables and pictures inside list items", async () => {
    const { xml, paragraphs } = await openDocx(
      await tiptapToDocx(
        doc({
          type: "orderedList",
          attrs: { start: 1 },
          content: [
            {
              type: "listItem",
              content: [
                p("First"),
                p("More about first"),
                {
                  type: "orderedList",
                  content: [{ type: "listItem", content: [p("Inner")] }],
                },
                { type: "image", attrs: { src: PNG_DATA_URI } },
              ],
            },
          ],
        })
      )
    );
    expect(paragraphs).toEqual(
      expect.arrayContaining(["First", "More about first", "Inner"])
    );
    expect(paragraphWith(xml, "First")).toContain('<w:ilvl w:val="0"/>');
    expect(paragraphWith(xml, "Inner")).toContain('<w:ilvl w:val="1"/>');
    expect(paragraphWith(xml, "More about first")).not.toContain("<w:numPr>");
    expect(xml).toContain("<w:drawing>");
  });

  it("writes tables with repeating headers, unsplit rows, merged cells and rules", async () => {
    const cell = (type: string, value: string, attrs = {}) => ({
      type,
      attrs,
      content: [p(...(value ? [value] : []))],
    });
    const { xml } = await openDocx(
      await tiptapToDocx(
        doc(
          p("Table 1. Baseline"),
          {
            type: "table",
            content: [
              {
                type: "tableRow",
                content: [
                  cell("tableHeader", "Variable", { rowspan: 2 }),
                  cell("tableHeader", "Group", { colspan: 2 }),
                ],
              },
              {
                type: "tableRow",
                content: [cell("tableHeader", "A"), cell("tableHeader", "B")],
              },
              {
                type: "tableRow",
                content: [
                  cell("tableCell", "Age"),
                  cell("tableCell", "50"),
                  cell("tableCell", ""),
                ],
              },
            ],
          },
          p("After")
        )
      )
    );
    expect(xml.match(/<w:tblHeader\/>/g)).toHaveLength(2);
    expect(xml.match(/<w:cantSplit\/>/g)).toHaveLength(3);
    expect(xml).toContain('<w:gridSpan w:val="2"/>');
    expect(xml).toContain('<w:vMerge w:val="restart"/>');
    expect(xml.match(/<w:gridCol /g)).toHaveLength(3);
    expect(paragraphWith(xml, "Table 1. Baseline")).toContain("<w:keepNext/>");
    // Double spacing is for prose, not for table cells.
    expect(paragraphWith(xml, "Age")).toContain('w:line="240"');
  });

  it("prints page numbers when asked", async () => {
    const withNumbers = await openDocx(
      await tiptapToDocx(doc(p("x")), { includePageNumbers: true })
    );
    const footer = Object.keys(withNumbers.files).find((n) =>
      /^word\/footer\d*\.xml$/.test(n)
    );
    expect(footer && withNumbers.files[footer]).toContain("PAGE");
    const without = await openDocx(
      await tiptapToDocx(doc(p("x")), { includePageNumbers: false })
    );
    expect(without.names.some((n) => n.includes("footer"))).toBe(false);
  });

  it("builds the reference list from the snapshots a document carries", async () => {
    const { paragraphs } = await openDocx(
      await tiptapToDocx(
        doc(
          p("Known", {
            type: "citation",
            attrs: {
              referenceIds: ["r1", "gone"],
              referenceSnapshots: [
                {
                  id: "r1",
                  title: "A trial.",
                  authors: [{ family: "Rao", given: "Asha B" }],
                  year: 2020,
                },
              ],
            },
          })
        )
      )
    );
    expect(paragraphs).toEqual([
      "Known[1-2]",
      "References",
      "1. Rao AB. A trial. 2020.",
      "2. [Reference details not available]",
    ]);
  });

  it("does not number a formatted entry twice", async () => {
    const { paragraphs } = await openDocx(
      await tiptapToDocx(doc(p("x")), {
        bibliographyEntries: [{ id: "a", html: "", text: "1. Rao A. Paper." }],
      })
    );
    expect(paragraphs).toContain("1. Rao A. Paper.");
  });

  it("prints author-year citations on the line, not raised", async () => {
    const { xml } = await openDocx(
      await tiptapToDocx(
        doc(
          p({
            type: "citation",
            attrs: {
              referenceIds: ["r1"],
              referenceSnapshots: [
                { id: "r1", title: "T", authors: [{ family: "Rao", given: "A" }], year: 2020 },
              ],
            },
          })
        ),
        { citationStyle: "apa" }
      )
    );
    const run = runWith(xml, "(Rao, 2020)");
    expect(run).toBeDefined();
    expect(run).not.toContain("superscript");
  });

  it("leaves out characters that would make Word call the file corrupt", async () => {
    const { paragraphs } = await openDocx(
      await tiptapToDocx(doc(p("a\u0000b\u000bc & <d>")), { title: "T\u0001" })
    );
    expect(paragraphs).toContain("abc & <d>");
  });

  it("writes no folder entries, which cloud editors have refused", async () => {
    const zip = await JSZip.loadAsync(await tiptapToDocx(doc(p("x"))));
    expect(Object.values(zip.files).some((file) => file.dir)).toBe(false);
    expect(Object.keys(zip.files)[0]).toBe("[Content_Types].xml");
  });

  it("builds the file in a browser, where Node buffers do not exist", async () => {
    vi.stubGlobal("window", {});
    const toBuffer = vi.spyOn(Packer, "toBuffer");
    try {
      const { paragraphs } = await openDocx(await tiptapToDocx(doc(p("in the browser"))));
      expect(paragraphs).toContain("in the browser");
      expect(toBuffer).not.toHaveBeenCalled();
    } finally {
      toBuffer.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
