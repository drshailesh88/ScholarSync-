/**
 * Network Meta-Analysis Engine — Graph-Theoretical Approach (pure TypeScript)
 *
 * Every trial contributes a weighted graph over its own arms. For two arms the
 * weight is 1/variance. For three or more arms the pairs share patients, so the
 * weights come from inverting the trial's covariance matrix (Ruecker & Schwarzer
 * 2014); this equals generalized least squares with the within-trial covariances.
 *
 *  1. L = sum of the trials' graph Laplacians, L+ its pseudoinverse
 *  2. Node potentials theta = L+ * sum(L_trial * y_trial)
 *  3. Effect of i vs j = theta_i - theta_j
 *  4. Variance of i vs j = L+_ii + L+_jj - 2*L+_ij
 *
 * Also implements:
 *  - One common tau-squared (generalized DerSimonian-Laird, Jackson et al. 2012)
 *  - Cochran's Q split into heterogeneity and inconsistency (Krahn et al. 2013)
 *  - Direct against indirect evidence by back-calculation (Koenig et al. 2013)
 *  - P-scores for treatment ranking (Ruecker & Schwarzer 2015)
 *  - Network geometry extraction for visualization
 *
 * Results agree with the R package netmeta; see
 * __tests__/network-meta-analysis-netmeta.test.ts.
 *
 * References:
 *  - Ruecker G. (2012). Network meta-analysis, electrical networks and graph theory.
 *    Research Synthesis Methods, 3(4), 312-324.
 *  - Ruecker G, Schwarzer G. (2014). Reduce dimension or reduce weights? Comparing
 *    two approaches to multi-arm studies in network meta-analysis. Statistics in
 *    Medicine, 33(25), 4353-4369.
 *  - Ruecker G, Schwarzer G. (2015). Ranking treatments in frequentist network
 *    meta-analysis works without resampling methods. BMC Medical Research Methodology.
 *  - Jackson D, White IR, Riley RD. (2012). Quantifying the impact of between-study
 *    heterogeneity in multivariate meta-analyses. Statistics in Medicine, 31, 3805-3820.
 *  - Krahn U, Binder H, Koenig J. (2013). A graphical tool for locating inconsistency
 *    in network meta-analyses. BMC Medical Research Methodology, 13, 35.
 *  - Koenig J, Krahn U, Binder H. (2013). Visualizing the flow of evidence in network
 *    meta-analysis and characterizing mixed treatment comparisons. Statistics in
 *    Medicine, 32(30), 5414-5429.
 */

import { chiSquaredPValue, normalCDF, Z_975, zToPValue } from "./distributions";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * A single pairwise comparison from a study, on the log scale.
 *
 * A trial with three or more arms is entered as all of its pairs under one
 * `studyId` (3 rows for 3 arms, 6 for 4). Its rows share patients, and the
 * shared `studyId` is what tells the engine so.
 */
export interface NMAStudy {
  studyId: string;
  treatment1: string;
  treatment2: string;
  /** Effect estimate (log-scale for OR/RR, raw for MD/SMD). treatment1 vs treatment2. */
  effect: number;
  /** Standard error of the effect estimate. */
  se: number;
  /** Sample size in treatment1 arm (optional). */
  n1?: number;
  /** Sample size in treatment2 arm (optional). */
  n2?: number;
}

/** A chi-squared test. With no degrees of freedom, `pValue` is 1. */
export interface QTest {
  Q: number;
  df: number;
  pValue: number;
}

/** Full result of a network meta-analysis. */
export interface NMAResult {
  /** Ordered list of treatment labels. */
  treatments: string[];
  /** k x k matrix of relative effects (row i vs column j). leagueTable[i][j] = theta_ij. */
  leagueTable: number[][];
  /** k x k matrix of 95% confidence intervals for relative effects. */
  leagueTableCI: { lower: number; upper: number }[][];
  /** P-scores for treatment ranking (higher = better). Sorted descending by score. */
  pScores: { treatment: string; score: number }[];
  /** Direct against indirect evidence, for comparisons that have both. */
  inconsistency: {
    comparison: string;
    direct: number;
    indirect: number;
    diff: number;
    pValue: number;
  }[];
  /** Network geometry for visualization (nodes sized by study count, edges by weight). */
  networkGeometry: {
    nodes: { id: string; size: number }[];
    edges: { source: string; target: string; weight: number }[];
  };
  /** Heterogeneity variance (tau-squared), 0 for fixed-effects model. */
  tau2: number;
  /** Model type used. */
  model: "fixed" | "random";
  /**
   * Cochran's Q from the fixed-effect model, split into heterogeneity (between
   * trials of the same design) and inconsistency (between designs). Missing on
   * results saved before trials with three or more arms were handled.
   */
  q?: { total: QTest; heterogeneity: QTest; inconsistency: QTest };
}

