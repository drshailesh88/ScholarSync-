/** Agreement between raters or methods, and internal consistency of a scale. */
import type { Estimate, StatResult } from "../types";
import { pf, pnorm, ptTwoSided, qf, qnorm, qt } from "./distributions";
import { crossTab } from "./categorical";
import { pearsonR } from "./correlation";
import {
  DEFAULT_LEVEL,
  completeRows,
  finish,
  groupLabels,
  interval,
  isNegligible,
  mean,
  moments,
  refuse,
  sum,
  type Nums,
} from "./support";

const missingWarning = (missing: number): string[] =>
  missing ? [`${missing} rows with a missing rating were left out.`] : [];

// ── Kappa ──────────────────────────────────────────────────────────────────

export type KappaWeights = "none" | "linear" | "quadratic";

export interface KappaOptions {
  weights?: KappaWeights;
  confLevel?: number;
  levels?: readonly string[];
}

/**
 * Cohen's kappa from a square table (rows = rater 1, columns = rater 2). Keep
 * every category in the table, in order: unused ones still set the weights.
 */
export function cohenKappa(
  table: readonly (readonly number[])[],
  opts: KappaOptions = {},
): StatResult {
  const weights = opts.weights ?? "none";
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  const method = weights === "none" ? "kappa" : "weighted_kappa";
  const label = weights === "none" ? "Cohen's kappa" : `Weighted kappa (${weights} weights)`;
  const k = table.length;
  if (k < 2 || table.some((r) => r.length !== k)) {
    return refuse(method, label, 0, "Both raters must use the same list of at least two categories.");
  }
  if (table.some((r) => r.some((v) => !(v >= 0) || !Number.isInteger(v)))) {
    return refuse(method, label, 0, "The table must hold whole counts of 0 or more.");
  }
  const n = table.flat().reduce((a, b) => a + b, 0);
  if (n < 2) return refuse(method, label, n, "Needs at least 2 rated cases.");
  const p = table.map((r) => r.map((v) => v / n));
  const row = p.map(sum);
  const col = p.map((_, j) => sum(p.map((r) => r[j])));
  const w = (i: number, j: number): number => {
    if (weights === "none") return i === j ? 1 : 0;
    const d = Math.abs(i - j) / (k - 1);
    return weights === "linear" ? 1 - d : 1 - d * d;
  };
  const cells = p.flatMap((r, i) => r.map((v, j) => ({ i, j, v, w: w(i, j) })));
  const po = sum(cells.map((c) => c.v * c.w));
  const pe = sum(cells.map((c) => row[c.i] * col[c.j] * c.w));
  const details: Record<string, unknown> = {
    observed: table.map((r) => [...r]),
    levels: groupLabels(k, opts.levels),
    agreement: sum(p.map((r, i) => r[i])),
    weightedAgreement: po,
    expectedAgreement: pe,
  };
  if (1 - pe < 1e-12) {
    return refuse(method, label, n, "Both raters put everyone in the same category, so kappa is not defined.", details);
  }
  const kappa = (po - pe) / (1 - pe);
  const rowBar = row.map((_, i) => sum(col.map((c, j) => c * w(i, j))));
  const colBar = col.map((_, j) => sum(row.map((r, i) => r * w(i, j))));
  const varFull =
    (sum(cells.map((c) => c.v * (c.w - (rowBar[c.i] + colBar[c.j]) * (1 - kappa)) ** 2)) -
      (kappa - pe * (1 - kappa)) ** 2) /
    (n * (1 - pe) ** 2);
  const varNull =
    (sum(cells.map((c) => row[c.i] * col[c.j] * (c.w - (rowBar[c.i] + colBar[c.j])) ** 2)) - pe * pe) /
    (n * (1 - pe) ** 2);
  const se = Math.sqrt(Math.max(0, varFull));
  const se0 = Math.sqrt(Math.max(0, varNull));
  const h = qnorm((1 + level) / 2) * se;
  details.seNull = se0;
  if (k === 2) {
    details.pabak = 2 * po - 1;
    details.prevalenceIndex = Math.abs(p[0][0] - p[1][1]);
    details.biasIndex = Math.abs(p[0][1] - p[1][0]);
  }
  const z = se0 > 0 ? kappa / se0 : NaN;
  return finish({
    method,
    label,
    n,
    statistic: se0 > 0 ? { name: "z", value: z } : undefined,
    p: se0 > 0 ? Math.min(1, 2 * pnorm(-Math.abs(z))) : undefined,
    estimates: [
      { name: "kappa", label, value: kappa, se, ci: interval(kappa - h, Math.min(1, kappa + h), level) },
    ],
    details,
    choices: [
      ...(weights === "none" ? [] : [`${weights} weights over ${k} ordered categories`]),
      "interval from the large-sample standard error (Fleiss, Cohen and Everitt 1969), upper limit capped at 1",
      "p-value tests kappa = 0 with the null standard error (as SPSS)",
    ],
  });
}

