/**
 * Small shared pieces for the classical tests: cleaning input, accurate sums,
 * ranks, exact permutation distributions, and building a StatResult that can
 * never carry a NaN.
 */
import type { Estimate, Interval, StatResult } from "../types";

/** Numbers as they come from a sheet column; null, undefined and NaN are missing. */
export type Nums = readonly (number | null | undefined)[];

export interface Cleaned {
  values: number[];
  missing: number;
}

export function clean(x: Nums): Cleaned {
  const values: number[] = [];
  for (const v of x) if (typeof v === "number" && Number.isFinite(v)) values.push(v);
  return { values, missing: x.length - values.length };
}

/** Keep only positions where every column has a number. */
export function completeRows(columns: readonly Nums[]): { rows: number[][]; missing: number } {
  const len = Math.max(0, ...columns.map((c) => c.length));
  const rows: number[][] = [];
  for (let i = 0; i < len; i++) {
    const row: number[] = [];
    for (const c of columns) {
      const v = c[i];
      if (typeof v === "number" && Number.isFinite(v)) row.push(v);
    }
    if (row.length === columns.length) rows.push(row);
  }
  return { rows, missing: len - rows.length };
}

/** Compensated (Neumaier) sum. */
export function sum(x: readonly number[]): number {
  let s = 0;
  let c = 0;
  for (const v of x) {
    const t = s + v;
    c += Math.abs(s) >= Math.abs(v) ? s - t + v : v - t + s;
    s = t;
  }
  return s + c;
}

/** Mean, with a correction pass so that large offsets cost no digits. */
export function mean(x: readonly number[]): number {
  const m = sum(x) / x.length;
  return m + sum(x.map((v) => v - m)) / x.length;
}

export interface Moments {
  n: number;
  mean: number;
  /** Sum of squared deviations from the mean. */
  ss: number;
  variance: number;
  sd: number;
}

/** Works on differences from the first value, so data like 1e12 + 0.1 keep their digits. */
export function moments(x: readonly number[]): Moments {
  const n = x.length;
  const shift = x[0];
  const d = x.map((v) => v - shift);
  const md = mean(d);
  const dev = d.map((v) => v - md);
  const ss = Math.max(0, sum(dev.map((v) => v * v)) - sum(dev) ** 2 / n);
  const variance = n > 1 ? ss / (n - 1) : NaN;
  return { n, mean: shift + md, ss, variance, sd: Math.sqrt(variance) };
}

export function sorted(x: readonly number[]): number[] {
  return Array.from(Float64Array.from(x).sort());
}

export function median(x: readonly number[]): number {
  return medianSorted(sorted(x));
}
export function medianSorted(s: readonly number[]): number {
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}

/** True when a spread is only rounding noise next to the size of the values. */
export function isNegligible(spread: number, scale: number): boolean {
  return !(spread > 10 * 2.220446049250313e-16 * Math.abs(scale));
}

/**
 * Decimal places to which arithmetic on these values can be trusted. When every
 * value is a decimal number of modest length (112.4, or 250.5 lb x 0.45359237),
 * that is the longest one's places: sums and differences have no more. Otherwise
 * (112.4 / 18.0182) it is a grid of 1e-11 to 1e-10 of the typical size, far
 * above rounding noise and far below any real difference.
 */
export function trustedDecimals(values: readonly number[]): number {
  const sizes = values.filter((v) => v !== 0 && Number.isFinite(v)).map(Math.abs);
  if (sizes.length === 0) return 0;
  let most = 0;
  for (const v of sizes) {
    let k = 0;
    // Close enough: the noise of a stored value, or of a difference between much
    // larger ones, provided it is minute next to both the last place and the value.
    while (Math.abs(v - Number(v.toFixed(k))) > Math.max(1e-15 * v, Math.min(1e-8 * 10 ** -k, 1e-9 * v))) {
      k++;
      // Finer than 1e-13 of the value proves nothing.
      if (k > 100 || 10 ** -k < 1e-13 * v) return Math.min(100, Math.max(0, 11 - Math.ceil(Math.log10(median(sizes)))));
    }
    most = Math.max(most, k);
  }
  return most;
}

