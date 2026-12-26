/**
 * Spreadsheet file → RawWorkbook, in the browser or in Node.
 *
 * Formats: .xlsx .xls (also .xlsb, .ods), .csv, .tsv, .sav, .dta, and the HTML
 * or tab-separated text that many hospital systems save under the name ".xls".
 * The kind of file is decided from its contents, not its name.
 *
 * Cell values: dates become ISO strings whichever date system the workbook
 * uses, percentages become text such as "45%", errors become text such as
 * "#DIV/0!", and formulas give the value Excel last saved.
 */
import type { Cell } from "../types";
import type { CellObject, WorkBook, WorkSheet } from "xlsx";
import { ByteReader, inflate } from "./binary";
import { IngestError, LIMITS, type MergedRange, type ReadSheet, type ReadWorkbook, type SheetMeta } from "./meta";
import { readDta } from "./dta";
import { readSav } from "./sav";

export { IngestError, LIMITS } from "./meta";
export type { ReadSheet, ReadWorkbook, SheetMeta, MergedRange, ColumnInfo } from "./meta";

type SheetJs = typeof import("xlsx");

const ERROR_TEXT: Record<number, string> = {
  0x00: "#NULL!", 0x07: "#DIV/0!", 0x0f: "#VALUE!", 0x17: "#REF!", 0x1d: "#NAME?", 0x24: "#NUM!", 0x2a: "#N/A", 0x2b: "#GETTING_DATA",
};
/** A number as a computer would write it: safe to turn into a number type. */
const PLAIN_NUMBER = /^-?(0|[1-9]\d{0,14})(\.\d{1,15})?$/;

export async function readWorkbook(fileName: string, bytes: ArrayBuffer): Promise<ReadWorkbook> {
  if (bytes.byteLength === 0) throw new IngestError("empty", "This file is empty.");
  if (bytes.byteLength > LIMITS.fileBytes) {
    throw new IngestError("too_large", `This file is ${Math.round(bytes.byteLength / 1048576)} MB. The limit is ${LIMITS.fileBytes / 1048576} MB. Remove pictures and extra sheets, then upload it again.`);
  }
  const u8 = new Uint8Array(bytes);
  const head = new TextDecoder("latin1").decode(u8.subarray(0, 512));
  const lower = head.toLowerCase();
  let sheets: ReadSheet[];
  if (head.startsWith("PK")) {
    await checkZip(u8);
    sheets = await readExcel(u8, false);
  } else if (head.startsWith("\xd0\xcf\x11\xe0")) {
    sheets = await readExcel(u8, true);
  } else if (/^\$FL[23]/.test(head)) {
    sheets = [await readSav(bytes)];
  } else if (head.startsWith("<stata_dta>") || (/\.dta$/i.test(fileName) && u8[0] >= 113 && u8[0] <= 115)) {
    sheets = [readDta(bytes)];
  } else if (head.startsWith("%PDF")) {
    throw new IngestError("unsupported", "This is a PDF. Please upload the Excel or CSV file of your Master Chart.");
  } else if (/^(\ufeff|ï»¿|\s)*(<\?xml[^>]*\?>\s*(<\?[^>]*\?>\s*)*<(\w+:)?workbook|<(!doctype html|html|table|head|meta|body|style))/.test(lower)) {
    // HTML and "XML Spreadsheet 2003" saved with an .xls name.
    sheets = await readExcel(u8, false, true);
  } else if (u8.length > 1 && ((u8[0] === 0x09 && (u8[1] === 0x08 || u8[1] === 0x04 || u8[1] === 0x02 || u8[1] === 0x00) && u8[2] <= 0x08 && u8[3] === 0))) {
    // Excel 2 to 4: a bare BIFF stream.
    sheets = await readExcel(u8, true);
  } else if (/\.(docx?|pdf|jpe?g|png|rtf|zip|rar|7z)$/i.test(fileName) || head.startsWith("{\\rtf")) {
    throw new IngestError("unsupported", "This is not a spreadsheet. Please upload the Excel or CSV file of your Master Chart.");
  } else {
    sheets = [await readText(u8, fileName)];
  }
  if (!sheets.some((s) => s.rows.some((row) => row.some((c) => c !== null)))) {
    throw new IngestError("empty", "No data was found in this file.");
  }
  return { fileName, sheets };
}

