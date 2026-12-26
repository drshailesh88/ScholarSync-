/**
 * Tests for a trend across groups that have an order: do the values, or the
 * proportions, rise or fall from the first group to the last? Each stands beside
 * an overall test, which asks only whether any group differs.
 *
 * The groups come in their order, with scores that are their positions unless
 * others are given.
 */
import type { StatResult } from "../types";
import { cochranArmitage, type Counts } from "./categorical";
import { lchoose, pchisq, pnorm, pt, qt } from "./distributions";
import { DEFAULT_LEVEL, clean, finish, groupLabels, interval, isNegligible, moments, rank, refuse, settle, subsetSumDistribution, sum, tailsAt, type Nums } from "./support";

export type Direction = "up" | "down" | "none";
/** In `details` of every trend test. */
export interface TrendDetails {
  direction: Direction;
  scores: number[];
  labels: string[];
}
export interface TrendOptions {
  labels?: readonly string[];
  /** One number for each group, rising. Default 1, 2, 3 ... */
  scores?: readonly number[];
}

/** Up to this many patients without ties the Jonckheere-Terpstra P value is exact, as in the usual R packages. */
export const JT_EXACT = 100;
/** Below this many patients an approximate P value for trend is called rough. */
const FEW = 20;
/** Most steps spent on counting tables for an exact P value. */
const MOST_WORK = 3e7;

const LEAST = "A trend needs at least three groups.";
const positions = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);
const sign = (v: number): Direction => (v > 0 ? "up" : v < 0 ? "down" : "none");
const rough = (n: number): string[] => (n < FEW ? [`With only ${n} patients this approximate P value for trend is rough.`] : []);
const scoreChoice = (s: readonly number[]): string => `scores of the groups, in their order: ${s.join(", ")}`;

interface Ordered { values: number[][]; labels: string[]; scores: number[]; n: number }
function ordered(groups: readonly Nums[], opts: TrendOptions, least: number): Ordered | string {
  const scores = [...(opts.scores ?? positions(groups.length))];
  const labels = groupLabels(groups.length, opts.labels);
  const values = groups.map((g) => clean(g).values);
  if (groups.length < 3) return LEAST;
  if (scores.length !== groups.length) return "Each group needs one score.";
  if (scores.some((s, i) => !Number.isFinite(s) || (i > 0 && s <= scores[i - 1]))) return "The scores of the groups must rise from the first group to the last.";
  const small = values.findIndex((v) => v.length < least);
  if (small >= 0) return values[small].length === 0 ? `${labels[small]} has no values.` : `${labels[small]} has only one value, so its spread is unknown.`;
  return { values, labels, scores, n: values.reduce((a, v) => a + v.length, 0) };
}
const total = (groups: readonly Nums[]): number => groups.reduce((a, g) => a + clean(g).values.length, 0);

// ── Measurements ───────────────────────────────────────────────────────────

/**
 * Linear contrast between the group means. `equal` pools the variance, as one-way
 * ANOVA does; without it each group keeps its own, as Welch's ANOVA does.
 */