/** The studies cannot be analysed as entered. The message is meant for the user. */
export class NMAInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NMAInputError";
  }
}

// ---------------------------------------------------------------------------
// Matrix algebra helpers (pure TypeScript, no dependencies)
// ---------------------------------------------------------------------------

type Matrix = number[][];

function zeros(rows: number, cols: number): Matrix {
  return Array.from({ length: rows }, () => new Array(cols).fill(0));
}

function matVecMul(A: Matrix, v: number[]): number[] {
  return A.map((row) => row.reduce((sum, a, j) => sum + a * v[j], 0));
}

/** v' A v */
function quadraticForm(A: Matrix, v: number[]): number {
  return matVecMul(A, v).reduce((sum, x, i) => sum + x * v[i], 0);
}

/**
 * Inverse of a symmetric positive definite matrix by Cholesky decomposition, or
 * null if a pivot is not above `tolerance` times the largest diagonal entry.
 */
function invertPositiveDefinite(A: Matrix, tolerance: number): Matrix | null {
  const n = A.length;
  const smallestPivot = tolerance * Math.max(...A.map((row, i) => row[i]));
  const C = zeros(n, n);
  for (let j = 0; j < n; j++) {
    for (let i = j; i < n; i++) {
      let sum = A[i][j];
      for (let k = 0; k < j; k++) sum -= C[i][k] * C[j][k];
      if (i > j) {
        C[i][j] = sum / C[j][j];
      } else if (sum > smallestPivot) {
        C[j][j] = Math.sqrt(sum);
      } else {
        return null;
      }
    }
  }

  const inverse = zeros(n, n);
  for (let col = 0; col < n; col++) {
    const x = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      let sum = i === col ? 1 : 0;
      for (let k = 0; k < i; k++) sum -= C[i][k] * x[k];
      x[i] = sum / C[i][i];
    }
    for (let i = n - 1; i >= 0; i--) {
      let sum = x[i];
      for (let k = i + 1; k < n; k++) sum -= C[k][i] * x[k];
      x[i] = sum / C[i][i];
    }
    for (let i = 0; i < n; i++) inverse[i][col] = x[i];
  }
  return inverse;
}

/**
 * Moore-Penrose pseudoinverse of a symmetric matrix whose rows sum to zero and
 * that has no other null direction, such as the Laplacian of a connected graph.
 * Returns null if the matrix is not of that kind.
 *
 * Adding c*J (J all ones) fills in the missing direction without touching the
 * others, so the sum can be inverted and the addition taken out again.
 */
function pseudoinverse(A: Matrix, tolerance: number = 0): Matrix | null {
  const n = A.length;
  const c = A.reduce((sum, row, i) => sum + row[i], 0) / (n * n);
  const inverse = invertPositiveDefinite(
    A.map((row) => row.map((a) => a + c)),
    tolerance
  );
  return inverse && inverse.map((row) => row.map((x) => x - 1 / (c * n * n)));
}

// ---------------------------------------------------------------------------
// Trials
// ---------------------------------------------------------------------------

/** One trial, on the level of its arms. */
interface Trial {
  /** Indices into the list of treatments, ascending. */
  arms: number[];
  /** Arm values centred on zero; their differences are the reported effects. */
  values: number[];
  /** Variances of the differences between arms, with tau-squared included. */
  pairVariances: Matrix;
  /** Laplacian of the trial's weights: the inverse covariance of `values`. */
  laplacian: Matrix;
}

/** Within-trial disagreement tolerated as rounding, in units of the smallest SE. */
const EFFECT_TOLERANCE = 0.25;

/**
 * Turns pairwise rows into trials.
 *
 * Rows sharing a `studyId` are one trial. Repeated rows of a trial with only two
 * arms are independent strata of it (e.g. reported by sex), so each stands alone.
 */