/** Kappa straight from two columns of ratings. Give `levels` in order for weighted kappa. */
export function kappaFromRatings<T extends string | number>(
  a: readonly (T | null | undefined)[],
  b: readonly (T | null | undefined)[],
  opts: Omit<KappaOptions, "levels"> & { levels?: readonly T[] } = {},
): StatResult {
  const both = crossTab([...a, ...b], [...a, ...b]).rowLevels;
  const levels = opts.levels ?? both;
  const t = crossTab(a, b, levels, levels);
  const r = cohenKappa(t.table, { ...opts, levels: levels.map(String) });
  return {
    ...r,
    details: { ...r.details, missing: t.missing },
    warnings: [...r.warnings, ...missingWarning(t.missing)],
  };
}

/** Fleiss' kappa for three or more raters (columns); cases with a missing rating are dropped. */
export function fleissKappa<T extends string | number>(
  raters: readonly (readonly (T | null | undefined)[])[],
  opts: { confLevel?: number } = {},
): StatResult {
  const method = "fleiss_kappa";
  const label = "Fleiss' kappa";
  const m = raters.length;
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  if (m < 2) return refuse(method, label, 0, "Needs at least two raters.");
  const len = Math.max(...raters.map((r) => r.length));
  const rows: T[][] = [];
  for (let i = 0; i < len; i++) {
    const row = raters.flatMap((r) => {
      const v = r[i];
      return v === null || v === undefined ? [] : [v];
    });
    if (row.length === m) rows.push(row);
  }
  const n = rows.length;
  const missing = len - n;
  if (n < 2) return refuse(method, label, n, "Needs at least 2 fully rated cases.", { missing });
  const levels = [...new Set(rows.flat())];
  const counts = rows.map((r) => levels.map((l) => r.filter((v) => v === l).length));
  const share = levels.map((_, j) => sum(counts.map((c) => c[j])) / (n * m));
  const pe = sum(share.map((v) => v * v));
  if (levels.length < 2) {
    return refuse(method, label, n, "Every rating is the same category, so kappa is not defined.", { missing });
  }
  const po = (sum(counts.flat().map((v) => v * v)) - n * m) / (n * m * (m - 1));
  const kappa = (po - pe) / (1 - pe);
  const pq = share.map((v) => v * (1 - v));
  const S = sum(pq);
  const se =
    (Math.SQRT2 / (S * Math.sqrt(n * m * (m - 1)))) *
    Math.sqrt(Math.max(0, S * S - sum(share.map((v, i) => pq[i] * (1 - 2 * v)))));
  const z = kappa / se;
  const h = qnorm((1 + level) / 2) * se;
  return finish({
    method,
    label,
    n,
    statistic: { name: "z", value: z },
    p: Math.min(1, 2 * pnorm(-Math.abs(z))),
    estimates: [{ name: "kappa", label, value: kappa, se, ci: interval(kappa - h, Math.min(1, kappa + h), level) }],
    details: { missing, raters: m, observedAgreement: po, expectedAgreement: pe, levels: levels.map(String) },
    choices: ["standard error under kappa = 0 (Fleiss, Nee and Landis 1979), as R irr; the interval uses the same one"],
    warnings: missingWarning(missing),
  });
}

// ── Intraclass correlation ─────────────────────────────────────────────────

/** Shrout and Fleiss names; "k" is the reliability of the mean of all raters. */
export type IccForm = "ICC1" | "ICC2" | "ICC3" | "ICC1k" | "ICC2k" | "ICC3k";

const ICC_LABEL: Record<IccForm, string> = {
  ICC1: "ICC(1,1): one-way random, single rater",
  ICC2: "ICC(2,1): two-way, absolute agreement, single rater",
  ICC3: "ICC(3,1): two-way, consistency, single rater",
  ICC1k: "ICC(1,k): one-way random, mean of raters",
  ICC2k: "ICC(2,k): two-way, absolute agreement, mean of raters",
  ICC3k: "ICC(3,k): two-way, consistency, mean of raters",
};

