/** Time-to-event analysis: Kaplan-Meier, log-rank family, Cox regression, proportional-hazards test. */
import type { Dataset, Estimate, Interval, Level, StatResult } from "../types";
import {
  binaryCoding,
  buildDesign,
  checkLevel,
  columnLevels,
  completeCases,
  getColumn,
  guard,
  interval,
  isBlank,
  levelIndex,
  missingDetails,
  missingNotes,
  numericValues,
  percent,
  Refusal,
  toNumber,
  type CompleteCases,
  type Design,
} from "./design";
import { pchisq, pnorm } from "./distributions";
import {
  matrix,
  multiplyVector,
  orthonormalise,
  sandwich,
  selectColumns,
  submatrix,
  symmetricInverse,
  symmetricSolve,
  type Matrix,
} from "./matrix";
import {
  checkRatio,
  aliasedDetails,
  columnsWithout,
  droppable,
  alsoTooLarge,
  eventsPerVariable,
  generalisedVif,
  levelCounts,
  vifCheck,
  zCritical,
  type CoefficientRow,
  type ModelFit,
  type RegressionOptions,
  type TermRow,
} from "./regression";

// ── Reading follow-up data ─────────────────────────────────────────────────

export interface FollowUpOptions {
  time: string;
  event: string;
  /** Value of the event column that means the event happened. Default: the second level. */
  eventValue?: string | number;
  timeUnit?: string;
  level?: number;
}

interface EventCoding {
  event: Level;
  censored: Level | null;
  is: (v: string | number | null | undefined) => 0 | 1;
}

function eventCoding(dataset: Dataset, id: string, wanted?: string | number): EventCoding {
  const col = getColumn(dataset, id);
  const levels = columnLevels(col, dataset.rows);
  const present = levels.filter((l) => dataset.rows.some((r) => !isBlank(r[id]) && levelIndex([l], r[id]) === 0));
  if (levels.length === 1 && wanted === undefined) {
    // One value only: 0/"no" means nobody had the event, anything else means everybody did.
    if (toNumber(levels[0].value) === 0) throw new Refusal(`Nobody had the event in "${col.label}", so there is nothing to analyse.`, dataset.rows.length);
    return { event: levels[0], censored: null, is: () => 1 };
  }
  if (wanted !== undefined && levels.length === 1) {
    const hit = levelIndex(levels, wanted) === 0;
    if (!hit) throw new Refusal(`Nobody had the event in "${col.label}", so there is nothing to analyse.`, dataset.rows.length);
    return { event: levels[0], censored: null, is: () => 1 };
  }
  if (levels.length === 2 && present.length === 1) {
    const event = wanted === undefined ? levels[1] : levels[Math.max(0, levelIndex(levels, wanted))];
    if (present[0] !== event) throw new Refusal(`Nobody had the event in "${col.label}", so there is nothing to analyse.`, dataset.rows.length);
    return { event, censored: null, is: () => 1 };
  }
  const c = binaryCoding(dataset, id, wanted);
  return { event: c.event, censored: c.nonEvent, is: (v) => (levelIndex([c.event], v) === 0 ? 1 : 0) };
}

/** Times closer than rounding error are the same time (as survival's timefix). */
function snapTimes(times: Float64Array): Float64Array {
  const order = Array.from(times.keys()).sort((a, b) => times[a] - times[b]);
  let total = 0;
  for (const t of times) total += Math.abs(t);
  const tol = 1.5e-8 * (total / Math.max(1, times.length));
  const out = Float64Array.from(times);
  let last = -Infinity;
  for (const i of order) {
    if (times[i] - last > tol) last = times[i];
    out[i] = last;
  }
  return out;
}

function followUp(dataset: Dataset, id: string, rowIndex: number[]): Float64Array {
  const t = numericValues(dataset, id, rowIndex);
  if (t.some((v) => v < 0))
    throw new Refusal(
      `"${getColumn(dataset, id).label}" is negative for ${t.filter((v) => v < 0).length} patient(s). Follow-up time must be zero or more; check the dates.`,
      rowIndex.length,
    );
  return snapTimes(t);
}

function eventChoice(dataset: Dataset, id: string, coding: EventCoding): string {
  return `event: ${getColumn(dataset, id).label} = ${coding.event.label}${coding.censored ? `; ${coding.censored.label} counted as censored` : "; every patient had the event, none censored"}`;
}

// ── Kaplan-Meier ───────────────────────────────────────────────────────────

export type SurvivalCi = "log-log" | "log" | "plain";

export interface KaplanMeierCurve {
  time: number[];
  nRisk: number[];
  nEvent: number[];
  nCensor: number[];
  survival: number[];
  /** Greenwood standard error of the survival probability. */
  se: number[];
  low: (number | null)[];
  high: (number | null)[];
}

export interface SurvivalQuantile {
  value: number | null;
  low: number | null;
  high: number | null;
}

function survivalCi(s: number, seLog: number, type: SurvivalCi, z: number): { low: number | null; high: number | null } {
  if (s <= 0) return { low: null, high: null };
  if (type === "plain") return { low: Math.max(0, s - z * seLog * s), high: Math.min(1, s + z * seLog * s) };
  if (type === "log") return { low: s * Math.exp(-z * seLog), high: Math.min(1, s * Math.exp(z * seLog)) };
  if (s >= 1) return { low: null, high: null };
  const l = Math.log(s);
  return { low: Math.exp(l * Math.exp((-z * seLog) / l)), high: Math.exp(l * Math.exp((z * seLog) / l)) };
}

