/**
 * From a printed number back to the test, the exact value and the line of R
 * that gives it. Every link is found by comparing values, never guessed: a
 * number with no match is left as plain text.
 */
import { expectedValues } from "@/lib/results-chapter/r/expected";
import type { AnalysisOutput, StatResult, TableCell } from "@/lib/results-chapter/types";

export interface Entry {
  output: AnalysisOutput;
  key: string;
  result: StatResult;
  /** The name the R script prints it under: "a1.hb.p". */
  id: string;
  /** "P value", "Mean, Cases". */
  name: string;
  value: number;
  /** What the result is about, for telling equal numbers apart. */
  about: string;
}

export interface Trace {
  printed: string;
  output: AnalysisOutput;
  /** The result the number belongs to. */
  result: StatResult;
  /** For a summary (mean, count), the test that compared the groups. */
  test: StatResult | null;
  entries: Entry[];
  code: { lines: string[]; marked: number } | null;
}

const EXTRA_KEY = /_(summary|posthoc|risk)$/;
/** The test for trend, printed beside the overall test of the same column. */
const TREND_KEY = /__trend$/;

interface GroupLike {
  label?: unknown;
  counts?: { label: string }[];
}
function groupLabel(result: StatResult, at: string): string {
  const { groups, overall } = result.details as { groups?: GroupLike[]; overall?: GroupLike };
  const group = at === "_all" ? overall : groups?.[Number(at) - 1];
  return typeof group?.label === "string" ? group.label : "";
}

const SUMMARY_NAMES: Record<string, string> = {
  n: "Number of patients", mean: "Mean", sd: "Standard deviation", median: "Median", q1: "25th percentile", q3: "75th percentile",
  min: "Lowest value", max: "Highest value", events: "Events", follow_up: "Median follow-up",
};
const OTHER_NAMES: Record<string, string> = {
  n: "Patients in this analysis", p: "P value", df: "Degrees of freedom", df2: "Degrees of freedom (second)", r2: "R²", adjusted_r2: "Adjusted R²",
  nagelkerke_r2: "Nagelkerke R²", model_auc: "Area under the curve of the model", hosmer_lemeshow: "Hosmer-Lemeshow statistic",
  "hosmer_lemeshow.p": "Hosmer-Lemeshow P value", "proportional_hazards.p": "Proportional hazards P value", concordance: "Concordance", cutoff: "Cut-off", accuracy: "Accuracy",
};

function nameOf(result: StatResult, part: string): string {
  const group = /^g(_all|\d+)\.(\w+?)(\d*)$/.exec(part);
  if (group) {
    const [, at, what, number] = group;
    const label = groupLabel(result, at);
    const where = label ? `, ${label}` : "";
    if (what === "count" || what === "percent") {
      const { groups, overall } = result.details as { groups?: GroupLike[]; overall?: GroupLike };
      const category = (at === "_all" ? overall : groups?.[Number(at) - 1])?.counts?.[Number(number) - 1]?.label;
      return `${what === "count" ? "Number" : "Percentage"}${category ? ` with "${category}"` : ""}${where}`;
    }
    return `${SUMMARY_NAMES[what + number] ?? what}${where}`;
  }
  const estimate = /^e(\d+)(?:\.(se|low|high|p))?$/.exec(part);
  if (estimate) {
    const found = result.estimates[Number(estimate[1]) - 1];
    const label = found?.label || "Estimate";
    const level = Math.round((found?.ci?.level ?? 0.95) * (found?.ci && found.ci.level > 1 ? 1 : 100));
    return { se: `Standard error, ${label}`, low: `Lower ${level}% limit, ${label}`, high: `Upper ${level}% limit, ${label}`, p: `P value, ${label}` }[estimate[2] ?? ""] ?? label;
  }
  if (part === "statistic") return result.statistic ? `Test statistic (${result.statistic.name})` : "Test statistic";
  const pair = /^pair(\d+)\.(statistic|p)$/.exec(part);
  if (pair) return pair[2] === "p" ? "P value for this pair" : "Test statistic for this pair";
  const term = /^term(\d+)(?:\.level(\d+))?\.(p|n|events)$/.exec(part);
  if (term) return { p: "P value for the whole predictor", n: "Patients at this level", events: "Events at this level" }[term[3] as "p" | "n" | "events"];
  return OTHER_NAMES[part] ?? part.replaceAll("_", " ");
}

const estimateAbout = (result: StatResult, part: string): string => {
  const at = /^e(\d+)/.exec(part);
  return at ? (result.estimates[Number(at[1]) - 1]?.label ?? "") : "";
};

