import { beforeAll, describe, expect, it } from "vitest";
import type { WorkBook, WorkSheet } from "xlsx";
import { cleanWorkbook, IngestError, LIMITS, readWorkbook } from "../index";

let XLSX: typeof import("xlsx");
beforeAll(async () => {
  XLSX = await import("xlsx");
});

const text = (s: string): ArrayBuffer => new TextEncoder().encode(s).slice().buffer;
const bytesOf = (...b: number[]): ArrayBuffer => new Uint8Array(b).buffer;
const write = (wb: WorkBook, bookType: "xlsx" | "biff8" | "xlsb" | "html" = "xlsx"): ArrayBuffer => {
  const out = XLSX.write(wb, { type: "array", bookType, compression: true }) as ArrayBuffer | Uint8Array;
  return out instanceof ArrayBuffer ? out : (out.slice().buffer as ArrayBuffer);
};
const workbook = (ws: WorkSheet, name = "Master Chart"): WorkBook => ({ SheetNames: [name], Sheets: { [name]: ws } });
const code = async (p: Promise<unknown>) =>
  p.then(
    () => "read",
    (e: unknown) => (e instanceof IngestError ? e.code : `not an IngestError: ${String(e)}`),
  );

describe("Excel files", () => {
  const sheet = (): WorkSheet => ({
    "!ref": "A1:H3",
    A1: { t: "s", v: "Hb" }, B1: { t: "s", v: "Date" }, C1: { t: "s", v: "EF" }, D1: { t: "s", v: "BMI" }, E1: { t: "s", v: "Lost" }, F1: { t: "s", v: "Err" }, G1: { t: "s", v: "Flag" }, H1: { t: "s", v: "Dose" },
    A2: { t: "n", v: 11.2 }, B2: { t: "n", v: 44340, z: "dd/mm/yyyy" }, C2: { t: "n", v: 0.55, z: "0%" }, D2: { t: "n", v: 22.5, f: "A2*2" }, F2: { t: "e", v: 0x07, w: "#DIV/0!" }, G2: { t: "b", v: true }, H2: { t: "n", v: 5, z: '0 "mg"' },
    A3: { t: "s", v: " 9.8 " }, B3: { t: "n", v: 44340.5, z: "dd/mm/yyyy hh:mm" },
  });

  it.each(["xlsx", "biff8", "xlsb"] as const)("%s: numbers, dates, percentages, formulas, errors", async (kind) => {
    const r = await readWorkbook(kind === "biff8" ? "a.xls" : "a.xlsx", write(workbook(sheet()), kind));
    expect(r.sheets[0].name).toBe("Master Chart");
    const [, a, b] = r.sheets[0].rows;
    expect(a.slice(0, 4)).toEqual([11.2, "2021-05-24", "55%", 22.5]);
    expect(a[4] ?? null).toBeNull();
    expect(a[5]).toBe("#DIV/0!");
    expect(a[6]).toBe(true);
    expect(b[1]).toBe("2021-05-24T12:00:00");
  });

  it("the 1904 calendar of old Macs gives the same day", async () => {
    const wb = workbook({ "!ref": "A1:A2", A1: { t: "s", v: "Date" }, A2: { t: "n", v: 44340 - 1462, z: "dd/mm/yyyy" } });
    wb.Workbook = { WBProps: { date1904: true } };
    expect((await readWorkbook("mac.xlsx", write(wb))).sheets[0].rows[1][0]).toBe("2021-05-24");
  });

  it("hidden rows, columns and sheets, and merged cells, are reported", async () => {
    const ws = XLSX.utils.aoa_to_sheet([["Lab", null, "Age"], ["Hb", "TLC", null], [10, 9000, 40], [11, 8000, 41]]);
    ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } }];
    ws["!rows"] = [{}, {}, {}, { hidden: true }];
    ws["!cols"] = [{}, { hidden: true }];
    const wb: WorkBook = { SheetNames: ["Data", "Old"], Sheets: { Data: ws, Old: XLSX.utils.aoa_to_sheet([["x"], [1]]) }, Workbook: { Sheets: [{ name: "Data", Hidden: 0 }, { name: "Old", Hidden: 1 }] } };
    const r = await readWorkbook("h.xlsx", write(wb));
    const meta = r.sheets[0].meta;
    expect(meta?.hiddenRows).toEqual([3]);
    expect(meta?.hiddenColumns).toEqual([1]);
    expect(meta?.merges).toEqual([{ top: 0, left: 0, bottom: 0, right: 1 }]);
    expect(r.sheets.find((s) => s.name === "Old")?.meta?.hidden).toBe(true);
  });

  it("formulas without a saved result are counted, not computed", async () => {
    const ws: WorkSheet = { "!ref": "A1:A2", A1: { t: "s", v: "BMI" }, A2: { t: "n", f: "1+1" } as never };
    const r = await readWorkbook("f.xlsx", write(workbook(ws)));
    expect(r.sheets[0].rows[1]?.[0] ?? null).not.toBe(2);
  });

  it("goes through to a clean dataset", async () => {
    const ws = XLSX.utils.aoa_to_sheet([["S.No", "Age", "Sex"], ...Array.from({ length: 10 }, (_, i) => [i + 1, `${30 + i} yrs`, i % 2 ? "M" : "f"])]);
    const { dataset } = cleanWorkbook(await readWorkbook("m.xlsx", write(workbook(ws))));
    expect(dataset.rows).toHaveLength(10);
    expect(dataset.columns.map((c) => c.kind)).toEqual(["id", "continuous", "binary"]);
  });
});

