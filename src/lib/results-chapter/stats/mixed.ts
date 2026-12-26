/**
 * Linear mixed model with a random intercept per patient, for repeated
 * measurements. REML by default, maximum likelihood on request; fixed effects
 * tested with Satterthwaite degrees of freedom, as lmerTest does.
 */
import type { Column, Dataset, Estimate, Interval, Level, Row, StatResult } from "../types";
import {
  buildDesign,
  checkLevel,
  columnLevels,
  getColumn,
  guard,
  interval,
  isBlank,
  missingDetails,
  numericValues,
  percent,
  Refusal,
  toNumber,
  type Design,
  type DesignOptions,
  type TermSpec,
} from "./design";
import { pf, ptTwoSided, qt } from "./distributions";
import {
  leastSquares,
  matrix,
  multiply,
  multiplyVector,
  orthonormalise,
  quadraticForm,
  sandwich,
  selectColumns,
  symmetricEigen,
  symmetricInverse,
  transpose,
  type Matrix,
} from "./matrix";

// ── Fitting ────────────────────────────────────────────────────────────────

export type MixedMethod = "REML" | "ML";

export interface RandomInterceptFit {
  beta: Float64Array;
  /** Covariance of beta. */
  cov: Matrix;
  /** Between-patient and residual variances. */
  varBetween: number;
  varResidual: number;
  /** −2 × (restricted) log-likelihood, on lme4's scale. */
  minusTwoLogLik: number;
  method: MixedMethod;
  /** Between-patient variance estimated as exactly zero. */
  boundary: boolean;
  /** Derivatives of cov with respect to the two variances. */
  covDerivatives: [Matrix, Matrix];
  /** Asymptotic covariance of (varBetween, varResidual); between row is zero on the boundary. */
  varianceCovariance: [[number, number], [number, number]];
  /** Predicted random intercept per group. */
  intercepts: Float64Array;
  fitted: Float64Array;
}

