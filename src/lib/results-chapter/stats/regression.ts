/**
 * Regression models: linear, logistic (ordinary and Firth), Poisson, robust
 * Poisson for risk ratios, negative binomial.
 *
 * Iterative fits work on an orthonormal basis of the predictors, so the units
 * they were measured in cannot affect the answer.
 */
import type { Dataset, Estimate, Interval, Level, StatResult } from "../types";
import {
  binaryCoding,
  binaryValues,
  buildDesign,
  checkLevel,
  getColumn,
  guard,
  interval,
  missingDetails,
  numericValues,
  percent,
  Refusal,
  type BinaryCoding,
  type Design,
  type DesignOptions,
  type TermSpec,
} from "./design";
import { shapiroWilk } from "./descriptive";
import { lgamma, pchisq, pf, pnorm, ptTwoSided, qchisq, qnorm, qt } from "./distributions";
import {
  leastSquares,
  matrix,
  multiplyVector,
  orthonormalise,
  sandwich,
  selectColumns,
  submatrix,
  symmetricInverse,
  symmetricSolve,
  weightedCrossProduct,
  type Matrix,
} from "./matrix";
import { aucComponents, delongCovariance, proportionCi } from "./roc";

// ── Shared options and shapes ──────────────────────────────────────────────

export interface RegressionOptions {
  outcome: string;
  /** Column ids; an array of ids is an interaction. */
  predictors: TermSpec[];
  /** Baseline value per categorical predictor. */
  reference?: Record<string, string | number>;
  ordinal?: DesignOptions["ordinal"];
  level?: number;
  /** Show a model this engine would refuse as overfitted; it is then only warned about. */
  allowOverfit?: boolean;
}

export interface CoefficientRow {
  /** R's name, e.g. "sexMale". */
  name: string;
  label: string;
  /** Term id ("sex", "sex:drug") or null for the intercept. */
  term: string | null;
  level: Level | null;
  estimate: number;
  se: number;
  statistic: number;
  df?: number;
  p: number;
  ci: Interval;
  /** exp(estimate): odds, risk, rate or hazard ratio. */
  ratio?: number;
  ratioCi?: Interval;
  /** Profile-likelihood interval, on the ratio scale. */
  profileCi?: Interval;
  /** Standardised coefficient (linear model). */
  beta?: number;
}

export interface TermRow {
  id: string;
  label: string;
  kind: "continuous" | "categorical" | "interaction";
  reference?: Level;
  df: number;
  /** Test of the whole term; null for a main effect that is also in an interaction. */
  statistic: number | null;
  test: "F" | "likelihood ratio" | "Wald";
  p: number | null;
  /** Generalised variance inflation factor, as car::vif. */
  vif: number | null;
  /** GVIF^(1/(2 df)), comparable across terms. */
  vifScaled: number | null;
  /** Patients (and events) per level of a categorical predictor. */
  levels?: { value: string | number; label: string; n: number; events?: number }[];
}

export function zCritical(level: number): number {
  return qnorm((1 - level) / 2, false);
}

/** Generalised VIF per term from the covariance matrix of the coefficients. */
export function generalisedVif(cov: Matrix, design: Design): Map<string, { vif: number; scaled: number }> {
  const out = new Map<string, { vif: number; scaled: number }>();
  const first = design.intercept ? 1 : 0;
  const cols = Array.from({ length: cov.cols - first }, (_, i) => i + first);
  const terms = design.terms.filter((t) => t.columns.length > 0);
  if (terms.length < 2) return out;
  const r = matrix(cols.length, cols.length);
  cols.forEach((a, i) =>
    cols.forEach((b, j) => {
      r.data[i * cols.length + j] =
        i === j ? 1 : cov.data[a * cov.cols + b] / Math.sqrt(cov.data[a * cov.cols + a] * cov.data[b * cov.cols + b]);
    }),
  );
  const whole = symmetricInverse(r);
  if (!whole) return out;
  for (const t of terms) {
    const mine = t.columns.map((c) => c - first);
    const rest = cols.map((c) => c - first).filter((c) => !mine.includes(c));
    const a = symmetricInverse(submatrix(r, mine, mine));
    const b = symmetricInverse(submatrix(r, rest, rest));
    if (!a || !b) continue;
    const vif = Math.exp(a.logDet + b.logDet - whole.logDet);
    out.set(t.id, { vif, scaled: Math.pow(vif, 1 / (2 * mine.length)) });
  }
  return out;
}

/** Refuse a ratio per unit that is too large or small to write down (or for the computer to hold). */
export function checkRatio(label: string, b: number, se: number, n: number): void {
  if (Math.abs(b) + 4 * se < 690) return;
  throw new Refusal(
    `The ratio for one whole unit of "${label}" is too extreme to write down, because the values themselves differ by far less than one unit. Express it in smaller units (for example per 0.01 instead of per 1) and run the model again.`,
    n,
  );
}

export function vifCheck(terms: TermRow[], warnings: string[]): StatResult["assumptions"][number] | null {
  const scored = terms.filter((t): t is TermRow & { vif: number; vifScaled: number } => t.vif !== null && t.vifScaled !== null && t.kind !== "interaction");
  if (scored.length < 2 || terms.some((t) => t.kind === "interaction")) return null;
  const worst = scored.reduce((a, b) => (b.vifScaled > a.vifScaled ? b : a));
  const comparable = worst.vifScaled ** 2;
  const passed = comparable < 5;
  if (!passed)
    warnings.push(
      `"${worst.label}" overlaps heavily with the other predictors (variance inflation factor ${comparable.toFixed(1)}), so its separate effect is poorly pinned down.`,
    );
  return {
    name: "Predictors not too strongly related to each other",
    passed,
    detail: `Largest variance inflation factor ${comparable.toFixed(2)} ("${worst.label}"); values above 5 are a concern.`,
  };
}

/** Terms that may be dropped on their own without breaking an interaction. */
export function droppable(design: Design, termIndex: number): boolean {
  const me = design.terms[termIndex].columnIds;
  return !design.terms.some((t, i) => i !== termIndex && t.columnIds.length > me.length && me.every((id) => t.columnIds.includes(id)));
}

export function columnsWithout(design: Design, termIndex: number): number[] {
  const gone = new Set(design.terms[termIndex].columns);
  return design.columns.map((_, j) => j).filter((j) => !gone.has(j));
}

export function levelCounts(dataset: Dataset, design: Design, termIndex: number, events?: ArrayLike<number>): TermRow["levels"] {
  const t = design.terms[termIndex];
  if (t.kind !== "categorical" || !t.levels) return undefined;
  const id = t.columnIds[0];
  return t.levels.map((l) => {
    const idx = design.rowIndex.flatMap((r, i) => (String(dataset.rows[r][id]) === String(l.value) ? [i] : []));
    return {
      value: l.value,
      label: l.label,
      n: idx.length,
      ...(events ? { events: idx.reduce((s, i) => s + events[i], 0) } : {}),
    };
  });
}

export function aliasedDetails(design: Design): Record<string, unknown> {
  return { aliased: design.aliased };
}

/** Why a model was refused as too large. In `details.tooLarge` of the refusal. */
export interface TooLarge {
  /** The events (logistic: the rarer outcome; linear: the patients) the model rests on, and their name. */
  cases: number;
  noun: string;
  factors: number;
  /** Coefficients the factors need: a factor with several categories needs one for each after the first. */
  terms: number;
  /** How many the cases can carry by the usual rule, and at the very most here. */
  usual: { perTerm: number; carry: number };
  limit: { perTerm: number; carry: number };
}
export const tooLargeOf = (r: StatResult | undefined): TooLarge | undefined => (r?.status === "refused" ? (r.details.tooLarge as TooLarge | undefined) : undefined);