function buildTrials(studies: NMAStudy[], treatments: string[], tau2: number): Trial[] {
  const indexOf = new Map(treatments.map((t, i) => [t, i]));
  const rowsByStudy = new Map<string, NMAStudy[]>();
  for (const s of studies) {
    if (s.treatment1 === s.treatment2) {
      throw new NMAInputError(`Study "${s.studyId}" compares a treatment to itself.`);
    }
    if (!Number.isFinite(s.effect) || !Number.isFinite(s.se) || s.se <= 0) {
      throw new NMAInputError(
        `Study "${s.studyId}" needs a finite effect and a standard error above 0.`
      );
    }
    const rows = rowsByStudy.get(s.studyId);
    if (rows) rows.push(s);
    else rowsByStudy.set(s.studyId, [s]);
  }

  return [...rowsByStudy].flatMap(([studyId, rows]) => {
    const names = new Set(rows.flatMap((r) => [r.treatment1, r.treatment2]));
    const arms = [...names].map((t) => indexOf.get(t)!).sort((a, b) => a - b);
    const groups = arms.length === 2 ? rows.map((r) => [r]) : [rows];
    return groups.map((group) => buildTrial(studyId, arms, group, treatments, tau2));
  });
}

function buildTrial(
  studyId: string,
  arms: number[],
  rows: NMAStudy[],
  treatments: string[],
  tau2: number
): Trial {
  const m = arms.length;
  const armOf = new Map(arms.map((t, i) => [treatments[t], i]));
  const pairName = (i: number, j: number) => `${treatments[arms[i]]} vs ${treatments[arms[j]]}`;

  const effects = zeros(m, m);
  const variances = zeros(m, m); // 0 marks a pair not seen yet
  for (const row of rows) {
    const i = armOf.get(row.treatment1)!;
    const j = armOf.get(row.treatment2)!;
    if (variances[i][j] > 0) {
      throw new NMAInputError(
        `Study "${studyId}" has ${m} arms but lists ${pairName(Math.min(i, j), Math.max(i, j))} more than once.`
      );
    }
    effects[i][j] = row.effect;
    effects[j][i] = -row.effect;
    variances[i][j] = variances[j][i] = row.se * row.se;
  }

  const missing: string[] = [];
  for (let i = 0; i < m; i++) {
    for (let j = i + 1; j < m; j++) {
      if (variances[i][j] === 0) missing.push(pairName(i, j));
    }
  }
  if (missing.length > 0) {
    throw new NMAInputError(
      `Study "${studyId}" has ${m} arms, so all ${(m * (m - 1)) / 2} comparisons between them ` +
        `are needed. Missing: ${missing.join(", ")}. If these rows come from ` +
        `different trials, give each trial its own study ID.`
    );
  }

  const values = effects.map((row) => row.reduce((a, b) => a + b, 0) / m);
  const smallestSE = Math.min(...rows.map((r) => r.se));
  for (let i = 0; i < m; i++) {
    for (let j = i + 1; j < m; j++) {
      if (Math.abs(effects[i][j] - (values[i] - values[j])) > EFFECT_TOLERANCE * smallestSE) {
        throw new NMAInputError(
          `The effects of study "${studyId}" do not add up: in one trial, A vs B plus ` +
            `B vs C must equal A vs C. Check the values and their direction.`
        );
      }
    }
  }

  const laplacian = trialLaplacian(variances, 0);
  if (!laplacian) {
    throw new NMAInputError(
      `The standard errors of study "${studyId}" cannot all be right: no trial with ` +
        `${m} arms could give this combination.`
    );
  }
  return {
    arms,
    values,
    pairVariances: variances.map((row, i) => row.map((v, j) => (i === j ? 0 : v + tau2))),
    laplacian: tau2 > 0 ? trialLaplacian(variances, tau2)! : laplacian,
  };
}

/**
 * Inverse covariance of a trial's centred arm values, from the variances of all
 * its pairwise differences. Null if no covariance matrix has those variances.
 */
