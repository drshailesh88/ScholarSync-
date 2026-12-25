/** Comparing independent groups on a numeric or ordinal outcome. */
import type { Estimate, StatResult } from "../types";
import {
  brent,
  lgamma,
  pchisq,
  pf,
  pnct,
  pnorm,
  ptTwoSided,
  ptukey,
  qnorm,
  qt,
  qtukey,
} from "./distributions";
import { summarise, type QuartileType, type Summary } from "./descriptive";
import {
  ADJUST_LABEL,
  DEFAULT_LEVEL,
  MIN_COVERAGE,
  approximationChoice,
  clean,
  differencesOrder,
  finish,
  groupLabels,
  interval,
  invertRankTest,
  isNegligible,
  moments,
  pAdjust,
  percent,
  quantileOf,
  rank,
  refuse,
  settle,
  sorted,
  subsetSumDistribution,
  sum,
  tailsAt,
  trustedDecimals,
  type AdjustMethod,
  type Moments,
  type Nums,
  type Ranks,
} from "./support";

export { pAdjust, type AdjustMethod } from "./support";

export interface TwoGroupOptions {
  confLevel?: number;
  labels?: readonly [string, string];
  quartileType?: QuartileType;
}

export type GroupSummary = Summary & { label: string };

interface Prepared {
  values: number[][];
  labels: string[];
  missing: number;
  n: number;
  summaries: GroupSummary[];
}

function prepare(
  groups: readonly Nums[],
  labels: readonly string[] | undefined,
  quartileType?: QuartileType,
): Prepared {
  const names = groupLabels(groups.length, labels);
  const cleaned = groups.map(clean);
  const summaries: GroupSummary[] = [];
  groups.forEach((g, i) => {
    const s = summarise(g, { quartileType });
    if (s) summaries.push({ label: names[i], ...s });
  });
  return {
    values: cleaned.map((c) => c.values),
    labels: names,
    missing: cleaned.reduce((a, c) => a + c.missing, 0),
    n: cleaned.reduce((a, c) => a + c.values.length, 0),
    summaries,
  };
}

/** A plain reason the groups cannot be compared, or null. */
function groupProblem(g: Prepared, minPerGroup: number): string | null {
  if (g.values.length < 2) return "Needs at least two groups.";
  const i = g.values.findIndex((v) => v.length < minPerGroup);
  if (i < 0) return null;
  const n = g.values[i].length;
  return n === 0
    ? `${g.labels[i]} has no values.`
    : `${g.labels[i]} has only ${n} value${n === 1 ? "" : "s"}; at least ${minPerGroup} are needed.`;
}

// ── Standardised mean difference with a noncentral-t interval ──────────────

/** Exact small-sample correction factor for Hedges' g. */
export function hedgesCorrection(df: number): number {
  return df > 1
    ? Math.exp(lgamma(df / 2) - lgamma((df - 1) / 2) - 0.5 * Math.log(df / 2))
    : NaN;
}

/** Limits for the noncentrality parameter behind an observed t. */
export function noncentralityInterval(
  t: number,
  df: number,
  level: number,
): { low: number; high: number } {
  const alpha = (1 - level) / 2;
  const solve = (lowerTail: boolean): number => {
    // P(T <= t) falls as the noncentrality rises.
    const f = (d: number): number => pnct(t, df, d, lowerTail) - alpha;
    const spread = 1 + Math.abs(t) / Math.sqrt(2 * df);
    let a = t;
    let step = lowerTail ? 2 * spread : -2 * spread;
    let b = a + step;
    let fb = f(b);
    for (let i = 0; i < 60 && fb > 0; i++) {
      a = b;
      step *= 1.6;
      b += step;
      fb = f(b);
    }
    return brent(f, a, b, f(a), fb, 1e-13);
  };
  return { low: solve(false), high: solve(true) };
}