export function tooLarge(cases: number, noun: string, factors: number, terms: number, limit: number): TooLarge {
  return { cases, noun, factors, terms, usual: { perTerm: 10, carry: Math.floor(cases / 10) }, limit: { perTerm: limit, carry: Math.floor(cases / limit) } };
}
const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
export const casesText = (t: TooLarge): string => `${t.cases} ${t.cases === 1 ? t.noun.replace(/^(event|patient)s/, "$1") : t.noun}`;
/** What the cases can carry, without saying which factors to choose. */
export function carriedText(t: TooLarge): string {
  const most = t.limit.carry;
  if (!most) return "That is too few even for one factor.";
  if (!t.usual.carry) return `That is too few by the usual ${t.usual.perTerm} for each factor, and enough for ${most} at the very most.`;
  return `At the usual ${t.usual.perTerm} for each factor, that is enough for ${plural(t.usual.carry, "factor")}${most > t.usual.carry ? `, and at the very most for ${most}` : ""}.`;
}
/** What the resident can do; the choice of factors stays with them. */
function adviceText(t: TooLarge): string {
  if (!t.limit.carry) return "Describe the data or compare groups instead.";
  if (t.factors === 1) return "Join some of its categories, on medical grounds, or compare groups instead.";
  if (t.limit.carry === 1) return "No adjusted model is possible with these patients: use the results of each factor alone.";
  return "Choose fewer factors, on medical grounds and not by their results here, and run the analysis again.";
}
export const COUNTS_AS = "a factor with several categories counts once for each category after the first";
function tooLargeText(t: TooLarge, size: string): string {
  return [
    `The model is too big for the data: ${size}.`,
    t.terms > t.factors ? `(${COUNTS_AS[0].toUpperCase()}${COUNTS_AS.slice(1)}, so ${t.factors === 1 ? "this one factor counts" : `the ${t.factors} factors count`} as ${t.terms}.)` : "",
    carriedText(t),
    "A larger model fits the quirks of these patients and would not hold in others.",
    adviceText(t),
  ].filter(Boolean).join(" ");
}

/** A model that failed for another reason, such as perfect separation, may have been too large as well: then say so too. */
export function alsoTooLarge(cases: number, noun: string, factors: number, terms: number, limit = 5): { text: string; details: { tooLarge?: TooLarge } } {
  if (factors < 2 || cases >= limit * terms) return { text: "", details: {} };
  const t = tooLarge(cases, noun, factors, terms, limit);
  return {
    text: ` The model was also too big for the data: ${casesText(t)} for ${factors} factors${terms > factors ? `, which count as ${terms} (${COUNTS_AS})` : ""}. ${carriedText(t)} ${adviceText(t)}`,
    details: { tooLarge: t },
  };
}

/** Refuse, or warn about, a model with too few events for its predictors. */
export function eventsPerVariable(
  events: number,
  nonEvents: number,
  parameters: number,
  n: number,
  what: { rarer: string; factors: number; allow?: boolean; refuseBelow?: number },
  warnings: string[],
): StatResult["assumptions"][number] {
  const limiting = Math.min(events, nonEvents);
  const epv = limiting / parameters;
  const text = `${limiting} ${limiting === 1 ? what.rarer.replace(/^(event|patient)s/, "$1") : what.rarer} for ${parameters} predictor term${parameters === 1 ? "" : "s"}: ${epv.toFixed(1)} per term`;
  const refuseBelow = what.refuseBelow ?? 5;
  if (epv < refuseBelow) {
    const why = tooLarge(limiting, what.rarer, what.factors, parameters, refuseBelow);
    const message = tooLargeText(why, text);
    if (!what.allow) throw new Refusal(message, n, { eventsPerVariable: epv, events, nonEvents, parameters, tooLarge: why });
    warnings.push(message);
  } else if (epv < 10)
    warnings.push(`Few events for the size of the model: ${text} (10 or more is the usual advice). Read the estimates with caution.`);
  return { name: "Enough events for the number of predictors", passed: epv >= 10, detail: `${text}; 10 or more is the usual advice.` };
}

function outcomeNumber(dataset: Dataset, id: string): void {
  const c = getColumn(dataset, id);
  if (c.kind === "nominal" || c.kind === "text" || c.kind === "id" || c.kind === "date")
    throw new Refusal(`"${c.label}" is not a number, so it cannot be the outcome of this model.`, dataset.rows.length);
}

function mean(v: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i];
  s /= v.length;
  let c = 0;
  for (let i = 0; i < v.length; i++) c += v[i] - s;
  return s + c / v.length;
}

function sumSquares(v: ArrayLike<number>, about: number): number {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += (v[i] - about) ** 2;
  return s;
}

function normalise(options: RegressionOptions, extra: string[] = []): DesignOptions {
  return {
    terms: options.predictors,
    reference: options.reference,
    ordinal: options.ordinal,
    require: [options.outcome, ...extra],
  };
}

function needPredictors(options: RegressionOptions, dataset: Dataset): void {
  if (options.predictors.length === 0) throw new Refusal("Choose at least one predictor.", dataset.rows.length);
}

// ── Linear regression ──────────────────────────────────────────────────────

export interface LinearOptions extends RegressionOptions {
  /** "classical" (default) or heteroscedasticity-consistent "HC3". */
  standardErrors?: "classical" | "HC3";
}

const LINEAR_LABEL = "Linear regression";

