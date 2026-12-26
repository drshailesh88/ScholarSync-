/** Descriptive summaries, normality and equal-variance checks. */
import type { StatResult } from "../types";
import { pchisq, pf, pnorm, qf, qnorm, qt } from "./distributions";
import {
  DEFAULT_LEVEL,
  clean,
  finish,
  groupLabels,
  interval,
  isNegligible,
  mean,
  median,
  moments,
  percent,
  refuse,
  sorted,
  sum,
  type Nums,
} from "./support";

/** 7 is the R, Excel and Stata-like default; 6 is what SPSS and Minitab print. */
export type QuartileType = 6 | 7;

const QUARTILE_NAME: Record<QuartileType, string> = {
  6: "SPSS definition (R type 6)",
  7: "R and Excel default (type 7)",
};

/** Sample quantile. Accepts unsorted data with missing values. */
export function quantile(x: Nums, p: number, type: QuartileType = 7): number {
  return quantileSorted(sorted(clean(x).values), p, type);
}

function quantileSorted(s: readonly number[], p: number, type: QuartileType): number {
  const n = s.length;
  if (n === 0) return NaN;
  const h = type === 7 ? (n - 1) * p + 1 : (n + 1) * p;
  const fuzz = 4 * 2.220446049250313e-16;
  let j = Math.floor(h + fuzz);
  let g = h - j;
  if (Math.abs(g) < fuzz * Math.max(1, h)) g = 0;
  j = Math.min(n, Math.max(0, j));
  const lo = s[Math.max(0, j - 1)];
  const hi = s[Math.min(n - 1, j)];
  return g === 0 ? lo : lo + g * (hi - lo);
}

export interface DescribeOptions {
  quartileType?: QuartileType;
  confLevel?: number;
  label?: string;
}

/** Typed copy of what `describe` puts in `details`. Null means not defined for this n. */
export interface Summary {
  n: number;
  missing: number;
  mean: number;
  sd: number | null;
  se: number | null;
  variance: number | null;
  median: number;
  q1: number;
  q3: number;
  iqr: number;
  min: number;
  max: number;
  range: number;
  sum: number;
  /** Adjusted (G1), as printed by SPSS, SAS and Excel. */
  skewness: number | null;
  skewnessSE: number | null;
  /** Adjusted excess kurtosis (G2), as printed by SPSS, SAS and Excel. */
  kurtosis: number | null;
  kurtosisSE: number | null;
  /** Moment versions g1 and g2 (excess), without the small-sample adjustment. */
  skewnessMoment: number | null;
  kurtosisMoment: number | null;
  meanCI: { low: number; high: number; level: number } | null;
}

/** Plain numbers for a table cell; null when there is no data at all. */
export function summarise(x: Nums, opts: DescribeOptions = {}): Summary | null {
  const type = opts.quartileType ?? 7;
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  const { values, missing } = clean(x);
  const n = values.length;
  if (n === 0) return null;
  const s = sorted(values);
  const m = moments(values);
  const q1 = quantileSorted(s, 0.25, type);
  const q3 = quantileSorted(s, 0.75, type);
  const se = m.sd / Math.sqrt(n);
  const varies = n > 1 && !isNegligible(m.sd, m.mean);
  let g1: number | null = null;
  let g2: number | null = null;
  let G1: number | null = null;
  let G2: number | null = null;
  if (varies) {
    const shift = values[0];
    const dm = mean(values.map((v) => v - shift));
    const z = values.map((v) => v - shift - dm);
    const m2 = m.ss / n;
    g1 = sum(z.map((v) => v ** 3)) / n / m2 ** 1.5;
    g2 = sum(z.map((v) => v ** 4)) / n / m2 ** 2 - 3;
    if (n > 2) G1 = (g1 * Math.sqrt(n * (n - 1))) / (n - 2);
    if (n > 3) G2 = ((n - 1) / ((n - 2) * (n - 3))) * ((n + 1) * g2 + 6);
  }
  const ses = Math.sqrt((6 * n * (n - 1)) / ((n - 2) * (n + 1) * (n + 3)));
  const half = n > 1 ? qt((1 + level) / 2, n - 1) * se : NaN;
  return {
    n,
    missing,
    mean: m.mean,
    sd: n > 1 ? m.sd : null,
    se: n > 1 ? se : null,
    variance: n > 1 ? m.variance : null,
    median: quantileSorted(s, 0.5, type),
    q1,
    q3,
    iqr: q3 - q1,
    min: s[0],
    max: s[n - 1],
    range: s[n - 1] - s[0],
    sum: sum(values),
    skewness: G1,
    skewnessSE: G1 === null ? null : ses,
    kurtosis: G2,
    kurtosisSE: G2 === null ? null : 2 * ses * Math.sqrt((n * n - 1) / ((n - 3) * (n + 5))),
    skewnessMoment: g1,
    kurtosisMoment: g2,
    meanCI: n > 1 ? { low: m.mean - half, high: m.mean + half, level } : null,
  };
}