/** `group[i]` is the patient index (0..k−1) of row i. X must have full column rank. */
export function fitRandomIntercept(x: Matrix, y: ArrayLike<number>, group: ArrayLike<number>, k: number, method: MixedMethod = "REML"): RandomInterceptFit {
  const n = x.rows;
  const p = x.cols;
  const reml = method === "REML";
  const m = reml ? n - p : n;
  // Work with an orthonormal basis and with residuals from ordinary least squares.
  const { q, rInverse } = orthonormalise(x);
  const ols = leastSquares(x, y);
  const z = ols.residuals;

  const size = new Float64Array(k);
  for (let i = 0; i < n; i++) size[group[i]]++;
  // Per-patient means, and cross-products within patients.
  const qMean = matrix(k, p);
  const zMean = new Float64Array(k);
  for (let i = 0; i < n; i++) {
    const g = group[i];
    zMean[g] += z[i] / size[g];
    for (let j = 0; j < p; j++) qMean.data[g * p + j] += q.data[i * p + j] / size[g];
  }
  const within = matrix(p, p);
  const withinZ = new Float64Array(p);
  const dev = new Float64Array(p);
  for (let i = 0; i < n; i++) {
    const g = group[i];
    for (let j = 0; j < p; j++) dev[j] = q.data[i * p + j] - qMean.data[g * p + j];
    const dz = z[i] - zMean[g];
    for (let a = 0; a < p; a++) {
      withinZ[a] += dev[a] * dz;
      for (let b = 0; b < p; b++) within.data[a * p + b] += dev[a] * dev[b];
    }
  }

  interface At {
    lambda: number;
    value: number;
    slope: number;
    delta: Float64Array;
    aInverse: Matrix;
    rss: number;
  }
  /** Criterion and its derivative in lambda = varBetween / varResidual. */
  const at = (lambda: number): At => {
    const a = matrix(p, p, within.data);
    const b = Float64Array.from(withinZ);
    let logH = 0;
    let dLogH = 0;
    for (let g = 0; g < k; g++) {
      const d = 1 + size[g] * lambda;
      const w = size[g] / d;
      logH += Math.log(d);
      dLogH += w;
      for (let i = 0; i < p; i++) {
        const v = w * qMean.data[g * p + i];
        b[i] += v * zMean[g];
        for (let j = 0; j < p; j++) a.data[i * p + j] += v * qMean.data[g * p + j];
      }
    }
    const inv = symmetricInverse(a);
    if (!inv) throw new Error("fitRandomIntercept: design is not of full rank");
    const delta = multiplyVector(inv.inverse, b);
    // Residual sum of squares, within plus weighted between, and its derivative.
    const r = multiplyVector(q, delta);
    const rMean = new Float64Array(k);
    for (let i = 0; i < n; i++) {
      r[i] = z[i] - r[i];
      rMean[group[i]] += r[i] / size[group[i]];
    }
    let rss = 0;
    for (let i = 0; i < n; i++) rss += (r[i] - rMean[group[i]]) ** 2;
    let dRss = 0;
    let trace = 0;
    for (let g = 0; g < k; g++) {
      const d = 1 + size[g] * lambda;
      rss += (size[g] / d) * rMean[g] ** 2;
      dRss -= (size[g] / d) ** 2 * rMean[g] ** 2;
      if (reml) trace -= (size[g] / d) ** 2 * quadraticForm(inv.inverse, qMean.data.subarray(g * p, (g + 1) * p));
    }
    return {
      lambda,
      value: logH + (reml ? inv.logDet : 0) + m * Math.log(rss),
      slope: dLogH + trace + (m * dRss) / rss,
      delta,
      aInverse: inv.inverse,
      rss,
    };
  };

  // Scan, then solve slope = 0 in log(lambda) between the neighbours of the best point.
  const grid = Array.from({ length: 57 }, (_, i) => Math.exp(Math.log(1e-7) + (i * Math.log(1e14)) / 56));
  const zero = at(0);
  let best = zero;
  let bestIndex = -1;
  grid.forEach((l, i) => {
    const v = at(l);
    if (v.value < best.value) {
      best = v;
      bestIndex = i;
    }
  });
  if (bestIndex < 0 && zero.slope < 0) bestIndex = 0;
  if (bestIndex >= 0) {
    let lo = bestIndex === 0 ? 0 : grid[bestIndex - 1];
    let hi = bestIndex === grid.length - 1 ? grid[bestIndex] * 100 : grid[bestIndex + 1];
    for (let it = 0; it < 200; it++) {
      const mid = lo === 0 ? hi / 2 : Math.sqrt(lo * hi);
      if (!(mid > lo && mid < hi)) break;
      if (at(mid).slope < 0) lo = mid;
      else hi = mid;
    }
    best = at(hi);
  }
  const boundary = best.lambda === 0;
  const varResidual = best.rss / m;
  const varBetween = best.lambda * varResidual;
  const beta = multiplyVector(rInverse, best.delta);
  for (let j = 0; j < p; j++) beta[j] += ols.coefficients[j];
  const covBasis = matrix(p, p, best.aInverse.data.map((v) => v * varResidual));

  // Constants so the value agrees with lme4's REMLcrit / deviance.
  let logDetR = 0;
  for (let j = 0; j < p; j++) logDetR -= 2 * Math.log(Math.abs(rInverse.data[j * p + j]));
  const minusTwoLogLik = best.value + (reml ? logDetR : 0) + m * (1 + Math.log((2 * Math.PI) / m));

  // Everything below is on the basis; V^-1 acts on each patient's mean and deviations separately.
  const c = covBasis;
  const residual = multiplyVector(q, best.delta);
  for (let i = 0; i < n; i++) residual[i] = z[i] - residual[i];
  const viQ = matrix(n, p);
  const w = new Float64Array(n);
  const eig = Float64Array.from(size, (s) => varResidual + s * varBetween);
  const resMean = new Float64Array(k);
  for (let i = 0; i < n; i++) resMean[group[i]] += residual[i] / size[group[i]];
  const applyInverse = (value: number, mean: number, g: number) => (value - mean) / varResidual + mean / eig[g];
  for (let i = 0; i < n; i++) {
    const g = group[i];
    w[i] = applyInverse(residual[i], resMean[g], g);
    for (let j = 0; j < p; j++) viQ.data[i * p + j] = applyInverse(q.data[i * p + j], qMean.data[g * p + j], g);
  }
  const sumsOf = (cols: Matrix) => {
    const s = matrix(k, cols.cols);
    for (let i = 0; i < n; i++) for (let j = 0; j < cols.cols; j++) s.data[group[i] * cols.cols + j] += cols.data[i * cols.cols + j];
    return s;
  };
  const wMat = matrix(n, 1, w);
  // V_b = J within patients, V_e = identity.
  const spread = (cols: Matrix) => {
    const s = sumsOf(cols);
    const out = matrix(n, cols.cols);
    for (let i = 0; i < n; i++) for (let j = 0; j < cols.cols; j++) out.data[i * cols.cols + j] = s.data[group[i] * cols.cols + j];
    return out;
  };
  const vQ = [spread(viQ), viQ];
  const vw = [spread(wMat), wMat];
  const cross = (a: Matrix, b: Matrix) => multiply(transpose(a), b);
  /** a' V^-1 b */
  const crossInverse = (a: Matrix, b: Matrix) => {
    const sa = sumsOf(a);
    const sb = sumsOf(b);
    const out = matrix(a.cols, b.cols);
    for (let i = 0; i < n; i++) {
      const g = group[i];
      for (let s = 0; s < a.cols; s++)
        for (let t = 0; t < b.cols; t++) out.data[s * b.cols + t] += (a.data[i * a.cols + s] - sa.data[g * a.cols + s] / size[g]) * (b.data[i * b.cols + t] - sb.data[g * b.cols + t] / size[g]) / varResidual;
    }
    for (let g = 0; g < k; g++)
      for (let s = 0; s < a.cols; s++)
        for (let t = 0; t < b.cols; t++) out.data[s * b.cols + t] += (sa.data[g * a.cols + s] * sb.data[g * b.cols + t]) / (size[g] * eig[g]);
    return out;
  };
  const kMat = [cross(viQ, vQ[0]), cross(viQ, vQ[1])];
  const trace = (a: Matrix, b: Matrix) => {
    let s = 0;
    for (let i = 0; i < a.rows; i++) for (let j = 0; j < a.cols; j++) s += a.data[i * a.cols + j] * b.data[j * b.cols + i];
    return s;
  };
  const ck = kMat.map((km) => multiply(c, km));
  const basisDerivatives = kMat.map((km) => sandwich(c, km));
  const hessian = (i: 0 | 1, j: 0 | 1): number => {
    let tr = 0;
    for (let g = 0; g < k; g++) {
      const s = size[g];
      const e = eig[g];
      if (i === 0 && j === 0) tr += (s / e) ** 2;
      else if (i === 1 && j === 1) tr += (s - 1) / varResidual ** 2 + 1 / e ** 2;
      else tr += s / e ** 2;
    }
    if (reml) tr += -2 * trace(c, crossInverse(vQ[i], vQ[j])) + trace(ck[i], ck[j]);
    // (V_i P y)' P (V_j P y)
    const direct = crossInverse(vw[i], vw[j]).data[0];
    const left = cross(viQ, vw[i]);
    const right = cross(viQ, vw[j]);
    return -tr + 2 * (direct - trace(transpose(left), multiply(c, right)));
  };
  const h00 = hessian(0, 0);
  const h01 = hessian(0, 1);
  const h11 = hessian(1, 1);
  let varianceCovariance: [[number, number], [number, number]] = [
    [0, 0],
    [0, 2 / h11],
  ];
  if (!boundary) {
    const det = h00 * h11 - h01 * h01;
    varianceCovariance = [
      [(2 * h11) / det, (-2 * h01) / det],
      [(-2 * h01) / det, (2 * h00) / det],
    ];
  }

  const intercepts = resMean.map((r, g) => (size[g] * varBetween * r) / eig[g]);
  return {
    beta,
    cov: sandwich(rInverse, covBasis),
    varBetween,
    varResidual,
    minusTwoLogLik,
    method,
    boundary,
    covDerivatives: [sandwich(rInverse, basisDerivatives[0]), sandwich(rInverse, basisDerivatives[1])],
    varianceCovariance,
    intercepts,
    fitted: Float64Array.from({ length: n }, (_, i) => y[i] - residual[i] + intercepts[group[i]]),
  };
}