/** Cohen's d (pooled SD) and Hedges' g, with exact noncentral-t intervals. */
export function standardisedDifference(a: Moments, b: Moments, level: number): Estimate[] {
  const df = a.n + b.n - 2;
  const pooled = Math.sqrt((a.ss + b.ss) / df);
  const scale = Math.sqrt(1 / a.n + 1 / b.n);
  const d = (a.mean - b.mean) / pooled;
  const j = hedgesCorrection(df);
  const ncp = noncentralityInterval(d / scale, df, level);
  return [
    {
      name: "cohens_d",
      label: "Cohen's d",
      value: d,
      ci: interval(ncp.low * scale, ncp.high * scale, level),
    },
    {
      name: "hedges_g",
      label: "Hedges' g",
      value: d * j,
      ci: interval(ncp.low * scale * j, ncp.high * scale * j, level),
    },
  ];
}

export function effectSizes(x: Nums, y: Nums, confLevel = DEFAULT_LEVEL): Estimate[] {
  const a = clean(x).values;
  const b = clean(y).values;
  if (a.length < 2 || b.length < 2) return [];
  const ma = moments(a);
  const mb = moments(b);
  if (isNegligible(Math.sqrt(ma.ss + mb.ss), Math.max(Math.abs(ma.mean), Math.abs(mb.mean)))) {
    return [];
  }
  return standardisedDifference(ma, mb, confLevel).filter((e) => !Number.isNaN(e.value));
}

// ── t tests ────────────────────────────────────────────────────────────────

export type TVariant = "student" | "welch";

/** Two-sample t test of mean(x) - mean(y). Default is Welch, as in R. */
export function tTest(
  x: Nums,
  y: Nums,
  opts: TwoGroupOptions & { variant?: TVariant } = {},
): StatResult {
  const variant = opts.variant ?? "welch";
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  const method = variant === "welch" ? "welch_t" : "student_t";
  const label = variant === "welch" ? "Welch's t test" : "Student's t test";
  const g = prepare([x, y], opts.labels, opts.quartileType);
  const problem = groupProblem(g, 2);
  const details = { groups: g.summaries, missing: g.missing };
  if (problem) return refuse(method, label, g.n, problem, details);
  const a = moments(g.values[0]);
  const b = moments(g.values[1]);
  const diff = a.mean - b.mean;
  let se: number;
  let df: number;
  if (variant === "student") {
    df = a.n + b.n - 2;
    se = Math.sqrt(((a.ss + b.ss) / df) * (1 / a.n + 1 / b.n));
  } else {
    const va = a.variance / a.n;
    const vb = b.variance / b.n;
    se = Math.sqrt(va + vb);
    df = (va + vb) ** 2 / (va ** 2 / (a.n - 1) + vb ** 2 / (b.n - 1));
  }
  if (isNegligible(se, Math.max(Math.abs(a.mean), Math.abs(b.mean)))) {
    return refuse(
      method,
      label,
      g.n,
      "Every value within each group is identical, so there is no spread to test against.",
      details,
    );
  }
  const t = diff / se;
  const half = qt((1 + level) / 2, df) * se;
  return finish({
    method,
    label,
    n: g.n,
    statistic: { name: "t", value: t, df },
    p: ptTwoSided(t, df),
    estimates: [
      {
        name: "mean_difference",
        label: `Mean difference (${g.labels[0]} − ${g.labels[1]})`,
        value: diff,
        se,
        ci: interval(diff - half, diff + half, level),
      },
      ...standardisedDifference(a, b, level),
    ],
    details,
    choices: [
      variant === "welch"
        ? "equal variances not assumed (Welch); SPSS row “Equal variances not assumed”"
        : "equal variances assumed (pooled SD); SPSS row “Equal variances assumed”",
      "two-sided",
      "Cohen's d uses the pooled SD; Hedges' g uses the exact gamma correction; intervals from the noncentral t",
    ],
  });
}