/**
 * Rounds away floating-point noise so that equal results are equal numbers:
 * 5.1 - 5.0 and 0.4 - 0.3 both become 0.1. Same as R's round(x, k).
 */
export function settle(x: readonly number[], decimals = trustedDecimals(x)): number[] {
  if (decimals >= 100) return [...x]; // toFixed stops there; such values are left alone
  return x.map((v) => Number(v.toFixed(decimals)) + 0); // + 0 turns -0 into 0
}

export interface Ranks {
  /** Mid-ranks in input order. */
  ranks: number[];
  /** Sizes of the runs of equal values. */
  tieSizes: number[];
  /** Sum of t^3 - t over tied runs. */
  tieTerm: number;
  hasTies: boolean;
}

export function rank(x: readonly number[]): Ranks {
  const order = x.map((_, i) => i).sort((a, b) => x[a] - x[b]);
  const ranks = new Array<number>(x.length);
  const tieSizes: number[] = [];
  let tieTerm = 0;
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j + 1 < order.length && x[order[j + 1]] === x[order[i]]) j++;
    const t = j - i + 1;
    for (let k = i; k <= j; k++) ranks[order[k]] = (i + j) / 2 + 1;
    tieSizes.push(t);
    tieTerm += t * t * t - t;
    i = j + 1;
  }
  return { ranks, tieSizes, tieTerm, hasTies: tieTerm > 0 };
}

/** How a rank test's approximate p-value was found, and why R's version matters in small samples. */
export function approximationChoice(continuity: boolean, small: boolean, because: readonly string[]): string {
  return (
    `normal approximation with tie correction, continuity correction: ${continuity ? "yes (R default)" : "no (as SPSS)"}` +
    (small && because.length
      ? `; used in this small sample because there are ${because.join(" and ")}, as R does up to version 4.5. R 4.6 and later give an exact p-value here, which can differ a little (exact = FALSE gives this one)`
      : "")
  );
}

/**
 * Exact distribution of the sum of m scores drawn without replacement.
 * Scores are non-negative integers. Entry s is P(sum = s). Only additions are
 * used, so small tail probabilities keep full relative accuracy.
 */