export function kaplanMeierCurve(
  time: ArrayLike<number>,
  event: ArrayLike<number>,
  ciType: SurvivalCi = "log-log",
  level = 0.95,
): KaplanMeierCurve {
  const n = time.length;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => time[a] - time[b]);
  const z = zCritical(level);
  const c: KaplanMeierCurve = { time: [], nRisk: [], nEvent: [], nCensor: [], survival: [], se: [], low: [], high: [] };
  let s = 1;
  let v = 0;
  let i = 0;
  while (i < n) {
    const t = time[order[i]];
    const risk = n - i;
    let d = 0;
    let j = i;
    for (; j < n && time[order[j]] === t; j++) d += event[order[j]];
    if (d > 0) {
      s = risk === d ? 0 : s * ((risk - d) / risk);
      v += risk === d ? 0 : d / (risk * (risk - d));
    }
    const ci = survivalCi(s, Math.sqrt(v), ciType, z);
    c.time.push(t);
    c.nRisk.push(risk);
    c.nEvent.push(d);
    c.nCensor.push(j - i - d);
    c.survival.push(s);
    c.se.push(s * Math.sqrt(v));
    c.low.push(ci.low);
    c.high.push(ci.high);
    i = j;
  }
  return c;
}

/** First time the curve is at or below 1 − p; mid-point of the step when it sits exactly there (as R prints). */
function crossing(time: number[], s: (number | null)[], p: number): number | null {
  const tol = 1.5e-8;
  const keep = time.flatMap((t, i) => {
    const v = s[i];
    return v !== null && v < 1 - p + tol ? [{ t, v }] : [];
  });
  if (keep.length === 0) return null;
  if (Math.abs(keep[0].v - (1 - p)) < tol) {
    const next = keep.find((k) => k.v < keep[0].v);
    if (next) return (keep[0].t + next.t) / 2;
  }
  return keep[0].t;
}

export function survivalQuantile(curve: KaplanMeierCurve, p = 0.5): SurvivalQuantile {
  return {
    value: crossing(curve.time, curve.survival, p),
    low: crossing(curve.time, curve.low, p),
    high: crossing(curve.time, curve.high, p),
  };
}

export interface SurvivalAt {
  time: number;
  nRisk: number;
  survival: number | null;
  se: number | null;
  low: number | null;
  high: number | null;
}

export function survivalAt(curve: KaplanMeierCurve, t: number): SurvivalAt {
  const last = curve.time.length - 1;
  const first = curve.time.findIndex((x) => x >= t);
  const nRisk = first < 0 ? 0 : curve.nRisk[first];
  let k = -1;
  while (k < last && curve.time[k + 1] <= t) k++;
  if (k < 0) return { time: t, nRisk, survival: 1, se: 0, low: null, high: null };
  // Past the last patient seen, survival is known only if everyone has already had the event.
  if (t > curve.time[last] && curve.survival[last] > 0) return { time: t, nRisk, survival: null, se: null, low: null, high: null };
  return { time: t, nRisk, survival: curve.survival[k], se: curve.se[k], low: curve.low[k], high: curve.high[k] };
}

/** Mean survival up to `limit` (default: the longest time seen), with its standard error. */
export function restrictedMean(curve: KaplanMeierCurve, limit?: number): { mean: number; se: number; limit: number } {
  const end = limit ?? curve.time[curve.time.length - 1];
  const idx = curve.time.flatMap((t, i) => (t <= end ? [i] : []));
  let mean = 0;
  let at = 0;
  let s = 1;
  const areas: number[] = [];
  for (const i of idx) {
    const a = (curve.time[i] - at) * s;
    mean += a;
    areas.push(a);
    at = curve.time[i];
    s = curve.survival[i];
  }
  const tail = (end - at) * s;
  mean += tail;
  let after = tail;
  let v = 0;
  for (let k = idx.length - 1; k >= 0; k--) {
    const i = idx[k];
    const r = curve.nRisk[i];
    const d = curve.nEvent[i];
    if (r > d) v += (after * after * d) / (r * (r - d));
    after += areas[k];
  }
  return { mean, se: Math.sqrt(v), limit: end };
}

export interface KaplanMeierOptions extends FollowUpOptions {
  group?: string;
  /** Times at which to give survival probabilities and numbers at risk. */
  at?: number[];
  /** Default "log-log"; "log" is R's default, "plain" is what SPSS's standard errors imply. */
  ciType?: SurvivalCi;
}

const CI_TEXT: Record<SurvivalCi, string> = {
  "log-log": "log-log (Stata and SAS default; R's own default is log)",
  log: "log (R's default)",
  plain: "plain, symmetric (survival ± z × SE)",
};

interface GroupedFollowUp {
  time: Float64Array;
  event: Float64Array;
  /** Group index per patient (0 when there is no group). */
  g: Int32Array;
  levels: Level[];
  cases: CompleteCases;
  coding: EventCoding;
}