// ── Zip bombs ──────────────────────────────────────────────────────────────

/** Unzips every part to nowhere, counting bytes, and stops at the limit. */
async function checkZip(u8: Uint8Array): Promise<void> {
  const damaged = () => new IngestError("damaged", "This Excel file is damaged or was not fully downloaded. Open it in Excel, save it again and re-upload.");
  const buffer = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
  const r = new ByteReader(buffer);
  let end = u8.length - 22;
  const stop = Math.max(0, end - 65_536);
  while (end >= stop && r.view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < stop || end < 0) throw damaged();
  r.pos = end + 10;
  const entries = r.u16();
  r.skip(4);
  const directory = r.u32();
  if (entries > LIMITS.zipEntries) throw new IngestError("too_large", "This file has far more parts than an Excel file should, so it was not read.");
  r.seek(directory);
  let total = 0;
  for (let i = 0; i < entries; i++) {
    if (r.u32() !== 0x02014b50) throw damaged();
    r.skip(6);
    const method = r.u16();
    r.skip(8);
    const packed = r.u32();
    const claimed = r.u32();
    const nameLen = r.u16();
    const extra = r.u16() + r.u16();
    r.skip(8);
    const at = r.u32();
    const name = new TextDecoder().decode(r.raw(nameLen));
    r.skip(extra);
    // Pictures and embedded files are never opened by the reader.
    if (/^(xl|word|ppt)\/(media|embeddings|drawings|printerSettings)\//i.test(name)) continue;
    const next = r.pos;
    total += claimed;
    if (total > LIMITS.unzippedBytes) throw new IngestError("too_large", "This file opens up to far more data than a patient sheet should hold, so it was not read.");
    if (method === 8 && typeof DecompressionStream !== "undefined") {
      r.seek(at + 26);
      const skip = r.u16() + r.u16();
      r.skip(skip);
      const real = await inflate(r.raw(packed), "deflate-raw", LIMITS.unzippedBytes - total + claimed, false).catch((e: unknown) => {
        throw e instanceof IngestError ? e : damaged();
      });
      total += real.size - claimed;
    }
    r.pos = next;
  }
}

// ── Excel ──────────────────────────────────────────────────────────────────

let codepagesLoaded = false;

async function readExcel(u8: Uint8Array, legacy: boolean, textLike = false): Promise<ReadSheet[]> {
  const XLSX: SheetJs = await import("xlsx");
  if (legacy && !codepagesLoaded && typeof XLSX.set_cptable === "function") {
    // Excel 95 files keep text in the old Windows code pages.
    XLSX.set_cptable(await import("xlsx/dist/cpexcel.full.mjs"));
    codepagesLoaded = true;
  }
  let wb: WorkBook;
  try {
    wb = XLSX.read(u8, {
      type: "array",
      dense: true,
      cellNF: true,
      cellText: false,
      cellHTML: false,
      cellDates: false,
      // Hidden rows and columns are only reported with this on.
      cellStyles: true,
      raw: textLike,
      sheetRows: LIMITS.rows + 2,
    });
  } catch (e) {
    const why = e instanceof Error ? e.message : "";
    if (/password|encrypt/i.test(why)) {
      throw new IngestError("password", "This file is locked with a password. Open it in Excel, remove the password (File → Info → Protect Workbook) and upload it again.");
    }
    throw new IngestError("damaged", "This Excel file could not be opened. Open it in Excel, save it as .xlsx and upload it again.");
  }
  const date1904 = Boolean(wb.Workbook?.WBProps?.date1904);
  let budget: number = LIMITS.cells;
  const sheets: ReadSheet[] = [];
  wb.SheetNames.forEach((name, i) => {
    const ws = wb.Sheets[name];
    if (!ws) return;
    const sheet = sheetFrom(XLSX, name, ws, date1904, textLike, budget);
    budget -= sheet.rows.length * (sheet.rows[0]?.length ?? 0);
    if ((wb.Workbook?.Sheets?.[i]?.Hidden ?? 0) > 0) sheet.meta = { ...sheet.meta, hidden: true };
    sheets.push(sheet);
  });
  return sheets;
}

function sheetFrom(XLSX: SheetJs, name: string, ws: WorkSheet, date1904: boolean, textLike: boolean, budget: number): ReadSheet {
  const data = (ws["!data"] ?? []) as (CellObject | undefined)[][];
  let width = 0;
  let height = 0;
  let unsaved = 0;
  const filled: { r: number; c: number; v: Cell }[] = [];
  for (let r = 0; r < data.length; r++) {
    const line = data[r];
    if (!line) continue;
    for (let c = 0; c < line.length; c++) {
      const cell = line[c];
      if (!cell) continue;
      if (cell.f && (cell.v === undefined || cell.t === "z")) unsaved++;
      const v = cellValue(XLSX, cell, date1904, textLike);
      if (v === null) continue;
      filled.push({ r, c, v });
      if (c >= width) width = c + 1;
      height = r + 1;
    }
  }
  if (height > LIMITS.rows) {
    throw new IngestError("too_many_rows", `Sheet "${name}" has more than ${LIMITS.rows.toLocaleString("en-IN")} rows, which is too many to read here.`);
  }
  if (width > LIMITS.columns) {
    throw new IngestError("too_many_columns", `Sheet "${name}" has data as far right as column ${XLSX.utils.encode_col(width - 1)}; the limit is ${LIMITS.columns.toLocaleString("en-IN")} columns. Delete stray cells on the far right and upload again.`);
  }
  if (width * height > budget) {
    throw new IngestError("too_large", "This workbook is too large to read here. Keep only the Master Chart sheet and upload it again.");
  }
  const rows: Cell[][] = Array.from({ length: height }, () => new Array<Cell>(width).fill(null));
  for (const { r, c, v } of filled) rows[r][c] = v;

  const meta: SheetMeta = {};
  const hiddenRows = (ws["!rows"] ?? []).flatMap((p, i) => (p?.hidden && i < height ? [i] : []));
  const hiddenColumns = (ws["!cols"] ?? []).flatMap((p, i) => (p?.hidden && i < width ? [i] : []));
  const merges = (ws["!merges"] ?? [])
    .filter((m) => m.s.r < height && m.s.c < width)
    .map((m): MergedRange => ({ top: m.s.r, left: m.s.c, bottom: Math.min(m.e.r, height - 1), right: Math.min(m.e.c, width - 1) }));
  if (hiddenRows.length) meta.hiddenRows = hiddenRows;
  if (hiddenColumns.length) meta.hiddenColumns = hiddenColumns;
  if (merges.length) meta.merges = merges;
  if (unsaved) meta.formulasWithoutValue = unsaved;
  return Object.keys(meta).length ? { name, rows, meta } : { name, rows };
}

function cellValue(XLSX: SheetJs, cell: CellObject, date1904: boolean, textLike: boolean): Cell {
  const v = cell.v;
  if (v === undefined || v === null || cell.t === "z") return null;
  if (cell.t === "e") return ERROR_TEXT[Number(v)] ?? "#ERROR!";
  if (typeof v === "boolean") return v;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : trimMidnight(v.toISOString().slice(0, 19));
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return null;
    const format = typeof cell.z === "string" ? cell.z : "General";
    if (format !== "General" && XLSX.SSF.is_date(format)) return dateText(XLSX, v, format, date1904);
    if (format.includes("%") && !/"[^"]*%[^"]*"/.test(format)) return `${tidy(v * 100)}%`;
    return tidy(v);
  }
  const s = String(v);
  if (s.trim() === "") return null;
  return textLike && PLAIN_NUMBER.test(s.trim()) ? Number(s) : s;
}

