/**
 * What only the rows show about a plan that can run but may mislead. Each is a
 * remark for the resident: the plan itself is never changed here. Needs the
 * rows, so it runs in the browser.
 */
import { applyFilters, isBlank, prepare } from "../run/prepare";
import type { AnalysisPlan, AnalysisSpec, Cell, Column, Dataset, Row } from "../types";
import { rank } from "../stats/support";
import { isCategorical } from "./context";

export interface Caution {
  /** Id of the analysis, and its title. */
  analysis: string;
  title: string;
  /** "twins": the results say the same themselves, once the model has run. */
  about: "outcome" | "twins" | "small_group";
  message: string;
}

type Regression = Extract<AnalysisSpec, { type: "regression" }>;

/** Fewer patients than this in one of two groups cannot be compared with the other. */
const SMALL_GROUP = 5;

export function planCautions(plan: AnalysisPlan, dataset: Dataset): Caution[] {
  const whole = prepare(dataset, plan).dataset;
  return plan.analyses.flatMap((spec) => {
    let data: Dataset;
    try {
      data = applyFilters(whole, spec.filter);
    } catch {
      // The check of the plan says what is wrong with the filter.
      return [];
    }
    const say = (about: Caution["about"], messages: string[]): Caution[] => messages.map((message) => ({ analysis: spec.id, title: spec.title, about, message }));
    if (spec.type === "compare_groups") return say("small_group", smallGroup(data, spec.group));
    if (spec.type === "survival" && spec.group !== undefined) return say("small_group", smallGroup(data, spec.group));
    if (spec.type !== "regression") return [];
    return [...say("outcome", holdsOutcome(data, spec)), ...say("twins", twins(data, spec))];
  });
}

/** For the chapter: what its own results do not say, each remark once. */
export function chapterCautions(plan: AnalysisPlan, dataset: Dataset): string[] {
  const titles = new Map<string, string[]>();
  for (const c of planCautions(plan, dataset)) if (c.about !== "twins") titles.set(c.message, [...(titles.get(c.message) ?? []), c.title]);
  return [...titles].map(([message, [first, ...more]]) => `${first}${more.length > 0 ? ` (and ${more.length} more)` : ""}: ${message}`);
}

const columnOf = (data: Dataset, id: string): Column | undefined => data.columns.find((c) => c.id === id);
const valueOf = (row: Row, id: string): string | number | null => { const v: Cell = row[id] ?? null; return isBlank(v) ? null : v; };
const nameOf = (column: Column, value: string | number): string => column.levels?.find((l) => String(l.value) === String(value))?.label ?? String(value);

function counts(values: readonly (string | number)[]): Map<string | number, number> {
  const out = new Map<string | number, number>();
  for (const v of values) out.set(v, (out.get(v) ?? 0) + 1);
  return out;
}

// ── Two groups, one of them tiny ───────────────────────────────────────────
function smallGroup(data: Dataset, id: string): string[] {
  const column = columnOf(data, id);
  if (!column) return [];
  const [large, small, more] = [...counts(data.rows.flatMap((r) => valueOf(r, id) ?? []))].sort((a, b) => b[1] - a[1]);
  if (!small || more || small[1] >= SMALL_GROUP) return [];
  return [`"${nameOf(column, small[0])}" has only ${small[1]} patient${small[1] === 1 ? "" : "s"}, against ${large[1]} in "${nameOf(column, large[0])}". That is too few to compare: describe them, and do not rest a conclusion on the P values.`];
}

// ── A predictor that holds the outcome ─────────────────────────────────────
const DEATH = /\b(died|dead|death|deaths|deceased|expired|mortality)\b/i;
const MOST_STEPS = 12;

