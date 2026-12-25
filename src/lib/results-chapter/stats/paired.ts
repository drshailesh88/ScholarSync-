/** The same people measured more than once. */
import type { StatResult } from "../types";
import { betaTails, pchisq, pf, pnorm, ptTwoSided, qbeta, qnorm, qt } from "./distributions";
import { summarise, type QuartileType } from "./descriptive";
import { noncentralityInterval, type RankTestMode } from "./compare";
import {
  ADJUST_LABEL,
  DEFAULT_LEVEL,
  MIN_COVERAGE,
  approximationChoice,
  completeRows,
  finish,
  groupLabels,
  interval,
  invertRankTest,
  isNegligible,
  mean,
  moments,
  pAdjust,
  percent,
  quantileOf,
  rank,
  refuse,
  settle,
  signSumDistribution,
  sorted,
  sum,
  tailsAt,
  trustedDecimals,
  walshOrder,
  type AdjustMethod,
  type Nums,
} from "./support";

export interface PairedOptions {
  confLevel?: number;
  labels?: readonly [string, string];
  quartileType?: QuartileType;
}

function describePair(a: number[], b: number[], labels: string[], quartileType?: QuartileType) {
  return [a, b, a.map((v, i) => v - b[i])].map((v, i) => ({
    label: i < 2 ? labels[i] : "Difference",
    ...summarise(v, { quartileType }),
  }));
}

/** Paired t test of mean(x - y). Pairs with a missing value are dropped. */
export function pairedT(x: Nums, y: Nums, opts: PairedOptions = {}): StatResult {
  const method = "paired_t";
  const label = "Paired t test";
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  const names = groupLabels(2, opts.labels);
  const { rows, missing } = completeRows([x, y]);
  const n = rows.length;
  if (n < 2) return refuse(method, label, n, "Needs at least 2 complete pairs.", { missing });
  const a = rows.map((r) => r[0]);
  const b = rows.map((r) => r[1]);
  const d = a.map((v, i) => v - b[i]);
  const details: Record<string, unknown> = {
    groups: describePair(a, b, names, opts.quartileType),
    missing,
  };
  const m = moments(d);
  const se = m.sd / Math.sqrt(n);
  if (isNegligible(se, Math.max(...a.map(Math.abs), ...b.map(Math.abs)))) {
    return refuse(method, label, n, "Every pair has the same difference, so there is no spread to test against.", details);
  }
  const t = m.mean / se;
  const half = qt((1 + level) / 2, n - 1) * se;
  const ncp = noncentralityInterval(t, n - 1, level);
  const ma = moments(a);
  const mb = moments(b);
  const root = Math.sqrt(n);
  details.cohensDav = m.mean / Math.sqrt((ma.variance + mb.variance) / 2);
  return finish({
    method,
    label,
    n,
    statistic: { name: "t", value: t, df: n - 1 },
    p: ptTwoSided(t, n - 1),
    estimates: [
      {
        name: "mean_difference",
        label: `Mean difference (${names[0]} − ${names[1]})`,
        value: m.mean,
        se,
        ci: interval(m.mean - half, m.mean + half, level),
      },
      {
        name: "cohens_dz",
        label: "Cohen's d for paired data",
        value: m.mean / m.sd,
        ci: interval(ncp.low / root, ncp.high / root, level),
      },
    ],
    details,
    choices: [
      `difference is ${names[0]} minus ${names[1]}`,
      "two-sided",
      "Cohen's d divides by the SD of the differences (dz)",
    ],
    warnings: missing ? [`${missing} pairs with a missing value were left out.`] : [],
  });
}

// ── Wilcoxon signed-rank ───────────────────────────────────────────────────

export interface SignedRankOptions extends PairedOptions {
  /** "auto" follows R: exact below 50 non-zero pairs with no ties and no zeros. */
  mode?: RankTestMode;
  /** Continuity correction in the normal approximation. R: yes. SPSS: no. */
  continuity?: boolean;
}

