/** Text tidying shared by every ingest step. */
import type { Cell } from "../types";

const ROMAN_CHARS = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];

/**
 * Same words, plain characters: full-width letters, odd spaces, curly quotes,
 * single-character roman numerals and dashes become their everyday forms.
 */
export function plain(s: string): string {
  return s
    .replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[\u2160-\u216b]/g, (c) => ROMAN_CHARS[c.charCodeAt(0) - 0x2160])
    .replace(/[\u2170-\u217b]/g, (c) => ROMAN_CHARS[c.charCodeAt(0) - 0x2170])
    .replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, "")
    .replace(/[\u2018\u2019\u201a\u2032\u00b4`]/g, "'")
    .replace(/[\u201c\u201d\u201e\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[\u3001]/g, ",")
    .replace(/\u2266/g, "\u2264")
    .replace(/\u2267/g, "\u2265")
    // The Japanese long mark or wave typed between digits is a dash.
    .replace(/(?<=\d)\s*[\u30fc\u301c]\s*(?=\d)/g, "-")
    .replace(/[\s\u00a0\u2000-\u200a\u202f\u205f\u3000]+/g, " ")
    .trim();
}

/** A cell as tidy text, or "" when blank. */
export function cellText(v: Cell | undefined): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return plain(v);
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return String(v);
}

/** For comparing headings: letters and digits only. */
export function squash(s: string): string {
  return plain(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

const GREEK: Record<string, string> = { α: "alpha", β: "beta", γ: "gamma", δ: "delta", κ: "kappa", λ: "lambda", μ: "u", µ: "u", ω: "omega", Δ: "delta" };
const R_RESERVED = new Set(["if", "else", "repeat", "while", "function", "for", "next", "break", "true", "false", "null", "inf", "nan", "na", "in", "t", "f", "c", "df", "data"]);
const MAX_ID = 40;

/** A name R accepts: /^[a-z][a-z0-9_]*$/. "" when nothing in it can be written that way. */
export function slug(label: string): string {
  let s = plain(label)
    .replace(/[αβγδκλμµωΔ]/g, (c) => GREEK[c])
    .replace(/%/g, " pct ")
    .replace(/[²]/g, "2")
    .replace(/[³]/g, "3")
    .replace(/(\w)\+(?=\s|$)/g, "$1 pos ")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['"]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (s.length > MAX_ID) {
    const cut = s.slice(0, MAX_ID + 1);
    const at = cut.lastIndexOf("_");
    s = (at > MAX_ID / 2 ? cut.slice(0, at) : cut.slice(0, MAX_ID)).replace(/_+$/, "");
  }
  if (s === "") return "";
  if (/^\d/.test(s)) s = `x${s}`;
  return R_RESERVED.has(s) ? `${s}_x` : s;
}

/** Hands out ids that are never used twice. */
export class IdMaker {
  private readonly used = new Set<string>();
  make(label: string, fallback: string): string {
    const base = slug(label) || slug(fallback) || "column";
    let id = base;
    for (let n = 2; this.used.has(id); n++) id = `${base}_${n}`;
    this.used.add(id);
    return id;
  }
}

/** Excel's own name for a column: 0 → A, 27 → AB. */
export function columnLetter(index: number): string {
  let s = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

export function count<T>(items: Iterable<T>): Map<T, number> {
  const m = new Map<T, number>();
  for (const i of items) m.set(i, (m.get(i) ?? 0) + 1);
  return m;
}

export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const at = (sorted.length - 1) * q;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
}

/** "a, b and c", shortened after `max` items. */
export function list(items: string[], max = 6): string {
  if (items.length > max) return `${items.slice(0, max).join(", ")} and ${items.length - max} more`;
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Row numbers in few words: "5, 9 to 13 and 40". */
export function ranges(rows: number[]): string {
  const sorted = [...new Set(rows)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (sorted[j + 1] === sorted[j] + 1) j++;
    if (j - i >= 2) out.push(`${sorted[i]} to ${sorted[j]}`);
    else for (let k = i; k <= j; k++) out.push(String(sorted[k]));
    i = j + 1;
  }
  return list(out, Infinity);
}

/** Edits (insert, delete, replace, swap neighbours) between two words, up to `max`. */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}