export interface IccFormResult {
  form: IccForm;
  label: string;
  value: number;
  low: number | null;
  high: number | null;
  F: number | null;
  df1: number;
  df2: number;
  p: number | null;
}

/** All six ICCs; `form` picks the headline (default two-way absolute agreement, single rater). */
export function icc(
  raters: readonly Nums[],
  opts: { form?: IccForm; confLevel?: number } = {},
): StatResult {
  const method = "icc";
  const form = opts.form ?? "ICC2";
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  const label = "Intraclass correlation";
  const k = raters.length;
  const { rows, missing } = completeRows(raters);
  const n = rows.length;
  if (k < 2) return refuse(method, label, n, "Needs at least two raters or repeats.");
  if (n < 3) return refuse(method, label, n, "Needs at least 3 cases rated by everyone.", { missing });
  const shift = rows[0][0];
  const X = rows.map((r) => r.map((v) => v - shift));
  const rm = X.map(mean);
  const cm = raters.map((_, j) => mean(X.map((r) => r[j])));
  const gm = mean(rm);
  const ssB = k * sum(rm.map((v) => (v - gm) ** 2));
  const ssJ = n * sum(cm.map((v) => (v - gm) ** 2));
  const ssE = sum(X.flatMap((r, i) => r.map((v, j) => (v - rm[i] - cm[j] + gm) ** 2)));
  const ssW = sum(X.flatMap((r, i) => r.map((v) => (v - rm[i]) ** 2)));
  const scale = Math.max(...rows.flat().map(Math.abs));
  if (isNegligible(Math.sqrt(ssB + ssW), scale)) {
    return refuse(method, label, n, "Every rating is the same, so the ICC is not defined.", { missing });
  }
  const dfB = n - 1;
  const dfW = n * (k - 1);
  const dfE = (n - 1) * (k - 1);
  const MSB = ssB / dfB;
  const MSW = ssW / dfW;
  const MSJ = ssJ / (k - 1);
  const MSE = isNegligible(Math.sqrt(ssE), scale) ? 0 : ssE / dfE;
  const values: Record<IccForm, number> = {
    ICC1: (MSB - MSW) / (MSB + (k - 1) * MSW),
    ICC2: (MSB - MSE) / (MSB + (k - 1) * MSE + (k * (MSJ - MSE)) / n),
    ICC3: (MSB - MSE) / (MSB + (k - 1) * MSE),
    ICC1k: (MSB - MSW) / MSB,
    ICC2k: (MSB - MSE) / (MSB + (MSJ - MSE) / n),
    ICC3k: (MSB - MSE) / MSB,
  };
  const a = (1 - level) / 2;
  const limits: Partial<Record<IccForm, [number, number]>> = {};
  const single = (l: number): number => (l - 1) / (l + k - 1);
  const average = (l: number): number => 1 - 1 / l;
  const F1 = MSB / MSW;
  const F3 = MSB / MSE;
  if (MSW > 0 && MSB > 0) {
    const lo = F1 / qf(a, dfB, dfW, false);
    const hi = F1 * qf(a, dfW, dfB, false);
    limits.ICC1 = [single(lo), single(hi)];
    limits.ICC1k = [average(lo), average(hi)];
  }
  if (MSE > 0 && MSB > 0) {
    const lo = F3 / qf(a, dfB, dfE, false);
    const hi = F3 * qf(a, dfE, dfB, false);
    limits.ICC3 = [single(lo), single(hi)];
    limits.ICC3k = [average(lo), average(hi)];
    // Satterthwaite degrees of freedom for absolute agreement (McGraw and Wong 1996).
    const r = values.ICC2;
    const Fj = MSJ / MSE;
    const c = n * (1 + (k - 1) * r) - k * r;
    const v = (dfE * (k * r * Fj + c) ** 2) / ((n - 1) * (k * r * Fj) ** 2 + c * c);
    const fu = qf(a, dfB, v, false);
    const fl = qf(a, v, dfB, false);
    const base = k * MSJ + (n * k - k - n) * MSE;
    const L = (n * (MSB - fu * MSE)) / (fu * base + n * MSB);
    const U = (n * (fl * MSB - MSE)) / (base + n * fl * MSB);
    limits.ICC2 = [L, U];
    limits.ICC2k = [(L * k) / (1 + L * (k - 1)), (U * k) / (1 + U * (k - 1))];
  }
  const forms = (Object.keys(ICC_LABEL) as IccForm[]).map((f): IccFormResult => {
    const oneWay = f === "ICC1" || f === "ICC1k";
    const F = oneWay ? F1 : F3;
    const df2 = oneWay ? dfW : dfE;
    const known = Number.isFinite(F);
    return {
      form: f,
      label: ICC_LABEL[f],
      value: values[f],
      low: limits[f]?.[0] ?? null,
      high: limits[f]?.[1] ?? null,
      F: known ? F : null,
      df1: dfB,
      df2,
      p: known ? pf(F, dfB, df2, false) : null,
    };
  });
  const head = forms.find((f) => f.form === form) ?? forms[1];
  const toEstimate = (f: IccFormResult): Estimate => ({
    name: f.form.toLowerCase(),
    label: f.label,
    value: f.value,
    ci: f.low === null || f.high === null ? undefined : interval(f.low, f.high, level),
    p: f.p ?? undefined,
  });
  const warnings = missingWarning(missing);
  if (head.F === null) {
    // A constant gap between raters also leaves no residual, and that is not agreement.
    const gap = !isNegligible(Math.sqrt(ssJ), scale);
    warnings.push(gap
      ? "The raters differ from each other by the same amount in every case, so no interval or p-value can be given. That constant difference is a disagreement; look at the mean difference between the raters."
      : "The raters gave identical values in every case, so no interval or p-value can be given.");
  }
  if (head.value < 0) warnings.push("A negative ICC means the raters differ more within a case than between cases; read it as no agreement.");
  return finish({
    method,
    label: `Intraclass correlation, ${ICC_LABEL[form]}`,
    n,
    statistic: head.F === null ? undefined : { name: "F", value: head.F, df: [head.df1, head.df2] },
    p: head.p ?? undefined,
    estimates: [toEstimate(head), ...forms.filter((f) => f !== head).map(toEstimate)],
    details: { missing, raters: k, form: head.form, forms, meanSquares: { cases: MSB, raters: MSJ, residual: MSE, within: MSW } },
    choices: [
      `form reported: ${ICC_LABEL[form]}`,
      "from ANOVA mean squares, complete cases only (as SPSS; R psych::ICC with lmer = FALSE)",
    ],
    warnings,
  });
}

