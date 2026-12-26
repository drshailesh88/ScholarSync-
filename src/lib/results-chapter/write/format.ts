/**
 * The one place where a number becomes text. Tables, prose, figure labels and
 * filled placeholders all call `formatNumber`, so the same value can never be
 * printed two ways by accident.
 */
import type { Column, Interval } from "../types";

export type NumberStyle =
  /** Whole count. */
  | "count"
  /** Percentage already on the 0-100 scale. */
  | "percent"
  /** Proportion 0-1 printed as a percentage. */
  | "proportion"
  /** P value without the letter P. */
  | "p"
  /** Test statistic, ratio, coefficient, or any plain decimal. */
  | "decimal";

export const MINUS = "−";
const MISSING = "–";

/** `digits` is decimals; ignored for counts and P values. */
export function formatNumber(value: number | null | undefined, style: NumberStyle, digits?: number): string {
  if (value === Infinity || value === -Infinity) return value > 0 ? "∞" : `${MINUS}∞`;
  if (value === null || value === undefined || Number.isNaN(value)) return MISSING;
  switch (style) {
    case "count": return fixed(value, 0);
    case "percent": return fixed(value, digits ?? 1);
    case "proportion": return fixed(value * 100, digits ?? 1);
    case "p": return formatP(value);
    case "decimal": return decimal(value, digits ?? 2);
  }
}

function fixed(value: number, digits: number): string {
  const s = Math.abs(value).toFixed(digits);
  return value < 0 && /[1-9]/.test(s) ? MINUS + s : s;
}

/** Fixed decimals, but never a bare 0.00 for a value that is not zero. */
function decimal(value: number, digits: number): string {
  const a = Math.abs(value);
  if (a >= 1e7) return value.toExponential(2).replace("-", MINUS).replace("e+", " × 10^");
  if (a === 0 || a >= 0.5 * 10 ** -digits) return fixed(value, digits);
  // Rounding error left over from the arithmetic is zero.
  if (a < 1e-3 * 10 ** -digits) return fixed(0, digits);
  const needed = -Math.floor(Math.log10(a)) + 1;
  return fixed(value, needed).replace(/0+$/, "");
}

function formatP(p: number): string {
  if (p < 0.001) return "<0.001";
  if (p > 0.999) return ">0.999";
  const three = p.toFixed(3);
  // 0.0496 would print as 0.050 and contradict "significant": show one more digit.
  if (three === "0.050" && p !== 0.05) return p.toFixed(4) === "0.0500" ? (p < 0.05 ? "<0.05" : "0.050") : p.toFixed(4);
  return three;
}

/** "P = 0.034", "P <0.001". */
export function pText(p: number): string {
  const s = formatNumber(p, "p");
  return /^[<>]/.test(s) ? `P ${s}` : `P = ${s}`;
}

export const ALPHA = 0.05;
export const isSignificant = (p: number | undefined): boolean => p !== undefined && p < ALPHA;

/** "0.95 to 1.52". "to" and not a dash, because limits can be negative. */
export function rangeText(low: number, high: number, digits: number): string {
  return limitsText({ low, high }, "decimal", digits);
}
/** Limits in any style. A limit without end prints as ∞, also after a trip through JSON, which stores it as null. */
export function limitsText(ci: { low: number | null; high: number | null }, style: NumberStyle, digits?: number): string {
  return `${formatNumber(ci.low ?? -Infinity, style, digits)} to ${formatNumber(ci.high ?? Infinity, style, digits)}`;
}
export function ciText(ci: Interval, digits: number): string {
  return rangeText(ci.low, ci.high, digits);
}
export function ciName(ci: Interval): string {
  return `${Number((ci.level * 100).toPrecision(4))}% CI`;
}

/** Decimals for a difference and its interval: up to two more when a limit would otherwise print as a bare 0. */
export function intervalDigits(value: number, ci: Interval | undefined, digits: number): number {
  const parts = [value, ...(ci ? [ci.low, ci.high] : [])].filter((v) => Math.abs(v) > 1e-9);
  for (let d = digits; d <= digits + 2; d++) if (parts.every((v) => Math.abs(v) >= 0.5 * 10 ** -d)) return d;
  return digits;
}

