/** Reader for Stata .dta files, versions 8 to 19 (formats 113-115, 117-119). */
import type { Cell } from "../types";
import { ByteReader, cString, decoder, isoFromUtcMs, shortestFloat } from "./binary";
import { IngestError, LIMITS, type ColumnInfo, type ReadSheet } from "./meta";

type StataType = "byte" | "int" | "long" | "float" | "double" | "strL" | number;

const STATA_EPOCH = Date.UTC(1960, 0, 1);
const DAY = 86_400_000;

function stataDate(x: number, format: string): Cell {
  const f = format.replace(/^%-?/, "");
  if (/^(td|d)/.test(f)) return isoFromUtcMs(STATA_EPOCH + x * DAY);
  if (/^t[cC]/.test(f)) return isoFromUtcMs(STATA_EPOCH + x);
  if (/^tm/.test(f)) return isoFromUtcMs(Date.UTC(1960, x, 1));
  if (/^tq/.test(f)) return isoFromUtcMs(Date.UTC(1960, x * 3, 1));
  if (/^tw/.test(f)) return isoFromUtcMs(Date.UTC(1960 + Math.floor(x / 52), 0, 1 + 7 * (((x % 52) + 52) % 52)));
  return x;
}

export function readDta(buffer: ArrayBuffer): ReadSheet {
  const bytes = new Uint8Array(buffer);
  const modern = new TextDecoder("latin1").decode(bytes.subarray(0, 11)) === "<stata_dta>";
  const r = new ByteReader(buffer);
  let version: number;
  let k: number;
  let n: number;
  if (modern) {
    const head = new TextDecoder("latin1").decode(bytes.subarray(0, 200));
    version = Number(/<release>(\d+)/.exec(head)?.[1]);
    r.littleEndian = !head.includes("<byteorder>MSF");
    r.pos = head.indexOf("<K>") + 3;
    k = version >= 119 ? r.u32() : r.u16();
    r.skip("</K><N>".length);
    n = version >= 118 ? r.u64() : r.u32();
  } else {
    version = r.u8();
    r.littleEndian = r.u8() !== 1;
    r.skip(2);
    k = r.u16();
    n = r.i32();
    r.skip(81 + 18);
  }
  if (![113, 114, 115, 117, 118, 119].includes(version)) {
    throw new IngestError("unsupported", "This Stata file is from a version that cannot be read here. In Stata, export it to Excel and upload that.");
  }
  if (k > LIMITS.columns) throw new IngestError("too_many_columns", `This file has ${k} variables; the limit is ${LIMITS.columns}.`);
  if (n > LIMITS.rows) throw new IngestError("too_many_rows", `This file has ${n.toLocaleString("en-IN")} rows; the limit is ${LIMITS.rows.toLocaleString("en-IN")}.`);

  const dec = decoder(version >= 118 ? "utf-8" : "windows-1252");
  const nameLen = version >= 118 ? 129 : 33;
  const formatLen = version >= 118 ? 57 : version >= 114 ? 49 : 12;
  const labelLen = version >= 118 ? 321 : 81;
  const strings = (len: number) => Array.from({ length: k }, () => cString(r.raw(len), dec));

  let types: StataType[];
  let names: string[];
  let formats: string[];
  let labelNames: string[];
  let labels: string[];
  let dataAt: number;
  let labelsAt = -1;
  const strls = new Map<string, string>();
  if (modern) {
    r.pos = new TextDecoder("latin1").decode(bytes.subarray(0, 1000)).indexOf("<map>") + 5;
    const map = Array.from({ length: 14 }, () => r.u64());
    const section = (i: number, tag: string) => r.seek(map[i] + tag.length + 2);
    section(2, "variable_types");
    types = Array.from({ length: k }, (): StataType => {
      const t = r.u16();
      return t === 32768 ? "strL" : t === 65526 ? "double" : t === 65527 ? "float" : t === 65528 ? "long" : t === 65529 ? "int" : t === 65530 ? "byte" : t;
    });
    section(3, "varnames");
    names = strings(nameLen);
    section(5, "formats");
    formats = strings(formatLen);
    section(6, "value_label_names");
    labelNames = strings(nameLen);
    section(7, "variable_labels");
    labels = strings(labelLen);
    dataAt = map[9] + "<data>".length;
    section(10, "strls");
    while (r.pos + 3 < bytes.length && bytes[r.pos] === 0x47 /* "GSO" */) {
      r.skip(3);
      const v = r.u32();
      const o = version >= 118 ? r.u64() : r.u32();
      r.skip(1);
      strls.set(`${v}:${o}`, cString(r.raw(r.u32()), dec));
    }
    labelsAt = map[11] + "<value_labels>".length;
  } else {
    types = Array.from({ length: k }, (): StataType => {
      const t = r.u8();
      return t === 251 ? "byte" : t === 252 ? "int" : t === 253 ? "long" : t === 254 ? "float" : t === 255 ? "double" : t;
    });
    names = strings(33);
    r.skip(2 * (k + 1));
    formats = strings(formatLen);
    labelNames = strings(33);
    labels = strings(81);
    for (;;) {
      const t = r.u8();
      const len = r.i32();
      if (t === 0 && len === 0) break;
      r.skip(len);
    }
    dataAt = r.pos;
  }

  r.seek(dataAt);
  const cell = (t: StataType, format: string): Cell => {
    let x: number;
    switch (t) {
      case "byte": x = r.i8(); if (x > 100) return null; break;
      case "int": x = r.i16(); if (x > 32740) return null; break;
      case "long": x = r.i32(); if (x > 2147483620) return null; break;
      case "float": x = r.f32(); if (x > 1.7014e38 || Number.isNaN(x)) return null; x = shortestFloat(x); break;
      case "double": x = r.f64(); if (x > 8.9884e307 || Number.isNaN(x)) return null; break;
      case "strL": {
        const v = version >= 118 ? r.u16() : r.u32();
        let o: number;
        if (version >= 118) {
          const b = r.raw(6);
          o = 0;
          for (let i = 0; i < 6; i++) o = o * 256 + b[r.littleEndian ? 5 - i : i];
        } else o = r.u32();
        return strls.get(`${v}:${o}`) || null;
      }
      default: return cString(r.raw(t), dec).trimEnd() || null;
    }
    return stataDate(x, format);
  };
  const rows: Cell[][] = [names];
  for (let i = 0; i < n; i++) rows.push(types.map((t, c) => cell(t, formats[c])));

  // Value labels follow the data.
  const tables = new Map<string, { value: number; label: string }[]>();
  if (labelsAt >= 0) r.seek(labelsAt);
  while (r.pos + 40 < bytes.length) {
    if (modern) {
      if (new TextDecoder("latin1").decode(bytes.subarray(r.pos, r.pos + 5)) !== "<lbl>") break;
      r.skip(5);
    }
    const size = r.i32();
    const name = cString(r.raw(nameLen), dec);
    r.skip(3);
    const start = r.pos;
    const count = r.i32();
    const textLen = r.i32();
    if (count < 0 || count > 100_000 || textLen < 0 || 8 + 8 * count + textLen > size) break;
    const offsets = Array.from({ length: count }, () => r.i32());
    const values = Array.from({ length: count }, () => r.i32());
    const text = r.raw(textLen);
    tables.set(name, values.map((value, i) => ({ value, label: cString(text.subarray(offsets[i]), dec).trim() })));
    r.pos = start + size + (modern ? "</lbl>".length : 0);
  }
  const columnInfo = names.map((_, c): ColumnInfo | null => {
    const info: ColumnInfo = {};
    if (labels[c].trim()) info.label = labels[c].trim();
    // Codes above 2147483620 stand for Stata's own missing values.
    const values = tables.get(labelNames[c])?.filter((v) => v.value <= 2147483620);
    if (values?.length) info.values = values;
    return Object.keys(info).length ? info : null;
  });
  return { name: "Stata data", rows, meta: { columnInfo } };
}
