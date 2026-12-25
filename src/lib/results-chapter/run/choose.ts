/**
 * How a test is chosen when the plan says "auto". One rule, applied the same
 * way everywhere, and always written into `choices` with the numbers behind it.
 *
 *  - Normality is judged inside each group (for paired data, on the changes).
 *    Up to 50 values: Shapiro-Wilk P ≥ 0.05. More than 50: Shapiro-Wilk P ≥ 0.05,
 *    or skewness within ±1 and excess kurtosis within ±3, because with many
 *    patients the test flags departures too small to matter for a mean.
 *  - Normal in every group → test of means; otherwise → test of ranks.
 *  - Levene's test (median-centred) P < 0.05 → Welch's version; otherwise the
 *    pooled-variance version.
 *  - Categories: chi-square without correction, or Fisher's exact test when an
 *    expected count is below 5 in a 2 × 2 table, or in a larger table when more
 *    than a fifth are below 5 or any is below 1.
 */
import { levene, shapiroWilk, summarise } from "../stats/descriptive";
import type { StatResult } from "../types";
import { formatNumber, pText } from "../write/format";

export const LARGE_GROUP = 50;
type Check = StatResult["assumptions"][number];

export interface NormalityCheck {
  normal: boolean;
  check: Check;
}
const signed = (v: number): string => formatNumber(v, "decimal", 2);

function one(values: readonly number[], label: string): { normal: boolean; text: string } {
  const s = summarise(values);
  if (!s || s.n < 3) return { normal: false, text: `${label}: too few values to check` };
  if (!s.sd) return { normal: false, text: `${label}: every value is the same` };
  const sw = s.n <= 5000 ? shapiroWilk(values) : null;
  const p = sw?.status === "ok" ? sw.p : undefined;
  const w = sw?.statistic && p !== undefined ? `Shapiro-Wilk W = ${formatNumber(sw.statistic.value, "decimal", 3)}, ${pText(p)}` : "too many values for the Shapiro-Wilk test";
  if (s.n <= LARGE_GROUP) return { normal: p !== undefined && p >= 0.05, text: `${label}: ${w}` };
  const shape = Math.abs(s.skewness ?? 9) <= 1 && Math.abs(s.kurtosis ?? 9) <= 3;
  return { normal: (p !== undefined && p >= 0.05) || shape, text: `${label}: ${w}; skewness ${signed(s.skewness ?? 0)}, excess kurtosis ${signed(s.kurtosis ?? 0)}` };
}

export function checkNormality(groups: { label: string; values: readonly number[] }[], what = "Roughly normal values in each group"): NormalityCheck {
  const each = groups.map((g) => one(g.values, g.label));
  const normal = each.every((e) => e.normal);
  const small = groups.some((g) => g.values.length < 10);
  return {
    normal,
    check: { name: what, passed: normal, detail: `${each.map((e) => e.text).join(". ")}.${small ? " With fewer than 10 values the check can miss real departures." : ""}` },
  };
}

export function checkVariances(groups: { label: string; values: readonly number[] }[]): { equal: boolean; check: Check } {
  const r = levene(groups.map((g) => g.values));
  if (r.status !== "ok" || r.p === undefined || !r.statistic)
    return { equal: false, check: { name: "Similar spread in each group", passed: null, detail: "Could not be tested." } };
  const equal = r.p >= 0.05;
  return { equal, check: { name: "Similar spread in each group", passed: equal, detail: `Levene's test (median-centred): F = ${signed(r.statistic.value)}, ${pText(r.p)}.` } };
}

export function expectedCounts(table: readonly (readonly number[])[]): { below5: number; below1: number; cells: number; min: number } {
  const rowSum = table.map((r) => r.reduce((a, b) => a + b, 0));
  const colSum = (table[0] ?? []).map((_, j) => table.reduce((a, r) => a + r[j], 0));
  const total = rowSum.reduce((a, b) => a + b, 0);
  const e = rowSum.flatMap((r) => colSum.map((c) => (r * c) / total));
  return { below5: e.filter((v) => v < 5).length, below1: e.filter((v) => v < 1).length, cells: e.length, min: Math.min(...e) };
}
export function needsExact(table: readonly (readonly number[])[]): { exact: boolean; reason: string } {
  const e = expectedCounts(table);
  const min = formatNumber(e.min, "decimal", 1);
  if (e.cells <= 4)
    return e.below5 > 0
      ? { exact: true, reason: `the smallest expected count was ${min}, below 5` }
      : { exact: false, reason: `every expected count was 5 or more (smallest ${min})` };
  const exact = e.below5 / e.cells > 0.2 || e.below1 > 0;
  return exact
    ? { exact, reason: `${e.below5} of ${e.cells} expected counts were below 5 (smallest ${min})` }
    : { exact, reason: `at least 80% of expected counts were 5 or more and none was below 1 (smallest ${min})` };
}