export function linearRegression(dataset: Dataset, options: LinearOptions): StatResult {
  return guard("linear_regression", LINEAR_LABEL, () => {
    const level = checkLevel(options.level);
    needPredictors(options, dataset);
    outcomeNumber(dataset, options.outcome);
    const design = buildDesign(dataset, normalise(options));
    const { x, n } = design;
    const p = x.cols;
    const y = numericValues(dataset, options.outcome, design.rowIndex);
    const outcome = getColumn(dataset, options.outcome);
    const warnings = [...design.warnings];
    const k = p - 1;
    const df = n - p;
    const missing = missingDetails(dataset, design.cases);
    if (df < 1)
      throw new Refusal(
        `There are ${n} patients with complete data but ${p} numbers to estimate, so the model would fit any data perfectly and means nothing.`,
        n,
        { missing },
      );
    const ratio = n / k;
    const sizeText = `${n} patients for ${k} predictor term${k === 1 ? "" : "s"}: ${ratio.toFixed(1)} per term`;
    if (ratio < 3) {
      const why = tooLarge(n, "patients", options.predictors.length, k, 3);
      const message = tooLargeText(why, sizeText);
      if (!options.allowOverfit) throw new Refusal(message, n, { missing, tooLarge: why });
      warnings.push(message);
    } else if (ratio < 10) warnings.push(`Few patients for the size of the model: ${sizeText} (10 or more is the usual advice).`);

    const yBar = mean(y);
    const tss = sumSquares(y, yBar);
    if (!(tss > 0)) throw new Refusal(`"${outcome.label}" is the same for every patient, so there is nothing to explain.`, n, { missing });
    const fit = leastSquares(x, y);
    if (fit.rss <= 1e-20 * tss)
      throw new Refusal(
        `The predictors give "${outcome.label}" exactly, with no error at all. One of them is probably the outcome under another name, or was used to calculate it.`,
        n,
        { missing },
      );
    const sigma2 = fit.rss / df;
    const robust = options.standardErrors === "HC3";
    let cov = matrix(p, p);
    if (robust) {
      const w = Float64Array.from({ length: n }, (_, i) => (fit.residuals[i] / (1 - fit.leverage[i])) ** 2);
      if (fit.leverage.some((h) => h > 1 - 1e-10))
        throw new Refusal("One patient alone decides a coefficient, so robust standard errors cannot be calculated.", n, { missing });
      // On an orthonormal basis, so nearly collinear predictors do not lose digits.
      const basis = orthonormalise(x);
      cov = sandwich(basis.rInverse, weightedCrossProduct(basis.q, w));
    } else fit.unscaledCovariance.data.forEach((v, i) => (cov.data[i] = v * sigma2));

    const tCrit = qt((1 - level) / 2, df, false);
    const sdY = Math.sqrt(tss / (n - 1));
    const coefficients: CoefficientRow[] = design.columns.map((c, j) => {
      const b = fit.coefficients[j];
      const se = Math.sqrt(cov.data[j * p + j]);
      const xj = Float64Array.from({ length: n }, (_, i) => x.data[i * p + j]);
      const t = b / se;
      return {
        name: c.name,
        label: c.label,
        term: c.term < 0 ? null : design.terms[c.term].id,
        level: c.levels.length === 1 ? c.levels[0] : null,
        estimate: b,
        se,
        statistic: t,
        df,
        p: ptTwoSided(t, df),
        ci: interval(b - tCrit * se, b + tCrit * se, level),
        beta: c.term < 0 ? undefined : (b * Math.sqrt(sumSquares(xj, mean(xj)) / (n - 1))) / sdY,
      };
    });
    const r2 = 1 - fit.rss / tss;
    const adjR2 = 1 - (1 - r2) * ((n - 1) / df);
    const f = (tss - fit.rss) / k / sigma2;
    const vif = generalisedVif(cov, design);
    const terms: TermRow[] = design.terms.map((t, i) => {
      const q = t.columns.length;
      let stat: number | null = null;
      if (q > 0 && droppable(design, i)) {
        if (robust) {
          const sub = submatrix(cov, t.columns, t.columns);
          const b = t.columns.map((c) => fit.coefficients[c]);
          const s = symmetricSolve(sub, b);
          stat = s ? s.reduce((a, v, m) => a + v * b[m], 0) / q : null;
        } else stat = (leastSquares(selectColumns(x, columnsWithout(design, i)), y).rss - fit.rss) / q / sigma2;
      }
      return {
        id: t.id,
        label: t.label,
        kind: t.kind,
        reference: t.reference,
        df: q,
        statistic: stat,
        test: robust ? "Wald" : "F",
        p: stat === null ? null : pf(stat, q, df, false),
        vif: vif.get(t.id)?.vif ?? null,
        vifScaled: vif.get(t.id)?.scaled ?? null,
        levels: levelCounts(dataset, design, i),
      };
    });

    // Checks on the residuals.
    const sigma = Math.sqrt(sigma2);
    const standardised = fit.residuals.map((r, i) => (fit.leverage[i] < 1 - 1e-12 ? r / (sigma * Math.sqrt(1 - fit.leverage[i])) : 0));
    const studentised = standardised.map((r) => (df > 1 && df - r * r > 0 ? r * Math.sqrt((df - 1) / (df - r * r)) : 0));
    const cooks = standardised.map((r, i) => (fit.leverage[i] < 1 - 1e-12 ? (r * r * fit.leverage[i]) / (p * (1 - fit.leverage[i])) : 0));
    const sq = fit.residuals.map((r) => r * r);
    const aux = leastSquares(x, sq);
    const sqTss = sumSquares(sq, mean(sq));
    const bp = sqTss > 0 ? n * (1 - aux.rss / sqTss) : 0;
    const bpP = pchisq(bp, k, false);
    let dw = 0;
    for (let i = 1; i < n; i++) dw += (fit.residuals[i] - fit.residuals[i - 1]) ** 2;
    dw /= fit.rss;
    const swResult = shapiroWilk(Array.from(fit.residuals));
    const sw = swResult.status === "ok" && swResult.statistic && swResult.p !== undefined ? { w: swResult.statistic.value, p: swResult.p } : null;
    const worstCook = cooks.reduce((a, v, i) => (v > cooks[a] ? i : a), 0);
    const outliers = Array.from(studentised.keys()).filter((i) => Math.abs(studentised[i]) > 3);
    const assumptions: StatResult["assumptions"] = [
      { name: "Enough patients for the number of predictors", passed: ratio >= 10, detail: `${sizeText}; 10 or more is the usual advice.` },
      sw
        ? {
            name: "Residuals roughly normal",
            passed: sw.p >= 0.05 || n >= 50,
            detail: `Shapiro-Wilk W = ${sw.w.toFixed(3)}, p = ${sw.p < 0.001 ? "<0.001" : sw.p.toFixed(3)}.${sw.p < 0.05 ? (n >= 50 ? " Not normal, but with this many patients the coefficients and their intervals are still dependable." : " Not normal, which matters with few patients: consider a transformation.") : ""}`,
          }
        : { name: "Residuals roughly normal", passed: null, detail: "Not tested at this sample size; look at the Q-Q plot." },
      {
        name: "Equal spread of residuals",
        passed: bpP >= 0.05,
        detail: `Breusch-Pagan (studentised) chi-square = ${bp.toFixed(2)}, df = ${k}, p = ${bpP < 0.001 ? "<0.001" : bpP.toFixed(3)}.${bpP < 0.05 && !robust ? " The spread changes with the predictors; robust (HC3) standard errors would be safer." : ""}`,
      },
      {
        name: "No single patient dominates",
        passed: cooks[worstCook] < 1,
        detail: `Largest Cook's distance ${cooks[worstCook].toFixed(2)} (data row ${design.rowIndex[worstCook] + 1}); above 1 is a concern.`,
      },
    ];
    const collinear = vifCheck(terms, warnings);
    if (collinear) assumptions.push(collinear);
    if (outliers.length > 0)
      warnings.push(`${outliers.length} patient(s) lie far from the fitted line (data row ${outliers.map((i) => design.rowIndex[i] + 1).join(", ")}). Check those entries.`);
    const logLik = (-n / 2) * (Math.log(2 * Math.PI) + Math.log(fit.rss / n) + 1);

    let statistic = f;
    if (robust) {
      const all = Array.from({ length: k }, (_, i) => i + 1);
      const b = all.map((c) => fit.coefficients[c]);
      const s = symmetricSolve(submatrix(cov, all, all), b);
      statistic = s ? s.reduce((a, v, m) => a + v * b[m], 0) / k : NaN;
    }
    return {
      method: "linear_regression",
      label: LINEAR_LABEL,
      n,
      statistic: { name: "F", value: statistic, df: [k, df] },
      p: pf(statistic, k, df, false),
      estimates: coefficients
        .filter((c) => c.term !== null)
        .map((c): Estimate => ({ name: "coefficient", label: c.label, value: c.estimate, se: c.se, ci: c.ci, p: c.p })),
      details: {
        outcome: outcome.id,
        coefficients,
        terms,
        r2,
        adjustedR2: adjR2,
        residualSd: sigma,
        residualDf: df,
        logLik,
        aic: -2 * logLik + 2 * (p + 1),
        bic: -2 * logLik + Math.log(n) * (p + 1),
        durbinWatson: dw,
        breuschPagan: { statistic: bp, df: k, p: bpP },
        shapiroWilk: sw,
        fitted: fit.fitted,
        residuals: fit.residuals,
        studentisedResiduals: studentised,
        leverage: fit.leverage,
        cooksDistance: cooks,
        rowIndex: design.rowIndex,
        missing,
        ...aliasedDetails(design),
      },
      choices: [
        "method: ordinary least squares, all predictors entered together",
        `standard errors: ${robust ? "robust to unequal spread (HC3)" : "classical (equal spread assumed)"}`,
        `confidence intervals: t distribution, ${percent(level)}`,
        "test of each predictor as a whole: F test for removing it from the full model (Type II)",
        "standardised beta: coefficient × SD of predictor ÷ SD of outcome, as SPSS prints it",
        ...design.choices,
      ],
      assumptions,
      warnings,
      status: "ok",
    };
  });
}

// ── Generalised linear models: the engine ──────────────────────────────────

interface Family {
  /** Log-likelihood, score and information with respect to the linear predictor. */
  at: (eta: number, y: number) => { ll: number; score: number; info: number };
}

const binomialFamily: Family = {
  at: (eta, y) => {
    const e = Math.exp(-Math.abs(eta));
    const small = e / (1 + e);
    const large = 1 / (1 + e);
    const mu = eta > 0 ? large : small;
    const oneMinus = eta > 0 ? small : large;
    return {
      ll: (y === 1 ? -Math.log1p(Math.exp(-eta)) : -Math.log1p(Math.exp(eta))) || 0,
      score: y === 1 ? oneMinus : -mu,
      info: small * large,
    };
  },
};

const poissonFamily: Family = {
  at: (eta, y) => {
    const mu = Math.exp(eta);
    return { ll: y * eta - mu - lgamma(y + 1), score: y - mu, info: mu };
  },
};

function negativeBinomialFamily(theta: number): Family {
  const constant = theta * Math.log(theta) - lgamma(theta);
  return {
    at: (eta, y) => {
      const mu = Math.exp(eta);
      return {
        ll: constant + lgamma(theta + y) - lgamma(y + 1) + y * eta - (theta + y) * Math.log(theta + mu),
        score: (theta * (y - mu)) / (theta + mu),
        info: (mu * theta) / (theta + mu),
      };
    },
  };
}

interface Fit {
  /** Coefficients on the orthonormal basis. */
  gamma: Float64Array;
  eta: Float64Array;
  ll: number;
  /** Information matrix on the basis. */
  info: Matrix;
  /** Gradient of the objective, every coordinate. */
  score: Float64Array;
  converged: boolean;
  /** Last change in the linear predictor: a separating direction when the fit runs away. */
  lastStep: Float64Array;
  lastGammaStep: Float64Array;
}

interface FitOptions {
  offset?: ArrayLike<number>;
  start?: ArrayLike<number>;
  /** Only the first `freeCount` basis coefficients move; the rest stay at `start` (or zero). */
  freeCount?: number;
  firth?: boolean;
  maxIterations?: number;
}

