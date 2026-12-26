import { Document, Packer, Paragraph, Table, TableCell, TableRow } from "docx";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { docxTables } from "../docxTables";
import { tableHeadings } from "../tableHeadings";

const cell = (text: string, columnSpan = 1) => new TableCell({ columnSpan, children: [new Paragraph(text)] });
const buffer = async (children: (Paragraph | Table)[]): Promise<ArrayBuffer> => new Uint8Array(await Packer.toBuffer(new Document({ sections: [{ children }] }))).buffer;

describe("docxTables", () => {
  it("reads titles, merged headings and notes, and only headings survive the next step", async () => {
    const text = await docxTables(await buffer([
      new Paragraph("Chapter 5: the study of Dr. Ramesh Kumar found many deaths."),
      new Paragraph("Table 2: Outcome by group & age"),
      new Table({ rows: [
        new TableRow({ children: [cell(""), cell("Groups (n=60)", 2)] }),
        new TableRow({ children: [cell("Outcome"), cell("Cases"), cell("Controls")] }),
        new TableRow({ children: [cell("Age < 60 years"), cell("12 (40%)"), cell("8 (27%)")] }),
        new TableRow({ children: [cell("Death"), cell("3"), cell("1")] }),
      ] }),
      new Paragraph("Fisher's exact test; seen by Dr. Suresh Rao"),
      new Paragraph("Death was commoner among cases."),
      new Paragraph("This paragraph is not read at all."),
    ]));
    expect(text).toContain("Age < 60 years\t12 (40%)\t8 (27%)");
    expect(text).not.toMatch(/Ramesh|not read/);
    expect(tableHeadings(text).text).toBe("Table 2. Outcome by group & age\nColumns: Outcome | Groups: Cases | Groups: Controls\n- Age < 60 years\n- Death\nNote: Fisher's exact test");
  });
  it("says so when there is no table or no Word file", async () => {
    await expect(docxTables(await buffer([new Paragraph("No tables here")]))).rejects.toThrow(/No tables/);
    await expect(docxTables(new TextEncoder().encode("plain text, not a zip file at all").buffer)).rejects.toThrow(/\.docx/);
    await expect(docxTables(new ArrayBuffer(0))).rejects.toThrow(/\.docx/);
    const other = await new JSZip().file("xl/workbook.xml", "<x/>").generateAsync({ type: "arraybuffer" });
    await expect(docxTables(other)).rejects.toThrow(/\.docx/);
  });
  // Packing 90 MB is the slow part, and a busy test machine needs more than the usual five seconds.
  it("stops unpacking a small file that grows far too large", async () => {
    const bomb = await new JSZip().file("word/document.xml", new Uint8Array(90 * 1024 * 1024)).generateAsync({ type: "arraybuffer", compression: "DEFLATE", compressionOptions: { level: 1 } });
    expect(bomb.byteLength).toBeLessThan(1024 * 1024);
    await expect(docxTables(bomb)).rejects.toThrow(/too large/);
  }, 60_000);
});