export function wilcoxonSignedRank(x: Nums, y: Nums, opts: SignedRankOptions = {}): StatResult {
  const method = "wilcoxon_signed_rank";
  const label = "Wilcoxon signed-rank test";
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  const mode = opts.mode ?? "auto";
  const continuity = opts.continuity ?? true;
  const names = groupLabels(2, opts.labels);
  const { rows, missing } = completeRows([x, y]);
  if (rows.length === 0) {
    return refuse(method, label, 0, "There are no complete pairs.", { missing });
  }
  const a = rows.map((r) => r[0]);
  const b = rows.map((r) => r[1]);
  // Without rounding, 0.3 - 0.2 and 5.1 - 5.0 would not tie, and a change of nothing might not be zero.
  const decimals = trustedDecimals([...a, ...b]);
  const all = settle(a.map((v, i) => v - b[i]), decimals);
  const d = all.filter((v) => v !== 0);
  const n = d.length;
  const zeros = all.length - n;
  const details: Record<string, unknown> = {
    groups: describePair(a, b, names, opts.quartileType),
    missing,
    zeroDifferences: zeros,
    differenceDecimals: decimals,
    positive: d.filter((v) => v > 0).length,
    negative: d.filter((v) => v < 0).length,
  };
  if (n === 0) {
    return refuse(method, label, rows.length, "Every pair is identical, so there are no differences to rank.", details);
  }
  const r = rank(d.map(Math.abs));
  const V = sum(r.ranks.filter((_, i) => d[i] > 0));
  const centre = (n * (n + 1)) / 4;
  const sigma = Math.sqrt((n * (n + 1) * (2 * n + 1)) / 24 - r.tieTerm / 48);
  const dev = V - centre;
  const z = dev / sigma;
  const zc = (dev - Math.sign(dev) * 0.5) / sigma;
  const pAsym = Math.min(1, 2 * pnorm(-Math.abs(z)));
  const pAsymCorrected = Math.min(1, 2 * pnorm(Math.sign(dev) * zc, false));
  const warnings: string[] = [];
  let exact = mode === "exact" || (mode === "auto" && n < 50 && !r.hasTies && zeros === 0);
  if (exact && n > 500) {
    exact = false;
    warnings.push("Too many pairs for an exact p-value; the normal approximation was used.");
  }
  let pExact: number | null = null;
  if (exact) {
    const mult = r.hasTies ? 2 : 1;
    const dist = signSumDistribution(r.ranks.map((v) => Math.round(v * mult)));
    const t = tailsAt(dist, Math.round(V * mult));
    pExact = Math.min(1, 2 * Math.min(t.atMost, t.atLeast));
  }
  const order = walshOrder(sorted(d));
  const alpha = 1 - level;
  let low = NaN;
  let high = NaN;
  let ciLevel = level;
  if (exact && !r.hasTies && zeros === 0) {
    const dist = signSumDistribution(r.ranks);
    const qu = Math.max(1, quantileOf(dist, alpha / 2));
    low = order.kth(qu);
    high = order.kth(order.count - qu + 1);
    const achieved = 1 - 2 * tailsAt(dist, qu - 1).atMost;
    if (achieved < level - alpha / 2) ciLevel = achieved;
  } else {
    // As R: widen alpha until the normal approximation can reach it.
    const zAt = (shift: number): number => {
      const e = settle(d.map((v) => v - shift), decimals).filter((v) => v !== 0);
      const m = e.length;
      if (m === 0) return NaN;
      const q = rank(e.map(Math.abs));
      const dv = sum(q.ranks.filter((_, i) => e[i] > 0)) - (m * (m + 1)) / 4;
      const s = Math.sqrt((m * (m + 1) * (2 * m + 1)) / 24 - q.tieTerm / 48);
      return (dv - (continuity ? Math.sign(dv) * 0.5 : 0)) / s;
    };
    const zMin = zAt(Math.min(...d));
    const zMax = zAt(Math.max(...d));
    if (Number.isFinite(zMin) && Number.isFinite(zMax)) {
      let used = alpha;
      while (used < 1 && (zMin < qnorm(1 - used / 2) || zMax > qnorm(used / 2))) used *= 2;
      if (used < 1) {
        const ties = rank(d).tieTerm;
        const s = Math.sqrt((n * (n + 1) * (2 * n + 1)) / 24 - ties / 48);
        const lim = invertRankTest(order, centre, s, continuity ? 0.5 : 0, qnorm(1 - used / 2));
        low = lim.low;
        high = lim.high;
      }
      if (used !== alpha) ciLevel = Math.max(0, 1 - used);
    }
  }
  if (ciLevel < MIN_COVERAGE) {
    low = NaN;
    high = NaN;
  }
  if (ciLevel !== level && !Number.isNaN(low)) {
    warnings.push(`With this few pairs the interval covers ${percent(ciLevel)}, not ${percent(level)}.`);
  }
  if (zeros) warnings.push(`${zeros} pairs with no change were left out of the ranking.`);
  if (missing) warnings.push(`${missing} pairs with a missing value were left out.`);
  Object.assign(details, {
    ranksPositive: V,
    ranksNegative: (n * (n + 1)) / 2 - V,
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
    n: rows.length,
    statistic: { name: "V", value: V },
    p: pExact ?? (continuity ? pAsymCorrected : pAsym),
    estimates: [
      {
        name: "hodges_lehmann",
        label: `Pseudo-median of the differences (${names[0]} − ${names[1]})`,
        value: order.median(),
        ci: interval(low, high, ciLevel),
      },
      {
        name: "rank_biserial",
        label: "Matched-pairs rank-biserial correlation",
        value: V / centre - 1,
      },
      { name: "r", label: "Effect size r = |Z|/√n", value: Math.abs(z) / Math.sqrt(n) },
    ],
    details,
    choices: [
      exact
        ? r.hasTies || zeros
          ? "exact permutation p-value on mid-ranks (R 4.6 and later do this; earlier versions use the normal approximation here)"
          : "exact p-value (no ties or zero differences, fewer than 50 pairs), as R does"
        : approximationChoice(continuity, mode === "auto" && n < 50, [...(r.hasTies ? ["equal differences"] : []), ...(zeros ? ["zero differences"] : [])]),
      `differences rounded to ${decimals} decimal places before ranking, so that equal changes count as ties; as R's wilcox.test(round(x - y, ${decimals}))`,
      "pairs with zero difference dropped (as SPSS and R)",
      "V is the sum of the positive ranks",
      "two-sided",
    ],
    warnings,
  });
}