export interface ContrastResult {
  estimate: number;
  se: number;
  df: number;
  t: number;
  p: number;
  ci: Interval;
}

function contrastVariance(fit: RandomInterceptFit, l: ArrayLike<number>): { variance: number; df: number } {
  const variance = quadraticForm(fit.cov, l);
  const g = [quadraticForm(fit.covDerivatives[0], l), quadraticForm(fit.covDerivatives[1], l)];
  const a = fit.varianceCovariance;
  const spread = g[0] * g[0] * a[0][0] + 2 * g[0] * g[1] * a[0][1] + g[1] * g[1] * a[1][1];
  return { variance, df: (2 * variance * variance) / spread };
}

/** One combination of the fixed effects, with Satterthwaite df. */
export function testContrast(fit: RandomInterceptFit, l: ArrayLike<number>, level = 0.95): ContrastResult {
  let estimate = 0;
  for (let j = 0; j < l.length; j++) estimate += l[j] * fit.beta[j];
  const { variance, df } = contrastVariance(fit, l);
  const se = Math.sqrt(variance);
  const crit = qt((1 - level) / 2, df, false);
  const t = estimate / se;
  return { estimate, se, df, t, p: ptTwoSided(t, df), ci: interval(estimate - crit * se, estimate + crit * se, level) };
}