/** One-sample t test against a fixed value. */
export function oneSampleT(
  x: Nums,
  mu = 0,
  opts: { confLevel?: number } = {},
): StatResult {
  const method = "one_sample_t";
  const label = "One-sample t test";
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  const { values, missing } = clean(x);
  const n = values.length;
  if (n < 2) return refuse(method, label, n, "Needs at least 2 values.");
  const m = moments(values);
  const se = m.sd / Math.sqrt(n);
  if (isNegligible(se, m.mean)) {
    return refuse(method, label, n, "All values are identical, so there is no spread to test against.");
  }
  const t = (m.mean - mu) / se;
  const half = qt((1 + level) / 2, n - 1) * se;
  const ncp = noncentralityInterval(t, n - 1, level);
  const root = Math.sqrt(n);
  return finish({
    method,
    label,
    n,
    statistic: { name: "t", value: t, df: n - 1 },
    p: ptTwoSided(t, n - 1),
    estimates: [
      { name: "mean", label: "Mean", value: m.mean, se, ci: interval(m.mean - half, m.mean + half, level) },
      {
        name: "cohens_d",
        label: "Cohen's d",
        value: (m.mean - mu) / m.sd,
        ci: interval(ncp.low / root, ncp.high / root, level),
      },
    ],
    details: { missing, mu, sd: m.sd },
    choices: [`compared with ${mu}`, "two-sided"],
  });
}

// ── Mann-Whitney ───────────────────────────────────────────────────────────

/**
 * "auto" follows R: exact when both groups have fewer than 50 values and there
 * are no ties, otherwise the normal approximation. "exact" with ties gives the
 * exact permutation test on mid-ranks.
 */
export type RankTestMode = "auto" | "exact" | "asymptotic";

const EXACT_WORK_LIMIT = 4e8;

export interface MannWhitneyOptions extends TwoGroupOptions {
  mode?: RankTestMode;
  /** Continuity correction in the normal approximation. R: yes. SPSS: no. */
  continuity?: boolean;
}

