/** Words for the tests for trend that stand beside the overall tests. */
import type { Dataset, ResultTable, StatResult, TableCell } from "../types";
import { columnOf, isYesNo, levelsOf, NO_TREND, okResult, resultOf, trendKey, type Finished, type SpecOf } from "../run/context";
import { trendOf, type Trend } from "../run/trend";
import { blank, cell, head, pCell, statisticText, testName, theTest } from "./cells";
import { listText, pText } from "./format";

type Results = Finished["results"];

/** "P for trend = 0.02". */
export const trendP = (p: number): string => pText(p).replace(/^P/, "P for trend");

/** "Rising", "Female falling", "Towards severe". A category is named unless the row is about "yes". */
function directionName(t: Trend, yesNo: boolean): string {
  if (t.direction === "none") return "Neither way";
  if (t.about.kind === "categories") return `Towards ${(t.direction === "up" ? t.about.high : t.about.low) ?? ""}`;
  if (t.about.kind === "share" && !yesNo) return `${t.about.high ?? ""} ${t.direction === "up" ? "rising" : "falling"}`;
  return t.direction === "up" ? "Rising" : "Falling";
}

/** Whether a group between the first and the last is not in the test. */
export const hasGap = (t: Trend): boolean => t.scores.some((s, i) => i > 0 && s !== t.scores[i - 1] + 1);
export const hasTrends = (spec: SpecOf<"compare_groups">, results: Results): boolean => spec.variables.some((id) => okResult(results, trendKey(id)));
export const trendHead = (): TableCell[] => [head("Test for trend"), head("P for trend")];
export function trendCells(data: Dataset, results: Results, id: string): TableCell[] {
  const r = okResult(results, trendKey(id));
  const t = trendOf(r);
  if (!r?.statistic || !t) return [blank("–"), blank("–")];
  const { df } = r.statistic;
  return [cell(`${directionName(t, isYesNo(levelsOf(data, columnOf(data, id))))}; ${statisticText(r)}`, [r.statistic.value, ...(typeof df === "number" ? [df] : [])], { align: "center" }), pCell(r.p)];
}

/** What the trend columns hold, and why a variable has none. */
export function trendNotes(spec: SpecOf<"compare_groups">, data: Dataset, results: Results): ResultTable["footnotes"] {
  const all = resultOf(results, NO_TREND);
  if (all?.status === "refused") return [`No test for trend was done. ${all.refusal ?? ""}`];
  const ids = [...new Set(spec.variables)];
  const tests = new Map<string, string[]>();
  const refused = new Map<string, string[]>();
  let gaps = "";
  for (const id of ids) {
    const r = resultOf(results, trendKey(id));
    if (!r) continue;
    const { label } = columnOf(data, id);
    const [list, key] = r.status === "ok" ? [tests, r.label] : [refused, r.refusal ?? ""];
    list.set(key, [...(list.get(key) ?? []), label]);
    const t = trendOf(r);
    if (t && hasGap(t) && r.method !== "jonckheere_terpstra") gaps = "A group that is not in the test keeps its place in the order, so the step across it counts as two.";
  }
  const named = [...tests];
  const out = named.length ? [
    `${named.length === 1 ? `P for trend is from ${theTest(named[0][0])}` : `Tests for trend: ${named.map(([t, vars]) => `${testName(t)} (${vars.join(", ")})`).join("; ")}`}.`,
    `The groups of ${columnOf(data, spec.group).label} were taken in the order shown. The P value asks whether any group differs from the others; P for trend asks whether the values rise or fall along that order. Both are given for every variable, whichever is below 0.05. The word beside the trend test is its direction, significant or not.`,
    ...(gaps ? [gaps] : []),
  ] : [];
  return [...out, ...[...refused].map(([why, labels]) => `No test for trend for ${listText(labels)}. ${why}`)];
}

/**
 * The trend as the second half of a sentence that has just given the overall test.
 * `size` holds what to put first in the brackets; `phrase` names a group.
 */
export function trendClause(r: StatResult, t: Trend, overall: boolean, phrase: (label: string) => string, category: (label: string) => string, size: readonly string[]): string {
  const yes = r.p !== undefined && r.p < 0.05;
  const along = `from ${phrase(t.about.first)} to ${phrase(t.about.last)}`;
  const evidence = [statisticText(r).replace(/ \(df (.+)\)$/, ", df $1"), trendP(r.p ?? 1)];
  const join = yes === overall ? "and" : "but";
  if (t.direction === "none") return `, ${join} there was no trend in either direction ${along} (${evidence.join("; ")})`;
  const end = t.about.kind === "categories" ? ` towards ${category((t.direction === "up" ? t.about.high : t.about.low) ?? "")}` : "";
  const word = end ? "" : t.direction === "up" ? "rising " : "falling ";
  return yes
    ? `, ${join} there was a significant ${word}trend${end} ${along} (${[...size, ...evidence].join("; ")})`
    : `, ${join} the ${word}trend${end} ${along} was not significant (${evidence.join("; ")})`;
}