function trialLaplacian(pairVariances: Matrix, tau2: number): Matrix | null {
  const m = pairVariances.length;
  const V = pairVariances.map((row, i) => row.map((v, j) => (i === j ? 0 : v + tau2)));
  const rowMeans = V.map((row) => row.reduce((a, b) => a + b, 0) / m);
  const mean = rowMeans.reduce((a, b) => a + b, 0) / m;
  const covariance = V.map((row, i) =>
    row.map((v, j) => -0.5 * (v - rowMeans[i] - rowMeans[j] + mean))
  );
  return pseudoinverse(covariance, 1e-9);
}

// ---------------------------------------------------------------------------
// Network graph construction
// ---------------------------------------------------------------------------

/** All trials' evidence on one pair of treatments. */
interface AggregatedEdge {
  treatment1: string;
  treatment2: string;
  /** Index of treatment1 in the treatments array (canonical: lo < hi). */
  loIdx: number;
  /** Index of treatment2 in the treatments array (canonical: lo < hi). */
  hiIdx: number;
  /** Sum of the trials' weights; in multi-arm trials these allow for shared patients. */
  weight: number;
  /** Weighted mean effect (lo vs hi). */
  pooledEffect: number;
  studyCount: number;
}

function listTreatments(studies: NMAStudy[]): string[] {
  return Array.from(new Set(studies.flatMap((s) => [s.treatment1, s.treatment2]))).sort();
}

/**
 * Builds the adjacency matrix, graph Laplacian, and aggregated edge data
 * from a set of NMA studies.
 *
 * @param studies - Array of pairwise study comparisons
 * @param tau2 - Between-study heterogeneity variance (0 for fixed-effects)
 * @returns treatments, adjacency matrix, Laplacian, aggregated edges
 * @throws NMAInputError if the network is disconnected or a trial is unusable
 */
export function buildNetworkGraph(
  studies: NMAStudy[],
  tau2: number = 0
): {
  treatments: string[];
  adjacency: Matrix;
  laplacian: Matrix;
  edges: AggregatedEdge[];
} {
  const treatments = listTreatments(studies);
  const trials = buildTrials(studies, treatments, tau2);
  validateConnectivity(trials, treatments.length);

  const laplacian = sumLaplacians(trials, treatments.length);
  const adjacency = laplacian.map((row, i) => row.map((x, j) => (i === j ? 0 : -x)));

  const totals = new Map<string, { weight: number; weightedEffect: number; count: number }>();
  for (const { arms, values, laplacian: L } of trials) {
    for (let i = 0; i < arms.length; i++) {
      for (let j = i + 1; j < arms.length; j++) {
        const key = `${arms[i]}:${arms[j]}`;
        const total = totals.get(key) ?? { weight: 0, weightedEffect: 0, count: 0 };
        total.weight -= L[i][j];
        total.weightedEffect -= L[i][j] * (values[i] - values[j]);
        total.count += 1;
        totals.set(key, total);
      }
    }
  }

  const edges = [...totals].map(([key, { weight, weightedEffect, count }]) => {
    const [loIdx, hiIdx] = key.split(":").map(Number);
    return {
      treatment1: treatments[loIdx],
      treatment2: treatments[hiIdx],
      loIdx,
      hiIdx,
      weight,
      pooledEffect: weightedEffect / weight,
      studyCount: count,
    };
  });

  return { treatments, adjacency, laplacian, edges };
}

/**
 * Checks that every treatment can be reached from every other one.
 *
 * @throws NMAInputError if the network is disconnected
 */
function validateConnectivity(trials: Trial[], k: number): void {
  const component = Array.from({ length: k }, (_, i) => i);
  for (const { arms } of trials) {
    const merged = new Set(arms.map((a) => component[a]));
    const target = component[arms[0]];
    component.forEach((c, i) => {
      if (merged.has(c)) component[i] = target;
    });
  }

  const count = new Set(component).size;
  if (count > 1) {
    throw new NMAInputError(
      `Disconnected network detected: the treatment network has ${count} ` +
        `connected components. All treatments must be connected (directly or ` +
        `indirectly) for network meta-analysis.`
    );
  }
}

// ---------------------------------------------------------------------------
// Core NMA computation
// ---------------------------------------------------------------------------

function sumLaplacians(trials: Trial[], k: number): Matrix {
  const L = zeros(k, k);
  for (const { arms, laplacian } of trials) {
    arms.forEach((a, i) => arms.forEach((b, j) => (L[a][b] += laplacian[i][j])));
  }
  return L;
}