/** Newton-Raphson (Fisher scoring) with step halving on an orthonormal basis. */
function maximise(q: Matrix, y: ArrayLike<number>, family: Family, options: FitOptions = {}): Fit {
  const n = q.rows;
  const p = q.cols;
  const free = options.freeCount ?? p;
  const freeIdx = Array.from({ length: free }, (_, i) => i);
  let gamma = options.start ? Float64Array.from(options.start) : new Float64Array(p);
  const linear = (g: Float64Array) => {
    const eta = multiplyVector(q, g);
    if (options.offset) for (let i = 0; i < n; i++) eta[i] += options.offset[i];
    return eta;
  };
  const evaluate = (eta: Float64Array) => {
    let ll = 0;
    const s = new Float64Array(n);
    const w = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const v = family.at(eta[i], y[i]);
      ll += v.ll;
      s[i] = v.score;
      w[i] = v.info;
    }
    const info = weightedCrossProduct(q, w);
    let curvature = info;
    if (options.firth) {
      const inv = symmetricInverse(info);
      if (!inv) return null;
      ll += inv.logDet / 2;
      for (let i = 0; i < n; i++) {
        const row = q.data.subarray(i * p, (i + 1) * p);
        let h = 0;
        for (let a = 0; a < p; a++) for (let b = 0; b < p; b++) h += row[a] * inv.inverse.data[a * p + b] * row[b];
        // Firth's adjustment for the logit link: h (1/2 - mu).
        s[i] += h * w[i] * (0.5 - 1 / (1 + Math.exp(-eta[i])));
        w[i] *= 1 + h * w[i];
      }
      // The penalty acts like h extra patients, half with the event: count their weight in the step length.
      curvature = weightedCrossProduct(q, w);
    }
    const score = new Float64Array(p);
    for (let i = 0; i < n; i++) for (let j = 0; j < p; j++) score[j] += q.data[i * p + j] * s[i];
    return { ll, info, curvature, score };
  };
  let eta = linear(gamma);
  let now = evaluate(eta);
  if (!now) return { gamma, eta, ll: -Infinity, info: matrix(p, p), score: new Float64Array(p), converged: false, lastStep: new Float64Array(n), lastGammaStep: new Float64Array(p) };
  let lastStep = new Float64Array(n);
  let lastGammaStep = new Float64Array(p);
  let converged = free === 0;
  const max = options.maxIterations ?? 100;
  for (let it = 0; it < max && !converged; it++) {
    const step = symmetricSolve(submatrix(now.curvature, freeIdx, freeIdx), now.score.subarray(0, free));
    if (!step) break;
    const full = new Float64Array(p);
    full.set(step);
    let size = 1;
    let next: ReturnType<typeof evaluate> = null;
    let nextGamma = gamma;
    let nextEta = eta;
    for (let half = 0; half < 40; half++, size /= 2) {
      nextGamma = gamma.map((g, j) => g + size * full[j]);
      nextEta = linear(nextGamma);
      next = evaluate(nextEta);
      if (next && Number.isFinite(next.ll) && next.ll >= now.ll - 1e-11 * (Math.abs(now.ll) + 1)) break;
      next = null;
    }
    if (!next) {
      // No uphill step left: at the maximum to machine precision if the step is tiny.
      let biggest = 0;
      const d = multiplyVector(q, full);
      for (let i = 0; i < n; i++) biggest = Math.max(biggest, Math.abs(d[i]));
      converged = biggest < 1e-7;
      break;
    }
    let change = 0;
    const d = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      d[i] = nextEta[i] - eta[i];
      change = Math.max(change, Math.abs(d[i]));
    }
    lastStep = d;
    lastGammaStep = full.map((v) => v * size);
    gamma = Float64Array.from(nextGamma);
    eta = nextEta;
    now = next;
    if (change < 1e-10) converged = true;
  }
  return { gamma, eta, ll: now.ll, info: now.info, score: now.score, converged, lastStep, lastGammaStep };
}

interface GlmFit extends Fit {
  beta: Float64Array;
  cov: Matrix;
  rInverse: Matrix;
}

function fitGlm(x: Matrix, y: ArrayLike<number>, family: Family, options: FitOptions = {}): GlmFit {
  const { q, rInverse } = orthonormalise(x);
  const fit = maximise(q, y, family, options);
  const inv = symmetricInverse(fit.info);
  return {
    ...fit,
    beta: multiplyVector(rInverse, fit.gamma),
    cov: inv ? sandwich(rInverse, inv.inverse) : matrix(x.cols, x.cols),
    rInverse,
    converged: fit.converged && inv !== null,
  };
}

/**
 * Profile-likelihood limits for one coefficient: the values at which twice the
 * drop in log-likelihood, everything else re-fitted, reaches `quantile`.
 */
function profileLimits(
  x: Matrix,
  y: ArrayLike<number>,
  family: Family,
  j: number,
  best: { beta: number; se: number; ll: number },
  quantile: number,
  options: FitOptions = {},
): { low: number; high: number } | null {
  // Put column j last: its coefficient is then the last basis coordinate / r_jj.
  const order = Array.from({ length: x.cols }, (_, i) => i).filter((i) => i !== j);
  order.push(j);
  const p = x.cols;
  const basis = orthonormalise(selectColumns(x, order));
  const scale = basis.rInverse.data[p * p - 1];
  const target = Math.sqrt(quantile);
  const hat = maximise(basis.q, y, family, options);
  const limit = (side: 1 | -1): number | null => {
    let start = Float64Array.from(hat.gamma);
    const evalAt = (b: number) => {
      start[p - 1] = b / scale;
      const f = maximise(basis.q, y, family, { ...options, start, freeCount: p - 1 });
      if (!f.converged) return null;
      start = Float64Array.from(f.gamma);
      const drop = Math.max(0, hat.ll - f.ll);
      return { root: Math.sqrt(2 * drop), slope: f.score[p - 1] / scale };
    };
    let inner = best.beta;
    let outer: number | null = null;
    let b = best.beta + side * target * best.se;
    for (let it = 0; it < 80; it++) {
      const v = evalAt(b);
      if (!v) {
        // Too long a stride for the re-fit: approach the same point in smaller ones.
        b = (inner + b) / 2;
        continue;
      }
      const miss = v.root - target;
      if (miss < 0) inner = b;
      else outer = b;
      // d(root)/db = -score / root.
      const step = v.root > 1e-8 && v.slope !== 0 ? (miss * v.root) / v.slope : NaN;
      let next = b + step;
      if (Math.abs(step) < 1e-11 * (Math.abs(b) + best.se)) return next;
      const inside =
        Number.isFinite(next) && (next - inner) * side > 0 && (outer === null ? Math.abs(next - best.beta) < 50 * (Math.abs(b - best.beta) + best.se) : (outer - next) * side > 0);
      if (!inside) next = outer === null ? best.beta + 2 * (b - best.beta) : (inner + outer) / 2;
      if (next === b) return b;
      b = next;
    }
    return null;
  };
  const low = limit(-1);
  const high = limit(1);
  return low === null || high === null ? null : { low, high };
}

// ── Logistic regression ────────────────────────────────────────────────────

export interface LogisticOptions extends RegressionOptions {
  /** Value of the outcome that counts as the event. Default: the second level. */
  event?: string | number;
  /** Interval used in `estimates`: Wald (default, as SPSS) or profile likelihood (as R's confint). */
  ci?: "wald" | "profile";
  /** Firth's penalised likelihood: for rare events or separation. */
  firth?: boolean;
  /** Groups for the Hosmer-Lemeshow test. Default 10. */
  hosmerLemeshowGroups?: number;
  /** Probability cut-off for the classification table. Default 0.5. */
  classificationCutoff?: number;
}