export function describe(x: Nums, opts: DescribeOptions = {}): StatResult {
  const label = opts.label ?? "Descriptive summary";
  const s = summarise(x, opts);
  if (!s) return refuse("describe", label, 0, "There are no values to summarise.");
  const type = opts.quartileType ?? 7;
  return finish({
    method: "describe",
    label,
    n: s.n,
    estimates: [
      {
        name: "mean",
        label: "Mean",
        value: s.mean,
        se: s.se ?? undefined,
        ci: s.meanCI ?? undefined,
      },
      { name: "median", label: "Median", value: s.median },
    ],
    details: { ...s, quartileType: type },
    choices: [
      `quartiles: ${QUARTILE_NAME[type]}`,
      "SD uses n - 1",
      "skewness and kurtosis: small-sample adjusted (as SPSS, SAS, Excel); kurtosis is excess, 0 for a normal curve",
    ],
    warnings: s.n === 1 ? ["Only one value, so no SD or confidence interval."] : [],
  });
}

// ── Shapiro-Wilk ───────────────────────────────────────────────────────────

function poly(c: readonly number[], x: number): number {
  let out = 0;
  for (let i = c.length - 1; i >= 0; i--) out = out * x + c[i];
  return out;
}

/** Shapiro-Wilk normality test (Royston 1995, AS R94), as in R's shapiro.test. */
export function shapiroWilk(x: Nums): StatResult {
  const method = "shapiro_wilk";
  const label = "Shapiro-Wilk test";
  const { values, missing } = clean(x);
  const n = values.length;
  if (n < 3) return refuse(method, label, n, "The Shapiro-Wilk test needs at least 3 values.");
  if (n > 5000) {
    return refuse(method, label, n, "The Shapiro-Wilk test is not defined for more than 5000 values.");
  }
  let s = sorted(values);
  const range = s[n - 1] - s[0];
  if (isNegligible(range, s[n - 1])) {
    return refuse(method, label, n, "All values are identical, so normality cannot be tested.");
  }
  const shift = s[n >> 1];
  s = s.map((v) => (v - shift) / range);

  const half = n >> 1;
  const a = new Array<number>(half);
  if (n === 3) {
    a[0] = Math.SQRT1_2;
  } else {
    const m: number[] = [];
    let summ2 = 0;
    for (let i = 0; i < half; i++) {
      m[i] = qnorm((i + 1 - 0.375) / (n + 0.25));
      summ2 += m[i] * m[i];
    }
    summ2 *= 2;
    const root = Math.sqrt(summ2);
    const rsn = 1 / Math.sqrt(n);
    const a1 = poly([0, 0.221157, -0.147981, -2.07119, 4.434685, -2.706056], rsn) - m[0] / root;
    let from: number;
    let fac: number;
    if (n > 5) {
      from = 2;
      const a2 = -m[1] / root + poly([0, 0.042981, -0.293762, -1.752461, 5.682633, -3.582633], rsn);
      fac = Math.sqrt(
        (summ2 - 2 * m[0] * m[0] - 2 * m[1] * m[1]) / (1 - 2 * a1 * a1 - 2 * a2 * a2),
      );
      a[1] = a2;
    } else {
      from = 1;
      fac = Math.sqrt((summ2 - 2 * m[0] * m[0]) / (1 - 2 * a1 * a1));
    }
    a[0] = a1;
    for (let i = from; i < half; i++) a[i] = -m[i] / fac;
  }
  const weight = (i: number): number =>
    i < half ? -a[i] : i >= n - half ? a[n - 1 - i] : 0;
  const mx = mean(s);
  let ssa = 0;
  let ssx = 0;
  let sax = 0;
  for (let i = 0; i < n; i++) {
    const w = weight(i);
    const d = s[i] - mx;
    ssa += w * w;
    ssx += d * d;
    sax += w * d;
  }
  const root = Math.sqrt(ssa * ssx);
  // 1 - W, computed without cancellation.
  const w1 = ((root - sax) * (root + sax)) / (ssa * ssx);
  const W = 1 - w1;
  let p: number;
  if (n === 3) {
    p = Math.max(0, (6 / Math.PI) * (Math.asin(Math.sqrt(W)) - Math.asin(Math.sqrt(0.75))));
  } else {
    let y = Math.log(w1);
    const lx = Math.log(n);
    let mu: number;
    let sd: number;
    let floor = false;
    if (n <= 11) {
      const gamma = poly([-2.273, 0.459], n);
      floor = y >= gamma;
      y = -Math.log(gamma - y);
      mu = poly([0.544, -0.39978, 0.025054, -6.714e-4], n);
      sd = Math.exp(poly([1.3822, -0.77857, 0.062767, -0.0020322], n));
    } else {
      mu = poly([-1.5861, -0.31082, -0.083751, 0.0038915], lx);
      sd = Math.exp(poly([-0.4803, -0.082676, 0.0030302], lx));
    }
    p = floor ? 1e-99 : pnorm((y - mu) / sd, false);
  }
  return finish({
    method,
    label,
    n,
    statistic: { name: "W", value: W },
    p,
    estimates: [],
    details: { missing },
    choices: ["Royston 1995 algorithm, as in R and SPSS"],
    warnings:
      n > 300
        ? ["With a large sample this test flags departures too small to matter; look at the plot as well."]
        : n < 20
          ? ["With a small sample this test can miss real departures from normality."]
          : [],
  });
}