/**
 * Fits the network: node potentials theta = L+ * sum(L_trial * y_trial), so that
 * the effect of treatment i vs j is theta_i - theta_j (Ruecker 2012).
 */
function fitNetwork(trials: Trial[], k: number): { Lplus: Matrix; potentials: number[] } {
  const Lplus = pseudoinverse(sumLaplacians(trials, k));
  if (!Lplus) {
    throw new NMAInputError(
      "The network could not be solved: the standard errors differ too much in size."
    );
  }
  const flow = new Array(k).fill(0);
  for (const { arms, values, laplacian } of trials) {
    matVecMul(laplacian, values).forEach((x, i) => (flow[arms[i]] += x));
  }
  return { Lplus, potentials: matVecMul(Lplus, flow) };
}

/** Weighted squared distance between the trials and a set of node potentials. */
function cochranQ(trials: Trial[], potentials: number[]): number {
  return trials.reduce(
    (sum, { arms, values, laplacian }) =>
      sum + quadraticForm(laplacian, values.map((v, i) => v - potentials[arms[i]])),
    0
  );
}

/**
 * Computes the league table of all pairwise relative effects and their
 * standard errors from the Laplacian pseudoinverse and node potentials.
 *
 * Effects:
 *   leagueTable[i][j] = theta_i - theta_j  (treatment i vs treatment j)
 *
 * Standard errors (from Ruecker 2012):
 *   var(theta_ij) = L+_ii + L+_jj - 2*L+_ij
 *   SE(theta_ij) = sqrt(var(theta_ij))
 *
 * @param treatments - Ordered treatment labels
 * @param Lplus - Moore-Penrose pseudoinverse of the Laplacian
 * @param potentials - Node potentials (one value per treatment)
 * @returns leagueTable (effects) and leagueTableSE (standard errors)
 */
export function computeLeagueTable(
  treatments: string[],
  Lplus: Matrix,
  potentials?: number[]
): { leagueTable: Matrix; leagueTableSE: Matrix } {
  const k = treatments.length;
  const effects = zeros(k, k);
  const ses = zeros(k, k);

  for (let i = 0; i < k; i++) {
    for (let j = 0; j < k; j++) {
      if (i === j) {
        effects[i][j] = 0;
        ses[i][j] = 0;
      } else {
        // Effect estimate: difference of node potentials
        if (potentials) {
          effects[i][j] = potentials[i] - potentials[j];
        } else {
          // If no potentials given, effects are 0 (variance-only mode)
          effects[i][j] = 0;
        }
        // Variance from Ruecker (2012) equation 8
        const variance = Lplus[i][i] + Lplus[j][j] - 2 * Lplus[i][j];
        ses[i][j] = Math.sqrt(Math.max(0, variance));
      }
    }
  }

  return { leagueTable: effects, leagueTableSE: ses };
}

/**
 * Computes P-scores for treatment ranking (Ruecker & Schwarzer 2015).
 *
 * P-scores are defined as the mean of the one-sided p-values across all
 * pairwise comparisons. A P-score of 1 means the treatment is certainly
 * the best; 0 means certainly the worst.
 *
 * For treatment i:
 *   P_i = (1 / (k-1)) * sum_{j != i} Phi(theta_ij / se_ij)
 *
 * where Phi is the standard normal CDF.
 *
 * @param treatments - Ordered treatment labels
 * @param leagueTable - k x k matrix of relative effects
 * @param leagueTableSE - k x k matrix of standard errors
 * @returns Array of { treatment, score } sorted descending by score
 */
export function computePScores(
  treatments: string[],
  leagueTable: Matrix,
  leagueTableSE: Matrix
): { treatment: string; score: number }[] {
  const k = treatments.length;
  const scores: { treatment: string; score: number }[] = [];

  for (let i = 0; i < k; i++) {
    let sum = 0;
    let count = 0;
    for (let j = 0; j < k; j++) {
      if (i === j) continue;
      const se = leagueTableSE[i][j];
      if (se > 0) {
        // P(treatment i better than j) = Phi(theta_ij / se_ij)
        // Assumes higher effect is better
        sum += normalCDF(leagueTable[i][j] / se);
      } else {
        sum += 0.5;
      }
      count++;
    }
    scores.push({
      treatment: treatments[i],
      score: count > 0 ? sum / count : 0.5,
    });
  }

  return scores.sort((a, b) => b.score - a.score);
}