/** Say in plain words which predictor splits the outcome perfectly. */
function separationMessage(
  dataset: Dataset,
  design: Design,
  y: Float64Array,
  coding: BinaryCoding,
  outcomeLabel: string,
  fit: GlmFit | null,
): { message: string; kind: "complete" | "quasi-complete"; terms: string[] } {
  let kind: "complete" | "quasi-complete" = "quasi-complete";
  const culprits: string[] = [];
  if (fit) {
    const toward = fit.lastStep.map((d, i) => (y[i] === 1 ? d : -d));
    let max = 0;
    for (const v of toward) max = Math.max(max, v);
    if (toward.every((v) => v > 0.05 * max)) kind = "complete";
    const direction = multiplyVector(fit.rInverse, fit.lastGammaStep);
    const p = design.x.cols;
    const strength = design.columns.map((c, j) => {
      if (c.term < 0) return 0;
      let m = 0;
      for (let i = 0; i < design.n; i++) m += design.x.data[i * p + j];
      m /= design.n;
      let s = 0;
      for (let i = 0; i < design.n; i++) s += (design.x.data[i * p + j] - m) ** 2;
      return Math.abs(direction[j]) * Math.sqrt(s / design.n);
    });
    const top = Math.max(...strength);
    strength.forEach((s, j) => {
      if (s > 0.02 * top) {
        const id = design.terms[design.columns[j].term].id;
        if (!culprits.includes(id)) culprits.push(id);
      }
    });
  }
  const reasons: string[] = [];
  const guilty: string[] = [];
  design.terms.forEach((t, i) => {
    if (t.kind === "categorical") {
      for (const l of levelCounts(dataset, design, i, y) ?? [])
        if (l.events === 0 || l.events === l.n) {
          reasons.push(
            `${l.events === 0 ? (l.n === 1 ? "the only patient" : `none of the ${l.n} patients`) : l.n === 1 ? "the only patient" : `all ${l.n} patients`} with "${t.label}" = "${l.label}" had ${l.events === 0 && l.n === 1 ? `"${coding.nonEvent.label}"` : `"${coding.event.label}"`}`,
          );
          guilty.push(t.id);
        }
    } else if (t.kind === "continuous") {
      const v = numericValues(dataset, t.columnIds[0], design.rowIndex);
      const yes = Array.from(v.filter((_, k) => y[k] === 1));
      const no = Array.from(v.filter((_, k) => y[k] === 0));
      const lo = (a: number[]) => a.reduce((s, x) => Math.min(s, x), Infinity);
      const hi = (a: number[]) => a.reduce((s, x) => Math.max(s, x), -Infinity);
      if (lo(yes) >= hi(no) || hi(yes) <= lo(no)) {
        reasons.push(`"${t.label}" splits the two outcome groups with no overlap`);
        guilty.push(t.id);
      }
    }
  });
  const label = (id: string) => design.terms.find((t) => t.id === id)?.label ?? id;
  const terms = guilty.length > 0 ? [...new Set(guilty)] : culprits;
  const why =
    reasons.length > 0
      ? reasons.join("; ")
      : `${terms.map((t) => `"${label(t)}"`).join(" and ")} together ${kind === "complete" ? "sort every patient" : "sort some patients"} by outcome without a single exception`;
  return {
    kind,
    terms,
    message: `An odds ratio cannot be estimated for "${outcomeLabel}" because ${why}. The odds ratio would be infinite, and any large number a program prints here is an accident of where it stopped. Options: describe the counts with Fisher's exact test, combine categories, leave the variable out, or use Firth's penalised logistic regression.`,
  };
}

export function logisticRegression(dataset: Dataset, options: LogisticOptions): StatResult {
  const method = options.firth ? "firth_logistic" : "logistic_regression";
  const label = options.firth ? "Firth's penalised logistic regression" : "Logistic regression";
  return guard(method, label, () => {
    const level = checkLevel(options.level);
    needPredictors(options, dataset);
    const outcome = getColumn(dataset, options.outcome);
    const coding = binaryCoding(dataset, options.outcome, options.event);
    const design = buildDesign(dataset, normalise(options));
    const { x, n } = design;
    const p = x.cols;
    const y = binaryValues(dataset, options.outcome, design.rowIndex, coding);
    const events = y.reduce((s, v) => s + v, 0);
    const warnings = [...design.warnings];
    const missing = missingDetails(dataset, design.cases);
    if (events === 0 || events === n)
      throw new Refusal(
        `Among the ${n} patients with complete data, ${events === 0 ? "none" : "all"} had "${coding.event.label}", so there is nothing to model.`,
        n,
        { missing },
      );
    if (n <= p) throw new Refusal(`There are ${n} patients with complete data but ${p} numbers to estimate.`, n, { missing });

    // Separation first: it explains more than "too few events" does.
    const plain = fitGlm(x, y, binomialFamily, { maxIterations: 60 });
    const separated = !plain.converged ? separationMessage(dataset, design, y, coding, outcome.label, plain) : null;
    const rarer = events <= n - events ? "events" : "patients without the event";
    if (separated && !options.firth) {
      const also = alsoTooLarge(Math.min(events, n - events), rarer, options.predictors.length, p - 1);
      throw new Refusal(`${separated.message}${also.text}`, n, { separation: { kind: separated.kind, terms: separated.terms }, missing, events, nonEvents: n - events, ...also.details });
    }
    const epv = eventsPerVariable(
      events,
      n - events,
      p - 1,
      n,
      { rarer, factors: options.predictors.length, allow: options.allowOverfit, refuseBelow: options.firth ? 2 : 5 },
      warnings,
    );
    const fitOptions: FitOptions = options.firth ? { firth: true, maxIterations: 1000 } : {};
    const fit = options.firth ? fitGlm(x, y, binomialFamily, fitOptions) : plain;
    if (!fit.converged) throw new Refusal("The model did not settle on an answer for these data.", n, { missing });
    if (separated)
      warnings.push(`Ordinary logistic regression fails here (${separated.kind} separation). Firth's method gives a finite estimate, but the interval is wide and leans on the penalty.`);

    const fitted = fit.eta.map((e) => 1 / (1 + Math.exp(-e)));
    const nullLl = events * Math.log(events / n) + (n - events) * Math.log((n - events) / n);
    const parts = aucComponents(
      fit.eta.filter((_, i) => y[i] === 1),
      fit.eta.filter((_, i) => y[i] === 0),
    );
    const small = Math.min(events, n - events);
    if (!options.firth && parts.auc >= 0.99 && small < 50) {
      const message = `This model sorts the patients almost perfectly (AUC ${parts.auc.toFixed(3)}) with only ${small} in the smaller outcome group. That is a sign of overfitting, or of a predictor that is part of the outcome's own definition, not of a real discovery, so it is not shown.`;
      if (!options.allowOverfit) throw new Refusal(message, n, { auc: parts.auc, events, nonEvents: n - events, missing });
      warnings.push(message);
    }

    const z = zCritical(level);
    const q1 = qchisq(1 - level, 1, false);
    const coefficients: CoefficientRow[] = design.columns.map((c, j) => {
      const b = fit.beta[j];
      const se = Math.sqrt(fit.cov.data[j * p + j]);
      const prof = profileLimits(x, y, binomialFamily, j, { beta: b, se, ll: fit.ll }, q1, fitOptions);
      let stat = b / se;
      let pv = 2 * pnorm(-Math.abs(stat));
      if (options.firth) {
        // Penalised likelihood ratio, as logistf: drop to zero, penalty from the full design.
        stat = penalisedDrop(x, y, [j], fit.ll);
        pv = pchisq(stat, 1, false);
      }
      if (c.term >= 0) checkRatio(c.label, b, se, n);
      return {
        name: c.name,
        label: c.label,
        term: c.term < 0 ? null : design.terms[c.term].id,
        level: c.levels.length === 1 ? c.levels[0] : null,
        estimate: b,
        se,
        statistic: stat,
        p: pv,
        ci: interval(b - z * se, b + z * se, level),
        ratio: Math.exp(b),
        ratioCi: interval(Math.exp(b - z * se), Math.exp(b + z * se), level),
        profileCi: prof ? interval(Math.exp(prof.low), Math.exp(prof.high), level) : undefined,
      };
    });
    const useProfile = options.firth ? options.ci !== "wald" : options.ci === "profile";
    const unbounded = useProfile ? coefficients.filter((c) => !c.profileCi) : [];
    if (unbounded.length > 0)
      warnings.push(
        `No profile-likelihood interval could be found for ${unbounded.map((c) => `"${c.label}"`).join(", ")}: the data do not limit the odds ratio on at least one side. The estimate is close to infinite and should not be interpreted.`,
      );

    const lrStat = options.firth
      ? penalisedDrop(x, y, Array.from({ length: p - 1 }, (_, i) => i + 1), fit.ll)
      : 2 * (fit.ll - nullLl);
    const vif = generalisedVif(fit.cov, design);
    const terms: TermRow[] = design.terms.map((t, i) => {
      const df = t.columns.length;
      let stat: number | null = null;
      if (df > 0 && droppable(design, i))
        stat = options.firth
          ? penalisedDrop(x, y, t.columns, fit.ll)
          : Math.max(0, 2 * (fit.ll - fitGlm(selectColumns(x, columnsWithout(design, i)), y, binomialFamily).ll));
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
        levels: levelCounts(dataset, design, i, y),
      };
    });

    const rawLl = options.firth ? fit.eta.reduce((s, e, i) => s + binomialFamily.at(e, y[i]).ll, 0) : fit.ll;
    const coxSnell = 1 - Math.exp((2 / n) * (nullLl - rawLl));
    const nagelkerke = coxSnell / (1 - Math.exp((2 / n) * nullLl));
    const hl = hosmerLemeshow(fitted, y, options.hosmerLemeshowGroups ?? 10);
    const cut = options.classificationCutoff ?? 0.5;
    const count = (f: (i: number) => boolean) => Array.from(y.keys()).filter(f).length;
    const tp = count((i) => y[i] === 1 && fitted[i] >= cut);
    const fp = count((i) => y[i] === 0 && fitted[i] >= cut);
    const fn = events - tp;
    const tn = n - events - fp;
    const aucSe = Math.sqrt(delongCovariance(parts, parts));
    const assumptions: StatResult["assumptions"] = [
      epv,
      hl
        ? {
            name: "Predicted risks match observed risks",
            passed: hl.p >= 0.05,
            detail: `Hosmer-Lemeshow chi-square = ${hl.statistic.toFixed(2)}, df = ${hl.df}, p = ${hl.p < 0.001 ? "<0.001" : hl.p.toFixed(3)}; a small p means poor fit.`,
          }
        : { name: "Predicted risks match observed risks", passed: null, detail: "The predictors take too few distinct values for a Hosmer-Lemeshow test." },
      { name: "No category predicts the outcome perfectly (separation)", passed: !separated, detail: separated ? separated.message : "The fit converged to finite estimates." },
    ];
    const collinear = vifCheck(terms, warnings);
    if (collinear) assumptions.push(collinear);
    return {
      method,
      label,
      n,
      statistic: { name: "chi-square", value: lrStat, df: p - 1 },
      p: pchisq(lrStat, p - 1, false),
      estimates: coefficients
        .filter((c) => c.term !== null)
        .map((c): Estimate => ({ name: "odds_ratio", label: c.label, value: Math.exp(c.estimate), se: c.se, ci: useProfile ? c.profileCi : c.ratioCi, p: c.p })),
      details: {
        outcome: outcome.id,
        event: coding.event,
        reference: coding.nonEvent,
        events,
        nonEvents: n - events,
        coefficients,
        terms,
        logLik: rawLl,
        penalisedLogLik: options.firth ? penaltyLogLik(x, fit) : undefined,
        nullLogLik: nullLl,
        deviance: -2 * rawLl,
        aic: options.firth ? undefined : -2 * rawLl + 2 * p,
        bic: options.firth ? undefined : -2 * rawLl + Math.log(n) * p,
        coxSnellR2: coxSnell,
        nagelkerkeR2: nagelkerke,
        mcFaddenR2: 1 - rawLl / nullLl,
        hosmerLemeshow: hl,
        auc: parts.auc,
        aucSe,
        aucCi: aucSe > 0 ? interval(Math.max(0, parts.auc - z * aucSe), Math.min(1, parts.auc + z * aucSe), level) : null,
        classification: {
          cutoff: cut,
          tp,
          fp,
          fn,
          tn,
          accuracy: (tp + tn) / n,
          sensitivity: proportionCi(tp, events, "wilson", level),
          specificity: proportionCi(tn, n - events, "wilson", level),
        },
        fitted,
        separation: separated ? { kind: separated.kind, terms: separated.terms } : null,
        rowIndex: design.rowIndex,
        missing,
        ...aliasedDetails(design),
      },
      choices: [
        `event modelled: ${outcome.label} = ${coding.event.label} (against ${coding.nonEvent.label})`,
        options.firth
          ? "method: Firth's penalised maximum likelihood, all predictors entered together"
          : "method: maximum likelihood, all predictors entered together",
        options.firth
          ? "p-values: penalised likelihood-ratio tests"
          : "p-value per coefficient: Wald z test (as SPSS and R print); p-value per predictor as a whole: likelihood-ratio test",
        `odds ratio interval: ${useProfile ? "profile likelihood (as R's confint)" : "Wald (as SPSS)"}, ${percent(level)}; the other is in the coefficient table`,
        `standard errors are on the log-odds scale${options.firth ? ", from the inverse information matrix (as brglm2; recent logistf versions print a smaller one from the augmented data)" : ""}`,
        ...(hl ? [`Hosmer-Lemeshow: ${hl.groups} groups cut at quantiles of predicted risk (SPSS forms its groups a little differently, so its value can differ)`] : []),
        `classification cut-off: predicted risk ≥ ${cut}`,
        ...design.choices,
      ],
      assumptions,
      warnings,
      status: "ok",
    };
  });
}