// ── Bland-Altman ───────────────────────────────────────────────────────────

export interface BlandAltmanOptions {
  confLevel?: number;
  labels?: readonly [string, string];
  /** Multiple of the SD for the limits of agreement. */
  multiplier?: number;
  /**
   * Standard error of the limits. "1999": s * sqrt(1/n + z^2 / (2(n - 1))).
   * "1986": s * sqrt(3/n), the common shortcut.
   */
  limitSE?: "1999" | "1986";
}

export function blandAltman(x: Nums, y: Nums, opts: BlandAltmanOptions = {}): StatResult {
  const method = "bland_altman";
  const label = "Bland-Altman limits of agreement";
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  const c = opts.multiplier ?? 1.96;
  const kind = opts.limitSE ?? "1999";
  const names = groupLabels(2, opts.labels);
  const { rows, missing } = completeRows([x, y]);
  const n = rows.length;
  if (n < 3) return refuse(method, label, n, "Needs at least 3 complete pairs.", { missing });
  const d = rows.map((r) => r[0] - r[1]);
  const avg = rows.map((r) => (r[0] + r[1]) / 2);
  const m = moments(d);
  if (isNegligible(m.sd, Math.max(...rows.flat().map(Math.abs)))) {
    return refuse(method, label, n, "The two methods differ by the same amount for everyone, so there are no limits to estimate.", { missing });
  }
  const t = qt((1 + level) / 2, n - 1);
  const seBias = m.sd / Math.sqrt(n);
  const seLimit = m.sd * Math.sqrt(kind === "1986" ? 3 / n : 1 / n + (c * c) / (2 * (n - 1)));
  const est = (name: string, lbl: string, value: number, se: number): Estimate => ({
    name,
    label: lbl,
    value,
    se,
    ci: interval(value - t * se, value + t * se, level),
  });
  // Does the difference grow with the size of the measurement?
  const spread = moments(avg);
  let slope: { slope: number; se: number; t: number; df: number; p: number } | null = null;
  if (!isNegligible(spread.sd, spread.mean)) {
    const r = pearsonR(avg, d);
    const b = (r * m.sd) / spread.sd;
    const se = Math.sqrt(Math.max(0, (1 - r) * (1 + r)) / (n - 2)) * (m.sd / spread.sd);
    if (se > 0) slope = { slope: b, se, t: b / se, df: n - 2, p: ptTwoSided(b / se, n - 2) };
  }
  const tb = m.mean / seBias;
  const warnings = missingWarning(missing);
  if (slope && slope.p < 0.05) {
    warnings.push("The difference changes with the size of the measurement, so one pair of limits does not fit everyone.");
  }
  return finish({
    method,
    label,
    n,
    statistic: { name: "t", value: tb, df: n - 1 },
    p: ptTwoSided(tb, n - 1),
    estimates: [
      est("bias", `Mean difference (${names[0]} − ${names[1]})`, m.mean, seBias),
      est("loa_lower", "Lower limit of agreement", m.mean - c * m.sd, seLimit),
      est("loa_upper", "Upper limit of agreement", m.mean + c * m.sd, seLimit),
    ],
    details: {
      missing,
      sdDifference: m.sd,
      proportionalBias: slope,
      points: rows.map((_, i) => ({ mean: avg[i], difference: d[i] })),
      outsideLimits: d.filter((v) => v < m.mean - c * m.sd || v > m.mean + c * m.sd).length,
    },
    choices: [
      `limits are the mean difference ± ${c} SD`,
      kind === "1999"
        ? "interval for the limits: SE = s√(1/n + z²/(2(n−1))) (Bland and Altman 1999)"
        : "interval for the limits: SE = s√(3/n) (Bland and Altman 1986)",
      "p-value tests a mean difference of zero",
    ],
    warnings,
  });
}