describe("files that must be refused, with a reason the resident can act on", () => {
  it("empty, PDF, picture and Word files", async () => {
    expect(await code(readWorkbook("a.xlsx", new ArrayBuffer(0)))).toBe("empty");
    expect(await code(readWorkbook("a.xlsx", text("%PDF-1.7\n...")))).toBe("unsupported");
    expect(await code(readWorkbook("a.csv", bytesOf(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13)))).toBe("unsupported");
  });

  it("a half-downloaded file", async () => {
    const whole = write(workbook(XLSX.utils.aoa_to_sheet([["a", "b"], [1, 2]])));
    expect(await code(readWorkbook("a.xlsx", whole.slice(0, whole.byteLength / 2)))).toBe("damaged");
  });

  it("a file over the size limit", async () => {
    expect(await code(readWorkbook("a.xlsx", new ArrayBuffer(LIMITS.fileBytes + 1)))).toBe("too_large");
  });

  it("a zip bomb, even when the size written in the zip is a lie", async () => {
    const bomb = await zipBomb(LIMITS.unzippedBytes + 2 ** 20);
    expect(bomb.byteLength).toBeLessThan(LIMITS.fileBytes);
    expect(await code(readWorkbook("bomb.xlsx", bomb))).toBe("too_large");
  }, 60_000);

  it("too many rows or columns", async () => {
    expect(await code(readWorkbook("a.csv", text("a,b\n" + "1,2\n".repeat(LIMITS.rows + 5))))).toBe("too_many_rows");
    expect(await code(readWorkbook("a.csv", text(Array(LIMITS.columns + 5).fill("x").join(",") + "\n1,2")))).toBe("too_many_columns");
  });
});

/** A zip with one stored-size-1 entry that inflates to `size` zero bytes. */
async function zipBomb(size: number): Promise<ArrayBuffer> {
  const chunk = new Uint8Array(1 << 20);
  let left = size;
  const zeros = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(c) {
      if (left <= 0) return c.close();
      c.enqueue(chunk.slice(0, Math.min(left, chunk.length)));
      left -= chunk.length;
    },
  });
  const packed = new Uint8Array(await new Response(zeros.pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
  const name = new TextEncoder().encode("xl/worksheets/sheet1.xml");
  const entry = (sig: number, extra: number) => {
    const b = new Uint8Array(extra + name.length);
    const v = new DataView(b.buffer);
    v.setUint32(0, sig, true);
    const o = sig === 0x02014b50 ? 2 : 0;
    v.setUint16(4 + o, 20, true);
    v.setUint16(8 + o, 8, true);
    v.setUint32(18 + o, packed.length, true);
    v.setUint32(22 + o, 1, true);
    v.setUint16(26 + o, name.length, true);
    b.set(name, extra);
    return b;
  };
  const local = entry(0x04034b50, 30);
  const central = entry(0x02014b50, 46);
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, 1, true);
  e.setUint16(10, 1, true);
  e.setUint32(12, central.length, true);
  e.setUint32(16, local.length + packed.length, true);
  return new Blob([local, packed, central, end]).arrayBuffer();
}