function holdsOutcome(data: Dataset, spec: Regression): string[] {
  const outcome = columnOf(data, spec.outcome);
  if (!outcome || spec.family === "linear" || outcome.levels?.length !== 2) return [];
  const event = outcome.levels[1].value;
  const deaths = DEATH.test(`${outcome.label} ${outcome.id.replaceAll("_", " ")} ${outcome.levels[1].label}`);
  return spec.predictors.flatMap((id) => {
    const column = columnOf(data, id);
    if (!column) return [];
    const rows = data.rows.flatMap((r) => { const [v, y] = [valueOf(r, id), valueOf(r, spec.outcome)]; return v === null || y === null ? [] : [{ v, event: String(y) === String(event) }]; });
    const all = counts(rows.map((r) => r.v));
    if (all.size < 2 || all.size > MOST_STEPS) return [];
    const events = rows.filter((r) => r.event).length;
    const withEvent = counts(rows.filter((r) => r.event).map((r) => r.v));
    for (const [value, n] of all) {
      if (withEvent.get(value) !== n) continue;
      const label = nameOf(column, value);
      // Either the category is called so, or it holds nearly all patients with the outcome and nobody else.
      const byName = deaths && isCategorical(column) && DEATH.test(label);
      if (!byName && (n < SMALL_GROUP || n < 0.8 * events)) continue;
      return [`"${column.label}" seems to hold the outcome "${outcome.label}": all ${n} patients with "${label}" have it, ${n} of the ${events} who do. A factor that already contains the outcome explains it by itself and hides the others. Leave it out, or use a value recorded before the outcome.`];
    }
    return [];
  });
}

// ── Two predictors that say the same ───────────────────────────────────────
const ALIKE = 0.95;
const LEAST = 20;

function twins(data: Dataset, spec: Regression): string[] {
  if (spec.multivariable === false) return [];
  const columns = [...new Set(spec.predictors)].flatMap((id) => columnOf(data, id) ?? []);
  const chosen = spec.select || spec.backward ? "If both stay in the model, their" : "Their";
  return columns.flatMap((a, i) => columns.slice(i + 1).flatMap((b) => {
    const pairs = data.rows.flatMap((r): [string | number, string | number][] => { const [x, y] = [valueOf(r, a.id), valueOf(r, b.id)]; return x === null || y === null ? [] : [[x, y]]; });
    const how = pairs.length < LEAST ? undefined : isCategorical(a) && isCategorical(b) ? sameSplit(pairs) : sameMeasure(pairs);
    return how === undefined ? [] : [`"${a.label}" and "${b.label}" say nearly the same (${how}). ${chosen} separate effects cannot be told apart: keep the one your question is about.`];
  }));
}

/** Each category of one is a category of the other, for the rare ones too. */
function sameSplit(pairs: readonly [string | number, string | number][]): string | undefined {
  const [as, bs] = [counts(pairs.map(([a]) => a)), counts(pairs.map(([, b]) => b))];
  if (as.size < 2 || as.size !== bs.size) return undefined;
  const joint = counts(pairs.map(([a, b]) => JSON.stringify([a, b])));
  const matched = [...as].map(([a, n]) => {
    const [b, both] = [...bs.keys()].map((key): [string | number, number] => [key, joint.get(JSON.stringify([a, key])) ?? 0]).sort((x, y) => y[1] - x[1])[0];
    return { b, both, least: Math.min(both / n, both / (bs.get(b) ?? n)) };
  });
  const same = matched.reduce((n, m) => n + m.both, 0);
  if (new Set(matched.map((m) => m.b)).size !== as.size || same < ALIKE * pairs.length || matched.some((m) => m.least < 0.9)) return undefined;
  return `they divide ${same} of ${pairs.length} patients in the same way`;
}

function sameMeasure(pairs: readonly [string | number, string | number][]): string | undefined {
  const numbers = pairs.flatMap(([a, b]): [number, number][] => (typeof a === "number" && typeof b === "number" ? [[a, b]] : []));
  if (numbers.length < pairs.length || new Set(numbers.map(([a]) => a)).size < 5) return undefined;
  const [as, bs] = [numbers.map(([a]) => a), numbers.map(([, b]) => b)];
  const r = correlation(as, bs);
  // One mistyped value can make two measurements look alike; their ranks do not follow it.
  return Math.abs(r) >= ALIKE && Math.abs(correlation(rank(as).ranks, rank(bs).ranks)) >= ALIKE ? `their correlation is ${r.toFixed(2)}` : undefined;
}

function correlation(a: readonly number[], b: readonly number[]): number {
  const mean = (x: readonly number[]): number => x.reduce((s, v) => s + v, 0) / x.length;
  const [ma, mb] = [mean(a), mean(b)];
  const sum = (f: (x: number, y: number) => number): number => a.reduce((s, x, i) => s + f(x - ma, b[i] - mb), 0);
  return sum((x, y) => x * y) / Math.sqrt(sum((x) => x * x) * sum((_, y) => y * y));
}
