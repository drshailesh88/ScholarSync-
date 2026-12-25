/**
 * Pairwise meta-analysis against R's metafor, on published datasets.
 *
 * Reference values: fixtures/metafor-reference.json, written by
 * fixtures/metafor-reference.R (versions are recorded in the JSON).
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  beggTest,
  computeEffectSize,
  computeFixedEffectsMeta,
  computeREML,
  computeRandomEffectsMeta,
  eggerTest,
  runMetaRegression,
  runSubgroupAnalysis,
  tQuantile,
  trimAndFill,
  type StudyEffect,
} from "../meta-analysis";
import { chiSquaredPValue } from "../distributions";

const reference = JSON.parse(
  readFileSync(path.join(__dirname, "fixtures/metafor-reference.json"), "utf8")
);

function toStudies(yi: number[], vi: number[]): StudyEffect[] {
  return yi.map((effect, i) => {
    const se = Math.sqrt(vi[i]);
    return {
      studyId: String(i),
      studyLabel: String(i),
      effect,
      se,
      ciLower: effect - 1.96 * se,
      ciUpper: effect + 1.96 * se,
    };
  });
}

/** Agreement to 4 decimals, or to 4 significant figures beyond 1. */
function expectSame(actual: number, expected: number) {
  expect(Math.abs(actual - expected)).toBeLessThan(5e-5 * Math.max(1, Math.abs(expected)));
}

describe.each(Object.keys(reference.fits))("%s matches metafor", (name) => {
  const ref = reference.fits[name];
  const studies = toStudies(ref.yi, ref.vi);

  it("fixed effect and Q", () => {
    const { pooled, heterogeneity } = computeFixedEffectsMeta(studies);
    expectSame(pooled.effect, ref.fixed.est);
    expectSame(pooled.se, ref.fixed.se);
    expectSame(pooled.pValue, ref.fixed.p);
    expectSame(heterogeneity.Q, ref.fixed.Q);
    expectSame(heterogeneity.pValue, ref.fixed.Qp);
    expectSame(heterogeneity.I2, ref.fixed.I2);
  });

  it.each(["DL", "REML"] as const)("%s, Knapp-Hartung and prediction interval", (method) => {
    const expected = ref[method];
    const wald = computeRandomEffectsMeta(studies, method, { predictionInterval: true });
    // tau2 can be tiny (risk differences), so compare it relatively
    expect(Math.abs(wald.heterogeneity.tau2 - expected.tau2)).toBeLessThan(
      1e-6 * expected.tau2 + 1e-9
    );
    expectSame(wald.pooled.effect, expected.est);
    expectSame(wald.pooled.ciLower, expected.lo);
    expectSame(wald.pooled.ciUpper, expected.hi);
    expectSame(wald.pooled.pValue, expected.p);
    expectSame(wald.predictionInterval!.lower, expected.piLo);
    expectSame(wald.predictionInterval!.upper, expected.piHi);

    const hksj = computeRandomEffectsMeta(studies, method, { ci: "hksj" }).pooled;
    expectSame(hksj.ciLower, expected.hksjLo);
    expectSame(hksj.ciUpper, expected.hksjHi);
    expectSame(hksj.pValue, expected.hksjP);
  });

  it("Egger, Begg, and trim-and-fill", () => {
    const egger = eggerTest(studies)!;
    expectSame(egger.intercept, ref.egger.b);
    expectSame(egger.se, ref.egger.se);
    expectSame(egger.pValue, ref.egger.p);
    expectSame(beggTest(studies)!.tau, ref.beggTau);
    for (const model of ["fixed", "random"] as const) {
      const filled = trimAndFill(studies, model);
      expect(filled.imputedCount).toBe(ref.trimfill[model].k0);
      expectSame(filled.adjustedPooled.effect, ref.trimfill[model].est);
      expectSame(filled.adjustedPooled.se, ref.trimfill[model].se);
    }
  });
});