function groupedFollowUp(dataset: Dataset, o: FollowUpOptions & { group?: string }): GroupedFollowUp {
  const coding = eventCoding(dataset, o.event, o.eventValue);
  const cases = completeCases(dataset, [o.time, o.event, ...(o.group ? [o.group] : [])]);
  const idx = cases.rowIndex;
  if (idx.length === 0) throw new Refusal("No patient has both a follow-up time and an event status.", 0, { missing: missingDetails(dataset, cases) });
  const time = followUp(dataset, o.time, idx);
  const event = Float64Array.from(idx, (i) => coding.is(dataset.rows[i][o.event]));
  let levels: Level[] = [{ value: "all", label: "All patients" }];
  let g = new Int32Array(idx.length);
  if (o.group) {
    const id = o.group;
    const all = columnLevels(getColumn(dataset, id), dataset.rows);
    const raw = idx.map((i) => levelIndex(all, dataset.rows[i][id]));
    levels = all.filter((_, k) => raw.includes(k));
    if (levels.length > 12)
      throw new Refusal(`"${getColumn(dataset, id).label}" has ${levels.length} different values. Group it into a few categories first.`, idx.length);
    g = Int32Array.from(raw, (k) => levels.indexOf(all[k]));
  }
  return { time, event, g, levels, cases, coding };
}

export function kaplanMeier(dataset: Dataset, options: KaplanMeierOptions): StatResult {
  const label = "Kaplan-Meier survival estimate";
  return guard("kaplan_meier", label, () => {
    const level = checkLevel(options.level);
    const ciType = options.ciType ?? "log-log";
    const d = groupedFollowUp(dataset, options);
    const n = d.time.length;
    const notes = missingNotes(dataset, d.cases);
    const warnings = [...notes.warnings];
    const unit = options.timeUnit ?? getColumn(dataset, options.time).unit;
    const estimates: Estimate[] = [];
    const groups = d.levels.map((l, k) => {
      const idx = Array.from(d.g.keys()).filter((i) => d.g[i] === k);
      const t = idx.map((i) => d.time[i]);
      const e = idx.map((i) => d.event[i]);
      const curve = kaplanMeierCurve(t, e, ciType, level);
      const median = survivalQuantile(curve);
      const name = options.group ? `${getColumn(dataset, options.group).label}: ${l.label}` : l.label;
      if (median.value !== null)
        estimates.push({
          name: "median_survival",
          label: `Median survival, ${name}`,
          value: median.value,
          ci: median.low !== null && median.high !== null ? interval(median.low, median.high, level) : undefined,
        });
      const at = (options.at ?? []).map((x) => survivalAt(curve, x));
      for (const a of at)
        if (a.survival !== null)
          estimates.push({
            name: "survival",
            label: `Survival at ${a.time}${unit ? ` ${unit}` : ""}, ${name}`,
            value: a.survival,
            se: a.se ?? undefined,
            ci: a.low !== null && a.high !== null ? interval(a.low, a.high, level) : undefined,
          });
      const events = e.reduce((s, v) => s + v, 0);
      if (events > 0 && median.value === null) warnings.push(`Median survival was not reached in ${name}: more than half were still event-free at the end of follow-up.`);
      if (events === 0) warnings.push(`Nobody in ${name} had the event during follow-up.`);
      // Median follow-up by reversing the roles of event and censoring.
      const reverse = survivalQuantile(kaplanMeierCurve(t, e.map((v) => 1 - v), ciType, level));
      return {
        level: options.group ? l : null,
        label: name,
        n: idx.length,
        events,
        censored: idx.length - events,
        median,
        quartile25: survivalQuantile(curve, 0.25),
        quartile75: survivalQuantile(curve, 0.75),
        mean: restrictedMean(curve),
        medianFollowUp: reverse,
        maxTime: curve.time[curve.time.length - 1],
        curve,
        at,
      };
    });
    return {
      method: "kaplan_meier",
      label,
      n,
      estimates,
      details: {
        events: d.event.reduce((s, v) => s + v, 0),
        timeUnit: unit ?? null,
        group: options.group ?? null,
        groups,
        missing: missingDetails(dataset, d.cases),
      },
      choices: [
        eventChoice(dataset, options.event, d.coding),
        `confidence interval for survival: ${CI_TEXT[ciType]}, Greenwood variance, ${percent(level)}`,
        "median: first time the curve reaches 50% (mid-point of the step if it sits exactly on 50%); its interval is where the survival limits cross 50% (Brookmeyer-Crowley), which differs from the symmetric interval SPSS prints",
        "mean survival: area under the curve up to the longest time seen in that group",
        "median follow-up: reverse Kaplan-Meier",
        "patients censored at the same time as an event count as at risk for it",
        ...notes.choices,
      ],
      assumptions: [
        { name: "Leaving follow-up is unrelated to risk", passed: null, detail: "Cannot be tested from the data; ask why patients were lost." },
      ],
      warnings,
      status: "ok",
    };
  });
}

// ── Log-rank and relatives ─────────────────────────────────────────────────

export type RankWeights = "logrank" | "breslow" | "tarone_ware" | "peto";

export interface LogRankOptions extends FollowUpOptions {
  group: string;
  weights?: RankWeights;
  /** Test for trend across ordered groups instead of any difference. */
  trend?: boolean;
  /** Scores for the trend test; default: numeric level values, or 1, 2, 3, ... */
  scores?: number[];
}

const RANK_LABEL: Record<RankWeights, string> = {
  logrank: "Log-rank test",
  breslow: "Breslow (generalised Wilcoxon) test",
  tarone_ware: "Tarone-Ware test",
  peto: "Peto-Peto test",
};