export type LabelOfColumn = (id: string) => string;

export function traceIndex(outputs: readonly AnalysisOutput[], labelOf: LabelOfColumn): Map<AnalysisOutput, Entry[]> {
  return new Map(
    outputs.map((output) => {
      const byKey = [...output.results].sort((a, b) => b.key.length - a.key.length);
      const entries = expectedValues(output).flatMap(({ id, value }): Entry[] => {
        const rest = id.slice(output.spec.id.length + 1);
        const owner = byKey.find((r) => rest.startsWith(`${r.key}.`));
        if (!owner) return [];
        const part = rest.slice(owner.key.length + 1);
        const about = `${labelOf(owner.key.replace(TREND_KEY, "").replace(EXTRA_KEY, ""))} ${owner.result.label} ${estimateAbout(owner.result, part)}`;
        return [{ output, key: owner.key, result: owner.result, id, name: nameOf(owner.result, part), value, about: about.toLowerCase() }];
      });
      return [output, entries];
    }),
  );
}

const same = (a: number, b: number) => a === b || Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** How well `about` fits the words around the number. */
function fit(entry: Entry, words: string): number {
  if (!words) return 0;
  const label = entry.about;
  return words
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1)
    .reduce((score, w) => score + (label.includes(w) ? w.length : 0), 0);
}

function codeFor(output: AnalysisOutput, entry: Entry): Trace["code"] {
  const wanted = [`"${entry.id}"`, `"${output.spec.id}.${entry.key}"`, `"${output.spec.id}.${entry.key}.`];
  for (const text of wanted) {
    for (const block of output.rCode.split(/\n\s*\n/)) {
      const lines = block.split("\n");
      const marked = lines.findIndex((line) => line.includes(text));
      if (marked >= 0) return { lines, marked };
    }
  }
  return null;
}

function toTrace(printed: string, entries: Entry[]): Trace {
  const { output, key, result } = entries[0];
  const base = key.replace(EXTRA_KEY, "");
  const test = base === key ? null : (output.results.find((r) => r.key === base)?.result ?? null);
  return { printed, output, result, test, entries, code: codeFor(output, entries[0]) };
}

/** `context`: the row's own label and the heading above it. */
export function traceCell(cell: TableCell, context: string, entries: readonly Entry[]): Trace | null {
  const values = (cell.values ?? []).filter(Number.isFinite);
  if (values.length === 0) return null;
  // Tables print sensitivity as 76.3; the script reports it as 0.763.
  const matching = (v: number) => {
    const direct = entries.filter((e) => same(e.value, v));
    return direct.length > 0 ? direct : entries.filter((e) => same(e.value * 100, v));
  };
  const hits = values.map(matching);
  // All numbers of one cell come from the same result: take the result that explains most of them.
  const scores = new Map<string, number>();
  for (const found of hits) for (const key of new Set(found.map((e) => e.key))) scores.set(key, (scores.get(key) ?? 0) + 1000);
  for (const [key, score] of scores) {
    const best = Math.max(...hits.flat().filter((e) => e.key === key).map((e) => fit(e, context)));
    scores.set(key, score + best);
  }
  const winner = [...scores].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (winner === undefined) return null;
  const used = new Set<string>();
  const kept: Entry[] = [];
  for (const found of hits) {
    const candidates = found.filter((e) => e.key === winner && !used.has(e.id)).sort((a, b) => fit(b, context) - fit(a, context));
    // Numbers printed together were reported together: "g2.mean" goes with "g2.sd".
    const beside = kept[0] && candidates.find((e) => stem(e.id) === stem(kept[0].id));
    const pick = beside ?? candidates[0];
    if (pick) {
      used.add(pick.id);
      kept.push(pick);
    }
  }
  return kept.length > 0 ? toTrace(cell.text, kept) : null;
}
const stem = (id: string) => id.replace(/\.[^.]*$/, "");

export interface ProseSegment {
  text: string;
  trace?: Trace;
}

const NUMBER = /\d[\d,]*(?:\.\d+)?/g;

/**
 * Splits one stretch of a paragraph into text and traced numbers. `paragraph`
 * gives the words around it. `about` is false where the text belongs to no one
 * analysis: whole numbers there match by chance too easily, so they stay plain.
 */