/** Drops the noise of binary arithmetic: 0.30000000000000004 → 0.3. */
function tidy(x: number): number {
  return Number(x.toPrecision(15));
}

function trimMidnight(iso: string): string {
  return iso.endsWith("T00:00:00") ? iso.slice(0, 10) : iso;
}

function dateText(XLSX: SheetJs, v: number, format: string, date1904: boolean): Cell {
  const d = XLSX.SSF.parse_date_code(v, { date1904 }) as { y: number; m: number; d: number; H: number; M: number; S: number } | null;
  if (!d) return tidy(v);
  const p = (n: number) => String(n).padStart(2, "0");
  const plain = format.replace(/"[^"]*"|\\./g, "");
  // Clock times and durations carry no date.
  if (/\[h+\]/i.test(plain) || (v < 1 && v >= 0 && !/[yd]/i.test(plain))) {
    const s = Math.round(v * 86_400);
    return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}${s % 60 ? `:${p(s % 60)}` : ""}`;
  }
  return trimMidnight(`${String(d.y).padStart(4, "0")}-${p(d.m)}-${p(d.d)}T${p(d.H)}:${p(d.M)}:${p(d.S)}`);
}

// ── Text files ─────────────────────────────────────────────────────────────

function decodeText(u8: Uint8Array): string {
  if (u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder("utf-16le").decode(u8);
  if (u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder("utf-16be").decode(u8);
  let zeros = 0;
  const n = Math.min(u8.length, 2000);
  for (let i = 1; i < n; i += 2) if (u8[i] === 0) zeros++;
  if (zeros > n / 5) return new TextDecoder("utf-16le").decode(u8);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(u8);
  } catch {
    return new TextDecoder("windows-1252").decode(u8);
  }
}

async function readText(u8: Uint8Array, fileName: string): Promise<ReadSheet> {
  let text = decodeText(u8);
  const sample = text.slice(0, 4000);
  const odd = sample.match(/[\u0000-\u0008\u000e-\u001f\ufffd]/g)?.length ?? 0;
  if (odd > sample.length / 50) {
    throw new IngestError("unsupported", "This file is not a spreadsheet we can read. Please upload an Excel (.xlsx, .xls) or CSV file.");
  }
  let delimiter = "";
  const hint = /^\ufeff?sep=(.)\r?\n/i.exec(text);
  if (hint) {
    delimiter = hint[1];
    text = text.slice(hint[0].length);
  } else if (/\.tsv$/i.test(fileName)) delimiter = "\t";
  const Papa = (await import("papaparse")).default;
  const parsed = Papa.parse<string[]>(text, {
    delimiter,
    delimitersToGuess: [",", "\t", ";", "|"],
    skipEmptyLines: false,
    preview: LIMITS.rows + 2,
  });
  const lines = parsed.data;
  while (lines.length && lines[lines.length - 1].every((c) => c.trim() === "")) lines.pop();
  if (lines.length > LIMITS.rows + 1) throw new IngestError("too_many_rows", `This file has more than ${LIMITS.rows.toLocaleString("en-IN")} rows, which is too many to read here.`);
  let width = 0;
  for (const l of lines) for (let c = l.length; c > width; c--) if (l[c - 1].trim() !== "") width = c;
  if (width > LIMITS.columns) throw new IngestError("too_many_columns", `This file has ${width} columns; the limit is ${LIMITS.columns.toLocaleString("en-IN")}.`);
  if (width * lines.length > LIMITS.cells) throw new IngestError("too_large", "This file is too large to read here.");
  const rows = lines.map((l) =>
    Array.from({ length: width }, (_, c): Cell => {
      const s = l[c] ?? "";
      const t = s.trim();
      if (t === "") return null;
      return PLAIN_NUMBER.test(t) ? Number(t) : s;
    }),
  );
  return { name: fileName.replace(/\.[^.]*$/, "") || "Data", rows };
}