export function subsetSumDistribution(scores: readonly number[], m: number): Float64Array {
  const top = sorted(scores)
    .slice(scores.length - m)
    .reduce((a, b) => a + b, 0);
  const width = top + 1;
  // table[j * width + s] = number of j-subsets with sum s, scaled as we go.
  const table = new Float64Array((m + 1) * width);
  table[0] = 1;
  let seen = 0;
  for (const s of scores) {
    seen++;
    for (let j = Math.min(m, seen); j >= 1; j--) {
      const to = j * width;
      const from = (j - 1) * width;
      for (let v = top; v >= s; v--) table[to + v] += table[from + v - s];
    }
  }
  const out = table.slice(m * width);
  let total = 0;
  for (const v of out) total += v;
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

/** Exact distribution of the sum of scores when each is included with chance 1/2. */
export function signSumDistribution(scores: readonly number[]): Float64Array {
  const top = scores.reduce((a, b) => a + b, 0);
  const out = new Float64Array(top + 1);
  out[0] = 1;
  let reach = 0;
  for (const s of scores) {
    reach += s;
    for (let v = reach; v >= 0; v--) out[v] = (out[v] + (v >= s ? out[v - s] : 0)) / 2;
  }
  return out;
}

/** P(S <= s) and P(S >= s) from a probability array. */
export function tailsAt(dist: Float64Array, s: number): { atMost: number; atLeast: number } {
  let atMost = 0;
  let atLeast = 0;
  for (let i = 0; i <= Math.min(s, dist.length - 1); i++) atMost += dist[i];
  for (let i = dist.length - 1; i >= Math.max(0, s); i--) atLeast += dist[i];
  return { atMost, atLeast };
}

/** Smallest s with P(S <= s) >= p, with R's small tolerance. */
export function quantileOf(dist: Float64Array, p: number): number {
  let acc = 0;
  for (let i = 0; i < dist.length; i++) {
    acc += dist[i];
    if (acc >= p * (1 - 1e-14)) return i;
  }
  return dist.length - 1;
}

/**
 * Order statistics of all pairwise values f(i, j), j >= start(i), where f rises
 * with i and with j. Finds them without storing the pairs, so large groups work.
 */
export class PairwiseOrder {
  readonly count: number;
  private readonly low: number;
  private readonly high: number;

  constructor(
    private readonly rows: number,
    private readonly cols: number,
    private readonly start: (i: number) => number,
    private readonly f: (i: number, j: number) => number,
  ) {
    let count = 0;
    let low = Infinity;
    let high = -Infinity;
    for (let i = 0; i < rows; i++) {
      count += cols - start(i);
      low = Math.min(low, f(i, start(i)));
      high = Math.max(high, f(i, cols - 1));
    }
    this.count = count;
    this.low = low;
    this.high = high;
  }

  /** How many pairs are <= d, and the smallest pair above d. */
  private scan(d: number): { atMost: number; next: number } {
    let atMost = 0;
    let next = Infinity;
    let c = this.cols;
    for (let i = 0; i < this.rows; i++) {
      while (c > 0 && this.f(i, c - 1) > d) c--;
      const s = this.start(i);
      if (c > s) atMost += c - s;
      const j = Math.max(c, s);
      if (j < this.cols) next = Math.min(next, this.f(i, j));
    }
    return { atMost, next };
  }

  /** k-th smallest pair, k from 1 to count. */
  kth(k: number): number {
    let lo = this.low;
    if (this.scan(lo).atMost >= k) return lo;
    let hi = this.high;
    const tol = 2 ** -50 * Math.max(Math.abs(lo), Math.abs(hi));
    while (hi - lo > tol) {
      const mid = lo + (hi - lo) / 2;
      if (mid <= lo || mid >= hi) break;
      if (this.scan(mid).atMost >= k) hi = mid;
      else lo = mid;
    }
    return this.scan(lo).next;
  }

  median(): number {
    const n = this.count;
    return n % 2 ? this.kth((n + 1) / 2) : (this.kth(n / 2) + this.kth(n / 2 + 1)) / 2;
  }
}

/** All differences x - y. Both inputs must be sorted. */
export function differencesOrder(x: readonly number[], y: readonly number[]): PairwiseOrder {
  const m = y.length;
  return new PairwiseOrder(x.length, m, () => 0, (i, j) => x[i] - y[m - 1 - j]);
}

/** All averages (x_i + x_j) / 2 with i <= j. Input must be sorted. */
export function walshOrder(x: readonly number[]): PairwiseOrder {
  return new PairwiseOrder(x.length, x.length, (i) => i, (i, j) => (x[i] + x[j]) / 2);
}

/**
 * Confidence limits obtained by inverting a rank test with a normal
 * approximation. `z(k)` is the corrected z when k pairs lie at or below the
 * shift; the limit is the pair where it crosses the critical value.
 */
export function invertRankTest(
  order: PairwiseOrder,
  centre: number,
  sigma: number,
  correction: number,
  crit: number,
): { low: number; high: number } {
  const N = order.count;
  const z = (k: number): number => {
    const d = N - k - centre;
    return (d - Math.sign(d) * correction) / sigma;
  };
  const cross = (target: number): number => {
    let lo = 0; // z(lo) > target
    let hi = N; // z(hi) <= target
    if (!(z(0) > target)) return order.kth(1);
    if (!(z(N) <= target)) return order.kth(N);
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (z(mid) > target) lo = mid;
      else hi = mid;
    }
    return order.kth(hi);
  };
  return { low: cross(crit), high: cross(-crit) };
}

// ── Multiple comparisons ───────────────────────────────────────────────────

export type AdjustMethod = "none" | "bonferroni" | "holm" | "bh";

export const ADJUST_LABEL: Record<AdjustMethod, string> = {
  none: "no adjustment for multiple comparisons",
  bonferroni: "Bonferroni adjustment",
  holm: "Holm adjustment",
  bh: "Benjamini-Hochberg false discovery rate adjustment",
};

