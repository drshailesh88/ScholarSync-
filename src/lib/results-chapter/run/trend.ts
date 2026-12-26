/**
 * The test for trend beside each overall test, when the plan says that the groups
 * have an order. It follows the kind of the overall test, never its result, and both
 * are always reported.
 */
import { leftOutOf } from "./groups";
import { categorySummary, type GroupOfRows } from "./summaries";
import { withExactness } from "./alternatives";
import { columnOf, levelOfRow, levelsOf, NO_TREND, okResult, trendKey, type KeyedResult, type SpecOf } from "./context";
import { needsExact } from "./choose";
import { unique } from "./models";
import { refuse } from "../stats/support";
import { jonckheereTerpstra, linearByLinear, linearContrast, trendInProportions, type TrendDetails } from "../stats/trend";
import type { Column, Dataset, StatResult } from "../types";

/** In `details.about` of a test for trend: what rose or fell, and between which groups. */
export interface TrendAbout {
  /** values: measurements; share: one category of two; categories: towards the high or the low end of ordered categories. */
  kind: "values" | "share" | "categories";
  first: string;
  last: string;
  low?: string;
  high?: string;
}
export type Trend = TrendDetails & { about: TrendAbout };
export const trendOf = (r: StatResult | undefined): Trend | null => (r?.status === "ok" && r.details.about ? (r.details as unknown as Trend) : null);

const ROMAN: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10 };
/** The first and last number in a label: "2001-2005", "≥ 60", "Stage II". */
function numbersIn(label: string): [number, number] | null {
  const found = (label.match(/\d+(?:\.\d+)?/g) ?? label.match(/(?<![\p{L}\p{N}])(?:IX|IV|V?I{1,3}|V|X)(?![\p{L}\p{N}])/gu)?.map((r) => String(ROMAN[r])) ?? []).map(Number);
  return found.length ? [found[0], found[found.length - 1]] : null;
}
/** Whether the numbers in the labels rise, or fall, all the way. Null when a label has no number. */
function inNumberOrder(labels: readonly string[]): boolean | null {
  const n = labels.map(numbersIn);
  if (!n.every((v) => v !== null)) return null;
  const steps = n.slice(1).map((v, i) => Math.sign(v[0] - n[i][0] || v[1] - n[i][1]));
  return steps.every((s) => s > 0) || steps.every((s) => s < 0);
}

/** Why the categories of a column cannot be taken as an order; null when they can. */
export function orderProblem(data: Dataset, column: Column): string | null {
  const levels = levelsOf(data, column);
  // Without a list of levels the order is only that of the alphabet, unless the values are numbers.
  if (column.kind === "ordinal" && (column.levels?.length || levels.every((l) => typeof l.value === "number"))) return null;
  if (inNumberOrder(levels.map((l) => l.label))) return null;
  return `The categories of ${column.label} (${levels.slice(0, 6).map((l) => l.label).join(", ")}${levels.length > 6 ? ", ..." : ""}) are names without an order, so there is no trend to test. If they do have an order, mark the column as ordered categories, listed from first to last.`;
}

export function runTrends(spec: SpecOf<"compare_groups">, data: Dataset, group: Column, groups: GroupOfRows[], results: readonly KeyedResult[], valuesFor: (data: Dataset, column: Column, groups: GroupOfRows[]) => number[][]): KeyedResult[] {
  const none = (reason: string): KeyedResult[] => [{ key: NO_TREND, result: refuse("trend", "Test for trend", groups.reduce((s, g) => s + g.rows.length, 0), reason) }];
  if (groups.length < 3) return none(`Only two groups of ${group.label} have patients. A trend needs at least three; with two, the comparison itself says all there is.`);
  const unordered = orderProblem(data, group);
  if (unordered) return none(unordered);
  const order = levelsOf(data, group);
  const doubtful = inNumberOrder(order.map((l) => l.label)) === false
    ? [`The groups of ${group.label} were taken in the order ${order.map((l) => l.label).join(", ")}, but the numbers in their names do not run in that order. Check the order: a trend across groups in the wrong order means nothing.`] : [];
  return unique(spec.variables).flatMap((id): KeyedResult[] => {
    const main = okResult(results, id);
    if (!main) return [];   // the overall test was refused, and the table says why
    const column = columnOf(data, id);
    const out = leftOutOf(main)?.labels ?? [];
    const tested = groups.filter((g) => !out.includes(g.label));
    if (tested.length < 3) return [{ key: trendKey(id), result: refuse("trend", `Test for trend in ${column.label}`, main.n, `Only two groups could be tested for ${column.label}, and a trend needs at least three.`) }];
    const options = { labels: tested.map((g) => g.label), scores: tested.map((g) => order.findIndex((l) => l === g.level) + 1) };
    const ends = { first: tested[0].label, last: tested[tested.length - 1].label };
    let about: TrendAbout = { kind: "values", ...ends };
    let r: StatResult;
    switch (main.method) {
      case "anova": case "welch_anova": r = linearContrast(valuesFor(data, column, tested), { ...options, equal: main.method === "anova" }); break;
      case "kruskal": r = jonckheereTerpstra(valuesFor(data, column, tested), options); break;
      default: {
        const levels = levelsOf(data, column);
        const counts = levels.map((l) => tested.map((g) => g.rows.filter((row) => levelOfRow(levels, row, id) === l).length));
        const used = levels.flatMap((_, i) => (counts[i].some((c) => c > 0) ? [i] : []));
        about = { kind: levels.length === 2 ? "share" : "categories", ...ends, low: levels[used[0]].label, high: levels[used[used.length - 1]].label };
        if (used.length === 2) {
          const [no, yes] = used.map((i) => counts[i]);
          r = trendInProportions(yes, yes.map((v, i) => v + no[i]), { ...options, exact: main.method === "fisher" || needsExact([no, yes]).exact });
          break;
        }
        // The plan vouches for the order of the groups, not of these categories, so numbers in their names are not enough.
        const names = column.kind !== "ordinal" || orderProblem(data, column) !== null;
        r = names
          ? refuse("linear_by_linear", `Test for trend in ${column.label}`, categorySummary(data, column, tested).n, `The categories of ${column.label} have no order, so there is no single trend to test. For the trend in one category, compare a yes/no column for that category.`)
          : linearByLinear(used.map((i) => counts[i]), { ...options, rowScores: used.map((i) => i + 1) });
      }
    }
    if (r.status !== "ok") return [{ key: trendKey(id), result: r }];
    const made = group.cut?.from.includes(id) ? [`${group.label} was made from ${column.label}, so the groups must differ in it. Its P value means nothing.`] : [];
    return [{
      key: trendKey(id),
      result: withExactness({
        ...r, details: { ...r.details, about },
        choices: [`the kind of trend test follows the overall test (${main.label}), not its result; both are reported`, ...r.choices],
        warnings: [...r.warnings, ...doubtful, ...made],
      }),
    }];
  });
}