// ── McNemar ────────────────────────────────────────────────────────────────

export type McNemarVariant = "corrected" | "uncorrected" | "exact";

export interface McNemarOptions {
  /** Default "corrected" (R's default). SPSS prints the exact version for 25 or fewer changes. */
  variant?: McNemarVariant;
  confLevel?: number;
  /** Category names, in table order. */
  levels?: readonly string[];
}

/** McNemar's test for a square table: rows = first occasion, columns = second. */
export function mcnemar(
  table: readonly (readonly number[])[],
  opts: McNemarOptions = {},
): StatResult {
  const variant = opts.variant ?? "corrected";
  const method = variant === "exact" ? "mcnemar_exact" : "mcnemar";
  const k = table.length;
  const label =
    k > 2 ? "McNemar-Bowker test" : variant === "exact" ? "McNemar's exact test" : "McNemar's test";
  if (k < 2 || table.some((r) => r.length !== k)) {
    return refuse(method, label, 0, "Needs the same categories on both occasions.");
  }
  if (table.some((r) => r.some((v) => !(v >= 0) || !Number.isInteger(v)))) {
    return refuse(method, label, 0, "The table must hold whole counts of 0 or more.");
  }
  const n = table.flat().reduce((p, q) => p + q, 0);
  if (n === 0) return refuse(method, label, 0, "The table is empty.");
  const pairs: [number, number][] = [];
  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) if (table[i][j] + table[j][i] > 0) pairs.push([table[i][j], table[j][i]]);
  }
  if (pairs.length === 0) {
    return refuse(method, label, n, "Nobody changed category, so there is nothing to test.");
  }
  if (k > 2) {
    if (variant === "exact") {
      return refuse(method, label, n, "The exact McNemar test is only for two categories.");
    }
    const X2 = sum(pairs.map(([b, c]) => (b - c) ** 2 / (b + c)));
    return finish({
      method,
      label,
      n,
      statistic: { name: "McNemar-Bowker chi-squared", value: X2, df: pairs.length },
      p: pchisq(X2, pairs.length, false),
      estimates: [],
      details: { observed: table.map((r) => [...r]) },
      choices: [
        "no continuity correction for more than two categories (as R)",
        ...(pairs.length < (k * (k - 1)) / 2 ? ["category pairs nobody moved between are left out of the degrees of freedom"] : []),
      ],
    });
  }
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  const [b, c] = pairs[0];
  const m = b + c;
  const plain = (b - c) ** 2 / m;
  const corrected = b === c ? 0 : (Math.abs(b - c) - 1) ** 2 / m;
  const small = Math.min(b, c);
  const pExact = Math.min(1, 2 * betaTails(0.5, 0.5, m - small, small + 1).lower);
  const X2 = variant === "uncorrected" ? plain : corrected;
  const alpha = (1 - level) / 2;
  const pl = b === 0 ? 0 : qbeta(alpha, b, c + 1);
  const pu = c === 0 ? 1 : qbeta(alpha, b + 1, c, false);
  const diff = (b - c) / n;
  const seDiff = Math.sqrt(m - (b - c) ** 2 / n) / n;
  const z = qnorm(1 - alpha);
  const names = groupLabels(2, opts.levels);
  return finish({
    method,
    label,
    n,
    statistic:
      variant === "exact" ? undefined : { name: "McNemar's chi-squared", value: X2, df: 1 },
    p: variant === "exact" ? pExact : pchisq(X2, 1, false),
    estimates: [
      {
        name: "odds_ratio_paired",
        label: `Paired odds ratio (${names[0]} → ${names[1]} against the reverse)`,
        value: c === 0 ? Infinity : b / c,
        ci: interval(pl / (1 - pl), pu === 1 ? Infinity : pu / (1 - pu), level),
      },
      {
        name: "proportion_change",
        label: `Change in proportion with ${names[1]} (second − first)`,
        value: diff,
        se: seDiff,
        ci: interval(diff - z * seDiff, diff + z * seDiff, level),
      },
    ],
    details: {
      observed: table.map((r) => [...r]),
      discordant: [b, c],
      uncorrected: { statistic: plain, p: pchisq(plain, 1, false) },
      corrected: { statistic: corrected, p: pchisq(corrected, 1, false) },
      pExact,
    },
    choices: [
      variant === "exact"
        ? "exact binomial p-value on the pairs that changed (SPSS prints this for 25 or fewer changes)"
        : `continuity correction: ${variant === "corrected" ? "yes (R default)" : "no"}`,
      "paired odds ratio with an exact (Clopper-Pearson) interval; change in proportion with a Wald interval",
    ],
    warnings:
      variant !== "exact" && m < 25
        ? [`Only ${m} people changed; the exact version is safer.`]
        : [],
  });
}