interface RankSums {
  observed: Float64Array;
  expected: Float64Array;
  /** Weighted observed minus expected. */
  u: Float64Array;
  v: Matrix;
}

function rankSums(time: ArrayLike<number>, event: ArrayLike<number>, g: ArrayLike<number>, k: number, weights: RankWeights): RankSums {
  const n = time.length;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => time[a] - time[b]);
  const atRisk = new Float64Array(k);
  for (let i = 0; i < n; i++) atRisk[g[i]]++;
  const observed = new Float64Array(k);
  const expected = new Float64Array(k);
  const u = new Float64Array(k);
  const v = matrix(k, k);
  let s = 1;
  let i = 0;
  while (i < n) {
    const t = time[order[i]];
    const risk = n - i;
    const deaths = new Float64Array(k);
    const leaving = new Float64Array(k);
    let d = 0;
    let j = i;
    for (; j < n && time[order[j]] === t; j++) {
      const who = order[j];
      leaving[g[who]]++;
      if (event[who]) {
        deaths[g[who]]++;
        d++;
      }
    }
    if (d > 0) {
      const w = weights === "logrank" ? 1 : weights === "breslow" ? risk : weights === "tarone_ware" ? Math.sqrt(risk) : s;
      const f = risk > 1 ? (w * w * d * (risk - d)) / (risk - 1) : 0;
      for (let a = 0; a < k; a++) {
        const e = (atRisk[a] * d) / risk;
        observed[a] += deaths[a];
        expected[a] += e;
        u[a] += w * (deaths[a] - e);
        for (let b = 0; b < k; b++) v.data[a * k + b] += f * ((a === b ? atRisk[a] / risk : 0) - (atRisk[a] * atRisk[b]) / (risk * risk));
      }
      s *= (risk - d) / risk;
    }
    for (let a = 0; a < k; a++) atRisk[a] -= leaving[a];
    i = j;
  }
  return { observed, expected, u, v };
}

function rankChiSquare(r: RankSums): { chi: number; df: number } | null {
  const live = Array.from(r.expected.keys()).filter((a) => r.expected[a] > 0);
  if (live.length < 2) return null;
  const use = live.slice(1);
  const b = use.map((a) => r.u[a]);
  const s = symmetricSolve(submatrix(r.v, use, use), b);
  return s ? { chi: s.reduce((t, x, i) => t + x * b[i], 0), df: use.length } : null;
}

export function logRankTest(dataset: Dataset, options: LogRankOptions): StatResult {
  const weights = options.weights ?? "logrank";
  const label = `${RANK_LABEL[weights]}${options.trend ? " for trend" : ""}`;
  const method = `${weights}${options.trend ? "_trend" : ""}`;
  return guard(method, label, () => {
    const d = groupedFollowUp(dataset, options);
    const n = d.time.length;
    const k = d.levels.length;
    const group = getColumn(dataset, options.group);
    if (k < 2) throw new Refusal(`All patients with complete data are in one group of "${group.label}", so there is nothing to compare.`, n);
    const events = d.event.reduce((s, v) => s + v, 0);
    if (events === 0) throw new Refusal("Nobody with complete data had the event, so survival cannot be compared.", n);
    const r = rankSums(d.time, d.event, d.g, k, weights);
    const notes = missingNotes(dataset, d.cases);
    const warnings = [...notes.warnings];
    let statistic: NonNullable<StatResult["statistic"]>;
    let p: number;
    let scores: number[] | null = null;
    if (options.trend) {
      if (group.kind === "nominal") throw new Refusal(`The categories of "${group.label}" have no order, so there is no trend to test.`, n);
      if (options.scores && options.scores.length !== k) throw new Refusal(`The trend test needs one score for each of the ${k} groups.`, n);
      scores = options.scores ?? d.levels.map((l, i) => (d.levels.every((x) => typeof x.value === "number") ? (l.value as number) : i + 1));
      let top = 0;
      let v = 0;
      for (let a = 0; a < k; a++) {
        top += scores[a] * r.u[a];
        for (let b = 0; b < k; b++) v += scores[a] * scores[b] * r.v.data[a * k + b];
      }
      if (!(v > 0)) throw new Refusal("The groups cannot be compared: they never share a time at which someone had the event.", n);
      const chi = (top * top) / v;
      statistic = { name: "chi-square", value: chi, df: 1 };
      p = pchisq(chi, 1, false);
    } else {
      const c = rankChiSquare(r);
      if (!c) throw new Refusal("The groups cannot be compared: they never share a time at which someone had the event.", n);
      statistic = { name: "chi-square", value: c.chi, df: c.df };
      p = pchisq(c.chi, c.df, false);
    }
    const pairwise: { a: string; b: string; chiSquare: number; p: number; pBonferroni: number }[] = [];
    if (k > 2 && !options.trend) {
      const nPairs = (k * (k - 1)) / 2;
      for (let a = 0; a < k; a++)
        for (let b = a + 1; b < k; b++) {
          const idx = Array.from(d.g.keys()).filter((i) => d.g[i] === a || d.g[i] === b);
          const c = rankChiSquare(
            rankSums(idx.map((i) => d.time[i]), idx.map((i) => d.event[i]), idx.map((i) => (d.g[i] === a ? 0 : 1)), 2, weights),
          );
          if (!c) continue;
          const pv = pchisq(c.chi, 1, false);
          pairwise.push({ a: d.levels[a].label, b: d.levels[b].label, chiSquare: c.chi, p: pv, pBonferroni: Math.min(1, pv * nPairs) });
        }
    }
    if (events < 10) warnings.push(`Only ${events} events in total: this test has little chance of finding a real difference.`);
    return {
      method,
      label,
      n,
      statistic,
      p,
      estimates: [],
      details: {
        events,
        groups: d.levels.map((l, a) => ({
          level: l,
          n: d.g.reduce((s, x) => s + (x === a ? 1 : 0), 0),
          observed: r.observed[a],
          expected: r.expected[a],
        })),
        scores,
        pairwise,
        missing: missingDetails(dataset, d.cases),
      },
      choices: [
        eventChoice(dataset, options.event, d.coding),
        `weights: ${
          {
            logrank: "equal at every event time (as R's survdiff and SPSS's log-rank)",
            breslow: "number at risk (Gehan-Breslow; SPSS's Breslow), which favours early differences",
            tarone_ware: "square root of the number at risk",
            peto: "overall survival just before each event time (as R's survdiff with rho = 1)",
          }[weights]
        }`,
        "variance: hypergeometric, with ties handled exactly",
        ...(scores ? [`trend scores: ${d.levels.map((l, i) => `${l.label} = ${scores?.[i]}`).join(", ")}`] : []),
        ...(pairwise.length > 0 ? ["pairwise tests: unadjusted p and Bonferroni-adjusted p both given"] : []),
        ...notes.choices,
      ],
      assumptions: [
        { name: "Hazards roughly proportional", passed: null, detail: "The test still works without this but loses power when the curves cross; look at the Kaplan-Meier plot." },
      ],
      warnings,
      status: "ok",
    };
  });
}