// ── Cronbach's alpha ───────────────────────────────────────────────────────

export function cronbachAlpha(
  items: readonly Nums[],
  opts: { confLevel?: number; labels?: readonly string[] } = {},
): StatResult {
  const method = "cronbach";
  const label = "Cronbach's alpha";
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  const k = items.length;
  const { rows, missing } = completeRows(items);
  const n = rows.length;
  if (k < 2) return refuse(method, label, n, "Needs at least two items.");
  if (n < 3) return refuse(method, label, n, "Needs at least 3 people who answered every item.", { missing });
  const names = groupLabels(k, opts.labels);
  const cols = items.map((_, j) => rows.map((r) => r[j]));
  const vars = cols.map((c) => moments(c).variance);
  const flat = vars.findIndex((v, j) => isNegligible(Math.sqrt(v), mean(cols[j])));
  if (flat >= 0) return refuse(method, label, n, `Everyone gave the same answer to ${names[flat]}.`, { missing });
  const alphaOf = (use: number[]): number => {
    if (use.length < 2) return NaN;
    const total = moments(rows.map((r) => sum(use.map((j) => r[j])))).variance;
    return (use.length / (use.length - 1)) * (1 - sum(use.map((j) => vars[j])) / total);
  };
  const all = items.map((_, j) => j);
  const total = rows.map(sum);
  if (isNegligible(moments(total).sd, mean(total))) {
    return refuse(method, label, n, "Everyone has the same total score, so alpha is not defined.", { missing });
  }
  const alpha = alphaOf(all);
  const rs: number[] = [];
  for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) rs.push(pearsonR(cols[i], cols[j]));
  const rbar = mean(rs);
  const df1 = n - 1;
  const df2 = (n - 1) * (k - 1);
  const a = (1 - level) / 2;
  const itemStats = names.map((name, j) => {
    const others = all.filter((q) => q !== j);
    const rest = rows.map((r) => sum(others.map((q) => r[q])));
    const rm = moments(rest);
    return {
      item: name,
      mean: mean(cols[j]),
      sd: Math.sqrt(vars[j]),
      correctedItemTotal: isNegligible(rm.sd, rm.mean) ? null : pearsonR(cols[j], rest),
      alphaIfDeleted: alphaOf(others),
    };
  });
  const warnings = missingWarning(missing);
  if (itemStats.some((s) => s.correctedItemTotal !== null && s.correctedItemTotal < 0)) {
    warnings.push("An item runs against the rest of the scale; check whether it needs reverse scoring.");
  }
  if (alpha < 0) warnings.push("Alpha is negative, which usually means an item needs reverse scoring.");
  return finish({
    method,
    label,
    n,
    estimates: [
      {
        name: "alpha",
        label,
        value: alpha,
        ci: interval(1 - (1 - alpha) * qf(a, df1, df2, false), 1 - (1 - alpha) * qf(a, df1, df2), level),
      },
      { name: "alpha_standardized", label: "Standardised alpha", value: (k * rbar) / (1 + (k - 1) * rbar) },
    ],
    details: { missing, items: itemStats, meanInterItemCorrelation: rbar, itemCount: k },
    choices: ["raw alpha from covariances", "interval by Feldt's method", "only people who answered every item are used"],
    warnings,
  });
}