/** Cochran's Q test for the same yes/no measure on three or more occasions (columns). */
export function cochranQ(
  measures: readonly Nums[],
  opts: { labels?: readonly string[] } = {},
): StatResult {
  const method = "cochran_q";
  const label = "Cochran's Q test";
  const k = measures.length;
  const { rows, missing } = completeRows(measures);
  const n = rows.length;
  if (k < 2) return refuse(method, label, n, "Needs at least two occasions.");
  if (n === 0) return refuse(method, label, 0, "No one has every measurement.", { missing });
  if (rows.some((r) => r.some((v) => v !== 0 && v !== 1))) {
    return refuse(method, label, n, "Every value must be 0 or 1.");
  }
  const cols = measures.map((_, j) => rows.reduce((s, r) => s + r[j], 0));
  const rowTotals = rows.map((r) => r.reduce((s, v) => s + v, 0));
  const T = cols.reduce((s, v) => s + v, 0);
  const den = k * T - rowTotals.reduce((s, v) => s + v * v, 0);
  const names = groupLabels(k, opts.labels);
  const details = {
    missing,
    groups: names.map((l, j) => ({ label: l, n, count: cols[j], proportion: cols[j] / n })),
  };
  if (den === 0) return refuse(method, label, n, "Nobody changed between occasions, so there is nothing to test.", details);
  const Q = ((k - 1) * (k * cols.reduce((s, v) => s + v * v, 0) - T * T)) / den;
  return finish({
    method,
    label,
    n,
    statistic: { name: "Q", value: Q, df: k - 1 },
    p: pchisq(Q, k - 1, false),
    estimates: [],
    details,
    choices: ["chi-square approximation", "only people with every measurement are used"],
    warnings: missing ? [`${missing} people with a missing measurement were left out.`] : [],
  });
}

