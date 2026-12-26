/**
 * A category or score that stands ready in the sheet is the one the study
 * used. When the plan works it out again and gets something else for some
 * patients, the sheet's own column is used and the resident is asked. Needs
 * the rows, so it runs in the browser.
 */
import { prepare } from "../run/prepare";
import { columnsUsed } from "../run/expression";
import type { AnalysisPlan, AnalysisSpec, Cell, Column, Dataset, Derivation } from "../types";
import { isCategorical, toContext } from "./context";
import { formulas, possibleValues } from "./possible";
import { NOT_SURE, usedDerivations, type GivenAnswer, type PlanQuestion } from "./questions";

export const READY = "ready_";
const IN_SHEET = "As they are in the sheet";
const AFRESH = "Worked out afresh";

export interface Repeat {
  derivation: Derivation;
  column: Column;
  /** Patients for whom the two differ, those blank in only one of them included. */
  differ: number;
  /** Of those, patients with nothing to work it out from. */
  blank: number;
  patients: number;
  expression: string;
}

const LEAST = 10;

/** New columns that give nearly, but not quite, what a column of the sheet already holds. */
export function repeatedColumns(plan: AnalysisPlan, dataset: Dataset): Repeat[] {
  const used = usedDerivations(plan);
  const trees = formulas(plan, toContext(dataset));
  const { columns, rows } = prepare(dataset, plan).dataset;
  const made = new Map(columns.filter((c) => c.sourceIndex === -1).map((c) => [c.id, c]));
  return plan.derivations.flatMap((d) => {
    const own = made.get(d.id);
    const tree = trees.get(d.id);
    if (!used.has(d.id) || !own) return [];
    const from = new Set(tree ? columnsUsed(tree) : (d.expression.match(/[a-z][a-z0-9_]*/g) ?? []));
    if (tree && isCategorical(d)) {
      // Another name for the categories of one column of the sheet is no new category.
      const [only, ...more] = [...from];
      const levels = dataset.columns.find((c) => c.id === only)?.levels ?? [];
      const each = levels.map((l) => [...possibleValues(tree, new Map([[only, l.value]]))].map(String).join());
      if (more.length === 0 && levels.length > 0 && new Set(each).size === levels.length) return [];
    }
    const found = dataset.columns.flatMap((c) => (from.has(c.id) ? [] : compare(d, own, c, rows.map((r) => [r[d.id] ?? null, r[c.id] ?? null, [...from].some((id) => (r[id] ?? null) === null)]))));
    const best = found.sort((a, b) => a.differ - b.differ)[0];
    // One of its own sources says the same as well as that column does: the likeness is with the source.
    const near = (c: Column): boolean => pairsAlike(rows.map((r) => [r[d.id] ?? null, r[c.id] ?? null])) >= (best ? best.patients - best.differ : Infinity);
    if (dataset.columns.some((c) => from.has(c.id) && isCategorical(c) && near(c))) return [];
    // The sheet holds just this somewhere: nothing to settle.
    return best && best.differ > 0 ? [best] : [];
  });
}