// ── Cox regression ─────────────────────────────────────────────────────────

export type TieMethod = "efron" | "breslow";

export interface CoxOptions extends Omit<RegressionOptions, "outcome"> {
  time: string;
  event: string;
  eventValue?: string | number;
  ties?: TieMethod;
}

interface CoxEvaluation {
  ll: number;
  score: Float64Array;
  info: Matrix;
}

/**
 * Partial likelihood, score and information. With `g`, also the extra blocks
 * for coefficients that change with g(time), needed by the Schoenfeld test:
 * score has 2p entries and info is 2p x 2p.
 */
function coxEvaluate(
  x: Matrix,
  eta: Float64Array,
  time: Float64Array,
  event: Float64Array,
  order: number[],
  ties: TieMethod,
  g?: Float64Array,
): CoxEvaluation {
  const n = x.rows;
  const p = x.cols;
  const size = g ? 2 * p : p;
  const score = new Float64Array(size);
  const info = matrix(size, size);
  let ll = 0;
  let shift = -Infinity;
  for (const e of eta) shift = Math.max(shift, e);
  let s0 = 0;
  const s1 = new Float64Array(p);
  const s2 = new Float64Array(p * p);
  const d1 = new Float64Array(p);
  const d2 = new Float64Array(p * p);
  const m = new Float64Array(p);
  let i = n - 1;
  while (i >= 0) {
    const t = time[order[i]];
    const w = g ? g[order[i]] : 0;
    let deaths = 0;
    let d0 = 0;
    d1.fill(0);
    d2.fill(0);
    let j = i;
    for (; j >= 0 && time[order[j]] === t; j--) {
      const who = order[j];
      const r = Math.exp(eta[who] - shift);
      const o = who * p;
      s0 += r;
      const dead = event[who] === 1;
      if (dead) {
        deaths++;
        d0 += r;
        ll += eta[who] - shift;
      }
      for (let a = 0; a < p; a++) {
        const xa = x.data[o + a];
        s1[a] += r * xa;
        if (dead) {
          d1[a] += r * xa;
          score[a] += xa;
          if (g) score[a + p] += w * xa;
        }
        for (let b = 0; b <= a; b++) {
          const v = r * xa * x.data[o + b];
          s2[a * p + b] += v;
          if (dead) d2[a * p + b] += v;
        }
      }
    }
    for (let k = 0; k < deaths; k++) {
      const f = ties === "efron" ? k / deaths : 0;
      const z0 = s0 - f * d0;
      ll -= Math.log(z0);
      for (let a = 0; a < p; a++) m[a] = (s1[a] - f * d1[a]) / z0;
      for (let a = 0; a < p; a++) {
        score[a] -= m[a];
        if (g) score[a + p] -= w * m[a];
        for (let b = 0; b <= a; b++) {
          const v = (s2[a * p + b] - f * d2[a * p + b]) / z0 - m[a] * m[b];
          info.data[a * size + b] += v;
          if (g) {
            info.data[(a + p) * size + b] += w * v;
            if (a !== b) info.data[(b + p) * size + a] += w * v;
            info.data[(a + p) * size + b + p] += w * w * v;
          }
        }
      }
    }
    i = j;
  }
  for (let a = 0; a < size; a++) for (let b = 0; b < a; b++) info.data[b * size + a] = info.data[a * size + b];
  return { ll, score, info };
}

export interface CoxFit {
  beta: Float64Array;
  cov: Matrix;
  eta: Float64Array;
  logLik: number;
  nullLogLik: number;
  scoreTest: number;
  converged: boolean;
  /** The predictors carry no information of their own among patients at risk when events happened. */
  singular: boolean;
}