// ── Friedman ───────────────────────────────────────────────────────────────

export function friedman(
  measures: readonly Nums[],
  opts: { labels?: readonly string[]; quartileType?: QuartileType } = {},
): StatResult {
  const method = "friedman";
  const label = "Friedman test";
  const k = measures.length;
  const { rows, missing } = completeRows(measures);
  const n = rows.length;
  if (k < 2) return refuse(method, label, n, "Needs at least two occasions.");
  if (n < 2) return refuse(method, label, n, "Needs at least 2 people with every measurement.", { missing });
  const names = groupLabels(k, opts.labels);
  const decimals = trustedDecimals(rows.flat());
  const ranks = rows.map((r) => rank(settle(r, decimals)));
  const total = measures.map((_, j) => sum(ranks.map((r) => r.ranks[j])));
  const ties = ranks.reduce((s, r) => s + r.tieTerm, 0);
  const den = n * k * (k + 1) - ties / (k - 1);
  const details = {
    missing,
    groups: names.map((l, j) => ({ label: l, ...summarise(rows.map((r) => r[j]), opts) })),
    meanRanks: total.map((v) => v / n),
  };
  if (den <= 1e-9 * n * k * (k + 1)) {
    return refuse(method, label, n, "Everyone has the same value on every occasion.", details);
  }
  const Q = (12 * sum(total.map((v) => (v - (n * (k + 1)) / 2) ** 2))) / den;
  return finish({
    method,
    label,
    n,
    statistic: { name: "Friedman chi-squared", value: Q, df: k - 1 },
    p: pchisq(Q, k - 1, false),
    estimates: [{ name: "kendalls_w", label: "Kendall's W", value: Q / (n * (k - 1)) }],
    details,
    choices: ["corrected for ties", "chi-square approximation", "only people with every measurement are used"],
    warnings: missing ? [`${missing} people with a missing measurement were left out.`] : [],
  });
}

// ── Repeated-measures ANOVA ────────────────────────────────────────────────

export type SphericityCorrection = "auto" | "none" | "greenhouse_geisser" | "huynh_feldt";

export interface RmAnovaOptions {
  labels?: readonly string[];
  /** Independent group of each row, for a groups x time analysis. */
  group?: readonly (string | number | null | undefined)[];
  /**
   * "auto": none when Mauchly's p >= .05; otherwise Greenhouse-Geisser when its
   * epsilon is below .75 and Huynh-Feldt above.
   */
  correction?: SphericityCorrection;
  quartileType?: QuartileType;
}

export interface RmEffect {
  term: "time" | "group" | "group_by_time";
  label: string;
  ss: number;
  ssError: number;
  df: number;
  dfError: number;
  F: number;
  /** With no sphericity correction. */
  p: number;
  pGG: number | null;
  pHF: number | null;
  /** After the chosen correction. */
  dfUsed: number;
  dfErrorUsed: number;
  pUsed: number;
  partialEtaSquared: number;
  generalizedEtaSquared: number;
}

/**
 * One within-person factor, optionally crossed with one between-person factor
 * (type III sums of squares). With a group the headline is group x time.
 */