/** Both limits and the value at one precision that can tell them apart. */
export function ratioDigits(...values: number[]): number {
  const smallest = Math.min(...values.filter((v) => Number.isFinite(v) && v !== 0).map(Math.abs));
  if (!Number.isFinite(smallest) || smallest >= 0.01) return 2;
  return Math.min(4, -Math.floor(Math.log10(smallest)) + 1);
}
/**
 * Decimals for a ratio with its interval. A per-unit effect such as 1.0004
 * (1.0001 to 1.0008) needs more than two or it reads 1.00 (1.00 to 1.00).
 */
export function effectDigits(value: number, ci?: Interval): number {
  const parts = (ci ? [value, ci.low, ci.high] : [value]).filter((v) => Number.isFinite(v));
  for (let d = 2; d < 5; d++) {
    const printed = parts.map((v) => v.toFixed(d));
    const away = Math.abs(value - 1) < 0.1 && ci !== undefined;
    // A limit just short of 1 must not print as 1.00: that reads as "touches no effect".
    const hidden = parts.slice(1).some((v) => v !== 1 && Math.abs(v - 1) >= 0.00005 && Number(v.toFixed(d)) === 1);
    if (hidden) continue;
    if (!away || new Set(printed).size === parts.length) return Math.max(d, ratioDigits(...parts) > 3 ? 3 : 2);
  }
  return 4;
}

/** Decimals the measurement itself was recorded with (0 to 4). */
export function dataDecimals(column: Column, values: readonly number[]): number {
  if (column.decimals !== undefined) return Math.min(4, Math.max(0, column.decimals));
  let d = 0;
  for (const v of values.slice(0, 500)) {
    const s = String(v);
    const frac = s.includes("e") ? "" : (s.split(".")[1] ?? "");
    if (frac.length > d) d = frac.length;
    if (d >= 4) return 4;
  }
  return d;
}

/**
 * Decimals for mean, SD, median and quartiles: one more than recorded, at most
 * two, unless the spread is so small that more are needed to show it.
 */
export function summaryDigits(recorded: number, spread: number): number {
  const base = Math.min(2, recorded + 1);
  if (!(spread > 0)) return base;
  const needed = spread < 1 ? Math.ceil(-Math.log10(spread)) + 1 : 0;
  return Math.min(6, Math.max(base, needed));
}

export function listText(items: readonly string[], word: "and" | "or" = "and"): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} ${word} ${items[items.length - 1]}`;
}

/** Join a value and a unit: "12 months", "34%". */
export function withUnit(textValue: string, unit: string | undefined): string {
  if (!unit) return textValue;
  return unit === "%" ? `${textValue}%` : `${textValue} ${unit}`;
}

/** Lower-case the first letter unless the word is an acronym or a name-like code. */
export function inSentence(label: string): string {
  const first = label.split(/[\s(]/)[0];
  const plain = /^[A-Z][a-z]+([-/][a-z]+)*$/.test(first) && !PROPER.has(first) && !SHORT_FORM.test(first);
  return plain ? label[0].toLowerCase() + label.slice(1) : label;
}
/** "Hb", "Plt", "Na": short forms from the laboratory keep their capital; "Age" and "Dry" are words. */
const SHORT_FORM = /^([^aeiouyAEIOUY]{2,3}|Na|Ca|Fe|Alb|Bil)$/;
const PROPER = new Set(["Apgar", "Glasgow", "Bishop", "Barthel", "Child", "Killip", "Karnofsky", "Doppler", "Ramsay", "Mallampati", "Cobb", "Harris", "Rankin", "Wagner", "Wright", "Hindu", "Muslim", "Christian", "Sikh", "Indian", "India", "Kuppuswamy", "Alvarado", "Ranson", "Balthazar", "Likert", "Kellgren", "Garden", "Neer", "Oswestry", "Constant", "Epworth", "Hamilton", "Beck", "Forrest", "Framingham"]);

/** Verb for a label: "spontaneous abortions were", "age was". */
export function wasOrWere(label: string): "was" | "were" {
  // The noun that counts comes first: "number of injections", "pain scores at rest", "stroke: 1 = yes".
  const head = label.trim().split(/[:(]|\s(?:at|of|in|for|after|before|to|with|without|from|by|on|per|under|within|during|and)\s/i)[0].trim();
  const last = head.split(/\s+/).pop() ?? "";
  // Capitals such as OS or LOS are abbreviations, not plurals.
  return /[^s]s$/i.test(head) && /[a-z]s$/.test(last) && !/(is|us|as|abetes|series|ascites|herpes|caries|rabies|scabies|measles|mumps|(bi|tri)ceps)$/i.test(head) ? "were" : "was";
}
