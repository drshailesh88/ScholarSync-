/**
 * Guards for prose that a language model has polished.
 *
 * The model may refer to a number only as {{analysisId.key.path}};
 * `fillPlaceholders` swaps in the engine's value and `checkProse` rejects any
 * digit that cannot be traced to an output.
 *
 * Paths:  {{a1.age.p}}                          → 0.034
 *         {{a1.age.estimates.mean_difference}}  → 4.21
 *         {{a1.age.mean_difference.ci}}         → 1.20 to 7.22
 *         {{a1.age.statistic.value|3}}          → three decimals
 *         {{a1.age.details.x|%}}                → proportion as a percentage
 *         {{a1.tables.0.rows.2.1}}              → a table cell as printed
 *
 * {{table:id}} and {{figure:id}} are not numbers from the engine: the Word and
 * Studio exports turn them into "Table 5.1". Both functions leave them alone.
 */
import type { AnalysisOutput, CleanResult, StatResult } from "../types";
import { formatNumber, isSignificant, rangeText, type NumberStyle } from "./format";
import { whollyRefused } from "./incomplete";
import { countsPeople, wordProblems } from "./numberWords";

export interface FillResult {
  text: string;
  /** Placeholders that point at nothing; they are left in the text. */
  unresolved: string[];
}

const REFERENCE = /^\{\{\s*(table|figure)\s*:\s*([^{}\s]+)\s*\}\}$/;
const PLACEHOLDER = /\{\{\s*([^{}|]+?)\s*(?:\|\s*([^{}]*?)\s*)?\}\}/g;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (o: Record<string, unknown>, k: string): unknown => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);

export function fillPlaceholders(text: string, outputs: readonly AnalysisOutput[]): FillResult {
  const unresolved: string[] = [];
  const filled = text.replace(PLACEHOLDER, (whole: string, path: string, format: string | undefined) => {
    if (REFERENCE.test(whole)) return whole;
    const value = resolve(path, outputs);
    const printed = value === undefined ? null : print(value, path, format);
    if (printed === null) {
      unresolved.push(whole);
      return whole;
    }
    return printed;
  });
  return { text: filled, unresolved };
}

/** Longest name in `names` that starts `path` at a dot boundary. */
function longestPrefix(path: string, names: string[]): string | undefined {
  return names.filter((n) => path === n || path.startsWith(`${n}.`)).sort((a, b) => b.length - a.length)[0];
}

function resolve(path: string, outputs: readonly AnalysisOutput[]): unknown {
  const id = longestPrefix(path, outputs.map((o) => o.spec.id));
  const output = outputs.find((o) => o.spec.id === id);
  if (id === undefined || !output) return undefined;
  const rest = path.slice(id.length + 1);
  const key = longestPrefix(rest, output.results.map((r) => r.key));
  const result = output.results.find((r) => r.key === key)?.result;
  if (key !== undefined && result) return walkResult(result, rest.slice(key.length + 1).split(".").filter(Boolean));
  const parts = rest.split(".").filter(Boolean);
  if (parts[0] !== "tables") return undefined;
  return walk(output.tables, parts.slice(1));
}

function walkResult(result: StatResult, parts: string[]): unknown {
  if (result.status === "refused" || parts.length === 0) return undefined;
  const rest = parts[0] === "estimates" ? parts.slice(1) : parts;
  const estimate = result.estimates.find((e) => e.name === rest[0]);
  if (estimate) return rest.length === 1 ? estimate.value : walk(estimate, rest.slice(1));
  return walk(result, parts);
}

function walk(start: unknown, parts: string[]): unknown {
  let at: unknown = start;
  for (const part of parts) {
    if (Array.isArray(at)) at = /^\d+$/.test(part) ? (at as unknown[])[Number(part)] : undefined;
    else if (isRecord(at)) at = own(at, part);
    else return undefined;
  }
  return at;
}

function print(value: unknown, path: string, format: string | undefined): string | null {
  if (isRecord(value)) {
    const { low, high, text } = value;
    if (typeof low === "number" && typeof high === "number") return rangeText(low, high, digitsOf(format) ?? 2);
    return typeof text === "string" ? text : null;
  }
  if (typeof value === "string") return value;
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const leaf = path.split(".").pop() ?? "";
  return formatNumber(value, styleOf(format, leaf, value), digitsOf(format));
}

