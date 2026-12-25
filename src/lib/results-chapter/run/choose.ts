/**
 * How a test is chosen when the plan says "auto". One rule, applied the same
 * way everywhere, and always written into `choices` with the numbers behind it.
 * RULES.md beside this file is the same rule for a human reader; a test keeps
 * its thresholds equal to `RULES` below.
 *
 *  - Normality is judged inside each group (for paired data, on the changes).
 *    Up to 50 values: Shapiro-Wilk P ≥ 0.05. More than 50: Shapiro-Wilk P ≥ 0.05,
 *    or skewness within ±1 and excess kurtosis within ±3, because with many
 *    patients the test flags departures too small to matter for a mean.
 *  - Normal in every group → test of means; otherwise → test of ranks.
 *  - Levene's test (median-centred) P < 0.05, or a largest SD over twice the
 *    smallest, or very unequal group sizes with a small smallest group →
 *    Welch's version; otherwise the pooled-variance version.
 *  - Categories: chi-square without correction, or Fisher's exact test when an
 *    expected count is below 5 in a 2 × 2 table, or in a larger table when more
 *    than a fifth are below 5 or any is below 1.
 */
import { levene, shapiroWilk, summarise } from "../stats/descriptive";
import type { StatResult } from "../types";
import { formatNumber, pText } from "../write/format";

export const RULES = {
  /** Shapiro-Wilk: below this P the values are not taken as normal. */
  NORMAL_P: 0.05,
  /** A group with fewer values than this cannot be checked, and is not enough for a test of means as an alternative. */
  LEAST_FOR_MEANS: 3,
  /** Above this many values the shape is judged as well as the P value. */
  LARGE_GROUP: 50,
  MAX_SKEWNESS: 1,
  MAX_KURTOSIS: 3,
  /** Levene: below this P the spreads are not taken as equal. */
  LEVENE_P: 0.05,
  /** Largest SD over smallest SD, above which spreads are not taken as equal. */
  SD_RATIO: 2,
  /** Largest group over smallest group, above which sizes are very unequal ... */
  SIZE_RATIO: 4,
  /** ... which matters when the smallest group has fewer patients than this. */
  SMALL_GROUP: 10,
  /** Expected counts below this are small. */
  EXPECTED_SMALL: 5,
  /** In a table larger than 2 x 2, the share of small expected counts that chi-square allows. */
  EXPECTED_SHARE: 0.2,
  /** In a table larger than 2 x 2, no expected count may be below this. */
  EXPECTED_LEAST: 1,
  /** Fewer changed patients than this: exact McNemar test. */
  MCNEMAR_EXACT: 25,
  /** Mixed model instead of ANOVA when more than this share of patients missed a measurement ... */
  MIXED_MISSING: 0.1,
  /** ... and there are at least this many patients. */
  MIXED_PATIENTS: 10,
  /** P below this is called significant. */
  SIGNIFICANT: 0.05,
} as const;
export const LARGE_GROUP = RULES.LARGE_GROUP;
type Check = StatResult["assumptions"][number];

export interface NormalityCheck {
  normal: boolean;
  check: Check;
}
const signed = (v: number): string => formatNumber(v, "decimal", 2);

function one(values: readonly number[], label: string): { normal: boolean; text: string } {
  const s = summarise(values);
  if (!s || s.n < RULES.LEAST_FOR_MEANS) return { normal: false, text: `${label}: too few values to check` };
  if (!s.sd) return { normal: false, text: `${label}: every value is the same` };
  const sw = s.n <= 5000 ? shapiroWilk(values) : null;
  const p = sw?.status === "ok" ? sw.p : undefined;
  const w = sw?.statistic && p !== undefined ? `Shapiro-Wilk W = ${formatNumber(sw.statistic.value, "decimal", 3)}, ${pText(p)}` : "too many values for the Shapiro-Wilk test";
  if (s.n <= LARGE_GROUP) return { normal: p !== undefined && p >= RULES.NORMAL_P, text: `${label}: ${w}` };
  const shape = Math.abs(s.skewness ?? 9) <= RULES.MAX_SKEWNESS && Math.abs(s.kurtosis ?? 9) <= RULES.MAX_KURTOSIS;
  return { normal: (p !== undefined && p >= RULES.NORMAL_P) || shape, text: `${label}: ${w}; skewness ${signed(s.skewness ?? 0)}, excess kurtosis ${signed(s.kurtosis ?? 0)}` };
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

/** Whether the pooled-variance test may be used, and if not, why. */
export function checkVariances(groups: { label: string; values: readonly number[] }[]): { equal: boolean; reason: string; check: Check } {
  const r = levene(groups.map((g) => g.values));
  if (r.status !== "ok" || r.p === undefined || !r.statistic)
    return { equal: false, reason: "the spreads could not be compared", check: { name: "Similar spread in each group", passed: null, detail: "Could not be tested." } };
  const sds = groups.map((g) => summarise(g.values)?.sd ?? 0);
  const sizes = groups.map((g) => g.values.length);
  const [wide, narrow, most, fewest] = [Math.max(...sds), Math.min(...sds), Math.max(...sizes), Math.min(...sizes)];
  // Levene's test has little power in small groups, so a clear result alone is not enough.
  const reason = r.p < RULES.LEVENE_P ? "the spreads differed"
    : wide > RULES.SD_RATIO * narrow ? "the largest SD was more than twice the smallest"
      : most > RULES.SIZE_RATIO * fewest && fewest < RULES.SMALL_GROUP ? `the group sizes were very unequal (${fewest} to ${most})` : "";
  const sizesText = reason.startsWith("the group sizes") ? ` The groups held ${fewest} to ${most} patients, too unequal to rely on that test.` : "";
  return {
    equal: !reason, reason,
    check: { name: "Similar spread in each group", passed: !reason, detail: `Levene's test (median-centred): F = ${signed(r.statistic.value)}, ${pText(r.p)}. SDs from ${formatNumber(narrow, "decimal", 2)} to ${formatNumber(wide, "decimal", 2)}.${sizesText}` },
  };
}

export function expectedCounts(table: readonly (readonly number[])[]): { below5: number; below1: number; cells: number; min: number } {
  const rowSum = table.map((r) => r.reduce((a, b) => a + b, 0));
  const colSum = (table[0] ?? []).map((_, j) => table.reduce((a, r) => a + r[j], 0));
  const total = rowSum.reduce((a, b) => a + b, 0);
  const e = rowSum.flatMap((r) => colSum.map((c) => (r * c) / total));
  return { below5: e.filter((v) => v < RULES.EXPECTED_SMALL).length, below1: e.filter((v) => v < RULES.EXPECTED_LEAST).length, cells: e.length, min: Math.min(...e) };
}
export function needsExact(table: readonly (readonly number[])[]): { exact: boolean; reason: string } {
  const e = expectedCounts(table);
  const min = formatNumber(e.min, "decimal", 1);
  if (e.cells <= 4)
    return e.below5 > 0
      ? { exact: true, reason: `the smallest expected count was ${min}, below 5` }
      : { exact: false, reason: `every expected count was 5 or more (smallest ${min})` };
  const exact = e.below5 / e.cells > RULES.EXPECTED_SHARE || e.below1 > 0;
  return exact
    ? { exact, reason: `${e.below5} of ${e.cells} expected counts were below 5 (smallest ${min})` }
    : { exact, reason: `at least 80% of expected counts were 5 or more and none was below 1 (smallest ${min})` };
}