/** Adjusted p-values, the same as R's p.adjust. */
export function pAdjust(p: readonly number[], method: AdjustMethod, m = p.length): number[] {
  if (method === "none") return [...p];
  if (method === "bonferroni") return p.map((v) => Math.min(1, v * m));
  const out = new Array<number>(p.length);
  if (method === "holm") {
    const order = p.map((_, i) => i).sort((a, b) => p[a] - p[b]);
    let run = 0;
    order.forEach((idx, i) => {
      run = Math.max(run, Math.min(1, (m - i) * p[idx]));
      out[idx] = run;
    });
    return out;
  }
  const order = p.map((_, i) => i).sort((a, b) => p[b] - p[a]);
  let run = 1;
  order.forEach((idx, i) => {
    run = Math.min(run, (m / (p.length - i)) * p[idx]);
    out[idx] = run;
  });
  return out;
}

// ── Building results ───────────────────────────────────────────────────────

export const DEFAULT_LEVEL = 0.95;

export function interval(low: number, high: number, level: number): Interval {
  return { low, high, level };
}

/** Below this true coverage a rank-based interval says nothing useful and is not shown. */
export const MIN_COVERAGE = 0.5;

export function percent(level: number): string {
  return `${Number((level * 100).toFixed(2))}%`;
}

export function refuse(
  method: string,
  label: string,
  n: number,
  reason: string,
  details: Record<string, unknown> = {},
  warnings: string[] = [],
): StatResult {
  return {
    method,
    label,
    n,
    estimates: [],
    details: stripNaN(details),
    choices: [],
    assumptions: [],
    warnings,
    status: "refused",
    refusal: reason,
  };
}

type Draft = Omit<StatResult, "status" | "warnings" | "choices" | "assumptions" | "details"> &
  Partial<Pick<StatResult, "warnings" | "choices" | "assumptions" | "details">>;

/**
 * Last gate before a result leaves the engine: a NaN anywhere that would be
 * printed turns the whole result into a refusal, and estimates that could not
 * be computed are dropped with a warning.
 */
export function finish(draft: Draft): StatResult {
  const warnings = [...(draft.warnings ?? [])];
  const bad =
    (draft.p !== undefined && Number.isNaN(draft.p)) ||
    (draft.statistic !== undefined && Number.isNaN(draft.statistic.value));
  if (bad) {
    return refuse(
      draft.method,
      draft.label,
      draft.n,
      "The test cannot be calculated for these data.",
      draft.details ?? {},
      warnings,
    );
  }
  const estimates: Estimate[] = [];
  for (const e of draft.estimates) {
    if (Number.isNaN(e.value)) {
      warnings.push(`${e.label} could not be calculated.`);
      continue;
    }
    const copy: Estimate = { ...e };
    if (copy.se !== undefined && Number.isNaN(copy.se)) delete copy.se;
    if (copy.p !== undefined && Number.isNaN(copy.p)) delete copy.p;
    if (copy.ci && (Number.isNaN(copy.ci.low) || Number.isNaN(copy.ci.high))) {
      delete copy.ci;
      warnings.push(`The confidence interval for ${e.label} could not be calculated.`);
    }
    estimates.push(copy);
  }
  return {
    ...draft,
    estimates,
    details: stripNaN(draft.details ?? {}),
    choices: draft.choices ?? [],
    assumptions: draft.assumptions ?? [],
    warnings,
    status: "ok",
  };
}

/** Replace NaN by null anywhere inside details, so it can never be printed. */
function stripNaN(details: Record<string, unknown>): Record<string, unknown> {
  const walk = (v: unknown): unknown => {
    if (typeof v === "number") return Number.isNaN(v) ? null : v;
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === "object") {
      return Object.fromEntries(Object.entries(v).map(([k, w]) => [k, walk(w)]));
    }
    return v;
  };
  return walk(details) as Record<string, unknown>;
}

export function groupLabels(n: number, labels?: readonly string[]): string[] {
  return Array.from({ length: n }, (_, i) => labels?.[i] ?? `Group ${i + 1}`);
}