function digitsOf(format: string | undefined): number | undefined {
  const m = format ? /\d/.exec(format) : null;
  return m ? Number(m[0]) : undefined;
}
function styleOf(format: string | undefined, leaf: string, value: number): NumberStyle {
  if (format?.includes("%")) return "proportion";
  if (format?.trim() === "p") return "p";
  if (format?.trim() === "n") return "count";
  if (format && /\d/.test(format)) return "decimal";
  if (/^p$|^p_|_p$|pValue$|pAdjusted$/.test(leaf)) return "p";
  if (/percent/i.test(leaf)) return "percent";
  return Number.isInteger(value) && /^(n|count|events?|total|used|dropped|censored|cases|controls)$|^n[A-Z_]/.test(leaf) ? "count" : "decimal";
}

// ── Checking ───────────────────────────────────────────────────────────────
export interface ProseProblem {
  token: string;
  index: number;
  message: string;
}
export interface ProseCheck {
  ok: boolean;
  problems: ProseProblem[];
}

const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
/** Lists longer than this are curves or patient rows, not results to quote. */
const MAX_LIST = 40;
const SKIP = /^(rowIndex|droppedRows|curve|points|residuals?|fitted|leverage|ranks|baseline|values|x|y|times|scores)$/;

const SHARES = /percent|proportion|prevalence|survival|agreement|sensitivity|specificity|accuracy|^ppv$|^npv$/i;
const RATIOS = /^(ratio|(odds|risk|rate|hazard)_ratio|relative_risk|lr_positive|lr_negative)$/;
interface Allowed { numbers: Set<string>; counts: Set<string>; words: Set<string>; percents: number[]; ratios: number[]; said: string }

/** Every way each output number may legitimately be printed. */
function allowedNumbers(outputs: readonly AnalysisOutput[], clean?: Pick<CleanResult, "changes">): Allowed {
  const numbers = new Set<string>();
  /** Numbers that are whole in the results, not whole after rounding. */
  const counts = new Set<string>();
  const words = new Set<string>();
  const percents: number[] = [];
  const ratios: number[] = [];
  const texts: string[] = [];
  const addText = (s: string): void => {
    texts.push(s);
    for (const w of s.match(/[\p{L}\p{N}_-]*\d[\p{L}\p{N}_-]*/gu) ?? []) if (/\p{L}/u.test(w)) words.add(w.toLowerCase());
    for (const m of s.match(NUMBER) ?? []) {
      const n = m.replace(/,/g, "").replace(/\.$/, "");
      numbers.add(n);
      if (!n.includes(".")) counts.add(n);
    }
  };
  const addNumber = (v: number, leaf: string): void => {
    if (!Number.isFinite(v)) return;
    const a = Math.abs(v);
    if (SHARES.test(leaf)) percents.push(/percent/i.test(leaf) ? a : 100 * a);
    if (RATIOS.test(leaf)) ratios.push(a);
    if (Number.isInteger(v)) { numbers.add(String(a)); counts.add(String(a)); }
    if (/^p$|_p$|^p_|pValue$|pAdjusted$/.test(leaf)) { addText(formatNumber(v, "p")); return; }
    // The writer uses up to five decimals when a limit lies close to zero.
    for (const d of [1, 2, 3, 4, 5]) numbers.add(a.toFixed(d));
    if (a >= 10) numbers.add(a.toFixed(0));
    if (a <= 1 && a > 0) for (const d of [0, 1]) numbers.add((a * 100).toFixed(d));
  };
  const visit = (v: unknown, leaf: string): void => {
    if (typeof v === "number") addNumber(v, leaf);
    else if (typeof v === "string") addText(v);
    else if (Array.isArray(v)) { if (v.length <= MAX_LIST) v.forEach((x) => visit(x, leaf)); }
    else if (isRecord(v)) {
      const name = typeof v.name === "string" ? v.name : "";
      for (const [k, x] of Object.entries(v)) if (!SKIP.test(k)) visit(x, k === "value" && name ? name : k);
    }
  };
  for (const o of outputs) {
    [o.spec.title, o.spec.objective ?? "", o.spec.rationale ?? ""].forEach(addText);
    if (o.spec.type === "regression" && o.spec.select) addText(String(o.spec.select.below));
    if (o.spec.type === "regression" && o.spec.backward?.by === "p") addText(String(o.spec.backward.removeAbove));
    for (const { result } of o.results) {
      if (result.status === "ok") visit(result, "");
      else { addText(result.refusal ?? ""); visit(result.details.sample, ""); visit(result.details.needed, ""); }
    }
    for (const t of o.tables) {
      [t.title, ...t.footnotes].forEach(addText);
      for (const row of [...t.header, ...t.rows]) for (const cell of row) addText(cell.text);
    }
    for (const f of o.figures) [f.title, f.legend].forEach(addText);
  }
  const missing = outputs.filter(whollyRefused).length;
  // The first line then says how many of the planned analyses are missing.
  if (missing) [missing, outputs.length].forEach((v) => { numbers.add(String(v)); counts.add(String(v)); });
  if (clean) {
    // The chapter says how many records there were, how many were removed and how many changes need a look.
    const removed = new Set(clean.changes.filter((c) => c.rule === "user_row_removed").map((c) => c.row)).size;
    const review = clean.changes.filter((c) => c.needsReview).length;
    const totals = outputs.flatMap((o) => o.results.slice(0, 1).map((r) => (r.result.details.sample as { records: number } | undefined)?.records ?? 0));
    if (removed) [removed, ...totals.map((t) => t + removed)].forEach((v) => { numbers.add(String(v)); counts.add(String(v)); });
    if (review) numbers.add(String(review));
  }
  return { numbers, counts, words, percents, ratios, said: texts.join(" | ").toLowerCase() };
}