export interface JointTest {
  f: number;
  numDf: number;
  denDf: number;
  p: number;
}

/** Several combinations at once: F test as lmerTest::contestMD. */
export function testJoint(fit: RandomInterceptFit, l: Matrix): JointTest | null {
  if (l.rows === 0) return null;
  const v = sandwich(l, fit.cov);
  const e = symmetricEigen(v);
  const lb = multiplyVector(l, fit.beta);
  let f = 0;
  const nu: number[] = [];
  for (let m = 0; m < l.rows; m++) {
    if (!(e.values[m] > 1.5e-8 * e.values[0])) continue;
    const row = new Float64Array(l.cols);
    let est = 0;
    for (let i = 0; i < l.rows; i++) {
      const u = e.vectors.data[i * l.rows + m];
      est += u * lb[i];
      for (let j = 0; j < l.cols; j++) row[j] += u * l.data[i * l.cols + j];
    }
    f += (est * est) / e.values[m];
    nu.push(contrastVariance(fit, row).df);
  }
  const q = nu.length;
  if (q === 0) return null;
  f /= q;
  let denDf: number;
  if (nu.every((x) => Math.abs(x - nu[0]) < 1e-8)) denDf = nu.reduce((a, b) => a + b, 0) / q;
  else if (nu.some((x) => x <= 2)) denDf = 2;
  else {
    const s = nu.reduce((a, x) => a + x / (x - 2), 0);
    denDf = (2 * s) / (s - q);
  }
  return { f, numDf: q, denDf, p: pf(f, q, denDf, false) };
}