export function mannWhitney(x: Nums, y: Nums, opts: MannWhitneyOptions = {}): StatResult {
  const method = "mann_whitney";
  const label = "Mann-Whitney U test";
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  const mode = opts.mode ?? "auto";
  const continuity = opts.continuity ?? true;
  const g = prepare([x, y], opts.labels, opts.quartileType);
  const details: Record<string, unknown> = { groups: g.summaries, missing: g.missing };
  const problem = groupProblem(g, 1);
  if (problem) return refuse(method, label, g.n, problem, details);
  // The values may themselves be computed (a change, a ratio), so noise is rounded away first.
  const decimals = trustedDecimals(g.values.flat());
  const [a, b] = g.values.map((v) => settle(v, decimals));
  const n1 = a.length;
  const n2 = b.length;
  const N = n1 + n2;
  const pairs = n1 * n2;
  const r = rank([...a, ...b]);
  if (r.tieSizes.length === 1) {
    return refuse(method, label, N, "Every value is the same, so there is nothing to rank.", details);
  }
  const R1 = sum(r.ranks.slice(0, n1));
  const U = R1 - (n1 * (n1 + 1)) / 2;
  const sigma = Math.sqrt((pairs / 12) * (N + 1 - r.tieTerm / (N * (N - 1))));
  const dev = U - pairs / 2;
  const z = dev / sigma;
  const zc = (dev - Math.sign(dev) * 0.5) / sigma;
  const pAsym = Math.min(1, 2 * pnorm(-Math.abs(z)));
  const pAsymCorrected = Math.min(1, 2 * pnorm(Math.sign(dev) * zc, false));

  const warnings: string[] = [];
  let exact = mode === "exact" || (mode === "auto" && n1 < 50 && n2 < 50 && !r.hasTies);
  const small = Math.min(n1, n2);
  if (exact && small * N * (r.hasTies ? 2 : 1) * small * N > EXACT_WORK_LIMIT) {
    exact = false;
    warnings.push("The groups are too large for an exact p-value; the normal approximation was used.");
  }
  const order = differencesOrder(sorted(a), sorted(b));
  const alpha = 1 - level;
  let pExact: number | null = null;
  let ci: { low: number; high: number };
  let ciLevel = level;
  if (exact) pExact = exactRankSum(r, n1, n2);
  if (exact && !r.hasTies) {
    const dist = subsetSumDistribution(
      Array.from({ length: N }, (_, i) => i),
      small,
    ).slice((small * (small - 1)) / 2);
    const qu = Math.max(1, quantileOf(dist, alpha / 2));
    ci = { low: order.kth(qu), high: order.kth(pairs - qu + 1) };
    const achieved = 1 - 2 * tailsAt(dist, qu - 1).atMost;
    if (achieved < MIN_COVERAGE) {
      ci = { low: NaN, high: NaN };
    } else if (achieved < level - alpha / 2) {
      warnings.push(
        `With these group sizes the widest possible interval covers ${percent(achieved)}, not ${percent(level)}.`,
      );
      ciLevel = achieved;
    }
    details.achievedConfidence = achieved;
  } else {
    const ties = rank(a).tieTerm + rank(b).tieTerm;
    const s = Math.sqrt((pairs / 12) * (N + 1 - ties / (N * (N - 1))));
    ci = s > 0
      ? invertRankTest(order, pairs / 2, s, continuity ? 0.5 : 0, qnorm(1 - alpha / 2))
      : { low: NaN, high: NaN };
  }
  const p = pExact ?? (continuity ? pAsymCorrected : pAsym);
  const rb = (2 * U) / pairs - 1;
  const seFisher = Math.sqrt((N + 1) / (3 * pairs));
  const crit = qnorm(1 - alpha / 2);
  Object.assign(details, {
    U1: U,
    U2: pairs - U,
    Umin: Math.min(U, pairs - U),
    rankSum1: R1,
    rankSum2: (N * (N + 1)) / 2 - R1,
    meanRank1: R1 / n1,
    meanRank2: ((N * (N + 1)) / 2 - R1) / n2,
    z,
    zCorrected: zc,
    pAsymptotic: pAsym,
    pAsymptoticCorrected: pAsymCorrected,
    pExact,
    exact,
    ties: r.hasTies,
  });
  return finish({
    method,
    label,
    n: N,
    statistic: { name: "U", value: U },
    p,
    estimates: [
      {
        name: "hodges_lehmann",
        label: `Median of differences (${g.labels[0]} − ${g.labels[1]})`,
        value: order.median(),
        ci: interval(ci.low, ci.high, ciLevel),
      },
      {
        name: "rank_biserial",
        label: "Rank-biserial correlation",
        value: rb,
        // With complete separation the usual interval collapses to a point.
        ci:
          Math.abs(rb) < 1
            ? interval(
                Math.tanh(Math.atanh(rb) - crit * seFisher),
                Math.tanh(Math.atanh(rb) + crit * seFisher),
                level,
              )
            : undefined,
      },
      { name: "r", label: "Effect size r = |Z|/√N", value: Math.abs(z) / Math.sqrt(N) },
      {
        name: "probability_superiority",
        label: `Chance that a value from ${g.labels[0]} exceeds one from ${g.labels[1]}`,
        value: U / pairs,
      },
    ],
    details,
    choices: [
      exact
        ? r.hasTies
          ? "exact permutation p-value on mid-ranks (R 4.6 and later do this; earlier versions use the normal approximation here)"
          : "exact p-value (no ties, small groups), as R does"
        : approximationChoice(continuity, mode === "auto" && n1 < 50 && n2 < 50, r.hasTies ? ["equal values"] : []),
      "U is reported for the first group; SPSS prints the smaller of U1 and U2",
      "difference is the Hodges-Lehmann estimate, not the difference of the two medians",
      "two-sided",
    ],
    warnings,
  });
}