export function linearContrast(groups: readonly Nums[], opts: TrendOptions & { equal?: boolean; confLevel?: number } = {}): StatResult {
  const equal = opts.equal ?? true;
  const method = equal ? "linear_contrast" : "welch_linear_contrast";
  const label = equal ? "Linear contrast between the means" : "Welch's linear contrast between the means";
  const g = ordered(groups, opts, equal ? 1 : 2);
  if (typeof g === "string") return refuse(method, label, total(groups), g);
  const k = g.values.length;
  if (g.n - k < 1) return refuse(method, label, g.n, "Each group has a single value, so spread within groups is unknown.");
  // Differences from one value, so that a large common offset costs nothing.
  const shift = g.values[0][0];
  const m = g.values.map((v) => moments(v.map((u) => u - shift)));
  const scale = Math.max(...g.values.flat().map((v) => Math.abs(v - shift)));
  const within = sum(m.map((x) => x.ss)) / (g.n - k);
  if (isNegligible(Math.sqrt(within), scale)) return refuse(method, label, g.n, "Every value within each group is identical, so there is no spread to test against.");
  const flat = equal ? -1 : m.findIndex((x) => isNegligible(x.sd, scale));
  if (flat >= 0) return refuse(method, label, g.n, `All values in ${g.labels[flat]} are identical, so its own variance cannot be used.`);
  const centre = sum(g.scores) / k;
  const c = g.scores.map((s) => s - centre);
  const cc = sum(c.map((x) => x * x));
  const slope = sum(m.map((x, i) => c[i] * x.mean)) / cc;
  const parts = m.map((x, i) => (c[i] * c[i] * (equal ? within : x.variance)) / x.n);
  const variance = sum(parts);
  const se = Math.sqrt(variance) / cc;
  const df = equal ? g.n - k : variance ** 2 / sum(parts.map((v, i) => (v * v) / (m[i].n - 1)));
  const t = slope / se;
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  const half = qt(1 - (1 - level) / 2, df) * se;
  return finish({
    method, label, n: g.n,
    statistic: { name: "t", value: t, df },
    p: Math.min(1, 2 * pt(-Math.abs(t), df)),
    estimates: [{ name: "change_per_step", label: `Change in the mean ${g.scores.every((s, i) => i === 0 || s === g.scores[i - 1] + 1) ? "from one group to the next" : "for one unit of the scores"}`, value: slope, se, ci: interval(slope - half, slope + half, level) }],
    // A flat line comes out at about 1e-17 of the size of the values.
    details: { direction: Math.abs(slope) < 1e-13 * scale ? "none" : sign(slope), scores: g.scores, labels: g.labels } satisfies TrendDetails,
    choices: [
      scoreChoice(g.scores),
      equal ? "equal variances assumed: the spread is pooled over all groups, as in one-way ANOVA" : "equal variances not assumed: each group keeps its own variance (Welch), with Satterthwaite degrees of freedom",
      "every group mean counts the same whatever the size of the group (the unweighted linear term in SPSS); a regression on the scores gives large groups more weight",
      "two-sided",
    ],
  });
}

/** Chance of each value of J when no values are tied: one Mann-Whitney count for each group against all before it. */
function exactJ(sizes: readonly number[]): Float64Array {
  let out = Float64Array.of(1);
  let before = sizes[0];
  for (const n of sizes.slice(1)) {
    const N = before + n;
    const m = Math.min(before, n);
    const sums = subsetSumDistribution(positions(N).map((v) => v - 1), m);
    const u = sums.slice((m * (m - 1)) / 2);
    const next = new Float64Array(out.length + u.length - 1);
    for (let i = 0; i < out.length; i++) if (out[i] > 0) for (let j = 0; j < u.length; j++) next[i + j] += out[i] * u[j];
    out = next;
    before = N;
  }
  return out;
}