/** Type III hypothesis matrices per term, built as lmerTest does (SAS definition). */
function typeThreeContrasts(dataset: Dataset, design: Design, options: DesignOptions): Map<string, Matrix> {
  const full = buildDesign(dataset, { ...options, contrasts: "full", dropAliased: false });
  const p = design.x.cols;
  const r = full.x.cols;
  // Every column of the over-complete design as a combination of the fitted ones.
  const l = matrix(r, p);
  const zap = (v: Matrix) => {
    let big = 0;
    for (const a of v.data) big = Math.max(big, Math.abs(a));
    v.data.forEach((a, i) => {
      if (Math.abs(a) < 1e-10 * big) v.data[i] = 0;
    });
  };
  for (let j = 0; j < r; j++) {
    const y = Float64Array.from({ length: full.n }, (_, i) => full.x.data[i * r + j]);
    l.data.set(leastSquares(design.x, y).coefficients, j * p);
  }
  zap(l);
  const isNumeric = (id: string) => design.terms.some((t) => t.id === id && t.kind === "continuous");
  const numerics = (ids: string[]) => ids.filter(isNumeric).sort().join("|");
  const contains = (outer: string[], inner: string[]) =>
    outer.length > inner.length && inner.every((id) => outer.includes(id)) && numerics(outer) === numerics(inner);
  const byOrder = design.terms.map((_, i) => i).sort((a, b) => design.terms[b].columnIds.length - design.terms[a].columnIds.length);
  for (const i of byOrder) {
    const t = design.terms[i];
    const above = design.terms.filter((u) => contains(u.columnIds, t.columnIds)).flatMap((u) => u.columns);
    if (above.length === 0) continue;
    const base = selectColumns(l, above);
    for (const col of t.columns) {
      const y = Float64Array.from({ length: r }, (_, row) => l.data[row * p + col]);
      const res = leastSquares(base, y).residuals;
      res.forEach((v, row) => (l.data[row * p + col] = Math.abs(v) < 1e-10 ? 0 : v));
    }
  }
  const rowOf = design.columns.map((c) => full.columns.findIndex((f) => f.name === c.name));
  const out = new Map<string, Matrix>();
  for (const t of design.terms) {
    const h = matrix(t.columns.length, p);
    t.columns.forEach((col, a) => rowOf.forEach((row, j) => (h.data[a * p + j] = l.data[row * p + col])));
    out.set(t.id, h);
  }
  return out;
}

// ── Long format ────────────────────────────────────────────────────────────

export interface MixedOptions {
  outcome: string;
  /** Column that says which rows belong to the same patient. */
  subject: string;
  /** Fixed effects; an array of ids is an interaction, e.g. ["group", "time"]. */
  fixed: TermSpec[];
  reference?: Record<string, string | number>;
  ordinal?: DesignOptions["ordinal"];
  method?: MixedMethod;
  level?: number;
}

interface MixedRun {
  result: StatResult;
  fit: RandomInterceptFit;
  design: Design;
}

const MIXED_LABEL = "Linear mixed model (random intercept)";