describe("text files", () => {
  const rows = async (name: string, bytes: ArrayBuffer) => (await readWorkbook(name, bytes)).sheets[0].rows;

  it("commas, quotes, line breaks inside a cell, a byte-order mark", async () => {
    expect(await rows("a.csv", text('\ufeffName,Note\r\n"Hb, low","two\nlines"\r\n'))).toEqual([["Name", "Note"], ["Hb, low", "two\nlines"]]);
  });
  it("semicolons with decimal commas, and tabs", async () => {
    expect(await rows("a.csv", text("Hb;Age\n10,5;40\n11,2;41"))).toEqual([["Hb", "Age"], ["10,5", 40], ["11,2", 41]]);
    expect(await rows("a.tsv", text("Hb\tAge\n10.5\t40"))).toEqual([["Hb", "Age"], [10.5, 40]]);
  });
  it("keeps leading zeros and long numbers as text", async () => {
    expect((await rows("a.csv", text("ID,Code\n007,12345678901234567890")))[1]).toEqual(["007", "12345678901234567890"]);
  });
  it("Windows-1252 and UTF-16", async () => {
    const latin = new Uint8Array([...new TextEncoder().encode("Temp,Unit\n37,")].concat([0xb0, 0x43])).buffer;
    expect((await rows("a.csv", latin))[1][1]).toBe("°C");
    const wide = "\ufeffAge,Sex\n40,M";
    const utf16 = new Uint8Array(wide.length * 2);
    [...wide].forEach((ch, i) => new DataView(utf16.buffer).setUint16(i * 2, ch.charCodeAt(0), true));
    expect(await rows("a.csv", utf16.buffer)).toEqual([["Age", "Sex"], [40, "M"]]);
  });
  it("a web page saved as .xls, as hospital software often gives", async () => {
    const html = "<html><body><table><tr><th>Age</th><th>Sex</th></tr><tr><td>40</td><td>M</td></tr></table></body></html>";
    expect(await rows("report.xls", text(html))).toEqual([["Age", "Sex"], [40, "M"]]);
  });
});

describe("SPSS and Stata", () => {
  it("reads values, labels, missing codes and dates from a .sav file", async () => {
    const r = await readWorkbook("a.sav", savFile());
    expect(r.sheets[0].rows).toEqual([["sex", "ward", "seen"], [1, "ICU", "2021-05-24"], [2, "HDU", null], [9, "ICU", "2021-05-25"]]);
    expect(r.sheets[0].meta?.columnInfo?.[0]).toEqual({ label: "Sex of patient", values: [{ value: 1, label: "Male" }, { value: 2, label: "Female" }], missing: [9] });
  });
  it("refuses a damaged .sav in plain words", async () => {
    expect(await code(readWorkbook("a.sav", savFile().slice(0, 300)))).toMatch(/damaged|unsupported/);
  });
  it("reads a Stata 14 .dta file", async () => {
    const r = await readWorkbook("a.dta", dtaFile());
    expect(r.sheets[0].rows).toEqual([["sex", "day"], [0, "2021-05-24"], [null, "2021-05-25"]]);
    expect(r.sheets[0].meta?.columnInfo?.[0]).toMatchObject({ label: "Sex of patient", values: [{ value: 0, label: "Male" }] });
  });
});

