/** ROC curves: AUC with its confidence interval, best cut-off, comparing markers. */
import type { Dataset, Estimate, Interval, StatResult } from "../types";
import {
  binaryCoding,
  binaryValues,
  checkLevel,
  completeCases,
  getColumn,
  guard,
  interval,
  missingDetails,
  missingNotes,
  numericValues,
  percent,
  Refusal,
} from "./design";
import { matrix, symmetricEigen, multiply, transpose } from "./matrix";
import { pchisq, pnorm, qbeta, qnorm } from "./distributions";
import { rank, settle } from "./support";

// ── Core ───────────────────────────────────────────────────────────────────

export interface AucParts {
  auc: number;
  /** DeLong components: one per case, one per control. */
  v10: Float64Array;
  v01: Float64Array;
}

/** Mid-ranks (ties share the average rank). */
function midRanks(v: ArrayLike<number>): Float64Array {
  const n = v.length;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => v[a] - v[b]);
  const out = new Float64Array(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && v[order[j + 1]] === v[order[i]]) j++;
    for (let k = i; k <= j; k++) out[order[k]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return out;
}

/** AUC = P(case > control) + half ties, with DeLong's structural components. */
export function aucComponents(cases: ArrayLike<number>, controls: ArrayLike<number>): AucParts {
  const m = cases.length;
  const n = controls.length;
  const all = new Float64Array(m + n);
  all.set(Array.from(cases), 0);
  all.set(Array.from(controls), m);
  const rAll = midRanks(all);
  const rCases = midRanks(cases);
  const rControls = midRanks(controls);
  const v10 = new Float64Array(m);
  const v01 = new Float64Array(n);
  let auc = 0;
  for (let i = 0; i < m; i++) {
    v10[i] = (rAll[i] - rCases[i]) / n;
    auc += v10[i];
  }
  for (let j = 0; j < n; j++) v01[j] = 1 - (rAll[m + j] - rControls[j]) / m;
  return { auc: auc / m, v10, v01 };
}

function covariance(a: Float64Array, b: Float64Array, ma: number, mb: number): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - ma) * (b[i] - mb);
  return s / (a.length - 1);
}

/** DeLong covariance between two AUCs measured on the same patients. */
export function delongCovariance(a: AucParts, b: AucParts): number {
  return (
    covariance(a.v10, b.v10, a.auc, b.auc) / a.v10.length + covariance(a.v01, b.v01, a.auc, b.auc) / a.v01.length
  );
}

/** Hanley and McNeil (1982) standard error. */
export function hanleyMcNeilSe(auc: number, nCases: number, nControls: number): number {
  const q1 = auc / (2 - auc);
  const q2 = (2 * auc * auc) / (1 + auc);
  return Math.sqrt(
    (auc * (1 - auc) + (nCases - 1) * (q1 - auc * auc) + (nControls - 1) * (q2 - auc * auc)) / (nCases * nControls),
  );
}

export interface ProportionCi {
  value: number;
  numerator: number;
  denominator: number;
  low: number;
  high: number;
  level: number;
}

/** Wilson score or Clopper-Pearson interval for x/n; null when n is 0. */
export function proportionCi(
  x: number,
  n: number,
  method: "wilson" | "clopper_pearson" = "wilson",
  level = 0.95,
): ProportionCi | null {
  if (n === 0) return null;
  const p = x / n;
  let low: number;
  let high: number;
  if (method === "wilson") {
    const z = qnorm(1 - (1 - level) / 2);
    const z2 = z * z;
    const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
    const half = (z / (1 + z2 / n)) * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
    low = x === 0 ? 0 : centre - half;
    high = x === n ? 1 : centre + half;
  } else {
    const a = (1 - level) / 2;
    low = x === 0 ? 0 : qbeta(a, x, n - x + 1);
    high = x === n ? 1 : qbeta(a, x + 1, n - x, false);
  }
  return { value: p, numerator: x, denominator: n, low, high, level };
}

export interface CurvePoint {
  /** Test positive when marker is on the disease side of this value; null = nobody / everybody. */
  threshold: number | null;
  sensitivity: number;
  specificity: number;
}

export type Direction = "higher" | "lower";