function compare(d: Derivation, own: Column, column: Column, pairs: [Cell, Cell, boolean][]): Repeat[] {
  const both = pairs.filter((p): p is [string | number, string | number, boolean] => p[0] !== null && p[1] !== null);
  const only = pairs.filter(([a, b]) => a === null && b !== null);
  const blank = only.filter(([, , gap]) => gap).length;
  const lost = pairs.filter(([a, b]) => a !== null && b === null).length;
  if (both.length < LEAST || both.length < 0.5 * pairs.filter(([a]) => a !== null).length || lost > 0.1 * pairs.length) return [];
  const result = (same: number, expression: string): Repeat => ({ derivation: d, column, differ: both.length - same + only.length + lost, blank, patients: pairs.filter(([a, b]) => a !== null || b !== null).length, expression });
  if (d.kind === "continuous") {
    if (column.kind !== "continuous" || shared(`${d.label} ${d.id}`, `${column.label} ${column.id}`).length === 0) return [];
    // Values that the plan left out on purpose are no other result.
    if (both.every(([a, b]) => Number(a) === Number(b)) && blank < only.length + lost) return [];
    const unit = 10 ** -decimals(both.map(([, b]) => Number(b)));
    const alike = ([a, b]: readonly [Cell, Cell, boolean]): boolean => Math.abs(Number(a) - Number(b)) <= 0.51 * unit + 1e-9 * Math.abs(Number(b));
    const same = both.filter(alike).length;
    // Two counts that are mostly zero agree on the zeros and say nothing by it.
    const usual = commonest(both.map(([, b]) => b));
    const telling = both.filter(([a, b]) => b !== usual || a !== usual);
    return telling.length >= LEAST && new Set(both.map(([, b]) => b)).size > 5 && telling.filter(alike).length >= 0.9 * telling.length ? [result(same, column.id)] : [];
  }
  if (!isCategorical(d) || !isCategorical(column)) return [];
  const table = new Map<string | number, Map<string | number, number>>();
  for (const [a, b] of both) table.set(a, (table.get(a) ?? new Map<string | number, number>()).set(b, (table.get(a)?.get(b) ?? 0) + 1));
  const match = [...table].map(([value, counts]) => { const [to, n] = [...counts].sort((x, y) => y[1] - x[1])[0]; return { value, to, n }; });
  const inSheet = new Set(both.map(([, b]) => b));
  if (match.length < 2 || inSheet.size !== match.length || new Set(match.map((m) => m.to)).size !== match.length) return [];
  const same = match.reduce((n, m) => n + m.n, 0);
  // Each category must be the same patients: deaths in one unit are most of "no death" but not of the deaths.
  const matched = match.every((m) => m.n >= 0.8 * both.filter(([a]) => a === m.value).length && m.n >= 0.8 * both.filter(([, b]) => b === m.to).length);
  if (!matched || same < 0.9 * both.length || !sameThing(own, d, column, same === both.length)) return [];
  const expression = match.reduceRight((rest, m) => `if(${column.id} == ${quoted(m.to)}, ${quoted(m.value)}, ${rest})`, "NA");
  return match.some((m) => [m.to, m.value].some((v) => typeof v === "string" && v.includes('"'))) ? [] : [result(same, expression)];
}

/** Rows in which two columns hold the same value. */
const pairsAlike = (pairs: [Cell, Cell][]): number => pairs.filter(([a, b]) => a !== null && String(a) === String(b)).length;