function runMixed(dataset: Dataset, options: MixedOptions): MixedRun {
  const level = checkLevel(options.level);
  const method = options.method ?? "REML";
  const outcome = getColumn(dataset, options.outcome);
  if (outcome.kind === "nominal" || outcome.kind === "text" || outcome.kind === "id" || outcome.kind === "date")
    throw new Refusal(`"${outcome.label}" is not a number, so it cannot be the outcome of this model.`, dataset.rows.length);
  if (options.fixed.length === 0) throw new Refusal("Choose at least one fixed effect, such as time or group.", dataset.rows.length);
  const subjectColumn = getColumn(dataset, options.subject);
  // Subject identifiers may be text, so blank ones are handled here, not by the numeric check.
  const usable: Dataset = { ...dataset, rows: dataset.rows.filter((r) => !isBlank(r[options.subject])) };
  const designOptions: DesignOptions = {
    terms: options.fixed,
    reference: options.reference,
    ordinal: options.ordinal,
    require: [options.outcome],
  };
  const design = buildDesign(usable, designOptions);
  const { x, n } = design;
  const p = x.cols;
  const y = numericValues(usable, options.outcome, design.rowIndex);
  const ids = new Map<string, number>();
  const group = Int32Array.from(design.rowIndex, (i) => {
    const key = String(usable.rows[i][options.subject]);
    const seen = ids.get(key);
    if (seen !== undefined) return seen;
    ids.set(key, ids.size);
    return ids.size - 1;
  });
  const k = ids.size;
  const missing = missingDetails(usable, design.cases);
  if (k < 5) throw new Refusal(`Only ${k} patients have usable measurements. A mixed model needs at least 5, and preferably many more, to judge how patients differ.`, k, { missing });
  if (k === n) throw new Refusal("Every patient was measured only once, so there are no repeated measurements to model. Use ordinary regression.", k, { missing });
  if (n - p < 2) throw new Refusal(`There are ${n} measurements but ${p} fixed effects to estimate.`, k, { missing });
  const ols = leastSquares(x, y);
  let mean = 0;
  for (const v of y) mean += v / n;
  let tss = 0;
  for (const v of y) tss += (v - mean) ** 2;
  if (!(tss > 0)) throw new Refusal(`"${outcome.label}" is the same in every row, so there is nothing to model.`, k, { missing });
  if (ols.rss <= 1e-20 * tss) throw new Refusal(`The predictors give "${outcome.label}" exactly, with no error at all, so there is nothing to test.`, k, { missing });
  const fit = fitRandomIntercept(x, y, group, k, method);
  if (!(fit.varResidual > (1e-8 * tss) / n)) throw new Refusal("Measurements within a patient do not vary beyond the fixed effects, so the model has no error to test against.", k, { missing });

  const warnings = [...design.warnings];
  if (fit.boundary)
    warnings.push("The estimated variation between patients is zero, so this model gives the same answer as an ordinary regression that treats every measurement as a separate patient.");
  if (k < 10) warnings.push(`Only ${k} patients: the degrees of freedom and p-values are rough.`);
  const icc = fit.varBetween / (fit.varBetween + fit.varResidual);
  const unit = new Float64Array(p);
  const coefficients = design.columns.map((c, j) => {
    unit.fill(0);
    unit[j] = 1;
    const t = testContrast(fit, unit, level);
    return {
      name: c.name,
      label: c.label,
      term: c.term < 0 ? null : design.terms[c.term].id,
      estimate: t.estimate,
      se: t.se,
      df: t.df,
      statistic: t.t,
      p: t.p,
      ci: t.ci,
    };
  });
  const typeThree = typeThreeContrasts(usable, design, designOptions);
  const terms = design.terms.map((t) => {
    const l = typeThree.get(t.id);
    const test = l && t.columns.length > 0 ? testJoint(fit, l) : null;
    return { id: t.id, label: t.label, kind: t.kind, reference: t.reference, f: test?.f ?? null, numDf: test?.numDf ?? t.columns.length, denDf: test?.denDf ?? null, p: test?.p ?? null };
  });
  const interaction = [...terms].reverse().find((t) => t.kind === "interaction") ?? terms[terms.length - 1];
  const aic = fit.minusTwoLogLik + 2 * (p + 2);
  const residuals = y.map((v, i) => v - fit.fitted[i]);
  return {
    fit,
    design,
    result: {
      method: "linear_mixed_model",
      label: MIXED_LABEL,
      n: k,
      statistic: interaction.f === null || interaction.denDf === null ? undefined : { name: "F", value: interaction.f, df: [interaction.numDf, interaction.denDf] },
      p: interaction.p ?? undefined,
      estimates: coefficients
        .filter((c) => c.term !== null)
        .map((c): Estimate => ({ name: "coefficient", label: c.label, value: c.estimate, se: c.se, ci: c.ci, p: c.p })),
      details: {
        outcome: outcome.id,
        patients: k,
        measurements: n,
        coefficients,
        terms,
        testShown: interaction.id,
        varianceBetween: fit.varBetween,
        varianceResidual: fit.varResidual,
        sdBetween: Math.sqrt(fit.varBetween),
        sdResidual: Math.sqrt(fit.varResidual),
        icc,
        minusTwoLogLik: fit.minusTwoLogLik,
        logLik: -fit.minusTwoLogLik / 2,
        aic,
        fitted: fit.fitted,
        residuals,
        missing,
        aliased: design.aliased,
      },
      choices: [
        `estimation: ${method === "REML" ? "restricted maximum likelihood (REML), as SPSS MIXED and R's lmer" : "maximum likelihood (ML)"}`,
        `random effect: one intercept per ${subjectColumn.label.toLowerCase()}, so any two measurements on a patient are equally correlated`,
        "degrees of freedom: Satterthwaite (as lmerTest and SPSS MIXED)",
        "tests of each effect: Type III F tests",
        `confidence intervals: t distribution with Satterthwaite df, ${percent(level)}`,
        `headline test: ${interaction.label}`,
        "patients with some measurements missing are kept, using the measurements they have",
        ...design.choices.map((c) => c.replace("patients left out", "measurements left out")),
      ],
      assumptions: [
        { name: "Missing measurements unrelated to the unseen values", passed: null, detail: "Cannot be tested; ask why visits were missed." },
        { name: "Equal correlation between all pairs of visits", passed: null, detail: `Built into this model (correlation ${icc.toFixed(2)}). With many visits over a long time, visits close together may be more alike than this.` },
      ],
      warnings: warnings.map((w) => w.replace(/patients( \(\d+%\))? were left out/, "measurements$1 were left out")),
      status: "ok",
    },
  };
}

