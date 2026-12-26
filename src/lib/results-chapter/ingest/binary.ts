/** Small helpers shared by the SPSS and Stata readers. */
import { IngestError } from "./meta";

export class ByteReader {
  readonly view: DataView;
  readonly bytes: Uint8Array;
  pos = 0;
  constructor(
    buffer: ArrayBuffer,
    public littleEndian = true,
  ) {
    this.view = new DataView(buffer);
    this.bytes = new Uint8Array(buffer);
  }
  private take(n: number): number {
    const at = this.pos;
    if (n < 0 || at + n > this.bytes.length) {
      throw new IngestError("damaged", "This file is cut short or damaged. Please export it again and re-upload.");
    }
    this.pos = at + n;
    return at;
  }
  u8() { return this.view.getUint8(this.take(1)); }
  u16() { return this.view.getUint16(this.take(2), this.littleEndian); }
  u32() { return this.view.getUint32(this.take(4), this.littleEndian); }
  i8() { return this.view.getInt8(this.take(1)); }
  i16() { return this.view.getInt16(this.take(2), this.littleEndian); }
  i32() { return this.view.getInt32(this.take(4), this.littleEndian); }
  f32() { return this.view.getFloat32(this.take(4), this.littleEndian); }
  f64() { return this.view.getFloat64(this.take(8), this.littleEndian); }
  /** 64-bit unsigned; exact up to 2^53, far beyond any offset we accept. */
  u64() {
    const a = this.u32();
    const b = this.u32();
    return this.littleEndian ? a + b * 2 ** 32 : a * 2 ** 32 + b;
  }
  raw(n: number): Uint8Array {
    const at = this.take(n);
    return this.bytes.subarray(at, at + n);
  }
  skip(n: number) { this.take(n); }
  seek(at: number) {
    this.pos = 0;
    this.take(at);
  }
}

export function decoder(encoding: string): TextDecoder {
  try {
    return new TextDecoder(encoding);
  } catch {
    return new TextDecoder("windows-1252");
  }
}

/** Text up to the first NUL. */
export function cString(bytes: Uint8Array, dec: TextDecoder): string {
  const end = bytes.indexOf(0);
  return dec.decode(end < 0 ? bytes : bytes.subarray(0, end));
}

export function isoFromUtcMs(ms: number): string | null {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return null;
  const iso = d.toISOString();
  if (!/^\d{4}-/.test(iso)) return null;
  return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso.slice(0, 19);
}

/** Shortest decimal that is the same 32-bit float (1.10000002384 → 1.1). */
export function shortestFloat(x: number): number {
  for (let p = 6; p <= 9; p++) {
    const y = Number(x.toPrecision(p));
    if (Math.fround(y) === x) return y;
  }
  return x;
}

/**
 * Inflate with the platform's own decompressor, stopping as soon as more than
 * `limit` bytes come out. Returns the pieces, or only their size if `keep` is false.
 */
export async function inflate(
  data: Uint8Array,
  format: "deflate" | "deflate-raw",
  limit: number,
  keep: boolean,
): Promise<{ size: number; bytes: Uint8Array }> {
  const stream = new DecompressionStream(format);
  const writer = stream.writable.getWriter();
  // The reader below reports any error; these promises only mirror it.
  writer.write(data as Uint8Array<ArrayBuffer>).catch(() => undefined);
  writer.close().catch(() => undefined);
  const reader = stream.readable.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      throw new IngestError("too_large", "This file opens up to far more data than a patient sheet should hold, so it was not read.");
    }
    if (keep) parts.push(value);
  }
  const bytes = new Uint8Array(keep ? size : 0);
  let at = 0;
  for (const p of parts) {
    bytes.set(p, at);
    at += p.length;
  }
  return { size, bytes };
}