/** Jonckheere-Terpstra test: do the values tend to rise, or fall, from group to group? */
export function jonckheereTerpstra(groups: readonly Nums[], opts: TrendOptions & { mode?: "auto" | "exact" | "asymptotic" } = {}): StatResult {
  const method = "jonckheere_terpstra";
  const label = "Jonckheere-Terpstra test";
  const g = ordered(groups, opts, 1);
  if (typeof g === "string") return refuse(method, label, total(groups), g);
  // The same rounding as the other rank tests, so that equal values written differently are ties.
  const flat = settle(g.values.flat());
  let at = 0;
  const values = g.values.map((v) => flat.slice(at, (at += v.length)));
  const sizes = values.map((v) => v.length);
  const ties = rank(flat).tieSizes;
  if (ties.length === 1 && ties[0] === g.n) return refuse(method, label, g.n, "Every value is the same, so there is nothing to rank.");
  let J = 0;
  let pool = values[0];
  for (const v of values.slice(1)) {
    pool = [...v, ...pool];
    J += sum(rank(pool).ranks.slice(0, v.length)) - (v.length * (v.length + 1)) / 2;
  }
  const N = g.n;
  const over = (x: readonly number[], f: (v: number) => number): number => sum(x.map(f));
  const five = (v: number): number => v * (v - 1) * (2 * v + 5);
  const three = (v: number): number => v * (v - 1) * (v - 2);
  const two = (v: number): number => v * (v - 1);
  const expected = (N * N - over(sizes, (v) => v * v)) / 4;
  const variance = (five(N) - over(sizes, five) - over(ties, five)) / 72
    + (over(sizes, three) * over(ties, three)) / (36 * three(N))
    + (over(sizes, two) * over(ties, two)) / (8 * two(N));
  const z = (J - expected) / Math.sqrt(variance);
  const tied = ties.some((t) => t > 1);
  const mode = opts.mode ?? "auto";
  const exact = !tied && mode !== "asymptotic" && (mode === "exact" || N <= JT_EXACT);
  const tails = exact ? tailsAt(exactJ(sizes), Math.round(J)) : null;
  const p = tails ? Math.min(1, 2 * Math.min(tails.atMost, tails.atLeast)) : Math.min(1, 2 * pnorm(-Math.abs(z)));
  return finish({
    method, label, n: N,
    statistic: { name: "z", value: z },
    p,
    estimates: [{ name: "tau_b", label: "Kendall's tau-b between the order of the groups and the values", value: (4 * (J - expected)) / Math.sqrt((two(N) - over(ties, two)) * (two(N) - over(sizes, two))) }],
    details: { direction: sign(J - expected), scores: g.scores, labels: g.labels, J, expected, exact, ties: tied },
    choices: [
      exact ? "exact P value, because no values are tied and there are 100 patients or fewer"
        : `normal approximation${tied ? " with the variance corrected for ties" : ""}, without continuity correction`,
      "only the order of the groups counts, not the distance between them",
      "two-sided",
    ],
    warnings: exact ? [] : rough(N),
  });
}

// ── Proportions and ordered categories ─────────────────────────────────────

/** Exact two-sided P of the trend in proportions, with the group sizes and the number of events held fixed. Null when there is too much to count. */
function exactShareP(events: readonly number[], totals: readonly number[], scores: readonly number[]): number | null {
  if (scores.some((s) => !Number.isInteger(s))) return null;
  const n = totals.reduce((a, b) => a + b, 0);
  const all = events.reduce((a, b) => a + b, 0);
  // Counting whichever is rarer gives the same answer sooner.
  const x = 2 * all <= n ? [...events] : events.map((e, i) => totals[i] - e);
  const m = Math.min(all, n - all);
  const s = scores.map((v) => v - scores[0]);
  const width = m * s[s.length - 1] + 1;
  const work = (m + 1) * width * totals.reduce((a, t) => a + Math.min(t, m) + 1, 0);
  if (work > MOST_WORK) return null;
  const logP = Math.log(m / n);
  const logQ = Math.log1p(-m / n);
  // chance[j * width + v]: j events so far with score sum v, up to one common factor.
  let chance = new Float64Array((m + 1) * width);
  chance[0] = 1;
  totals.forEach((t, i) => {
    const next = new Float64Array(chance.length);
    for (let k = 0; k <= Math.min(t, m); k++) {
      const w = Math.exp(lchoose(t, k) + k * logP + (t - k) * logQ);
      const step = k * (width + s[i]);
      for (let at = 0; at + step < chance.length; at++) if (chance[at] > 0) next[at + step] += w * chance[at];
    }
    chance = next;
  });
  const last = chance.slice(m * width);
  // Distances from the expected sum, compared in whole numbers.
  const mid = m * totals.reduce((a, t, i) => a + t * s[i], 0);
  const seen = Math.abs(x.reduce((a, v, i) => a + v * s[i], 0) * n - mid);
  return Math.min(1, sum([...last].filter((_, v) => Math.abs(v * n - mid) >= seen)) / sum([...last]));
}