/** Newton-Raphson on centred, orthonormalised predictors. */
export function fitCox(x: Matrix, time: Float64Array, event: Float64Array, ties: TieMethod = "efron"): CoxFit {
  const n = x.rows;
  const p = x.cols;
  const centred = matrix(n, p);
  for (let j = 0; j < p; j++) {
    let mean = 0;
    for (let i = 0; i < n; i++) mean += x.data[i * p + j] / n;
    for (let i = 0; i < n; i++) centred.data[i * p + j] = x.data[i * p + j] - mean;
  }
  const { q, rInverse } = orthonormalise(centred);
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => time[a] - time[b]);
  let gamma = new Float64Array(p);
  let eta: Float64Array = new Float64Array(n);
  let now = coxEvaluate(q, eta, time, event, order, ties);
  const start = now;
  let informationScale = 0;
  for (let j = 0; j < p; j++) informationScale = Math.max(informationScale, Math.abs(start.info.data[j * p + j]));
  const nullLogLik = now.ll;
  const first = symmetricSolve(now.info, now.score);
  const scoreTest = first ? first.reduce((s, v, j) => s + v * now.score[j], 0) : NaN;
  let converged = false;
  for (let it = 0; it < 60; it++) {
    const step = symmetricSolve(now.info, now.score);
    if (!step) break;
    let next: CoxEvaluation | null = null;
    let g2 = gamma;
    let e2 = eta;
    let size = 1;
    for (let half = 0; half < 40; half++, size /= 2) {
      g2 = gamma.map((v, j) => v + size * step[j]);
      e2 = multiplyVector(q, g2);
      next = coxEvaluate(q, e2, time, event, order, ties);
      if (Number.isFinite(next.ll) && next.ll >= now.ll - 1e-11 * (Math.abs(now.ll) + 1)) break;
      next = null;
    }
    let change = 0;
    const wanted = multiplyVector(q, step);
    for (let i = 0; i < n; i++) change = Math.max(change, Math.abs(next ? e2[i] - eta[i] : wanted[i]));
    if (!next) {
      converged = change < 1e-7;
      break;
    }
    gamma = Float64Array.from(g2);
    eta = Float64Array.from(e2);
    now = next;
    if (change < 1e-10) {
      converged = true;
      break;
    }
  }
  const inv = symmetricInverse(now.info);
  // When a hazard ratio runs off to infinity its information shrinks to rounding error, and the steps
  // can then look small by accident. No finite answer loses nine digits of information on the way.
  const startInv = symmetricInverse(start.info);
  const singular = startInv === null || startInv.inverse.data.some((v) => !Number.isFinite(v) || Math.abs(v) * informationScale > 1e10);
  const collapsed = inv !== null && startInv !== null && Array.from({ length: p }, (_, j) => j * p + j).some((k) => !(inv.inverse.data[k] < 1e9 * startInv.inverse.data[k]));
  return {
    beta: multiplyVector(rInverse, gamma),
    cov: inv ? sandwich(rInverse, inv.inverse) : matrix(p, p),
    eta,
    logLik: now.ll,
    nullLogLik,
    scoreTest,
    converged: converged && inv !== null && !singular && !collapsed,
    singular,
  };
}

export interface Concordance {
  c: number;
  se: number;
  concordant: number;
  discordant: number;
  tiedRisk: number;
}

/** Harrell's C with the infinitesimal-jackknife standard error, as survival::concordance. */
export function concordance(risk: ArrayLike<number>, time: ArrayLike<number>, event: ArrayLike<number>): Concordance | null {
  const n = risk.length;
  const good = new Float64Array(n);
  const all = new Float64Array(n);
  let concordant = 0;
  let discordant = 0;
  let tied = 0;
  for (let i = 0; i < n; i++) {
    if (event[i] !== 1) continue;
    for (let j = 0; j < n; j++) {
      if (!(time[j] > time[i] || (time[j] === time[i] && event[j] !== 1))) continue;
      let v = 0.5;
      const diff = risk[i] - risk[j];
      if (Math.abs(diff) <= 1e-12 * (1 + Math.abs(risk[i]))) tied++;
      else if (diff > 0) {
        v = 1;
        concordant++;
      } else {
        v = 0;
        discordant++;
      }
      good[i] += v;
      good[j] += v;
      all[i]++;
      all[j]++;
    }
  }
  const total = concordant + discordant + tied;
  if (total === 0) return null;
  const c = (concordant + tied / 2) / total;
  let s = 0;
  for (let i = 0; i < n; i++) s += ((good[i] - c * all[i]) / total) ** 2;
  return { c, se: Math.sqrt(s), concordant, discordant, tiedRisk: tied };
}

export interface PhTestRow {
  term: string;
  label: string;
  chiSquare: number;
  df: number;
  p: number;
}

export type TimeTransform = "km" | "rank" | "identity" | "log";