export function rmAnova(measures: readonly Nums[], opts: RmAnovaOptions = {}): StatResult {
  const method = "rm_anova";
  const label = opts.group ? "Mixed ANOVA (group × time)" : "Repeated-measures ANOVA";
  const k = measures.length;
  if (k < 2) return refuse(method, label, 0, "Needs at least two occasions.");
  const len = Math.max(...measures.map((c) => c.length));
  const rows: number[][] = [];
  const who: (string | number)[] = [];
  for (let i = 0; i < len; i++) {
    const row = completeRows(measures.map((c) => [c[i]])).rows[0];
    const g = opts.group ? opts.group[i] : 0;
    if (row && g !== null && g !== undefined) {
      rows.push(row);
      who.push(g);
    }
  }
  const missing = len - rows.length;
  const N = rows.length;
  if (N < 2) return refuse(method, label, N, "Needs at least 2 people with every measurement.", { missing });
  const names = groupLabels(k, opts.labels);
  const levels = [...new Set(who)].sort((a, b) =>
    typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b)),
  );
  const g = levels.length;
  if (opts.group && g < 2) return refuse(method, label, N, "Everyone is in the same group.", { missing });
  const dfe = N - g;
  if (dfe < 1) return refuse(method, label, N, "Each group has only one person.", { missing });

  const shift = rows[0][0];
  const p = k - 1;
  // Normalised Helmert contrasts: rows of C are orthonormal and sum to zero.
  const C = Array.from({ length: p }, (_, i) => {
    const s = Math.sqrt((i + 1) * (i + 2));
    return names.map((__, j) => (j <= i ? 1 / s : j === i + 1 ? -(i + 1) / s : 0));
  });
  const scored = rows.map((r) => C.map((c) => sum(c.map((w, j) => w * (r[j] - shift)))));
  const member = levels.map((l) => who.flatMap((v, i) => (v === l ? [i] : [])));
  const ng = member.map((m) => m.length);
  const gm = member.map((m) => C.map((_, a) => mean(m.map((i) => scored[i][a]))));
  const grand = C.map((_, a) => mean(scored.map((s) => s[a])));
  const E = C.map(() => C.map(() => 0));
  member.forEach((m, gi) => {
    for (let a = 0; a < p; a++) {
      for (let b = a; b < p; b++) {
        E[a][b] += sum(m.map((i) => (scored[i][a] - gm[gi][a]) * (scored[i][b] - gm[gi][b])));
        E[b][a] = E[a][b];
      }
    }
  });
  const trace = sum(E.map((r, a) => r[a]));
  const avg = rows.map((r) => mean(r.map((v) => v - shift)));
  const avgG = member.map((m) => mean(m.map((i) => avg[i])));
  const ssSubjects = k * sum(member.map((m, gi) => sum(m.map((i) => (avg[i] - avgG[gi]) ** 2))));

  const details: Record<string, unknown> = {
    missing,
    groups: levels.flatMap((l, gi) =>
      names.map((nm, j) => ({
        label: opts.group ? `${l}: ${nm}` : nm,
        ...(opts.group ? { group: l, occasion: nm } : {}),
        ...summarise(member[gi].map((i) => rows[i][j]), opts),
      })),
    ),
  };
  const scale = Math.max(...rows.flat().map((v) => Math.abs(v - shift)));
  if (isNegligible(Math.sqrt(trace / (dfe * p)), scale)) {
    return refuse(method, label, N, "Everyone changes by exactly the same amount, so there is no spread to test against.", details);
  }

  // Sphericity.
  let traceSq = 0;
  for (const r of E) for (const v of r) traceSq += v * v;
  const gg = (trace * trace) / (p * traceSq);
  const hf = ((dfe + 1) * p * gg - 2) / (p * (dfe - p * gg));
  const hfUsed = Number.isFinite(hf) && hf > 0 ? Math.min(1, hf) : 1;
  let mauchly: { W: number; p: number; statistic: number; df: number } | null = null;
  if (p > 1 && dfe >= p) {
    const logDet = logDeterminant(E);
    if (logDet !== null) {
      const logW = logDet - p * Math.log(trace / p);
      const rho = 1 - (2 * p * p + p + 2) / (6 * p * dfe);
      // R's mauchly.test (and car) put 3 * k here where the formula has 3 * p;
      // kept so that our R script gives the same p-value.
      const w2 =
        ((p + 2) * (p - 1) * (p - 2) * (2 * p ** 3 + 6 * p * p + 3 * k + 2)) /
        (288 * (dfe * p * rho) ** 2);
      const z = -dfe * rho * logW;
      const f = (p * (p + 1)) / 2 - 1;
      const p1 = pchisq(z, f, false);
      mauchly = { W: Math.exp(logW), statistic: z, df: f, p: Math.min(1, Math.max(0, p1 + w2 * (pchisq(z, f + 4, false) - p1))) };
    }
  }
  const asked = opts.correction ?? "auto";
  let used: Exclude<SphericityCorrection, "auto"> = "none";
  if (p > 1) {
    if (asked !== "auto") used = asked;
    else if (mauchly === null) used = "greenhouse_geisser";
    else if (mauchly.p < 0.05) used = gg < 0.75 ? "greenhouse_geisser" : "huynh_feldt";
  }
  const eps = used === "none" ? 1 : used === "greenhouse_geisser" ? gg : hfUsed;

  const within = (term: RmEffect["term"], lbl: string, ss: number, df: number): RmEffect => {
    const dfError = dfe * p;
    const F = ss / df / (trace / dfError);
    const at = (e: number): number => pf(F, df * e, dfError * e, false);
    return {
      term,
      label: lbl,
      ss,
      ssError: trace,
      df,
      dfError,
      F,
      p: at(1),
      pGG: p > 1 ? at(gg) : null,
      pHF: p > 1 ? at(hfUsed) : null,
      dfUsed: df * eps,
      dfErrorUsed: dfError * eps,
      pUsed: at(eps),
      partialEtaSquared: ss / (ss + trace),
      generalizedEtaSquared: ss / (ss + trace + ssSubjects),
    };
  };
  const unweighted = C.map((_, a) => mean(gm.map((m) => m[a])));
  const scaleTime = sum(ng.map((v) => 1 / v)) / (g * g);
  const effects: RmEffect[] = [
    within("time", "Time", sum(unweighted.map((v) => v * v)) / scaleTime, p),
  ];
  if (opts.group) {
    const ssInt = sum(gm.map((m, gi) => ng[gi] * sum(m.map((v, a) => (v - grand[a]) ** 2))));
    effects.push(within("group_by_time", "Group × time", ssInt, (g - 1) * p));
    const overall = mean(avg);
    const ssG = k * sum(avgG.map((v, gi) => ng[gi] * (v - overall) ** 2));
    if (ssSubjects > 0) {
      const F = ssG / (g - 1) / (ssSubjects / dfe);
      const pv = pf(F, g - 1, dfe, false);
      effects.push({
        term: "group",
        label: "Group",
        ss: ssG,
        ssError: ssSubjects,
        df: g - 1,
        dfError: dfe,
        F,
        p: pv,
        pGG: null,
        pHF: null,
        dfUsed: g - 1,
        dfErrorUsed: dfe,
        pUsed: pv,
        partialEtaSquared: ssG / (ssG + ssSubjects),
        generalizedEtaSquared: ssG / (ssG + ssSubjects + trace),
      });
    }
  }
  const head = effects[opts.group ? 1 : 0];
  Object.assign(details, {
    effects,
    mauchly,
    epsilonGG: p > 1 ? gg : null,
    epsilonHF: p > 1 ? hf : null,
    correctionUsed: used,
  });
  const usedText = {
    none: "sphericity assumed",
    greenhouse_geisser: "Greenhouse-Geisser correction applied",
    huynh_feldt: "Huynh-Feldt correction applied",
  }[used];
  return finish({
    method,
    label,
    n: N,
    statistic: { name: "F", value: head.F, df: [head.dfUsed, head.dfErrorUsed] },
    p: head.pUsed,
    estimates: effects.map((e) => ({
      name: `partial_eta_squared_${e.term}`,
      label: `Partial eta squared, ${e.label.toLowerCase()}`,
      value: e.partialEtaSquared,
      p: e.pUsed,
    })),
    details,
    choices: [
      ...(p > 1 ? [usedText] : ["two occasions, so sphericity does not apply"]),
      ...(asked === "auto" && p > 1
        ? ["correction chosen by Mauchly's test: none if p ≥ .05, else Greenhouse-Geisser if ε < .75, else Huynh-Feldt"]
        : []),
      ...(opts.group ? ["type III sums of squares", "headline result is group × time"] : []),
      "only people with every measurement are used",
    ],
    assumptions:
      p > 1
        ? [
            {
              name: "Sphericity (Mauchly)",
              passed: mauchly ? mauchly.p >= 0.05 : null,
              detail: mauchly
                ? `W = ${mauchly.W.toPrecision(3)}, p = ${mauchly.p.toPrecision(3)}; ε = ${gg.toFixed(3)} (Greenhouse-Geisser).`
                : "Too few people to test sphericity.",
            },
          ]
        : [],
    warnings: missing ? [`${missing} people with a missing measurement were left out.`] : [],
  });
}