function commonest(values: readonly (string | number)[]): string | number | undefined {
  const counts = new Map<string | number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

const shared = (mine: string, theirs: string): string[] => words(mine).filter((w) => words(theirs).some((x) => x === w || (w.length > 4 && x.length > 4 && (x.startsWith(w) || w.startsWith(x)))));

/** Two columns can agree by chance or by nature (death, death within 30 days): their names must say the same thing. */
function sameThing(own: Column, d: Derivation, column: Column, perfect: boolean): boolean {
  const mine = `${d.label} ${d.id}`;
  const theirs = `${column.label} ${column.id}`;
  const common = shared(mine, theirs).length;
  const numbers = (text: string): string[] => text.match(/\d+/g) ?? [];
  if (numbers(d.label).some((n) => !numbers(theirs).includes(n))) return false;
  const labels = (c: Column): string => (c.levels ?? []).map((l) => l.label.toLowerCase().trim()).sort().join("|");
  return common > 0 && (perfect || common > 1 || labels(own) === labels(column));
}
const COMMON = new Set(["group", "groups", "category", "categories", "grouping", "code", "coded", "class", "level", "levels", "type", "status", "the", "and", "with", "without", "for", "yes", "not", "any", "all", "from", "baseline", "pre", "post", "before", "after", "patients", "patient", "present", "recorded", "grouped", "high", "low", "score", "total", "good", "poor", "positive", "negative", "total"]);
const words = (text: string): string[] => [...new Set(text.toLowerCase().split(/[^\p{L}]+/u).filter((w) => w.length > 2 && !COMMON.has(w)))];
const quoted = (v: string | number): string => (typeof v === "number" ? String(v) : `"${v}"`);
function decimals(values: readonly number[]): number {
  return Math.min(6, values.reduce((most, v) => Math.max(most, (String(v).split(".")[1] ?? "").length), 0));
}

/** A question of the planner's on the same difference. */
const DIFFER = /blank|missing|calculat|work(ed|ing)? out|recalc|differ|agree|match|same|count|no answer|recorded for/i;

/** Uses the sheet's own columns and asks, unless an answer has settled it. */
export function takeReadyMade(plan: AnalysisPlan, dataset: Dataset, answers: readonly GivenAnswer[] = []): AnalysisPlan {
  const about = (r: Repeat): GivenAnswer | undefined => answers.find((a) => a.question.includes(`"${r.column.label}"`) && !/adjust|allow for|which (other )?factors/i.test(a.question));
  const afresh = (a: GivenAnswer | undefined): boolean => a !== undefined && (a.answer === AFRESH || (/missing|leave|afresh|blank/i.test(a.answer) && !/as (it is|they are|recorded)/i.test(a.answer)));
  const found = repeatedColumns(plan, dataset).filter((r) => !afresh(about(r)));
  if (found.length === 0) return plan;
  const formula = new Map(found.map((r) => [r.derivation.id, r.expression]));
  const open = found.filter((r) => about(r) === undefined);
  const own = (q: PlanQuestion): boolean =>
    /^(codes|covariates|order)_/.test(q.id) || q.multiple === true || answers.some((a) => a.question === q.question) || !open.some((r) => q.question.includes(`"${r.column.label}"`)) || !DIFFER.test(q.question);
  const rest = plan.questions.filter(own);
  const place = rest.filter((q) => q.id.startsWith("codes_")).length;
  const inSheet = new Map(found.map((r) => [r.derivation.id, r.column]));
  // A table that holds the sheet's column already does not need its copy.
  const once = <T extends readonly string[]>(ids: T): string[] => ids.filter((id) => { const column = inSheet.get(id); return column === undefined || !ids.includes(column.id); });
  const analyses = plan.analyses.map((spec): AnalysisSpec => {
    if (spec.type === "describe") return { ...spec, variables: once(spec.variables) };
    if (spec.type === "compare_groups") {
      const variables = once(spec.variables);
      return { ...spec, variables, ...(spec.tests ? { tests: Object.fromEntries(Object.entries(spec.tests).filter(([id]) => variables.includes(id))) } : {}) };
    }
    return spec.type === "regression" ? { ...spec, predictors: once(spec.predictors) } : spec;
  });
  return {
    ...plan,
    analyses,
    derivations: plan.derivations.map((d) => {
      const expression = formula.get(d.id);
      if (expression === undefined) return d;
      const { cut, ...plain } = d;
      const levels = d.levels ?? (cut ? prepare(dataset, plan).dataset.columns.find((c) => c.id === d.id)?.levels : undefined);
      return { ...plain, label: inSheet.get(d.id)?.label ?? d.label, expression, ...(levels ? { levels } : {}) };
    }),
    questions: [...rest.slice(0, place), ...ask(open), ...rest.slice(place)],
  };
}

function ask(found: readonly Repeat[]): PlanQuestion[] {
  if (found.length === 0) return [];
  const list = found.slice(0, 5).map((r) => `"${r.column.label}" (differs for ${r.differ} of ${r.patients} patients${r.blank > 0 ? `; ${r.blank === r.differ ? (r.blank === 1 ? "that one has" : "all of them have") : `${r.blank} of them have`} nothing recorded to work it out from` : ""})`).join(", ");
  return [{
    id: READY + found[0].derivation.id,
    question: `The sheet already has ${list}${found.length > 5 ? ` and ${found.length - 5} more columns` : ""}, but working ${found.length === 1 ? "it" : "them"} out from other columns gives another result for these patients. Which should be used?`,
    options: [IN_SHEET, AFRESH, "It differs, and I will say how", NOT_SURE],
    assumed: IN_SHEET,
  }];
}