/** Exact two-sided p for the rank sum, on integer (doubled when tied) scores. */
function exactRankSum(r: Ranks, n1: number, n2: number): number {
  const useFirst = n1 <= n2;
  const m = Math.min(n1, n2);
  const mult = r.hasTies ? 2 : 1;
  const scores = r.ranks.map((v) => Math.round(mult * (v - 1)));
  const obs = (useFirst ? scores.slice(0, n1) : scores.slice(n1)).reduce((s, v) => s + v, 0);
  const dist = subsetSumDistribution(scores, m);
  if (!r.hasTies) {
    const t = tailsAt(dist, obs);
    return Math.min(1, 2 * Math.min(t.atMost, t.atLeast));
  }
  const total = scores.reduce((s, v) => s + v, 0);
  // Compare |sum - expected| exactly, in integers: expected = m * total / N.
  const N = n1 + n2;
  const gap = Math.abs(obs * N - m * total);
  let p = 0;
  for (let s = 0; s < dist.length; s++) if (Math.abs(s * N - m * total) >= gap) p += dist[s];
  return Math.min(1, p);
}

// ── More than two groups ───────────────────────────────────────────────────

export interface ManyGroupOptions {
  confLevel?: number;
  labels?: readonly string[];
  quartileType?: QuartileType;
}

interface AnovaTable {
  ssBetween: number;
  ssWithin: number;
  dfBetween: number;
  dfWithin: number;
  msBetween: number;
  msWithin: number;
  F: number;
}

function anovaTable(values: readonly number[][]): AnovaTable {
  // Work on differences from one value, so a large common offset costs nothing.
  const shift = values[0][0];
  const mom = values.map((v) => moments(v.map((u) => u - shift)));
  const N = mom.reduce((s, m) => s + m.n, 0);
  const grand = sum(mom.map((m) => m.n * m.mean)) / N;
  const ssBetween = sum(mom.map((m) => m.n * (m.mean - grand) ** 2));
  const ssWithin = sum(mom.map((m) => m.ss));
  const dfBetween = values.length - 1;
  const dfWithin = N - values.length;
  const msBetween = ssBetween / dfBetween;
  const msWithin = ssWithin / dfWithin;
  return { ssBetween, ssWithin, dfBetween, dfWithin, msBetween, msWithin, F: msBetween / msWithin };
}

/** An effect size that estimates a share of variance, so it is not reported below 0. */
function shareOfVariance(name: string, value: number): { value: number; choices: string[] } {
  return value < 0
    ? { value: 0, choices: [`${name} came out slightly negative (${value.toPrecision(2)}), as it can when groups differ less than chance would give; it is shown as 0, as is usual`] }
    : { value, choices: [] };
}

/** One-way analysis of variance. */
export function anova(groups: readonly Nums[], opts: ManyGroupOptions = {}): StatResult {
  const method = "anova";
  const label = "One-way ANOVA";
  const g = prepare(groups, opts.labels, opts.quartileType);
  const details: Record<string, unknown> = { groups: g.summaries, missing: g.missing };
  const problem = groupProblem(g, 1);
  if (problem) return refuse(method, label, g.n, problem, details);
  if (g.n - g.values.length < 1) {
    return refuse(method, label, g.n, "Each group has a single value, so spread within groups is unknown.", details);
  }
  const t = anovaTable(g.values);
  const shift = g.values[0][0];
  const scale = Math.max(...g.values.flat().map((v) => Math.abs(v - shift)));
  if (isNegligible(Math.sqrt(t.msWithin), scale)) {
    return refuse(method, label, g.n, "Every value within each group is identical, so there is no spread to test against.", details);
  }
  const total = t.ssBetween + t.ssWithin;
  const omega = shareOfVariance("omega squared", (t.ssBetween - t.dfBetween * t.msWithin) / (total + t.msWithin));
  Object.assign(details, { ...t, ssTotal: total, residualSD: Math.sqrt(t.msWithin) });
  return finish({
    method,
    label,
    n: g.n,
    statistic: { name: "F", value: t.F, df: [t.dfBetween, t.dfWithin] },
    p: pf(t.F, t.dfBetween, t.dfWithin, false),
    estimates: [
      { name: "eta_squared", label: "Eta squared", value: t.ssBetween / total },
      {
        name: "omega_squared",
        label: "Omega squared",
        value: omega.value,
      },
    ],
    details,
    choices: ["equal variances assumed", ...omega.choices],
  });
}