/** Score test for coefficients that drift with time, as survival::cox.zph (version 3). */
export function proportionalHazardsTest(
  x: Matrix,
  fit: Pick<CoxFit, "eta">,
  time: Float64Array,
  event: Float64Array,
  ties: TieMethod,
  terms: { id: string; label: string; columns: number[] }[],
  transform: TimeTransform = "km",
): PhTestRow[] {
  const n = x.rows;
  const p = x.cols;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => time[a] - time[b]);
  let g: Float64Array;
  if (transform === "identity") g = Float64Array.from(time);
  else if (transform === "log") g = time.map(Math.log);
  else {
    g = new Float64Array(n);
    let s = 1;
    let i = 0;
    while (i < n) {
      let j = i;
      let d = 0;
      for (; j < n && time[order[j]] === time[order[i]]; j++) d += event[order[j]];
      for (let k = i; k < j; k++) g[order[k]] = transform === "km" ? 1 - s : (i + j + 1) / 2;
      s *= (n - i - d) / (n - i);
      i = j;
    }
  }
  let events = 0;
  let mean = 0;
  for (let i = 0; i < n; i++)
    if (event[i] === 1) {
      events++;
      mean += g[i];
    }
  mean /= events;
  g = g.map((v) => v - mean);
  if (g.some((v) => !Number.isFinite(v))) return [];
  const centred = matrix(n, p);
  for (let j = 0; j < p; j++) {
    let m = 0;
    for (let i = 0; i < n; i++) m += x.data[i * p + j] / n;
    for (let i = 0; i < n; i++) centred.data[i * p + j] = x.data[i * p + j] - m;
  }
  const e = coxEvaluate(centred, fit.eta, time, event, order, ties, g);
  const main = Array.from({ length: p }, (_, i) => i);
  const test = (id: string, label: string, columns: number[]): PhTestRow | null => {
    const use = [...main, ...columns.map((c) => c + p)];
    const u = Float64Array.from([...main.map(() => 0), ...columns.map((c) => e.score[c + p])]);
    const s = symmetricSolve(submatrix(e.info, use, use), u);
    if (!s) return null;
    const chi = s.reduce((t, v, i) => t + v * u[i], 0);
    return { term: id, label, chiSquare: chi, df: columns.length, p: pchisq(chi, columns.length, false) };
  };
  return [...terms.filter((t) => t.columns.length > 0).map((t) => test(t.id, t.label, t.columns)), test("GLOBAL", "All predictors together", main)].filter(
    (r): r is PhTestRow => r !== null,
  );
}

