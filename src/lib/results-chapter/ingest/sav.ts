/** Reader for SPSS .sav and .zsav files. Layout: the PSPP system-file notes. */
import type { Cell } from "../types";
import { ByteReader, decoder, inflate, isoFromUtcMs } from "./binary";
import { IngestError, LIMITS, type ColumnInfo, type ReadSheet } from "./meta";

interface Variable {
  name: string;
  /** 0 for numbers, else bytes of text. */
  width: number;
  /** First 8-byte slot of the case record. */
  slot: number;
  slots: number;
  /** Where the pieces of a very long text lie: first byte and length. */
  pieces?: [number, number][];
  format: number;
  label?: string;
  missingValues: (string | number)[];
  missingRange?: [number, number];
  values: { value: string | number; label: string }[];
}

const DATE_FORMATS = new Set([20, 22, 23, 24, 28, 29, 30, 38, 39, 41]);
const TIME_FORMATS = new Set([21, 25, 40]);
/** 14 Oct 1582, where SPSS starts counting seconds. */
const SPSS_EPOCH = Date.UTC(1582, 9, 14);
const pad = (n: number) => String(n).padStart(2, "0");

export async function readSav(buffer: ArrayBuffer): Promise<ReadSheet> {
  const r = new ByteReader(buffer);
  r.skip(64);
  if (![2, 3].includes(r.i32())) {
    r.littleEndian = false;
    r.pos = 64;
    if (![2, 3].includes(r.i32())) throw new IngestError("damaged", "This SPSS file could not be read. Please save it again from SPSS, or export it to Excel.");
  }
  r.skip(4);
  const compression = r.i32();
  r.skip(8);
  const bias = r.f64();
  r.skip(84);

  // Pass 1: walk the dictionary. Text is decoded after the encoding is known.
  interface RawVariable { type: number; label?: Uint8Array; missingCount: number; missing: Uint8Array[]; format: number; name: Uint8Array }
  const slots: RawVariable[] = [];
  const labelSets: { pairs: { raw: Uint8Array; label: Uint8Array }[]; targets: number[] }[] = [];
  let pending: { raw: Uint8Array; label: Uint8Array }[] = [];
  let encoding = "";
  let codepage = 0;
  let longNames: Uint8Array | null = null;
  let longStrings: Uint8Array | null = null;
  const textLabels: Uint8Array[] = [];
  for (;;) {
    const type = r.i32();
    if (type === 999) {
      r.skip(4);
      break;
    }
    if (type === 2) {
      const v: RawVariable = { type: r.i32(), missingCount: 0, missing: [], format: 0, name: new Uint8Array() };
      const hasLabel = r.i32();
      v.missingCount = r.i32();
      v.format = (r.i32() >> 16) & 0xff;
      r.skip(4);
      v.name = r.raw(8);
      if (hasLabel) {
        const n = r.i32();
        v.label = r.raw(n);
        r.skip((4 - (n % 4)) % 4);
      }
      for (let i = 0; i < Math.abs(v.missingCount); i++) v.missing.push(r.raw(8));
      slots.push(v);
      if (slots.length > 1_000_000) throw new IngestError("damaged", "This SPSS file is damaged.");
    } else if (type === 3) {
      pending = [];
      const n = r.i32();
      for (let i = 0; i < n; i++) {
        const raw = r.raw(8);
        const len = r.u8();
        const label = r.raw(len);
        r.skip((8 - ((len + 1) % 8)) % 8);
        pending.push({ raw, label });
      }
    } else if (type === 4) {
      const n = r.i32();
      const targets: number[] = [];
      for (let i = 0; i < n; i++) targets.push(r.i32() - 1);
      labelSets.push({ pairs: pending, targets });
    } else if (type === 6) {
      r.skip(r.i32() * 80);
    } else if (type === 7) {
      const subtype = r.i32();
      const size = r.i32();
      const count = r.i32();
      const at = r.pos;
      if (subtype === 3 && count >= 8) {
        r.skip(28);
        codepage = r.i32();
        r.pos = at;
      }
      const data = r.raw(size * count);
      if (subtype === 13) longNames = data;
      else if (subtype === 14) longStrings = data;
      else if (subtype === 21) textLabels.push(data);
      else if (subtype === 20) encoding = new TextDecoder("latin1").decode(data).trim();
    } else {
      throw new IngestError("damaged", "This SPSS file could not be read. Please save it again from SPSS, or export it to Excel.");
    }
  }
  const dec = decoder(encoding || (codepage === 65001 ? "utf-8" : codepage >= 1250 && codepage <= 1258 ? `windows-${codepage}` : "windows-1252"));
  const text = (b: Uint8Array) => dec.decode(b).replace(/[\0 ]+$/, "");
  const number = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, 8).getFloat64(0, r.littleEndian);

  const vars: Variable[] = [];
  const bySlot = new Map<number, Variable>();
  slots.forEach((s, i) => {
    if (s.type === -1) return;
    const width = Math.max(0, s.type);
    const read = (b: Uint8Array) => (width === 0 ? number(b) : text(b));
    const v: Variable = {
      name: text(s.name),
      width,
      slot: i,
      slots: width === 0 ? 1 : Math.ceil(width / 8),
      format: s.format,
      label: s.label ? text(s.label) : undefined,
      missingValues: [],
      values: [],
    };
    if (s.missingCount < 0) {
      v.missingRange = [number(s.missing[0]), number(s.missing[1])];
      if (s.missing[2]) v.missingValues.push(read(s.missing[2]));
    } else v.missingValues = s.missing.map(read);
    vars.push(v);
    bySlot.set(i, v);
  });
  for (const set of labelSets) {
    for (const t of set.targets) {
      const v = bySlot.get(t);
      if (v) v.values = set.pairs.map((p) => ({ value: v.width === 0 ? number(p.raw) : text(p.raw), label: text(p.label) }));
    }
  }
  const pairsOf = (b: Uint8Array | null) =>
    new Map((b ? dec.decode(b) : "").split("\t").map((p) => p.replace(/\0+$/, "").split("=") as [string, string]).filter((p) => p.length === 2));
  // Text longer than 255 bytes is stored as several variables in a row.
  for (const [name, w] of pairsOf(longStrings)) {
    const i = vars.findIndex((v) => v.name === name);
    const total = Number(w);
    if (i < 0 || !(total > 255)) continue;
    const parts = vars.splice(i + 1, Math.ceil(total / 252) - 1);
    // Every piece fills 256 bytes but only 255 of them hold text.
    vars[i].pieces = [vars[i], ...parts].map((p) => [p.slot * 8, Math.min(255, p.width)]);
  }
  const long = pairsOf(longNames);
  const shortNames = new Map(vars.map((v) => [v.name, v]));
  for (const v of vars) v.name = long.get(v.name) ?? v.name;
  // Labels for text codes longer than 8 bytes have a record of their own.
  for (const data of textLabels) {
    const t = new ByteReader(data.slice().buffer, r.littleEndian);
    const next = () => text(t.raw(t.i32()));
    while (t.pos + 4 < t.bytes.length) {
      const name = next();
      t.skip(4);
      const n = t.i32();
      const values = Array.from({ length: Math.min(Math.max(0, n), 10_000) }, () => ({ value: next(), label: next() }));
      const v = vars.find((x) => x.name === name) ?? shortNames.get(name);
      if (v) v.values = values;
    }
  }
  if (vars.length > LIMITS.columns) throw new IngestError("too_many_columns", `This file has ${vars.length} variables; the limit is ${LIMITS.columns}.`);

  // Pass 2: the cases.
  let source = r;
  if (compression === 2) source = await unzipBlocks(r);
  const caseSlots = slots.length;
  const rows: Cell[][] = [vars.map((v) => v.name)];
  const record = new Uint8Array(caseSlots * 8);
  const recordView = new DataView(record.buffer);
  const missingSlot = new Uint8Array(caseSlots);
  const commands: number[] = [];
  const readCase = (): boolean => {
    for (let s = 0; s < caseSlots; s++) {
      missingSlot[s] = 0;
      if (compression === 0) {
        if (source.pos + 8 > source.bytes.length) return false;
        record.set(source.raw(8), s * 8);
        continue;
      }
      let code: number;
      do {
        if (commands.length === 0) {
          if (source.pos + 8 > source.bytes.length) return false;
          commands.push(...source.raw(8));
        }
        code = commands.shift() as number;
      } while (code === 0);
      if (code === 252) return false;
      if (code === 253) {
        if (source.pos + 8 > source.bytes.length) return false;
        record.set(source.raw(8), s * 8);
      } else if (code === 254) record.fill(32, s * 8, s * 8 + 8);
      else if (code === 255) missingSlot[s] = 1;
      else recordView.setFloat64(s * 8, code - bias, r.littleEndian);
    }
    return true;
  };
  while (caseSlots > 0 && readCase()) {
    if (rows.length > LIMITS.rows) throw new IngestError("too_many_rows", `This file has more than ${LIMITS.rows.toLocaleString("en-IN")} rows, which is too many to read here.`);
    rows.push(
      vars.map((v): Cell => {
        if (v.pieces) {
          const all = new Uint8Array(v.pieces.reduce((n, [, size]) => n + size, 0));
          v.pieces.reduce((to, [from, size]) => (all.set(record.subarray(from, from + size), to), to + size), 0);
          return text(all) || null;
        }
        if (v.width > 0) return text(record.subarray(v.slot * 8, (v.slot + v.slots) * 8)) || null;
        if (missingSlot[v.slot]) return null;
        const x = recordView.getFloat64(v.slot * 8, r.littleEndian);
        if (!Number.isFinite(x) || Math.abs(x) >= 1.7e308) return null;
        if (DATE_FORMATS.has(v.format)) return isoFromUtcMs(SPSS_EPOCH + Math.round(x) * 1000);
        if (TIME_FORMATS.has(v.format)) {
          const s = Math.round(x);
          return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}${s % 60 ? `:${pad(s % 60)}` : ""}`;
        }
        return x;
      }),
    );
  }

  const columnInfo = vars.map((v, c): ColumnInfo | null => {
    const missing = [...v.missingValues];
    if (v.missingRange) {
      const [lo, hi] = v.missingRange;
      const seen = new Set<number>();
      for (let i = 1; i < rows.length; i++) {
        const x = rows[i][c];
        if (typeof x === "number" && x >= lo && x <= hi) seen.add(x);
      }
      missing.push(...seen);
    }
    const info: ColumnInfo = {};
    if (v.label?.trim()) info.label = v.label.trim();
    if (v.values.length) info.values = v.values;
    if (missing.length) info.missing = missing;
    return Object.keys(info).length ? info : null;
  });
  return { name: "SPSS data", rows, meta: { columnInfo } };
}

async function unzipBlocks(r: ByteReader): Promise<ByteReader> {
  r.u64();
  const trailer = r.u64();
  r.seek(trailer);
  r.skip(20);
  const n = r.i32();
  const blocks: { at: number; size: number }[] = [];
  for (let i = 0; i < n; i++) {
    r.u64();
    const at = r.u64();
    r.skip(4);
    blocks.push({ at, size: r.i32() });
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  for (const b of blocks) {
    r.seek(b.at);
    const { bytes } = await inflate(r.raw(b.size), "deflate", LIMITS.unzippedBytes - total, true);
    total += bytes.length;
    parts.push(bytes);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return new ByteReader(all.buffer, r.littleEndian);
}