/** log determinant of a symmetric positive definite matrix by Cholesky; null if singular. */
function logDeterminant(S: readonly (readonly number[])[]): number | null {
  const n = S.length;
  const L = S.map((r) => r.map(() => 0));
  let out = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let v = S[i][j];
      for (let q = 0; q < j; q++) v -= L[i][q] * L[j][q];
      if (i === j) {
        if (!(v > 1e-12 * S[i][i])) return null;
        L[i][i] = Math.sqrt(v);
        out += Math.log(v);
      } else L[i][j] = v / L[j][j];
    }
  }
  return out;
}

// ── Pairwise follow-up ─────────────────────────────────────────────────────

export interface PairwisePairedOptions {
  test: "paired_t" | "wilcoxon_signed_rank" | "mcnemar_exact";
  adjust?: AdjustMethod;
  labels?: readonly string[];
  confLevel?: number;
  mode?: RankTestMode;
  continuity?: boolean;
}

/** Every pair of occasions compared, with adjusted p-values. */
export function pairwisePaired(measures: readonly Nums[], opts: PairwisePairedOptions): StatResult {
  const adjust = opts.adjust ?? "bonferroni";
  const names = groupLabels(measures.length, opts.labels);
  const base = { paired_t: "paired t tests", wilcoxon_signed_rank: "Wilcoxon signed-rank tests", mcnemar_exact: "exact McNemar tests" }[opts.test];
  const method = `pairwise_${opts.test}`;
  const label = `Pairwise ${base}`;
  const { rows, missing } = completeRows(measures);
  if (measures.length < 2) return refuse(method, label, rows.length, "Needs at least two occasions.");
  const col = (j: number): number[] => rows.map((r) => r[j]);
  const results: { a: string; b: string; result: StatResult }[] = [];
  for (let i = 0; i < measures.length; i++) {
    for (let j = i + 1; j < measures.length; j++) {
      const labels = [names[i], names[j]] as const;
      let result: StatResult;
      if (opts.test === "paired_t") {
        result = pairedT(col(i), col(j), { labels, confLevel: opts.confLevel });
      } else if (opts.test === "wilcoxon_signed_rank") {
        result = wilcoxonSignedRank(col(i), col(j), { labels, confLevel: opts.confLevel, mode: opts.mode, continuity: opts.continuity });
      } else {
        const t = [[0, 0], [0, 0]];
        for (const r of rows) if ((r[i] === 0 || r[i] === 1) && (r[j] === 0 || r[j] === 1)) t[r[i]][r[j]]++;
        result = mcnemar(t, { variant: "exact", confLevel: opts.confLevel });
      }
      results.push({ a: names[i], b: names[j], result });
    }
  }
  const usable = results.filter((r) => r.result.p !== undefined);
  if (usable.length === 0) {
    return refuse(method, label, rows.length, results[0].result.refusal ?? "No pair could be compared.", { missing });
  }
  // Comparisons that cannot be run still count towards the correction.
  const adj = pAdjust(usable.map((r) => r.result.p ?? 1), adjust, results.length);
  return finish({
    method,
    label,
    n: rows.length,
    estimates: usable.map((r, i) => ({
      ...r.result.estimates[opts.test === "mcnemar_exact" ? 1 : 0],
      label: `${r.a} − ${r.b}`,
      p: adj[i],
    })),
    details: {
      missing,
      comparisons: usable.map((r, i) => ({
        a: r.a,
        b: r.b,
        statistic: r.result.statistic?.value ?? null,
        p: r.result.p,
        pAdjusted: adj[i],
        ...(opts.test === "wilcoxon_signed_rank"
          ? { exact: r.result.details.exact, differenceDecimals: r.result.details.differenceDecimals }
          : {}),
      })),
      notRun: results.filter((r) => r.result.p === undefined).map((r) => ({ a: r.a, b: r.b, reason: r.result.refusal })),
    },
    choices: [
      ADJUST_LABEL[adjust],
      // How each p-value was found, and the rounding of the differences.
      ...(opts.test === "wilcoxon_signed_rank" ? new Set(usable.flatMap((r) => r.result.choices.slice(0, 2))) : []),
      "confidence intervals not adjusted",
      "only people with every measurement are used",
    ],
  });
}