/** Penalised log-likelihood in the original units (logistf's convention). */
/** Only what model selection needs from a fit. */
export interface ModelFit { logLik: number; beta: Float64Array; cov: Matrix; converged: boolean }

/** Fits logistic models to the same patients with different columns. */
export function logisticFitter(dataset: Dataset, outcome: string, rowIndex: number[], event?: string | number): (x: Matrix) => ModelFit {
  const y = binaryValues(dataset, outcome, rowIndex, binaryCoding(dataset, outcome, event));
  return (x) => {
    const fit = fitGlm(x, y, binomialFamily);
    return { logLik: fit.ll, beta: fit.beta, cov: fit.cov, converged: fit.converged };
  };
}

function penaltyLogLik(x: Matrix, fit: GlmFit): number {
  let logDetRInverse = 0;
  for (let i = 0; i < x.cols; i++) logDetRInverse += Math.log(Math.abs(fit.rInverse.data[i * x.cols + i]));
  return fit.ll - logDetRInverse;
}

/** Twice the drop in penalised log-likelihood when `columns` are held at zero. */
function penalisedDrop(x: Matrix, y: ArrayLike<number>, columns: number[], best: number): number {
  const keep = Array.from({ length: x.cols }, (_, i) => i).filter((i) => !columns.includes(i));
  // With `columns` last in the basis, zero coefficients there mean zero basis coordinates.
  const basis = orthonormalise(selectColumns(x, [...keep, ...columns]));
  const fit = maximise(basis.q, y, binomialFamily, { firth: true, maxIterations: 1000, freeCount: keep.length });
  return fit.converged ? Math.max(0, 2 * (best - fit.ll)) : NaN;
}

export interface HosmerLemeshow {
  statistic: number;
  df: number;
  p: number;
  groups: number;
  table: { n: number; observed: number; expected: number }[];
}

/** Groups cut at type-7 quantiles of predicted risk, as ResourceSelection::hoslem.test. */
export function hosmerLemeshow(fitted: ArrayLike<number>, y: ArrayLike<number>, groups = 10): HosmerLemeshow | null {
  const n = fitted.length;
  const s = Float64Array.from(fitted).sort();
  const breaks: number[] = [];
  for (let g = 0; g <= groups; g++) {
    const h = ((n - 1) * g) / groups;
    const lo = Math.floor(h + 4 * Number.EPSILON * Math.max(1, h));
    const q = lo + 1 < n ? s[lo] + Math.max(0, h - lo) * (s[lo + 1] - s[lo]) : s[n - 1];
    // Patients with the same predictors must not be split by rounding error.
    if (breaks.length === 0 || q - breaks[breaks.length - 1] > 1e-12) breaks.push(q);
  }
  const table = Array.from({ length: breaks.length - 1 }, () => ({ n: 0, observed: 0, expected: 0 }));
  if (table.length < 3) return null;
  for (let i = 0; i < n; i++) {
    let g = 0;
    while (g < table.length - 1 && fitted[i] > breaks[g + 1] + 1e-12) g++;
    table[g].n++;
    table[g].observed += y[i];
    table[g].expected += fitted[i];
  }
  let chi = 0;
  for (const t of table) {
    if (t.n === 0) continue;
    chi += (t.observed - t.expected) ** 2 / t.expected + (t.observed - t.expected) ** 2 / (t.n - t.expected);
  }
  const df = table.length - 2;
  return { statistic: chi, df, p: pchisq(chi, df, false), groups: table.length, table };
}

// ── Counts and risk ratios ─────────────────────────────────────────────────

export interface CountOptions extends RegressionOptions {
  /** Column holding person-time or another denominator; its log is the offset. */
  exposure?: string;
}

export interface RiskRatioOptions extends RegressionOptions {
  event?: string | number;
  /** "HC0" (default; sandwich and SPSS GENLIN) or "HC1" with Stata's n/(n−1) factor. */
  robustVariant?: "HC0" | "HC1";
}