/** Little-endian writer for the two binary formats. */
class Out {
  private parts: number[] = [];
  get length() {
    return this.parts.length;
  }
  text(s: string, width = s.length, pad = 32) {
    for (let i = 0; i < width; i++) this.parts.push(i < s.length ? s.charCodeAt(i) : pad);
    return this;
  }
  num(kind: "setUint8" | "setInt8" | "setUint16" | "setInt32" | "setFloat64", size: number, ...values: number[]) {
    for (const x of values) {
      const b = new DataView(new ArrayBuffer(size));
      b[kind](0, x, true);
      for (let i = 0; i < size; i++) this.parts.push(b.getUint8(i));
    }
    return this;
  }
  u8 = (...v: number[]) => this.num("setUint8", 1, ...v);
  u16 = (...v: number[]) => this.num("setUint16", 2, ...v);
  i32 = (...v: number[]) => this.num("setInt32", 4, ...v);
  f64 = (...v: number[]) => this.num("setFloat64", 8, ...v);
  u64 = (...v: number[]) => v.reduce<Out>((o, x) => o.i32(x, 0), this);
  patch(at: number, values: number[]) {
    const o = new Out().u64(...values);
    o.parts.forEach((b, i) => (this.parts[at + i] = b));
  }
  bytes(): ArrayBuffer {
    return new Uint8Array(this.parts).buffer;
  }
}

function savFile(): ArrayBuffer {
  const day = (iso: string) => (Date.parse(iso) - Date.UTC(1582, 9, 14)) / 1000;
  const o = new Out().text("$FL2", 4).text("@(#) test", 60).i32(2, 3, 0, 0, 3).f64(100).text("", 84);
  o.i32(2, 0, 1, 1, 5 << 16, 5 << 16).text("SEX", 8).i32(14).text("Sex of patient", 16).f64(9);
  o.i32(2, 3, 0, 0, 1 << 16, 1 << 16).text("WARD", 8);
  o.i32(2, 0, 0, 0, 20 << 16, 20 << 16).text("SEEN", 8);
  o.i32(3, 2).f64(1).u8(4).text("Male", 7).f64(2).u8(6).text("Female", 7).i32(4, 1, 1);
  const names = "SEX=sex\tWARD=ward\tSEEN=seen";
  o.i32(7, 13, 1, names.length).text(names).i32(999, 0);
  o.f64(1).text("ICU", 8).f64(day("2021-05-24"));
  o.f64(2).text("HDU", 8).f64(-Number.MAX_VALUE);
  o.f64(9).text("ICU", 8).f64(day("2021-05-25"));
  return o.bytes();
}

function dtaFile(): ArrayBuffer {
  const day = (iso: string) => (Date.parse(iso) - Date.UTC(1960, 0, 1)) / 86_400_000;
  const o = new Out().text("<stata_dta><header><release>118</release><byteorder>LSF</byteorder><K>").u16(2).text("</K><N>").u64(2);
  o.text("</N><label>").u16(0).text("</label><timestamp>").u8(0).text("</timestamp></header>");
  const at: number[] = [0];
  const section = (tag: string, body: () => void) => {
    at.push(o.length);
    o.text(`<${tag}>`);
    body();
    o.text(`</${tag}>`);
  };
  let map = 0;
  section("map", () => {
    map = o.length;
    o.u64(...Array<number>(14).fill(0));
  });
  section("variable_types", () => o.u16(65530, 65528));
  section("varnames", () => o.text("sex", 129, 0).text("day", 129, 0));
  section("sortlist", () => o.u16(0, 0, 0));
  section("formats", () => o.text("%8.0g", 57, 0).text("%td", 57, 0));
  section("value_label_names", () => o.text("sexl", 129, 0).text("", 129, 0));
  section("variable_labels", () => o.text("Sex of patient", 321, 0).text("", 321, 0));
  section("characteristics", () => undefined);
  section("data", () => o.u8(0).i32(day("2021-05-24")).u8(101).i32(day("2021-05-25")));
  section("strls", () => undefined);
  section("value_labels", () => o.text("<lbl>").i32(4 + 4 + 4 + 4 + 5).text("sexl", 129, 0).u8(0, 0, 0).i32(1, 5, 0, 0).text("Male", 5, 0).text("</lbl>"));
  at.push(o.length);
  o.text("</stata_dta>");
  at.push(o.length);
  o.patch(map, at);
  return o.bytes();
}