/**
 * Fits the fixed-effect model and derives from it Cochran's Q, its split into
 * heterogeneity and inconsistency, and the common tau-squared.
 *
 * Heterogeneity is measured within each design (set of treatments compared),
 * where trials can only differ from one another. What is left of Q is
 * disagreement between designs, i.e. inconsistency.
 */
function assessHeterogeneity(
  trials: Trial[],
  k: number
): { q: NonNullable<NMAResult["q"]>; tau2: number } {
  const { Lplus, potentials } = fitNetwork(trials, k);
  const Q = cochranQ(trials, potentials);
  const df = trials.reduce((sum, t) => sum + t.arms.length - 1, 0) - (k - 1);

  const designs = new Map<string, Trial[]>();
  for (const trial of trials) {
    const key = trial.arms.join(":");
    designs.set(key, [...(designs.get(key) ?? []), trial]);
  }
  let Qwithin = 0;
  let dfWithin = 0;
  for (const design of designs.values()) {
    if (design.length === 1) continue;
    const m = design[0].arms.length;
    const local = design.map((t) => ({ ...t, arms: t.arms.map((_, i) => i) }));
    Qwithin += cochranQ(local, fitNetwork(local, m).potentials);
    dfWithin += (design.length - 1) * (m - 1);
  }

  // Generalized DerSimonian-Laird: E(Q) = df + tau2 * C, where
  // C = 1/2 * [sum tr(L_trial) - tr(L+ * sum L_trial^2)]
  let C = 0;
  for (const { arms, laplacian } of trials) {
    for (let i = 0; i < arms.length; i++) {
      C += laplacian[i][i] / 2;
      for (let j = 0; j < arms.length; j++) {
        const squared = laplacian[i].reduce((sum, x, h) => sum + x * laplacian[h][j], 0);
        C -= (squared * Lplus[arms[i]][arms[j]]) / 2;
      }
    }
  }

  const test = (value: number, freedom: number): QTest => {
    const stat = freedom > 0 ? Math.max(0, value) : 0;
    return { Q: stat, df: freedom, pValue: chiSquaredPValue(stat, freedom) };
  };
  return {
    q: {
      total: test(Q, df),
      heterogeneity: test(Qwithin, dfWithin),
      inconsistency: test(Q - Qwithin, df - dfWithin),
    },
    tau2: df > 0 ? Math.max(0, (Q - df) / C) : 0,
  };
}

/**
 * Indirect evidence with less than this share of the weight is not reported, as in
 * netsplit() (its tol.direct). So little of it is an artefact of rounding: trials
 * of the same arms would seem to contradict themselves.
 */
const SMALLEST_INDIRECT_SHARE = 0.0005;

/**
 * Compares direct with indirect evidence for every comparison that has both.
 *
 * Direct evidence is the pooled result of the trials that compare the pair. The
 * network estimate is a weighted mean of direct and indirect evidence, where the
 * weight of the direct part is var(network) / var(direct), so the indirect part
 * follows by back-calculation (Koenig et al. 2013). Unlike leaving the pair's
 * rows out and refitting, this stays right when the pair comes from trials with
 * more than two arms. It is the default method of netsplit() in netmeta.
 *
 * @param studies - Array of NMA studies
 * @param nmaResult - Full NMA result (used for the order of treatments)
 * @param tau2 - Heterogeneity variance
 * @returns Array of inconsistency test results for each testable comparison
 */