/** Cochran-Armitage test across three or more groups in order; `exact` when the counts are too small for the normal approximation. */
export function trendInProportions(events: readonly number[], totals: readonly number[], opts: TrendOptions & { exact?: boolean } = {}): StatResult {
  const scores = [...(opts.scores ?? positions(events.length))];
  const labels = groupLabels(events.length, opts.labels);
  const r = cochranArmitage(events, totals, scores, { labels });
  if (r.status !== "ok") return r;
  if (totals.filter((t) => t > 0).length < 3) return refuse(r.method, r.label, r.n, LEAST);
  if (totals.some((t) => t === 0)) return refuse(r.method, r.label, r.n, `${labels[totals.indexOf(0)]} has nobody in it.`);
  // In whole numbers, so that no trend is exactly none.
  const all = events.reduce((a, b) => a + b, 0);
  const gap = r.n * sum(events.map((e, i) => e * scores[i])) - all * sum(totals.map((t, i) => t * scores[i]));
  const p = opts.exact ? exactShareP(events, totals, scores) : null;
  return {
    ...r,
    ...(p === null ? {} : { p }),
    details: { ...r.details, direction: sign(gap), scores, labels, exact: p !== null, asymptoticP: r.p } satisfies TrendDetails & Record<string, unknown>,
    choices: [
      scoreChoice(scores),
      p !== null ? "exact two-sided P value: the chance, with the same group sizes and number of events, of a trend at least this far from none in either direction"
        : "two-sided, normal approximation; z² equals R prop.trend.test. SPSS “Linear-by-Linear Association” is z² times (N − 1)/N",
      ...(opts.exact && p === null ? ["the counts are small, but there are too many patients to count every table, so the P value is approximate"] : []),
    ],
    warnings: [...r.warnings, ...(opts.exact && p === null ? ["Some expected counts are small, so this P value for trend is approximate."] : [])],
  };
}

/** Linear-by-linear association between two ordered classifications. Rows are the categories of the variable, columns the groups. */
export function linearByLinear(table: Counts, opts: TrendOptions & { rowScores?: readonly number[] } = {}): StatResult {
  const method = "linear_by_linear";
  const label = "Linear-by-linear association test";
  const k = table[0]?.length ?? 0;
  const u = [...(opts.rowScores ?? positions(table.length))];
  const s = [...(opts.scores ?? positions(k))];
  const col = positions(k).map((j) => table.reduce((a, r) => a + r[j - 1], 0));
  const row = table.map((r) => r.reduce((a, b) => a + b, 0));
  const N = row.reduce((a, b) => a + b, 0);
  if (k < 3) return refuse(method, label, N, LEAST);
  if (col.some((c) => c === 0)) return refuse(method, label, N, `${groupLabels(k, opts.labels)[col.indexOf(0)]} has nobody in it.`);
  const [ubar, sbar] = [sum(row.map((n, i) => n * u[i])) / N, sum(col.map((n, j) => n * s[j])) / N];
  const Suu = sum(row.map((n, i) => n * (u[i] - ubar) ** 2));
  const Sss = sum(col.map((n, j) => n * (s[j] - sbar) ** 2));
  if (!(Suu > 0)) return refuse(method, label, N, "Everyone is in the same category, so there is no trend to test.");
  const r = sum(table.flatMap((line, i) => line.map((n, j) => n * (u[i] - ubar) * (s[j] - sbar)))) / Math.sqrt(Suu * Sss);
  // A sum that should be zero comes out at about 1e-17.
  const seen = Math.abs(r) < 1e-14 ? 0 : r;
  const M2 = (N - 1) * seen * seen;
  return finish({
    method, label, n: N,
    statistic: { name: "chi-square", value: M2, df: 1 },
    p: pchisq(M2, 1, false),
    estimates: [{ name: "trend_correlation", label: "Correlation between the two orders", value: seen }],
    details: { direction: sign(seen), scores: s, labels: groupLabels(k, opts.labels), rowScores: u },
    choices: [scoreChoice(s), `scores of the categories, in their order: ${u.join(", ")}`, "(N − 1) times the squared correlation of the scores, as SPSS “Linear-by-Linear Association”", "two-sided"],
    warnings: rough(N),
  });
}