/** The raised digit in χ², R², kg/m² or 10⁹/L is part of a name or a unit, not a number to check. */
function raisedInName(text: string, index: number, said: string): boolean {
  if (!/[²³¹⁰⁴-⁹]/.test(text[index])) return false;
  const before = /[^\s()[\],;]*$/.exec(text.slice(0, index))?.[0] ?? "";
  if (text[index] === "²" && /[χRrη]$/.test(before)) return true;
  if (/^[²³]$/.test(text[index]) && /(?:^|[/·\d])[cdkm]?m$/.test(before)) return true;
  const after = /^[^\s()[\],;]*/.exec(text.slice(index))?.[0].replace(/[.:!?]+$/, "") ?? "";
  // Any other unit must stand in the results exactly as written, and "12²" is never a unit.
  return /\p{L}/u.test(before + after) && ` ${said.replace(/[()[\],;|]/g, " ")} `.includes(` ${(before + after).toLowerCase()} `);
}

/**
 * Rejects any digit, or result written in words, that is not traceable to an
 * output, leftover placeholders, and sentences whose claim contradicts the
 * P value they quote. `clean` also allows the counts of removed records.
 */
export function checkProse(text: string, outputs: readonly AnalysisOutput[], clean?: Pick<CleanResult, "changes">): ProseCheck {
  const { numbers, counts, words, percents, ratios, said } = allowedNumbers(outputs, clean);
  const problems: ProseProblem[] = [];
  const add = (token: string, index: number, message: string) => problems.push({ token, index, message });
  const tables = outputs.reduce((s, o) => s + o.tables.length, 0);
  const figures = outputs.reduce((s, o) => s + o.figures.length, 0);

  const known = {
    table: new Set(outputs.flatMap((o) => o.tables.map((t) => t.id))),
    figure: new Set(outputs.flatMap((o) => o.figures.map((f) => f.id))),
  };
  for (const m of text.matchAll(/\{\{[^}]*\}\}?/g)) {
    const to = REFERENCE.exec(m[0]);
    if (!to) add(m[0], m.index, "This placeholder was not filled in.");
    else if (!known[to[1] === "table" ? "table" : "figure"].has(to[2])) add(m[0], m.index, `There is no ${to[1]} "${to[2]}" in the results.`);
  }
  const plain = text.replace(/\{\{[^}]*\}\}?/g, (s) => " ".repeat(s.length));

  for (const m of plain.matchAll(/[^\p{ASCII}]/gu))
    if (/\p{N}/u.test(m[0]) && !raisedInName(plain, m.index, said)) add(m[0], m.index, "Write numbers with ordinary digits so they can be checked.");

  for (const m of plain.matchAll(NUMBER)) {
    const token = m[0].replace(/,$/, "");
    const at = m.index;
    const before = plain.slice(0, at);
    const after = plain.slice(at + token.length);
    const stem = /[\p{L}_][\p{L}\p{N}_-]*$/u.exec(before)?.[0] ?? "";
    const tail = /^[\p{L}_][\p{L}\p{N}_-]*/u.exec(after)?.[0] ?? "";
    if (stem || (tail && !/^(st|nd|rd|th)$/.test(tail))) {
      // Part of a name such as HbA1c or CD4: the whole word must be known.
      const word = `${stem}${token}${tail}`.toLowerCase();
      if (words.has(word) || words.has(word.replace(/-/g, " ")) || said.includes(word)) continue;
      if (!stem.endsWith("-") && !tail.startsWith("-")) { add(token, at, `"${stem}${token}${tail}" does not appear in the results.`); continue; }
    }
    const ref = /\b(tables?|figures?)\s+(?:\d+\s*(?:,|and|to|-)\s*)*$/i.exec(before);
    if (ref) {
      const max = ref[1].toLowerCase().startsWith("table") ? tables : figures;
      if (!token.includes(".") && Number(token) >= 1 && Number(token) <= max) continue;
      add(token, at, `There is no ${ref[1]} ${token}.`);
      continue;
    }
    if (token === "95" && /^%\s*(CI|confidence|limits)/i.test(after)) continue;
    if (/^0\.0?(5|1|01|001)$/.test(token) && /\bP\s*(?:value\s*)?(?:[<>≤≥]|(?:was |of )?(?:less|more|greater|below|under|above) than)\s*$/i.test(before)) continue;
    const value = token.replace(/,/g, "");
    if (!(countsPeople(after) ? counts : numbers).has(value)) add(token, at, `${token} is not a number the analysis produced.`);
  }

  for (const p of wordProblems(plain, { has: (v, counted) => (counted ? counts : numbers).has(String(v)), percents, ratios, known: (phrase) => said.includes(phrase.toLowerCase()) })) add(p.token, p.index, p.message);

  for (const m of plain.matchAll(/[^.!?]*(?:\.\d[^.!?]*)*[.!?]?/g)) {
    const s = m[0];
    if (/\bno (?:difference|association|correlation|relationship|effect)\b/i.test(s))
      add("no difference", m.index, 'Say "no significant difference was found": absence of evidence is not evidence of absence.');
    // An overall test and a test for trend share a sentence, and each claim is held against its own P value.
    const pair = /\bP\s*[=<]\s*0?\.\d+/i.exec(s);
    const trend = [...s.matchAll(/\bP for trend\s*[=<>]\s*0?\.\d+/gi)];
    const parts = trend.length === 1 && pair && pair.index < trend[0].index ? [s.slice(0, pair.index + pair[0].length), s.slice(pair.index + pair[0].length)] : [s];
    for (const part of parts) {
      const ps = [...part.matchAll(/\bP(?: for trend)?\s*([=<])\s*(0?\.\d+)/gi)];
      if (ps.length !== 1) continue;
      const p = Number(ps[0][2]) - (ps[0][1] === "<" ? 1e-9 : 0);
      // "Outcome without treatment differed significantly" is a positive claim, so the word must be near.
      const negative = /\b(?:(?:not|none|neither|nor|no)\s+(?:\S+\s+){0,6}|without\s+(?:\S+\s+)?)(?:\w+ly\s+)?significan/i.test(part) || /\b(?:non-?significant|insignificant)/i.test(part);
      const positive = !negative && /\bsignifican/i.test(part);
      if (positive && !isSignificant(p)) add(ps[0][0], m.index, "The sentence says significant, but its P value is 0.05 or more.");
      if (negative && isSignificant(p)) add(ps[0][0], m.index, "The sentence says not significant, but its P value is below 0.05.");
    }
  }
  return { ok: problems.length === 0, problems: problems.sort((a, b) => a.index - b.index) };
}