/** Every distinct cut-off, from "nobody positive" to "everybody positive". */
export function rocCurve(cases: ArrayLike<number>, controls: ArrayLike<number>, direction: Direction): CurvePoint[] {
  const sign = direction === "higher" ? 1 : -1;
  const all = [
    ...Array.from(cases, (v) => ({ v: v * sign, d: 1 })),
    ...Array.from(controls, (v) => ({ v: v * sign, d: 0 })),
  ].sort((a, b) => b.v - a.v);
  const points: CurvePoint[] = [{ threshold: null, sensitivity: 0, specificity: 1 }];
  let tp = 0;
  let fp = 0;
  for (let i = 0; i < all.length; i++) {
    if (all[i].d === 1) tp++;
    else fp++;
    if (i + 1 < all.length && all[i + 1].v === all[i].v) continue;
    points.push({
      threshold: i + 1 < all.length ? ((all[i].v + all[i + 1].v) / 2) * sign : null,
      sensitivity: tp / cases.length,
      specificity: 1 - fp / controls.length,
    });
  }
  return points;
}

function median(v: Float64Array): number {
  const s = Float64Array.from(v).sort();
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export interface CutoffPerformance {
  /** Half-way between neighbouring observed values, as pROC reports it. */
  threshold: number;
  /** The rule on observed values: "≥ 0.22 is positive". */
  observed: number;
  rule: string;
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  sensitivity: ProportionCi | null;
  specificity: ProportionCi | null;
  ppv: ProportionCi | null;
  npv: ProportionCi | null;
  accuracy: ProportionCi | null;
  lrPositive: number | null;
  lrNegative: number | null;
  youden: number;
}

/** Performance of "positive when marker ≥ threshold" (≤ when lower values mean disease). */
export function cutoffPerformance(
  cases: ArrayLike<number>,
  controls: ArrayLike<number>,
  threshold: number,
  direction: Direction,
  ci: "wilson" | "clopper_pearson" = "wilson",
  level = 0.95,
): CutoffPerformance {
  const positive = (v: number) => (direction === "higher" ? v >= threshold : v <= threshold);
  const c = Array.from(cases);
  const k = Array.from(controls);
  const tp = c.filter(positive).length;
  const fp = k.filter(positive).length;
  const fn = c.length - tp;
  const tn = k.length - fp;
  const pos = [...c, ...k].filter(positive);
  const observed =
    pos.length === 0
      ? threshold
      : direction === "higher"
        ? pos.reduce((a, b) => Math.min(a, b))
        : pos.reduce((a, b) => Math.max(a, b));
  const se = tp / c.length;
  const sp = tn / k.length;
  return {
    threshold,
    observed,
    rule: `${direction === "higher" ? "≥" : "≤"} ${observed} is positive`,
    tp,
    fp,
    fn,
    tn,
    sensitivity: proportionCi(tp, c.length, ci, level),
    specificity: proportionCi(tn, k.length, ci, level),
    ppv: proportionCi(tp, tp + fp, ci, level),
    npv: proportionCi(tn, tn + fn, ci, level),
    accuracy: proportionCi(tp + tn, c.length + k.length, ci, level),
    lrPositive: sp < 1 ? se / (1 - sp) : null,
    lrNegative: sp > 0 ? (1 - se) / sp : null,
    youden: se + sp - 1,
  };
}

// ── One marker ─────────────────────────────────────────────────────────────

export interface RocOptions {
  outcome: string;
  marker: string;
  /** Value of the outcome that means disease. Default: the second level. */
  event?: string | number;
  /** "auto" (default) looks at which group has the higher median, as pROC does. */
  direction?: Direction | "auto";
  ciMethod?: "delong" | "hanley_mcneil";
  /** "youden" (default) or a fixed value. */
  cutoff?: "youden" | number;
  proportionCi?: "wilson" | "clopper_pearson";
  level?: number;
}

interface MarkerData {
  cases: Float64Array;
  controls: Float64Array;
  parts: AucParts;
  direction: Direction;
  auto: boolean;
}

function markerData(values: Float64Array, y: Float64Array, wanted: Direction | "auto" | undefined): MarkerData {
  const cases = values.filter((_, i) => y[i] === 1);
  const controls = values.filter((_, i) => y[i] === 0);
  const auto = wanted === undefined || wanted === "auto";
  const direction: Direction = auto ? (median(controls) <= median(cases) ? "higher" : "lower") : wanted;
  const flip = (v: Float64Array) => (direction === "higher" ? v : v.map((x) => -x));
  return { cases, controls, parts: aucComponents(flip(cases), flip(controls)), direction, auto };
}

const ROC_LABEL = "ROC curve analysis";

function requireGroups(nCases: number, nControls: number, n: number): void {
  if (nCases < 2 || nControls < 2)
    throw new Refusal(
      `Only ${nCases} patient(s) with and ${nControls} without the outcome have complete data. At least 2 of each are needed for an ROC curve.`,
      n,
    );
}

export function rocAnalysis(dataset: Dataset, options: RocOptions): StatResult {
  return guard("roc", ROC_LABEL, () => {
    const level = checkLevel(options.level);
    const marker = getColumn(dataset, options.marker);
    const outcome = getColumn(dataset, options.outcome);
    if (marker.kind === "nominal" || marker.kind === "text" || marker.kind === "id" || marker.kind === "date")
      throw new Refusal(`"${marker.label}" is not a number or an ordered scale, so it has no ROC curve.`, dataset.rows.length);
    const coding = binaryCoding(dataset, options.outcome, options.event);
    const cc = completeCases(dataset, [options.outcome, options.marker]);
    const y = binaryValues(dataset, options.outcome, cc.rowIndex, coding);
    const { values, note } = markerValues(dataset, options.marker, cc.rowIndex);
    const n = y.length;
    const d = markerData(values, y, options.direction);
    const m = d.cases.length;
    const k = d.controls.length;
    requireGroups(m, k, n);
    if (values.every((v) => v === values[0]))
      throw new Refusal(`"${marker.label}" is the same for every patient, so it cannot separate the groups.`, n);

    const auc = d.parts.auc;
    const method = options.ciMethod ?? "delong";
    const varDelong = delongCovariance(d.parts, d.parts);
    const seDelong = Math.sqrt(Math.max(0, varDelong));
    const seHanley = hanleyMcNeilSe(auc, m, k);
    const se = method === "delong" ? seDelong : seHanley;
    const z = qnorm(1 - (1 - level) / 2);
    const perfect = auc === 1 || auc === 0;
    const notes = missingNotes(dataset, cc);
    const warnings = [...notes.warnings];
    const ciFor = (s: number): Interval | undefined =>
      perfect || !(s > 0) ? undefined : interval(Math.max(0, auc - z * s), Math.min(1, auc + z * s), level);
    if (perfect)
      warnings.push(
        `"${marker.label}" separates the two groups perfectly in these ${n} patients. No standard interval describes how uncertain that is; expect a lower AUC in new patients.`,
      );
    if (auc < 0.5)
      warnings.push(
        `The AUC is below 0.5: in these patients the marker points the other way from the direction used (${d.direction} values mean disease).`,
      );
    if (Math.min(m, k) < 10) warnings.push(`Only ${Math.min(m, k)} patients in the smaller group: the AUC is very uncertain.`);

    const curve = rocCurve(d.cases, d.controls, d.direction);
    const estimates: Estimate[] = [
      {
        name: "auc",
        label: `AUC, ${marker.label}`,
        value: auc,
        se: perfect ? undefined : se,
        ci: ciFor(se),
        p: perfect ? undefined : 2 * pnorm(-Math.abs((auc - 0.5) / se)),
      },
    ];

    let best: CutoffPerformance | null = null;
    let tiedBest: number[] = [];
    if (typeof options.cutoff === "number") {
      best = cutoffPerformance(d.cases, d.controls, options.cutoff, d.direction, options.proportionCi, level);
    } else {
      const usable = curve.filter((c): c is CurvePoint & { threshold: number } => c.threshold !== null);
      const top = usable.reduce((a, c) => Math.max(a, c.sensitivity + c.specificity), -Infinity);
      const tied = usable.filter((c) => c.sensitivity + c.specificity >= top - 1e-12);
      tiedBest = tied.map((c) => c.threshold).sort((a, b) => a - b);
      // Of equal cut-offs, the one with the higher sensitivity.
      const pick = tied.reduce((a, c) => (c.sensitivity > a.sensitivity ? c : a));
      best = cutoffPerformance(d.cases, d.controls, pick.threshold, d.direction, options.proportionCi, level);
      if (tied.length > 1)
        warnings.push(`${tied.length} cut-offs share the highest Youden index; the one with the higher sensitivity is shown.`);
      if (n < 200)
        warnings.push("The cut-off was chosen and tested on the same patients, so its sensitivity and specificity look better than they will in new patients.");
    }
    for (const [name, label, v] of [
      ["sensitivity", "Sensitivity", best.sensitivity],
      ["specificity", "Specificity", best.specificity],
      ["ppv", "Positive predictive value", best.ppv],
      ["npv", "Negative predictive value", best.npv],
    ] as const)
      if (v) estimates.push({ name, label: `${label} at the cut-off`, value: v.value, ci: interval(v.low, v.high, level) });

    // Spread of the AUC when the marker tells nothing, less what tied values take away.
    const { tieTerm } = rank(settle([...d.cases, ...d.controls]));
    const uSe = Math.sqrt((m + k + 1 - tieTerm / ((m + k) * (m + k - 1))) / (12 * m * k));
    return {
      method: "roc",
      label: ROC_LABEL,
      n,
      statistic: perfect ? undefined : { name: "z", value: (auc - 0.5) / se },
      p: estimates[0].p,
      estimates,
      details: {
        nCases: m,
        nControls: k,
        auc,
        seDelong,
        ciDelong: ciFor(seDelong),
        seHanleyMcNeil: seHanley,
        ciHanleyMcNeil: ciFor(seHanley),
        pNullRankSum: 2 * pnorm(-Math.abs((auc - 0.5) / uSe)),
        direction: d.direction,
        cutoff: best,
        tiedCutoffs: tiedBest,
        curve,
        event: coding.event,
        missing: missingDetails(dataset, cc),
      },
      choices: [
        `disease group: ${outcome.label} = ${coding.event.label}`,
        `direction: ${d.direction} values of ${marker.label} mean disease${d.auto ? " (taken from the group medians, as pROC does)" : " (as set)"}`,
        `AUC confidence interval: ${method === "delong" ? "DeLong" : "Hanley-McNeil"}, ${percent(level)}`,
        `p-value: AUC against 0.5, z test with the ${method === "delong" ? "DeLong" : "Hanley-McNeil"} standard error (SPSS uses the rank-sum standard error under no discrimination: see pNullRankSum, corrected for ties)`,
        typeof options.cutoff === "number"
          ? `cut-off: set by the user at ${options.cutoff}`
          : "cut-off: highest Youden index (sensitivity + specificity − 1); threshold is half-way between neighbouring observed values",
        `confidence intervals for proportions: ${options.proportionCi === "clopper_pearson" ? "Clopper-Pearson (exact)" : "Wilson"}`,
        ...note,
        ...notes.choices,
      ],
      assumptions: [],
      warnings,
      status: "ok",
    };
  });
}

function markerValues(dataset: Dataset, id: string, rowIndex: number[]): { values: Float64Array; note: string[] } {
  const col = getColumn(dataset, id);
  if (col.kind === "continuous") return { values: numericValues(dataset, id, rowIndex), note: [] };
  const levels = col.levels ?? [];
  const numeric = levels.length === 0 || levels.every((l) => typeof l.value === "number");
  if (numeric && col.kind === "ordinal" && levels.length === 0) return { values: numericValues(dataset, id, rowIndex), note: [] };
  const values = Float64Array.from(rowIndex, (i) => {
    const v = dataset.rows[i][id];
    const k = levels.findIndex((l) => String(l.value) === String(v));
    return numeric ? Number(v) : k + 1;
  });
  return { values, note: numeric ? [] : [`${col.label} scored in order: ${levels.map((l, i) => `${l.label} = ${i + 1}`).join(", ")}`] };
}

// ── Comparing markers on the same patients ─────────────────────────────────

export interface CompareRocOptions {
  outcome: string;
  markers: string[];
  event?: string | number;
  directions?: Record<string, Direction | "auto">;
  level?: number;
}

export function compareRoc(dataset: Dataset, options: CompareRocOptions): StatResult {
  const label = "Comparison of ROC curves (DeLong)";
  return guard("delong_compare", label, () => {
    const level = checkLevel(options.level);
    if (new Set(options.markers).size < 2) throw new Refusal("Comparing ROC curves needs at least two different markers.");
    const outcome = getColumn(dataset, options.outcome);
    const coding = binaryCoding(dataset, options.outcome, options.event);
    const cc = completeCases(dataset, [options.outcome, ...options.markers]);
    const y = binaryValues(dataset, options.outcome, cc.rowIndex, coding);
    const n = y.length;
    const nCases = y.filter((v) => v === 1).length;
    requireGroups(nCases, n - nCases, n);
    const data = options.markers.map((id) => markerData(markerValues(dataset, id, cc.rowIndex).values, y, options.directions?.[id]));
    const names = options.markers.map((id) => getColumn(dataset, id).label);
    const k = data.length;
    const cov = matrix(k, k);
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) cov.data[i * k + j] = delongCovariance(data[i].parts, data[j].parts);
    const z = qnorm(1 - (1 - level) / 2);
    const notes = missingNotes(dataset, cc);
    const warnings = [...notes.warnings];
    const estimates: Estimate[] = data.map((d, i) => {
      const se = Math.sqrt(cov.data[i * k + i]);
      const a = d.parts.auc;
      return {
        name: "auc",
        label: `AUC, ${names[i]}`,
        value: a,
        se: se > 0 ? se : undefined,
        ci: se > 0 ? interval(Math.max(0, a - z * se), Math.min(1, a + z * se), level) : undefined,
      };
    });
    const pairs: { a: string; b: string; difference: number; se: number; z: number; p: number; pBonferroni: number; ci: Interval }[] = [];
    const nPairs = (k * (k - 1)) / 2;
    for (let i = 0; i < k; i++)
      for (let j = i + 1; j < k; j++) {
        const difference = data[i].parts.auc - data[j].parts.auc;
        const v = cov.data[i * k + i] + cov.data[j * k + j] - 2 * cov.data[i * k + j];
        if (!(v > 1e-18)) {
          warnings.push(`${names[i]} and ${names[j]} rank the patients in the same way, so there is no difference to test.`);
          continue;
        }
        const se = Math.sqrt(v);
        const zz = difference / se;
        const p = 2 * pnorm(-Math.abs(zz));
        pairs.push({
          a: options.markers[i],
          b: options.markers[j],
          difference,
          se,
          z: zz,
          p,
          pBonferroni: Math.min(1, p * nPairs),
          ci: interval(difference - z * se, difference + z * se, level),
        });
        estimates.push({
          name: "auc_difference",
          label: `AUC difference, ${names[i]} − ${names[j]}`,
          value: difference,
          se,
          p,
          ci: interval(difference - z * se, difference + z * se, level),
        });
      }
    if (data.some((d) => d.direction !== data[0].direction))
      warnings.push("The markers point in opposite directions (high values mean disease for one, low values for another). Each curve was turned the right way round before comparing.");
    if (pairs.length === 0) throw new Refusal("The markers rank the patients in exactly the same way, so there is nothing to compare.", n);

    // Overall test that all AUCs are equal (needed when there are more than two).
    let statistic: StatResult["statistic"] = { name: "z", value: pairs[0].z };
    let p = pairs[0].p;
    if (k > 2) {
      const l = matrix(k - 1, k);
      for (let i = 0; i < k - 1; i++) {
        l.data[i * k] = 1;
        l.data[i * k + i + 1] = -1;
      }
      const v = multiply(multiply(l, cov), transpose(l));
      const e = symmetricEigen(v);
      let chi = 0;
      let df = 0;
      for (let q = 0; q < k - 1; q++) {
        if (!(e.values[q] > 1e-10 * e.values[0])) continue;
        df++;
        let u = 0;
        for (let i = 0; i < k - 1; i++) u += e.vectors.data[i * (k - 1) + q] * (data[0].parts.auc - data[i + 1].parts.auc);
        chi += (u * u) / e.values[q];
      }
      statistic = { name: "chi-square", value: chi, df };
      p = pchisq(chi, df, false);
    }
    return {
      method: "delong_compare",
      label,
      n,
      statistic,
      p,
      estimates,
      details: {
        nCases,
        nControls: n - nCases,
        markers: options.markers.map((id, i) => ({ id, label: names[i], auc: data[i].parts.auc, direction: data[i].direction })),
        pairs,
        covariance: Array.from({ length: k }, (_, i) => Array.from(cov.data.subarray(i * k, (i + 1) * k))),
        missing: missingDetails(dataset, cc),
      },
      choices: [
        `disease group: ${outcome.label} = ${coding.event.label}`,
        "test: DeLong for correlated curves (same patients), no continuity correction",
        `direction per marker: ${options.markers.map((_, i) => `${names[i]} ${data[i].direction}`).join(", ")}`,
        ...(nPairs > 1 ? [`${nPairs} pairwise comparisons: unadjusted p and Bonferroni-adjusted p both given`] : []),
        ...notes.choices,
      ],
      assumptions: [],
      warnings,
      status: "ok",
    };
  });
}