/** Welch's ANOVA, which does not assume equal variances (R oneway.test). */
export function welchAnova(groups: readonly Nums[], opts: ManyGroupOptions = {}): StatResult {
  const method = "welch_anova";
  const label = "Welch's ANOVA";
  const g = prepare(groups, opts.labels, opts.quartileType);
  const details: Record<string, unknown> = { groups: g.summaries, missing: g.missing };
  const problem = groupProblem(g, 2);
  if (problem) return refuse(method, label, g.n, problem, details);
  const shift = g.values[0][0];
  const mom = g.values.map((v) => moments(v.map((u) => u - shift)));
  const flat = mom.findIndex((m, i) => isNegligible(m.sd, moments(g.values[i]).mean));
  if (flat >= 0) {
    return refuse(method, label, g.n, `All values in ${g.labels[flat]} are identical, so it cannot be weighted by its variance.`, details);
  }
  const k = mom.length;
  const w = mom.map((m) => m.n / m.variance);
  const W = sum(w);
  const centre = sum(mom.map((m, i) => w[i] * m.mean)) / W;
  const tmp = sum(mom.map((m, i) => (1 - w[i] / W) ** 2 / (m.n - 1))) / (k * k - 1);
  const F =
    sum(mom.map((m, i) => w[i] * (m.mean - centre) ** 2)) / ((k - 1) * (1 + 2 * (k - 2) * tmp));
  const df2 = 1 / (3 * tmp);
  const t = anovaTable(g.values);
  return finish({
    method,
    label,
    n: g.n,
    statistic: { name: "F", value: F, df: [k - 1, df2] },
    p: pf(F, k - 1, df2, false),
    estimates: [
      { name: "eta_squared", label: "Eta squared", value: t.ssBetween / (t.ssBetween + t.ssWithin) },
    ],
    details,
    choices: ["equal variances not assumed (Welch)", "eta squared from the ordinary sums of squares"],
  });
}

/** Kruskal-Wallis rank test. */
export function kruskalWallis(groups: readonly Nums[], opts: ManyGroupOptions = {}): StatResult {
  const method = "kruskal";
  const label = "Kruskal-Wallis test";
  const g = prepare(groups, opts.labels, opts.quartileType);
  const details: Record<string, unknown> = { groups: g.summaries, missing: g.missing };
  const problem = groupProblem(g, 1);
  if (problem) return refuse(method, label, g.n, problem, details);
  const r = rank(settle(g.values.flat()));
  if (r.tieSizes.length === 1) {
    return refuse(method, label, g.n, "Every value is the same, so there is nothing to rank.", details);
  }
  const N = g.n;
  const k = g.values.length;
  const meanRanks = meanRanksByGroup(g.values, r);
  const centre = (N + 1) / 2;
  const between = sum(g.values.map((v, i) => v.length * (meanRanks[i] - centre) ** 2));
  const H = ((12 / (N * (N + 1))) * between) / (1 - r.tieTerm / (N ** 3 - N));
  const eta = shareOfVariance("eta squared (H)", N > k ? (H - k + 1) / (N - k) : NaN);
  Object.assign(details, { meanRanks, ties: r.hasTies });
  return finish({
    method,
    label,
    n: N,
    statistic: { name: "H", value: H, df: k - 1 },
    p: pchisq(H, k - 1, false),
    estimates: [
      { name: "epsilon_squared", label: "Epsilon squared", value: H / (N - 1) },
      {
        name: "eta_squared_h",
        label: "Eta squared (H)",
        value: eta.value,
      },
    ],
    details,
    choices: ["corrected for ties", "chi-square approximation", ...eta.choices],
    warnings: g.values.some((v) => v.length < 5)
      ? ["A group has fewer than 5 values; the chi-square approximation is rough."]
      : [],
  });
}