/** One row per measurement. `n` in the result is the number of patients. */
export function mixedModel(dataset: Dataset, options: MixedOptions): StatResult {
  return guard("linear_mixed_model", MIXED_LABEL, () => runMixed(dataset, options).result);
}

// ── Wide format: one row per patient, one column per visit ─────────────────

export interface MixedWideOptions {
  /** Repeated measurements in time order. */
  measures: string[];
  group?: string;
  covariates?: string[];
  reference?: Record<string, string | number>;
  /** Labels for the visits; default: the column headings. */
  timeLabels?: string[];
  /** Give the visit times to fit one straight line per group instead of separate means. */
  timeValues?: number[];
  method?: MixedMethod;
  level?: number;
}

/** Stack repeated-measure columns; the new columns are visit_, value_ and patient_. */
export function widenToLong(dataset: Dataset, measures: string[], options: { timeLabels?: string[]; timeValues?: number[] } = {}): Dataset {
  const first = getColumn(dataset, measures[0]);
  const labels = options.timeLabels ?? measures.map((id) => getColumn(dataset, id).label);
  const rows: Row[] = [];
  dataset.rows.forEach((r, i) => {
    measures.forEach((id, t) => {
      rows.push({ ...r, patient_: i + 1, visit_: options.timeValues ? options.timeValues[t] : t + 1, value_: toNumber(r[id]) });
    });
  });
  const levels: Level[] | undefined = options.timeValues ? undefined : labels.map((label, t) => ({ value: t + 1, label }));
  const extra: Column[] = [
    { id: "patient_", label: "Patient", kind: "id", missing: 0, sourceIndex: -1 },
    { id: "visit_", label: "Time", kind: options.timeValues ? "continuous" : "nominal", levels, missing: 0, sourceIndex: -1 },
    { id: "value_", label: "Measurement", kind: "continuous", unit: first.unit, missing: rows.filter((r) => r.value_ === null).length, sourceIndex: -1 },
  ];
  return { name: dataset.name, rows, columns: [...dataset.columns, ...extra] };
}