// ── Equal variances ────────────────────────────────────────────────────────

interface Groups {
  values: number[][];
  labels: string[];
  missing: number;
  n: number;
}
function cleanGroups(groups: readonly Nums[], labels?: readonly string[]): Groups {
  const c = groups.map(clean);
  return {
    values: c.map((g) => g.values),
    labels: groupLabels(groups.length, labels),
    missing: c.reduce((a, g) => a + g.missing, 0),
    n: c.reduce((a, g) => a + g.values.length, 0),
  };
}

export interface GroupOptions {
  labels?: readonly string[];
}

/** Levene's test. Centre "median" is the Brown-Forsythe version (R car default). */
export function levene(
  groups: readonly Nums[],
  opts: GroupOptions & { center?: "median" | "mean" } = {},
): StatResult {
  const center = opts.center ?? "median";
  const method = center === "median" ? "brown_forsythe" : "levene";
  const label =
    center === "median" ? "Levene's test (median-centred, Brown-Forsythe)" : "Levene's test";
  const g = cleanGroups(groups, opts.labels);
  const k = g.values.length;
  if (k < 2) return refuse(method, label, g.n, "Needs at least two groups.");
  const empty = g.values.findIndex((v) => v.length === 0);
  if (empty >= 0) return refuse(method, label, g.n, `${g.labels[empty]} has no values.`);
  if (g.n - k < 1) return refuse(method, label, g.n, "Too few values in each group.");
  const z = g.values.map((v) => {
    const shift = v[0];
    const d = v.map((u) => u - shift);
    const c = center === "median" ? median(d) : mean(d);
    return d.map((u) => Math.abs(u - c));
  });
  const all = z.flat();
  const grand = mean(all);
  const means = z.map(mean);
  const between = sum(z.map((v, i) => v.length * (means[i] - grand) ** 2)) / (k - 1);
  const within = sum(z.map((v) => (v.length ? moments(v).ss : 0))) / (g.n - k);
  if (isNegligible(Math.sqrt(within), grand)) {
    return refuse(method, label, g.n, "The spread does not vary within groups, so it cannot be compared.");
  }
  const F = between / within;
  return finish({
    method,
    label,
    n: g.n,
    statistic: { name: "F", value: F, df: [k - 1, g.n - k] },
    p: pf(F, k - 1, g.n - k, false),
    estimates: [],
    details: { missing: g.missing, groupSizes: g.values.map((v) => v.length) },
    choices: [
      center === "median"
        ? "deviations from the group median (R car default); SPSS prints the mean-centred version first"
        : "deviations from the group mean (SPSS first line)",
    ],
  });
}