describe("cases where a simpler method goes wrong", () => {
  it("random-effects trim-and-fill picks the side with random-effects weights", () => {
    // One very precise study: Egger's fixed-effect weights point to the other side.
    // metafor: trimfill(rma(yi = c(12, 15, -9, 20), vi = c(.01, .02, .5, 3), method = "DL"))
    const studies = toStudies([12, 15, -9, 20], [0.01, 0.02, 0.5, 3]);
    const filled = trimAndFill(studies, "random");
    expect(filled.imputedCount).toBe(1);
    expectSame(filled.adjustedPooled.effect, 6.124212176595);
  });

  it("REML does not swing back and forth between two values of tau²", () => {
    // metafor: rma(yi, vi, method = "REML", control = list(threshold = 1e-13, maxiter = 20000))
    const studies = toStudies(
      [398.0466, 273.5572, 235.4293, 347.861, 343.2085, 304.4517, 321.8556, 409.3019, 371.9212, 252.7483],
      [12256.0663, 91.667, 24029.6551, 6073.7797, 1144.1236, 1783.1167, 4204.0834, 53177.1866, 18987.9455, 4621.9017]
    );
    const { tau2, converged } = computeREML(studies);
    expect(converged).toBe(true);
    expect(tau2).toBeCloseTo(613.731164, 3);
  });
});

describe("trials without events", () => {
  it("log risk ratios stay finite and match metafor", () => {
    for (const { a, n1, c, n2, yi, vi } of reference.zeroCells) {
      const result = computeEffectSize("RR", { a, b: n1 - a, c, d: n2 - c })!;
      expectSame(result.effect, yi);
      expectSame(result.se ** 2, vi);
    }
  });

  it("a risk difference with no events in either arm gets a standard error above 0", () => {
    // metafor: escalc("RD", ai=0, n1i=50, ci=0, n2i=60)
    const result = computeEffectSize("RD", { a: 0, b: 50, c: 0, d: 60 })!;
    expect(result.effect).toBeCloseTo(0.0016072002571, 10);
    expect(result.se ** 2).toBeCloseTo(0.0003236201783, 10);
  });
});

describe("moderators (BCG trials)", () => {
  const { latitude, allocation, regression, subgroups } = reference.bcgModerators;
  const studies = toStudies(reference.fits.bcg_RR.yi, reference.fits.bcg_RR.vi);

  it.each(["fixed", "random"] as const)("%s meta-regression", (model) => {
    const result = runMetaRegression(
      studies, [{ name: "latitude", values: latitude }], "RR", model
    );
    const expected = regression[model];
    expectSame(result.tau2Residual, expected.tau2);
    expectSame(result.intercept.estimate, expected.beta[0]);
    expectSame(result.coefficients[0].estimate, expected.beta[1]);
    expectSame(result.coefficients[0].se, expected.se[1]);
    expectSame(result.QResidual, expected.QE);
    expectSame(result.QResidualP, expected.QEp);
    expectSame(result.QModerator, expected.QM);
  });

  it.each(["fixed", "random"] as const)("%s test for subgroup differences", (model) => {
    const groups = [...new Set<string>(allocation)].map((name) => ({
      name,
      studyIndices: studies.map((_, i) => i).filter((i) => allocation[i] === name),
    }));
    const { testForDifferences } = runSubgroupAnalysis(studies, groups, "RR", model);
    expectSame(testForDifferences.Q, subgroups[model].Q);
    expectSame(testForDifferences.p, subgroups[model].p);
  });
});

describe("distributions", () => {
  it("chi-squared p-values match pchisq", () => {
    for (const { x, df, p } of reference.chiSquared) {
      expect(chiSquaredPValue(x, df)).toBeCloseTo(p, 10);
    }
  });

  it("t quantiles match qt, down to 1 degree of freedom", () => {
    for (const { p, df, t } of reference.tQuantile) expectSame(tQuantile(p, df), t);
  });
});

it("a single study is its own pooled result", () => {
  const [study] = toStudies([0.4], [0.04]);
  const { pooled, heterogeneity } = computeRandomEffectsMeta([study]);
  expect(pooled.effect).toBeCloseTo(0.4, 10);
  expect(pooled.se).toBeCloseTo(0.2, 10);
  expect(heterogeneity.tau2).toBe(0);
});