export function coxRegression(dataset: Dataset, options: CoxOptions): StatResult {
  const label = "Cox proportional hazards regression";
  return guard("cox", label, () => {
    const level = checkLevel(options.level);
    const ties = options.ties ?? "efron";
    if (options.predictors.length === 0) throw new Refusal("Choose at least one predictor.", dataset.rows.length);
    const coding = eventCoding(dataset, options.event, options.eventValue);
    const design: Design = buildDesign(dataset, {
      terms: options.predictors,
      reference: options.reference,
      ordinal: options.ordinal,
      require: [options.time, options.event],
      intercept: false,
    });
    const { x, n } = design;
    const p = x.cols;
    const missing = missingDetails(dataset, design.cases);
    const time = followUp(dataset, options.time, design.rowIndex);
    const event = Float64Array.from(design.rowIndex, (i) => coding.is(dataset.rows[i][options.event]));
    const events = event.reduce((s, v) => s + v, 0);
    if (events === 0) throw new Refusal("Nobody with complete data had the event, so there is nothing to model.", n, { missing });
    const warnings = [...design.warnings];
    const fit = events > 0 ? fitCox(x, time, event, ties) : null;
    if (fit?.singular)
      throw new Refusal(
        "At least one predictor, or combination of predictors, does not differ between the patients who were still being followed when the events happened, so its hazard ratio cannot be worked out. Leave out the interaction or the rare category, or combine categories.",
        n,
        { events, missing },
      );
    if (!fit || !fit.converged) {
      const empty: string[] = [];
      design.terms.forEach((t, i) => {
        for (const l of levelCounts(dataset, design, i, event) ?? [])
          if (l.events === 0) empty.push(`none of the ${l.n} patients with "${t.label}" = "${l.label}" had the event`);
      });
      const also = alsoTooLarge(events, "events", options.predictors.length, p);
      throw new Refusal(
        `A hazard ratio cannot be estimated because ${
          empty.length > 0 ? empty.join("; ") : "one predictor, or a combination of them, orders the events perfectly"
        }. The ratio would be zero or infinite. Compare the groups with a Kaplan-Meier plot and log-rank test, combine categories, or leave the variable out.${also.text}`,
        n,
        { events, missing, ...also.details },
      );
    }
    const size = eventsPerVariable(events, Infinity, p, n, { rarer: "events", factors: options.predictors.length, allow: options.allowOverfit }, warnings);
    const conc = concordance(fit.eta, time, event);
    if (conc && conc.c >= 0.99 && events < 50) {
      const message = `This model orders the patients almost perfectly (concordance ${conc.c.toFixed(3)}) with only ${events} events. That is a sign of overfitting, or of a predictor that is part of the outcome itself, so it is not shown.`;
      if (!options.allowOverfit) throw new Refusal(message, n, { events, concordance: conc.c, missing });
      warnings.push(message);
    }
    const z = zCritical(level);

    const rows: CoefficientRow[] = design.columns.map((c, j) => {
      const b = fit.beta[j];
      const se = Math.sqrt(fit.cov.data[j * p + j]);
      if (c.term >= 0) checkRatio(c.label, b, se, n);
      return {
        name: c.name,
        label: c.label,
        term: design.terms[c.term].id,
        level: c.levels.length === 1 ? c.levels[0] : null,
        estimate: b,
        se,
        statistic: b / se,
        p: 2 * pnorm(-Math.abs(b / se)),
        ci: interval(b - z * se, b + z * se, level),
        ratio: Math.exp(b),
        ratioCi: interval(Math.exp(b - z * se), Math.exp(b + z * se), level),
      };
    });
    const vif = generalisedVif(fit.cov, design);
    const terms: TermRow[] = design.terms.map((t, i) => {
      const df = t.columns.length;
      let stat: number | null = null;
      if (df > 0 && droppable(design, i)) {
        const rest = columnsWithout(design, i);
        const ll = rest.length === 0 ? fit.nullLogLik : fitCox(selectColumns(x, rest), time, event, ties).logLik;
        stat = Math.max(0, 2 * (fit.logLik - ll));
      }
      return {
        id: t.id,
        label: t.label,
        kind: t.kind,
        reference: t.reference,
        df,
        statistic: stat,
        test: "likelihood ratio",
        p: stat === null ? null : pchisq(stat, df, false),
        vif: vif.get(t.id)?.vif ?? null,
        vifScaled: vif.get(t.id)?.scaled ?? null,
        levels: levelCounts(dataset, design, i, event),
      };
    });
    const all = Array.from({ length: p }, (_, i) => i);
    const w = symmetricSolve(fit.cov, fit.beta);
    const wald = w ? w.reduce((s, v, i) => s + v * fit.beta[i], 0) : NaN;
    const lr = 2 * (fit.logLik - fit.nullLogLik);
    const zph = proportionalHazardsTest(x, fit, time, event, ties, design.terms);
    const global = zph.find((r) => r.term === "GLOBAL");
    const drifting = zph.filter((r) => r.term !== "GLOBAL" && r.p < 0.05);
    if (drifting.length > 0)
      warnings.push(
        `The effect of ${drifting.map((r) => `"${r.label}"`).join(" and ")} seems to change during follow-up (proportional-hazards test p < 0.05), so one hazard ratio for the whole period is only an average.`,
      );
    const assumptions: StatResult["assumptions"] = [
      size,
      global
        ? {
            name: "Proportional hazards",
            passed: global.p >= 0.05 && drifting.length === 0,
            detail: `Schoenfeld residual test: global chi-square = ${global.chiSquare.toFixed(2)}, df = ${global.df}, p = ${global.p < 0.001 ? "<0.001" : global.p.toFixed(3)}.`,
          }
        : { name: "Proportional hazards", passed: null, detail: "Could not be tested on these data." },
    ];
    const collinear = vifCheck(terms, warnings);
    if (collinear) assumptions.push(collinear);
    const tests = (value: number): { value: number; df: number; p: number } => ({ value, df: all.length, p: pchisq(value, all.length, false) });
    return {
      method: "cox",
      label,
      n,
      statistic: { name: "likelihood ratio chi-square", value: lr, df: p },
      p: pchisq(lr, p, false),
      estimates: rows.map((c): Estimate => ({ name: "hazard_ratio", label: c.label, value: Math.exp(c.estimate), se: c.se, ci: c.ratioCi as Interval, p: c.p })),
      details: {
        time: options.time,
        event: coding.event,
        events,
        censored: n - events,
        coefficients: rows,
        terms,
        logLik: fit.logLik,
        nullLogLik: fit.nullLogLik,
        aic: -2 * fit.logLik + 2 * p,
        likelihoodRatioTest: tests(lr),
        waldTest: tests(wald),
        scoreTest: tests(fit.scoreTest),
        concordance: conc,
        proportionalHazards: zph,
        linearPredictor: fit.eta,
        rowIndex: design.rowIndex,
        missing,
        ...aliasedDetails(design),
      },
      choices: [
        eventChoice(dataset, options.event, coding),
        `tied event times: ${ties === "efron" ? "Efron (R's default; SPSS and Stata use Breslow)" : "Breslow (as SPSS and Stata)"}`,
        `confidence intervals and p-values: Wald, ${percent(level)}; each predictor as a whole: likelihood-ratio test`,
        "standard errors are on the log-hazard scale",
        "proportional-hazards test: Schoenfeld residuals against Kaplan-Meier-transformed time (as R's cox.zph)",
        ...design.choices,
      ],
      assumptions,
      warnings,
      status: "ok",
    };
  });
}

/** Fits Cox models to the same patients with different columns; none at all gives the model without predictors. */
export function coxFitter(dataset: Dataset, times: string, events: string, rowIndex: number[], ties: TieMethod = "efron", eventValue?: string | number): (x: Matrix) => ModelFit {
  const coding = eventCoding(dataset, events, eventValue);
  const time = followUp(dataset, times, rowIndex);
  const event = Float64Array.from(rowIndex, (i) => coding.is(dataset.rows[i][events]));
  return (x) => {
    if (x.cols === 0) {
      const order = Array.from({ length: x.rows }, (_, i) => i).sort((a, b) => time[a] - time[b]);
      return { logLik: coxEvaluate(x, new Float64Array(x.rows), time, event, order, ties).ll, beta: new Float64Array(0), cov: matrix(0, 0), converged: true };
    }
    const fit = fitCox(x, time, event, ties);
    return { logLik: fit.logLik, beta: fit.beta, cov: fit.cov, converged: fit.converged };
  };
}