interface CountModel {
  design: Design;
  y: Float64Array;
  offset?: Float64Array;
}

function countModel(dataset: Dataset, options: CountOptions): CountModel {
  needPredictors(options, dataset);
  outcomeNumber(dataset, options.outcome);
  const design = buildDesign(dataset, normalise(options, options.exposure ? [options.exposure] : []));
  const y = numericValues(dataset, options.outcome, design.rowIndex);
  const name = getColumn(dataset, options.outcome).label;
  if (y.some((v) => v < 0 || Math.abs(v - Math.round(v)) > 1e-9))
    throw new Refusal(`"${name}" must be a count (0, 1, 2, ...) for this model.`, design.n);
  if (y.every((v) => v === 0)) throw new Refusal(`"${name}" is zero for every patient, so there is nothing to model.`, design.n);
  let offset: Float64Array | undefined;
  if (options.exposure) {
    const t = numericValues(dataset, options.exposure, design.rowIndex);
    if (t.some((v) => !(v > 0)))
      throw new Refusal(`"${getColumn(dataset, options.exposure).label}" must be above zero for every patient.`, design.n);
    offset = t.map(Math.log);
  }
  return { design, y, offset };
}

function runaway(outcome: string): string {
  return `The model has no finite answer: at least one group of patients has no events at all for "${outcome}", so its ratio would be zero or infinite. Combine categories or describe the counts instead.`;
}

/** Residual degrees of freedom, or a refusal when there are too few patients. */
function residualDf(design: Design): number {
  const df = design.n - design.x.cols;
  if (df < 1) throw new Refusal(`There are ${design.n} patients with complete data but ${design.x.cols} numbers to estimate.`, design.n);
  return df;
}