/** Bartlett's test of equal variances. */
export function bartlett(groups: readonly Nums[], opts: GroupOptions = {}): StatResult {
  const method = "bartlett";
  const label = "Bartlett's test";
  const g = cleanGroups(groups, opts.labels);
  const k = g.values.length;
  if (k < 2) return refuse(method, label, g.n, "Needs at least two groups.");
  const small = g.values.findIndex((v) => v.length < 2);
  if (small >= 0) {
    return refuse(method, label, g.n, `${g.labels[small]} has fewer than 2 values.`);
  }
  const mom = g.values.map(moments);
  const flat = mom.findIndex((m) => isNegligible(m.sd, m.mean));
  if (flat >= 0) {
    return refuse(method, label, g.n, `All values in ${g.labels[flat]} are identical.`);
  }
  const dfE = g.n - k;
  const pooled = sum(mom.map((m) => m.ss)) / dfE;
  const num = -sum(mom.map((m) => (m.n - 1) * Math.log(m.variance / pooled)));
  const K2 = num / (1 + (sum(mom.map((m) => 1 / (m.n - 1))) - 1 / dfE) / (3 * (k - 1)));
  return finish({
    method,
    label,
    n: g.n,
    statistic: { name: "Bartlett's K-squared", value: Math.max(0, K2), df: k - 1 },
    p: pchisq(Math.max(0, K2), k - 1, false),
    estimates: [],
    details: { missing: g.missing, variances: mom.map((m) => m.variance) },
    choices: ["sensitive to non-normal data; Levene's test is the safer check"],
  });
}

/** F test comparing two variances, with the CI of their ratio (R var.test). */
export function varianceRatio(
  x: Nums,
  y: Nums,
  opts: { confLevel?: number } = {},
): StatResult {
  const method = "variance_ratio";
  const label = "F test for equal variances";
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  const a = clean(x);
  const b = clean(y);
  const n = a.values.length + b.values.length;
  if (a.values.length < 2 || b.values.length < 2) {
    return refuse(method, label, n, "Each group needs at least 2 values.");
  }
  const ma = moments(a.values);
  const mb = moments(b.values);
  if (isNegligible(ma.sd, ma.mean) || isNegligible(mb.sd, mb.mean)) {
    return refuse(method, label, n, "All values in one group are identical.");
  }
  const F = ma.variance / mb.variance;
  const d1 = ma.n - 1;
  const d2 = mb.n - 1;
  const alpha = (1 - level) / 2;
  return finish({
    method,
    label,
    n,
    statistic: { name: "F", value: F, df: [d1, d2] },
    p: Math.min(1, 2 * Math.min(pf(F, d1, d2), pf(F, d1, d2, false))),
    estimates: [
      {
        name: "variance_ratio",
        label: "Ratio of variances",
        value: F,
        ci: interval(F / qf(alpha, d1, d2, false), F / qf(alpha, d1, d2), level),
      },
    ],
    details: { missing: a.missing + b.missing },
    choices: [`${percent(level)} confidence interval`, "two-sided"],
  });
}