export function testInconsistency(
  studies: NMAStudy[],
  nmaResult: NMAResult,
  tau2: number = 0
): NMAResult["inconsistency"] {
  const { treatments } = nmaResult;
  const k = treatments.length;
  const trials = buildTrials(studies, treatments, tau2);
  const { Lplus, potentials } = fitNetwork(trials, k);

  const pairs = new Map<string, { weight: number; weightedEffect: number }>();
  for (const { arms, values, pairVariances } of trials) {
    for (let i = 0; i < arms.length; i++) {
      for (let j = i + 1; j < arms.length; j++) {
        const key = `${arms[i]}:${arms[j]}`;
        const pair = pairs.get(key) ?? { weight: 0, weightedEffect: 0 };
        const w = 1 / pairVariances[i][j];
        pair.weight += w;
        // From the values the network uses, so that the rounding of the effects
        // of a multi-arm trial does not count as disagreement
        pair.weightedEffect += w * (values[i] - values[j]);
        pairs.set(key, pair);
      }
    }
  }

  const results: NMAResult["inconsistency"] = [];
  for (const [key, { weight, weightedEffect }] of pairs) {
    const [i, j] = key.split(":").map(Number);
    const direct = weightedEffect / weight;
    const network = potentials[i] - potentials[j];
    const networkVariance = Lplus[i][i] + Lplus[j][j] - 2 * Lplus[i][j];

    const indirectShare = 1 - networkVariance * weight;
    if (indirectShare < SMALLEST_INDIRECT_SHARE) continue; // direct evidence only

    const indirect = (network - (1 - indirectShare) * direct) / indirectShare;
    const diff = direct - indirect;
    const diffVariance = 1 / weight + networkVariance / indirectShare;
    results.push({
      comparison: `${treatments[i]} vs ${treatments[j]}`,
      direct,
      indirect,
      diff,
      pValue: zToPValue(diff / Math.sqrt(diffVariance)),
    });
  }

  return results;
}

/**
 * Extracts network geometry for visualization.
 *
 * Nodes are sized by the number of studies involving that treatment.
 * Edges are weighted by the number of studies for that comparison.
 */
function extractNetworkGeometry(
  trials: Trial[],
  edges: AggregatedEdge[],
  treatments: string[]
): NMAResult["networkGeometry"] {
  return {
    nodes: treatments.map((id, i) => ({
      id,
      size: trials.filter((t) => t.arms.includes(i)).length,
    })),
    edges: edges.map((e) => ({
      source: e.treatment1,
      target: e.treatment2,
      weight: e.studyCount,
    })),
  };
}

// ---------------------------------------------------------------------------
// Main NMA entry point
// ---------------------------------------------------------------------------

export interface NMAOptions {
  /** Rank lower effects as better, e.g. for deaths. Default: higher is better. */
  lowerIsBetter?: boolean;
}

/**
 * Runs a full network meta-analysis using the graph-theoretical approach.
 *
 * @param studies - Array of pairwise study comparisons. A trial with three or
 *   more arms must list all of its pairs under one studyId.
 * @param model - "fixed" for inverse-variance weighting, "random" for one common
 *   between-study variance (DerSimonian-Laird)
 * @returns Complete NMA result
 * @throws NMAInputError if the studies cannot be analysed as entered
 */
export function computeNMA(
  studies: NMAStudy[],
  model: "fixed" | "random" = "fixed",
  options: NMAOptions = {}
): NMAResult {
  if (studies.length === 0) {
    throw new NMAInputError("No studies provided for network meta-analysis.");
  }

  const { treatments, edges } = buildNetworkGraph(studies);
  const k = treatments.length;
  const fixedTrials = buildTrials(studies, treatments, 0);

  const { q, tau2: estimatedTau2 } = assessHeterogeneity(fixedTrials, k);
  const tau2 = model === "random" ? estimatedTau2 : 0;
  const trials = tau2 > 0 ? buildTrials(studies, treatments, tau2) : fixedTrials;

  const { Lplus, potentials } = fitNetwork(trials, k);
  const { leagueTable, leagueTableSE } = computeLeagueTable(treatments, Lplus, potentials);

  const leagueTableCI = leagueTable.map((row, i) =>
    row.map((effect, j) => ({
      lower: effect - Z_975 * leagueTableSE[i][j],
      upper: effect + Z_975 * leagueTableSE[i][j],
    }))
  );

  const rankedEffects = options.lowerIsBetter
    ? leagueTable.map((row) => row.map((effect) => -effect))
    : leagueTable;

  const result: NMAResult = {
    treatments,
    leagueTable,
    leagueTableCI,
    pScores: computePScores(treatments, rankedEffects, leagueTableSE),
    inconsistency: [],
    networkGeometry: extractNetworkGeometry(fixedTrials, edges, treatments),
    tau2,
    model,
    q,
  };
  return { ...result, inconsistency: testInconsistency(studies, result, tau2) };
}