export function traceProse(text: string, paragraph: string, offset: number, entries: readonly Entry[], about = true): ProseSegment[] {
  const out: ProseSegment[] = [];
  let from = 0;
  let last: Entry | undefined;
  for (const match of text.matchAll(NUMBER)) {
    const token = match[0].replace(/,+$/, "");
    const at = match.index;
    if (!about && !token.includes(".")) continue;
    const trace = proseTrace(token, paragraph, offset + at, entries, last);
    if (!trace) continue;
    last = trace.entries[0];
    if (at > from) out.push({ text: text.slice(from, at) });
    out.push({ text: token, trace });
    from = at + token.length;
  }
  if (from < text.length) out.push({ text: text.slice(from) });
  return out;
}

const COUNT = /\.(n|events|count\d+)$/;
const LIMIT = /\.(low|high)$/;
const PERCENT = /\.percent\d+$/;
/** Just before a number: words that introduce a measurement, not a count of patients. */
const MEASURED = /(range|IQR|CI|median|mean|cut-off|difference|value of|change|[≥≤<>±])[^.;,()]{0,25}$/i;

function proseTrace(token: string, paragraph: string, at: number, entries: readonly Entry[], last?: Entry): Trace | null {
  const before = paragraph.slice(0, at);
  const after = paragraph.slice(at + token.length);
  if (/[\p{L}_\d.]$/u.test(before) || /^[\p{L}_]/u.test(after)) return null;
  if (/\b(tables?|figures?|chapter)\s*$/i.test(before) || /^%\s*(CI|confidence)/i.test(after)) return null;
  const number = Number(token.replace(/,/g, ""));
  const decimals = token.split(".")[1]?.length ?? 0;
  const isTrend = /\bP\s+for\s+trend\s*[=<>]\s*$/i.test(before);
  const isP = isTrend || /\bP\s*[=<>]\s*$/i.test(before);
  const isBelow = isP && /<\s*$/.test(before);
  const isPercent = after.startsWith("%");
  const start = Math.max(before.lastIndexOf(". "), before.lastIndexOf("; ")) + 1;
  const sentence = paragraph.slice(start, at + token.length + 40);
  const nearby = paragraph.slice(Math.max(start, at - 60), at + 30);
  const beside = paragraph.slice(Math.max(start, at - 28), at);
  const printsAs = (v: number) => {
    // A small whole number is printed only when it is one; a large one may have been rounded.
    if (decimals === 0 && Math.abs(v) < 100) return Math.abs(v) === number;
    return Math.abs(v).toFixed(decimals) === number.toFixed(decimals);
  };
  const isLimit = /\bCI\s*[−-]?[\d.,]*(\s+to\s+[−-]?)?$/.test(before);
  const wantsCount = decimals === 0 && !isPercent && !MEASURED.test(before);
  let candidates = entries.filter((e) => {
    const p = /(^|\.)p$/.test(e.id) || / P value|^P value/.test(e.name);
    if (isP) return p && isTrend === TREND_KEY.test(e.key) && (isBelow ? e.value < number : printsAs(e.value));
    if (p || isPercent !== PERCENT.test(e.id) || isLimit !== LIMIT.test(e.id)) return false;
    return (!wantsCount || COUNT.test(e.id)) && printsAs(e.value);
  });
  // A sensitivity printed as 76.3% is 0.763 in the script, and so are its limits.
  if (candidates.length === 0 && !isP && decimals > 0 && (isPercent || isLimit)) {
    candidates = entries.filter((e) => isLimit === LIMIT.test(e.id) && /\.e\d+(\.\w+)?$/.test(e.id) && Math.abs(e.value) <= 1 && printsAs(e.value * 100));
  }
  if (candidates.length === 0) return null;
  // Numbers printed side by side usually come from the same result.
  const together = (e: Entry) => (last && last.key === e.key ? 3 + (stem(last.id) === stem(e.id) ? 1 : 0) : 0);
  const ranked = candidates.map((entry) => ({ entry, score: fit(entry, sentence) + fit(entry, nearby) + fit(entry, beside) + together(entry) - (EXTRA_KEY.test(entry.key) && isP ? 8 : 0) })).sort((a, b) => b.score - a.score);
  // Whole numbers match too much by chance, so they also need the words to agree.
  if (decimals === 0 && ranked[0].score < 4) return null;
  return toTrace(isP ? `P ${isTrend ? "for trend " : ""}${isBelow ? "<" : "="} ${token}` : token, [ranked[0].entry]);
}

/** The value in full, without digits that only reflect binary rounding. */
export function exact(value: number): string {
  if (Number.isInteger(value)) return value.toLocaleString("en-IN");
  if (value !== 0 && Math.abs(value) < 1e-4) {
    const [digits, power] = value.toExponential(4).split("e");
    return `${digits} × 10${[...String(Number(power))].map((c) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(c)] ?? "⁻").join("")}`;
  }
  return String(Number(value.toPrecision(8)));
}