function meanRanksByGroup(values: readonly number[][], r: Ranks): number[] {
  let at = 0;
  return values.map((v) => {
    const s = sum(r.ranks.slice(at, at + v.length));
    at += v.length;
    return s / v.length;
  });
}

// ── Post hoc comparisons ───────────────────────────────────────────────────

export type PostHocMethod = "tukey" | "games_howell" | "bonferroni" | "holm" | "lsd" | "dunn";

export interface PostHocOptions extends ManyGroupOptions {
  method: PostHocMethod;
  /** For Dunn's test only; default Bonferroni, as SPSS prints. */
  adjust?: AdjustMethod;
  /** For Bonferroni, Holm and LSD: pooled SD across all groups (default) or pair by pair. */
  pooled?: boolean;
}

export interface Comparison {
  a: string;
  b: string;
  /** Difference in means (a - b), or in mean ranks for Dunn. */
  difference: number;
  se: number;
  statistic: number;
  df: number | null;
  /** Unadjusted two-sided p; null where the method has no unadjusted p. */
  p: number | null;
  pAdjusted: number;
  ci: { low: number; high: number; level: number } | null;
}

const POSTHOC_LABEL: Record<PostHocMethod, string> = {
  tukey: "Tukey HSD post hoc test",
  games_howell: "Games-Howell post hoc test",
  bonferroni: "Pairwise t tests with Bonferroni adjustment",
  holm: "Pairwise t tests with Holm adjustment",
  lsd: "Pairwise t tests without adjustment (LSD)",
  dunn: "Dunn's post hoc test",
};