export function mixedModelWide(dataset: Dataset, options: MixedWideOptions): StatResult {
  return guard("linear_mixed_model", MIXED_LABEL, () => {
    const level = checkLevel(options.level);
    const { measures, group } = options;
    if (new Set(measures).size < 2) throw new Refusal("A repeated-measures model needs at least two measurement columns.");
    for (const extra of [options.timeLabels, options.timeValues])
      if (extra && extra.length !== measures.length) throw new Refusal("Give one time for each measurement column.");
    if (group) {
      const g = getColumn(dataset, group);
      if (g.kind === "continuous") throw new Refusal(`"${g.label}" is a measurement, not a group. Enter it as a covariate instead.`);
    }
    const long = widenToLong(dataset, measures, options);
    const covariates = options.covariates ?? [];
    const fixed: TermSpec[] = [...(group ? [group] : []), "visit_", ...covariates, ...(group ? [[group, "visit_"]] : [])];
    const run = runMixed(long, { outcome: "value_", subject: "patient_", fixed, reference: options.reference, method: options.method, level });
    const { fit, design, result } = run;

    // Fitted mean per group and visit, covariates at their average over the measurements used.
    const cells: Record<string, unknown>[] = [];
    const changes: Record<string, unknown>[] = [];
    const differences: Record<string, unknown>[] = [];
    const usedGroups: (Level | null)[] = group
      ? columnLevels(getColumn(dataset, group), dataset.rows).filter((l) => design.rowIndex.some((i) => String(long.rows[i][group]) === String(l.value)))
      : [null];
    const p = design.x.cols;
    const average = design.columns.map((_, j) => {
      let s = 0;
      for (let i = 0; i < design.n; i++) s += design.x.data[i * p + j] / design.n;
      return s;
    });
    const complete = design.aliased.length === 0 && !options.timeValues;
    const row = (g: Level | null, t: number): Float64Array =>
      Float64Array.from(design.columns, (c, j) => {
        if (c.term < 0) return 1;
        const ids = design.terms[c.term].columnIds;
        let v = 1;
        ids.forEach((id, a) => {
          const l = c.levels[a];
          if (id === "visit_") v *= l !== null && Number(l.value) === t + 1 ? 1 : 0;
          else if (id === group) v *= l !== null && g !== null && String(l.value) === String(g.value) ? 1 : 0;
          else v *= average[j];
        });
        return v;
      });
    const minus = (a: Float64Array, b: Float64Array) => a.map((v, j) => v - b[j]);
    for (const g of usedGroups) {
      measures.forEach((id, t) => {
        const values = design.rowIndex.flatMap((i) => {
          const r = long.rows[i];
          const visit = options.timeValues ? options.timeValues[t] : t + 1;
          return Number(r.visit_) === visit && (g === null || (group !== undefined && String(r[group]) === String(g.value))) ? [Number(r.value_)] : [];
        });
        const m = values.length > 0 ? values.reduce((s, v) => s + v, 0) / values.length : null;
        const sd = m !== null && values.length > 1 ? Math.sqrt(values.reduce((s, v) => s + (v - m) ** 2, 0) / (values.length - 1)) : null;
        cells.push({
          group: g,
          measure: id,
          time: options.timeValues ? options.timeValues[t] : (options.timeLabels?.[t] ?? getColumn(dataset, id).label),
          n: values.length,
          mean: m,
          sd,
          modelMean: complete ? testContrast(fit, row(g, t), level) : null,
        });
        if (complete && t > 0) changes.push({ group: g, from: measures[0], to: id, ...testContrast(fit, minus(row(g, t), row(g, 0)), level) });
      });
    }
    if (complete && usedGroups.length > 1)
      measures.forEach((id, t) => {
        for (let a = 0; a < usedGroups.length; a++)
          for (let b = a + 1; b < usedGroups.length; b++)
            differences.push({ measure: id, group: usedGroups[b], versus: usedGroups[a], ...testContrast(fit, minus(row(usedGroups[b], t), row(usedGroups[a], t)), level) });
      });
    return {
      ...result,
      details: { ...result.details, cells, changesFromFirst: changes, groupDifferences: differences },
      choices: [
        ...result.choices,
        options.timeValues ? "time: one straight line per group" : "time: a separate mean at each visit, first visit as baseline",
        ...(complete && covariates.length > 0 ? ["model means: covariates held at their average"] : []),
        ...(complete ? ["changes from the first visit and group differences: unadjusted for multiple comparisons"] : []),
      ],
    };
  });
}