function ratioRows(design: Design, beta: Float64Array, cov: Matrix, level: number): CoefficientRow[] {
  const z = zCritical(level);
  const p = design.columns.length;
  return design.columns.map((c, j) => {
    const b = beta[j];
    const se = Math.sqrt(cov.data[j * p + j]);
    if (c.term >= 0) checkRatio(c.label, b, se, design.n);
    return {
      name: c.name,
      label: c.label,
      term: c.term < 0 ? null : design.terms[c.term].id,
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
}

export function waldTerm(beta: Float64Array, cov: Matrix, columns: number[]): number | null {
  if (columns.length === 0) return null;
  const b = columns.map((c) => beta[c]);
  const s = symmetricSolve(submatrix(cov, columns, columns), b);
  return s ? s.reduce((a, v, m) => a + v * b[m], 0) : null;
}

function termRows(
  dataset: Dataset,
  design: Design,
  cov: Matrix,
  test: TermRow["test"],
  statistic: (i: number) => number | null,
  events?: ArrayLike<number>,
): TermRow[] {
  const vif = generalisedVif(cov, design);
  return design.terms.map((t, i) => {
    const df = t.columns.length;
    const stat = df > 0 && droppable(design, i) ? statistic(i) : null;
    return {
      id: t.id,
      label: t.label,
      kind: t.kind,
      reference: t.reference,
      df,
      statistic: stat,
      test,
      p: stat === null ? null : pchisq(stat, df, false),
      vif: vif.get(t.id)?.vif ?? null,
      vifScaled: vif.get(t.id)?.scaled ?? null,
      levels: levelCounts(dataset, design, i, events),
    };
  });
}

function ratioEstimates(rows: CoefficientRow[], name: string): Estimate[] {
  return rows
    .filter((c) => c.term !== null)
    .map((c) => ({ name, label: c.label, value: Math.exp(c.estimate), se: c.se, ci: c.ratioCi, p: c.p }));
}

export function poissonRegression(dataset: Dataset, options: CountOptions): StatResult {
  const label = "Poisson regression";
  return guard("poisson_regression", label, () => {
    const level = checkLevel(options.level);
    const { design, y, offset } = countModel(dataset, options);
    const { x, n } = design;
    const p = x.cols;
    const outcome = getColumn(dataset, options.outcome);
    const df = residualDf(design);
    const warnings = [...design.warnings];
    const total = y.reduce((s, v) => s + v, 0);
    const size = eventsPerVariable(total, Infinity, p - 1, n, { rarer: "events", factors: options.predictors.length, allow: options.allowOverfit }, warnings);
    const one = matrix(n, 1, new Float64Array(n).fill(1));
    const start = (d: Matrix) => {
      const g = new Float64Array(d.cols);
      let exposure = 0;
      for (let i = 0; i < n; i++) exposure += offset ? Math.exp(offset[i]) : 1;
      g[0] = Math.log(total / exposure) * Math.sqrt(n); // intercept is the first basis vector, length 1/sqrt(n)
      return g;
    };
    const run = (d: Matrix) => fitGlm(d, y, poissonFamily, { offset, start: start(d) });
    const fit = run(x);
    if (!fit.converged) throw new Refusal(runaway(outcome.label), n);
    const nullFit = run(one);
    const mu = fit.eta.map(Math.exp);
    let deviance = 0;
    let pearson = 0;
    for (let i = 0; i < n; i++) {
      deviance += 2 * ((y[i] > 0 ? y[i] * Math.log(y[i] / mu[i]) : 0) - (y[i] - mu[i]));
      pearson += (y[i] - mu[i]) ** 2 / mu[i];
    }
    const dispersion = pearson / df;
    const rows = ratioRows(design, fit.beta, fit.cov, level);
    const terms = termRows(dataset, design, fit.cov, "likelihood ratio", (i) =>
      Math.max(0, 2 * (fit.ll - run(selectColumns(x, columnsWithout(design, i))).ll)),
      y,
    );
    if (dispersion > 1.5)
      warnings.push(
        `The counts vary more than a Poisson model allows (dispersion ${dispersion.toFixed(2)}; it should be near 1), so these intervals are too narrow. Use a negative binomial model instead.`,
      );
    const assumptions: StatResult["assumptions"] = [
      size,
      { name: "Variance equal to the mean", passed: dispersion <= 1.5, detail: `Pearson chi-square / df = ${dispersion.toFixed(2)}; it should be near 1.` },
    ];
    const collinear = vifCheck(terms, warnings);
    if (collinear) assumptions.push(collinear);
    const lr = 2 * (fit.ll - nullFit.ll);
    return {
      method: "poisson_regression",
      label,
      n,
      statistic: { name: "chi-square", value: lr, df: p - 1 },
      p: pchisq(lr, p - 1, false),
      estimates: ratioEstimates(rows, "rate_ratio"),
      details: {
        outcome: outcome.id,
        coefficients: rows,
        terms,
        totalCount: total,
        logLik: fit.ll,
        aic: -2 * fit.ll + 2 * p,
        deviance,
        residualDf: df,
        dispersion,
        fitted: mu,
        rowIndex: design.rowIndex,
        missing: missingDetails(dataset, design.cases),
        ...aliasedDetails(design),
      },
      choices: [
        "method: Poisson regression with a log link, maximum likelihood",
        options.exposure ? `offset: log of ${getColumn(dataset, options.exposure).label}, so ratios compare rates` : "offset: none, so ratios compare mean counts",
        `confidence intervals and p-values: Wald, ${percent(level)}; each predictor as a whole: likelihood-ratio test`,
        "standard errors: model-based, on the log scale",
        ...design.choices,
      ],
      assumptions,
      warnings,
      status: "ok",
    };
  });
}

/** Risk ratios for a yes/no outcome: Poisson regression with robust variance (Zou 2004). */
export function riskRatioRegression(dataset: Dataset, options: RiskRatioOptions): StatResult {
  const label = "Poisson regression with robust standard errors (risk ratios)";
  return guard("robust_poisson", label, () => {
    const level = checkLevel(options.level);
    needPredictors(options, dataset);
    const outcome = getColumn(dataset, options.outcome);
    const coding = binaryCoding(dataset, options.outcome, options.event);
    const design = buildDesign(dataset, normalise(options));
    const { x, n } = design;
    const p = x.cols;
    residualDf(design);
    const y = binaryValues(dataset, options.outcome, design.rowIndex, coding);
    const events = y.reduce((s, v) => s + v, 0);
    if (events === 0 || events === n)
      throw new Refusal(`Among the ${n} patients with complete data, ${events === 0 ? "none" : "all"} had "${coding.event.label}".`, n);
    const warnings = [...design.warnings];
    const size = eventsPerVariable(events, n - events, p - 1, n, { rarer: events <= n - events ? "events" : "patients without the event", factors: options.predictors.length, allow: options.allowOverfit }, warnings);
    const start = new Float64Array(p);
    start[0] = Math.log(events / n) * Math.sqrt(n);
    const fit = fitGlm(x, y, poissonFamily, { start });
    if (!fit.converged) throw new Refusal(runaway(outcome.label), n);
    const mu = fit.eta.map(Math.exp);
    const meat = weightedCrossProduct(x, Float64Array.from({ length: n }, (_, i) => (y[i] - mu[i]) ** 2));
    const cov = sandwich(fit.cov, meat);
    if (options.robustVariant === "HC1") cov.data.forEach((v, i) => (cov.data[i] = (v * n) / (n - 1)));
    const rows = ratioRows(design, fit.beta, cov, level);
    if (rows.some((r) => !(r.se > 0))) throw new Refusal("The robust standard errors could not be calculated for these data.", n);
    const terms = termRows(dataset, design, cov, "Wald", (i) => waldTerm(fit.beta, cov, design.terms[i].columns), y);
    const above = mu.filter((m) => m > 1).length;
    if (above > 0) warnings.push(`${above} patient(s) have a predicted risk above 100%, which can happen with this method; the ratios are still usable, but do not quote predicted risks.`);
    const wald = waldTerm(fit.beta, cov, Array.from({ length: p - 1 }, (_, i) => i + 1)) ?? NaN;
    const assumptions: StatResult["assumptions"] = [size];
    const collinear = vifCheck(terms, warnings);
    if (collinear) assumptions.push(collinear);
    return {
      method: "robust_poisson",
      label,
      n,
      statistic: { name: "Wald chi-square", value: wald, df: p - 1 },
      p: pchisq(wald, p - 1, false),
      estimates: ratioEstimates(rows, "risk_ratio"),
      details: {
        outcome: outcome.id,
        event: coding.event,
        events,
        nonEvents: n - events,
        coefficients: rows,
        terms,
        fitted: mu,
        rowIndex: design.rowIndex,
        missing: missingDetails(dataset, design.cases),
        ...aliasedDetails(design),
      },
      choices: [
        `event modelled: ${outcome.label} = ${coding.event.label} (against ${coding.nonEvent.label})`,
        "method: Poisson regression with a log link on a yes/no outcome, so ratios are risk ratios (Zou 2004)",
        `standard errors: robust sandwich ${options.robustVariant === "HC1" ? "with the n/(n−1) factor Stata uses" : "HC0, no small-sample factor (as R's sandwich; Stata multiplies the variance by n/(n−1))"}, on the log scale`,
        `confidence intervals and p-values: Wald, ${percent(level)}`,
        ...design.choices,
      ],
      assumptions,
      warnings,
      status: "ok",
    };
  });
}

function digammaDifference(theta: number, y: number): number {
  // psi(theta + y) - psi(theta) for whole y.
  let s = 0;
  for (let k = 0; k < y; k++) s += 1 / (theta + k);
  return s;
}

function trigammaDifference(theta: number, y: number): number {
  // psi'(theta) - psi'(theta + y) for whole y.
  let s = 0;
  for (let k = 0; k < y; k++) s += 1 / (theta + k) ** 2;
  return s;
}

/** Negative binomial (NB2) regression, as MASS::glm.nb. */
export function negativeBinomialRegression(dataset: Dataset, options: CountOptions): StatResult {
  const label = "Negative binomial regression";
  return guard("negative_binomial", label, () => {
    const level = checkLevel(options.level);
    const { design, y, offset } = countModel(dataset, options);
    const { x, n } = design;
    const p = x.cols;
    const outcome = getColumn(dataset, options.outcome);
    const df = residualDf(design);
    const warnings = [...design.warnings];
    const total = y.reduce((s, v) => s + v, 0);
    const size = eventsPerVariable(y.filter((v) => v > 0).length, Infinity, p - 1, n, { rarer: "patients with a count above zero", factors: options.predictors.length, allow: options.allowOverfit }, warnings);

    const solve = (d: Matrix): { fit: GlmFit; theta: number; se: number } => {
      let exposure = 0;
      for (let i = 0; i < n; i++) exposure += offset ? Math.exp(offset[i]) : 1;
      const start = new Float64Array(d.cols);
      start[0] = Math.log(total / exposure) * Math.sqrt(n);
      let fit = fitGlm(d, y, poissonFamily, { offset, start });
      if (!fit.converged) throw new Refusal(runaway(outcome.label), n);
      let theta = NaN;
      let se = NaN;
      for (let outer = 0; outer < 200; outer++) {
        const mu = fit.eta.map(Math.exp);
        const scoreInfo = (t: number) => {
          let score = 0;
          let info = 0;
          for (let i = 0; i < n; i++) {
            const m = mu[i];
            score += digammaDifference(t, y[i]) + Math.log(t / (t + m)) + (m - y[i]) / (t + m);
            info += trigammaDifference(t, y[i]) - 1 / t + 2 / (m + t) - (y[i] + t) / (m + t) ** 2;
          }
          return { score, info };
        };
        // Overdispersion exists only if the score is negative for very large theta.
        let hi = 1;
        while (hi < 1e8 && scoreInfo(hi).score > 0) hi *= 4;
        if (hi >= 1e8)
          throw new Refusal("The counts vary no more than a Poisson model expects, so a negative binomial model has nothing to add. Use Poisson regression.", n);
        let lo = hi / 4;
        while (lo > 1e-8 && scoreInfo(lo).score < 0) lo /= 4;
        let t = Math.sqrt(lo * hi);
        for (let k = 0; k < 200; k++) {
          const v = scoreInfo(t);
          if (v.score > 0) lo = t;
          else hi = t;
          let next = v.info > 0 ? t + v.score / v.info : NaN;
          if (!(next > lo && next < hi)) next = (lo + hi) / 2;
          const done = Math.abs(next - t) < 1e-13 * t;
          t = next;
          if (done) break;
        }
        const previous = theta;
        theta = t;
        se = 1 / Math.sqrt(scoreInfo(t).info);
        fit = fitGlm(d, y, negativeBinomialFamily(theta), { offset, start: fit.gamma });
        if (!fit.converged) throw new Refusal(runaway(outcome.label), n);
        if (Math.abs(theta - previous) < 1e-11 * theta) break;
      }
      return { fit, theta, se };
    };
    const { fit, theta, se: thetaSe } = solve(x);
    const fixed = (d: Matrix) => fitGlm(d, y, negativeBinomialFamily(theta), { offset, start: new Float64Array(d.cols).fill(0).map((_, i) => (i === 0 ? fit.gamma[0] : 0)) });
    const nullLl = fixed(matrix(n, 1, new Float64Array(n).fill(1))).ll;
    const rows = ratioRows(design, fit.beta, fit.cov, level);
    const terms = termRows(dataset, design, fit.cov, "likelihood ratio", (i) => Math.max(0, 2 * (fit.ll - fixed(selectColumns(x, columnsWithout(design, i))).ll)), y);
    const lr = 2 * (fit.ll - nullLl);
    const assumptions: StatResult["assumptions"] = [size];
    const collinear = vifCheck(terms, warnings);
    if (collinear) assumptions.push(collinear);
    return {
      method: "negative_binomial",
      label,
      n,
      statistic: { name: "chi-square", value: lr, df: p - 1 },
      p: pchisq(lr, p - 1, false),
      estimates: ratioEstimates(rows, "rate_ratio"),
      details: {
        outcome: outcome.id,
        coefficients: rows,
        terms,
        totalCount: total,
        theta,
        thetaSe,
        logLik: fit.ll,
        aic: -2 * fit.ll + 2 * (p + 1),
        residualDf: df,
        fitted: fit.eta.map(Math.exp),
        rowIndex: design.rowIndex,
        missing: missingDetails(dataset, design.cases),
        ...aliasedDetails(design),
      },
      choices: [
        "method: negative binomial (NB2) with a log link, dispersion by maximum likelihood (as MASS::glm.nb)",
        options.exposure ? `offset: log of ${getColumn(dataset, options.exposure).label}, so ratios compare rates` : "offset: none, so ratios compare mean counts",
        `confidence intervals and p-values: Wald, ${percent(level)}; tests of predictors hold the dispersion at its full-model value (as anova.negbin)`,
        "standard errors: model-based, on the log scale",
        ...design.choices,
      ],
      assumptions,
      warnings,
      status: "ok",
    };
  });
}