/** All pairwise comparisons. Each difference is first-named minus second-named. */
export function postHoc(groups: readonly Nums[], opts: PostHocOptions): StatResult {
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  const method = opts.method;
  const label = POSTHOC_LABEL[method];
  const g = prepare(groups, opts.labels, opts.quartileType);
  const details: Record<string, unknown> = { groups: g.summaries, missing: g.missing };
  const pooled = opts.pooled ?? true;
  const needTwo = method === "games_howell" || (!pooled && method !== "tukey" && method !== "dunn");
  const problem = groupProblem(g, needTwo ? 2 : 1);
  if (problem) return refuse(method, label, g.n, problem, details);
  const k = g.values.length;
  const pairs: [number, number][] = [];
  for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) pairs.push([i, j]);
  const m = pairs.length;

  let comparisons: Comparison[];
  const choices: string[] = [];
  if (method === "dunn") {
    const r = rank(settle(g.values.flat()));
    if (r.tieSizes.length === 1) {
      return refuse(method, label, g.n, "Every value is the same, so there is nothing to rank.", details);
    }
    const N = g.n;
    const mr = meanRanksByGroup(g.values, r);
    const v = (N * (N + 1)) / 12 - r.tieTerm / (12 * (N - 1));
    const raw = pairs.map(([i, j]) => {
      const difference = mr[i] - mr[j];
      const se = Math.sqrt(v * (1 / g.values[i].length + 1 / g.values[j].length));
      const z = difference / se;
      return { i, j, difference, se, z, p: Math.min(1, 2 * pnorm(-Math.abs(z))) };
    });
    const adjust = opts.adjust ?? "bonferroni";
    const adj = pAdjust(raw.map((c) => c.p), adjust);
    comparisons = raw.map((c, idx) => ({
      a: g.labels[c.i],
      b: g.labels[c.j],
      difference: c.difference,
      se: c.se,
      statistic: c.z,
      df: null,
      p: c.p,
      pAdjusted: adj[idx],
      ci: null,
    }));
    details.meanRanks = mr;
    choices.push(ADJUST_LABEL[adjust], "two-sided p-values, corrected for ties", "differences are in mean ranks");
  } else {
    if (g.n - k < 1) {
      return refuse(method, label, g.n, "Each group has a single value, so spread within groups is unknown.", details);
    }
    const shift = g.values[0][0];
    const mom = g.values.map((v) => moments(v.map((u) => u - shift)));
    const t = anovaTable(g.values);
    const byPair = method === "games_howell" || (method !== "tukey" && !pooled);
    const scale = Math.max(...g.values.flat().map((v) => Math.abs(v - shift)));
    const noSpread = byPair
      ? pairs.some(([i, j]) => isNegligible(Math.sqrt(mom[i].variance + mom[j].variance), scale))
      : isNegligible(Math.sqrt(t.msWithin), scale);
    if (noSpread) {
      return refuse(method, label, g.n, "There is no spread within the groups to test against.", details);
    }
    const raw = pairs.map(([i, j]) => {
      const A = mom[i];
      const B = mom[j];
      let se: number;
      let df: number;
      if (byPair) {
        const va = A.variance / A.n;
        const vb = B.variance / B.n;
        se = Math.sqrt(va + vb);
        df = (va + vb) ** 2 / (va ** 2 / (A.n - 1) + vb ** 2 / (B.n - 1));
      } else {
        se = Math.sqrt(t.msWithin * (1 / A.n + 1 / B.n));
        df = t.dfWithin;
      }
      const difference = A.mean - B.mean;
      return { i, j, difference, se, df, t: difference / se };
    });
    if (method === "tukey" || method === "games_howell") {
      const shared = method === "tukey" ? qtukey(1 - level, k, t.dfWithin, false) : null;
      comparisons = raw.map((c) => {
        const half = ((shared ?? qtukey(1 - level, k, c.df, false)) / Math.SQRT2) * c.se;
        return {
          a: g.labels[c.i],
          b: g.labels[c.j],
          difference: c.difference,
          se: c.se,
          statistic: c.t,
          df: c.df,
          p: null,
          pAdjusted: ptukey(Math.abs(c.t) * Math.SQRT2, k, c.df, false),
          ci: interval(c.difference - half, c.difference + half, level),
        };
      });
      choices.push(
        method === "tukey"
          ? "studentized range with the Tukey-Kramer adjustment for unequal group sizes"
          : "studentized range with Welch standard errors; equal variances not assumed",
        `simultaneous ${percent(level)} confidence intervals`,
      );
    } else {
      const adjust: AdjustMethod = method === "lsd" ? "none" : method;
      const p = raw.map((c) => ptTwoSided(c.t, c.df));
      const adj = pAdjust(p, adjust);
      const tail = (1 - level) / 2 / (method === "bonferroni" ? m : 1);
      comparisons = raw.map((c, idx) => {
        const half = qt(tail, c.df, false) * c.se;
        return {
          a: g.labels[c.i],
          b: g.labels[c.j],
          difference: c.difference,
          se: c.se,
          statistic: c.t,
          df: c.df,
          p: p[idx],
          pAdjusted: adj[idx],
          ci: interval(c.difference - half, c.difference + half, level),
        };
      });
      choices.push(
        pooled ? "SD pooled over all groups (as SPSS and R pairwise.t.test)" : "each pair uses its own SDs (Welch)",
        ADJUST_LABEL[adjust],
        method === "bonferroni"
          ? "confidence intervals widened for the number of comparisons (as SPSS)"
          : "confidence intervals not adjusted for the number of comparisons",
      );
    }
  }
  details.comparisons = comparisons;
  return finish({
    method,
    label,
    n: g.n,
    estimates: comparisons.map((c) => ({
      name: method === "dunn" ? "mean_rank_difference" : "mean_difference",
      label: `${c.a} − ${c.b}`,
      value: c.difference,
      se: c.se,
      p: c.pAdjusted,
      ci: c.ci ?? undefined,
    })),
    details,
    choices,
  });
}
