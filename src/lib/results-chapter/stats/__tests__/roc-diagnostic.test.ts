import { afterAll, describe, expect, it } from "vitest";
import fixture from "../../../../../eval/results-chapter/r-fixtures/models-roc.json";
import { datasetFromColumns } from "../design";
import { accuracyFromTable, compareTests, diagnosticAccuracy, mcnemar } from "../diagnostic";
import { compareRoc, proportionCi, rocAnalysis, type CurvePoint, type CutoffPerformance } from "../roc";
import { Errors, expectNoNaN, ok, toDataset, type FixtureData } from "./model-fixture";

const TOL = 1e-6;
const errors = new Errors();
afterAll(() => errors.report("ROC and diagnostic, worst relative errors"));

describe("ROC against pROC", () => {
  for (const c of fixture.roc)
    it(c.name, () => {
      const ds = toDataset(c.dataset as unknown as FixtureData);
      const r = rocAnalysis(ds, { outcome: c.outcome, marker: c.marker });
      const d = ok(r);
      const e = r.estimates[0];
      errors.check("AUC", c.name, e.value, c.auc, TOL);
      errors.check("AUC DeLong se", c.name, e.se, c.se, TOL);
      errors.check("AUC DeLong low", c.name, e.ci?.low, c.low, TOL);
      errors.check("AUC DeLong high", c.name, e.ci?.high, c.high, TOL);
      errors.check("AUC p", c.name, r.p, c.p, TOL);
      errors.check("AUC Hanley-McNeil se", c.name, d.seHanleyMcNeil as number, c.hm, TOL);
      expect(d.direction).toBe(c.direction === "<" ? "higher" : "lower");
      const cut = d.cutoff as CutoffPerformance;
      const want = c.best.find((b) => Math.abs(b.threshold - cut.threshold) < 1e-9);
      expect(want, "same Youden cut-off as pROC").toBeDefined();
      expect([cut.tp, cut.tn, cut.fp, cut.fn]).toEqual([want!.tp, want!.tn, want!.fp, want!.fn]);
      errors.check("sensitivity", c.name, cut.sensitivity?.value, want!.sensitivity, TOL);
      errors.check("specificity", c.name, cut.specificity?.value, want!.specificity, TOL);
      errors.check("PPV", c.name, cut.ppv?.value, want!.ppv, TOL);
      errors.check("NPV", c.name, cut.npv?.value, want!.npv, TOL);
      const curve = d.curve as CurvePoint[];
      errors.checkAll("curve sensitivity", c.name, curve.map((p) => p.sensitivity), c.curve.sens, TOL);
      errors.checkAll("curve specificity", c.name, curve.map((p) => p.specificity), c.curve.spec, TOL);
    });
  for (const c of fixture.compare)
    it(`comparison: ${c.name}`, () => {
      const r = compareRoc(toDataset(c.dataset as unknown as FixtureData), { outcome: c.outcome, markers: c.markers });
      const pairs = ok(r).pairs as { z: number; p: number; ci: { low: number; high: number } }[];
      errors.checkAll("DeLong pair z", c.name, pairs.map((p) => p.z), c.pairs.map((p) => p.z), TOL);
      errors.checkAll("DeLong pair p", c.name, pairs.map((p) => p.p), c.pairs.map((p) => p.p), TOL);
      errors.checkAll("DeLong pair low", c.name, pairs.map((p) => p.ci.low), c.pairs.map((p) => p.low), TOL);
      errors.checkAll("DeLong pair high", c.name, pairs.map((p) => p.ci.high), c.pairs.map((p) => p.high), TOL);
      if (c.chi !== null) {
        errors.check("DeLong overall chi-square", c.name, r.statistic?.value, c.chi, TOL);
        errors.check("DeLong overall p", c.name, r.p, c.chiP, TOL);
      } else expect(r.p).toBe(pairs[0].p);
    });
  it("says so, without an interval, when a marker separates perfectly", () => {
    const ds = datasetFromColumns({ d: ["n", "n", "n", "y", "y", "y"], m: [1, 2, 3, 4, 5, 6] }, { d: { kind: "binary" }, m: { kind: "continuous" } });
    const r = rocAnalysis(ds, { outcome: "d", marker: "m" });
    ok(r);
    expect(r.estimates[0]).toEqual({ name: "auc", label: "AUC, m", value: 1 });
    expect(r.warnings.join(" ")).toMatch(/separates the two groups perfectly/);
  });
  it("honours a fixed direction and cut-off", () => {
    const ds = datasetFromColumns({ d: ["n", "n", "n", "n", "y", "y", "y"], m: [9, 7, 8, 5, 6, 3, 2] }, { d: { kind: "binary" }, m: { kind: "continuous" } });
    const lower = rocAnalysis(ds, { outcome: "d", marker: "m", cutoff: 6 });
    expect(lower.details.direction).toBe("lower");
    expect(lower.details.cutoff).toMatchObject({ rule: "≤ 6 is positive", tp: 3, fp: 1, tn: 3, fn: 0 });
    const higher = rocAnalysis(ds, { outcome: "d", marker: "m", direction: "higher" });
    expect(higher.estimates[0].value).toBeCloseTo(1 - lower.estimates[0].value, 14);
    expect(higher.warnings.join(" ")).toMatch(/below 0\.5/);
  });
});

describe("proportions, 2 x 2 tables and McNemar against R", () => {
  it("Wilson (prop.test without correction) and Clopper-Pearson (binom.test)", () => {
    for (const c of fixture.proportions) {
      const where = `${c.x}/${c.n}`;
      const w = proportionCi(c.x, c.n, "wilson")!;
      const e = proportionCi(c.x, c.n, "clopper_pearson")!;
      const e99 = proportionCi(c.x, c.n, "clopper_pearson", 0.99)!;
      errors.checkAll("Wilson", where, [w.low, w.high], c.wilson, TOL);
      errors.checkAll("Clopper-Pearson", where, [e.low, e.high], c.exact, TOL);
      errors.checkAll("Clopper-Pearson", `${where} 99%`, [e99.low, e99.high], c.exact99, TOL);
    }
  });
  for (const c of fixture.diagnostic)
    it(`accuracy ${JSON.stringify(c.table)}`, () => {
      const w = accuracyFromTable(c.table);
      const e = accuracyFromTable(c.table, "clopper_pearson");
      const where = JSON.stringify(c.table);
      for (const k of ["sensitivity", "specificity", "ppv", "npv", "accuracy"] as const) {
        errors.check(k, where, w[k]?.value, c.value[k], TOL);
        errors.checkAll("Wilson", `${where} ${k}`, [w[k]!.low, w[k]!.high], c.wilson[k], TOL);
        errors.checkAll("Clopper-Pearson", `${where} ${k}`, [e[k]!.low, e[k]!.high], c.exact[k], TOL);
      }
      for (const [k, want] of [["lrPositive", c.lrPos], ["lrNegative", c.lrNeg], ["oddsRatio", c.dor]] as const)
        errors.checkAll(`epiR ${k}`, where, [w[k].value, w[k].ci.low, w[k].ci.high], want, TOL);
    });
  it("McNemar", () => {
    for (const c of fixture.mcnemar) {
      const m = mcnemar(c.b, c.c)!;
      const where = `${c.b}/${c.c}`;
      errors.check("McNemar chi-square", where, m.chiSquare, c.chi, TOL);
      errors.check("McNemar p", where, m.p, c.p, TOL);
      errors.check("McNemar corrected", where, m.chiSquareCorrected, c.chiC, TOL);
      errors.check("McNemar corrected p", where, m.pCorrected, c.pC, TOL);
      errors.check("McNemar exact p", where, m.pExact, c.exact, TOL);
    }
    expect(mcnemar(0, 0)).toBeNull();
  });
  const people = (table: [string, string, string, number][]) => {
    const rows = table.flatMap(([r, a, b, k]) => Array.from({ length: k }, () => [r, a, b]));
    return datasetFromColumns(
      { ref: rows.map((x) => x[0]), a: rows.map((x) => x[1]), b: rows.map((x) => x[2]) },
      { ref: { kind: "binary" }, a: { kind: "binary" }, b: { kind: "binary" } },
    );
  };
  it("compares two tests on the same patients", () => {
    const ds = people([["yes", "pos", "pos", 30], ["yes", "pos", "neg", 12], ["yes", "neg", "pos", 5], ["yes", "neg", "neg", 3], ["no", "pos", "pos", 4], ["no", "pos", "neg", 9], ["no", "neg", "pos", 3], ["no", "neg", "neg", 60]]);
    const r = compareTests(ds, { reference: "ref", tests: ["a", "b"] });
    const d = ok(r) as { sensitivity: { firstOnly: number; secondOnly: number }; specificity: { firstOnly: number; secondOnly: number } };
    expect([d.sensitivity.firstOnly, d.sensitivity.secondOnly, d.specificity.firstOnly, d.specificity.secondOnly]).toEqual([12, 5, 3, 9]);
    errors.check("McNemar exact p", "dataset", r.estimates[0].p, fixture.mcnemar[0].exact, TOL);
    errors.check("McNemar exact p", "dataset", r.estimates[1].p, fixture.mcnemar[1].exact, TOL);
    const one = diagnosticAccuracy(ds, { reference: "ref", test: "a", ci: "clopper_pearson" });
    expect(ok(one).table).toEqual({ tp: 42, fp: 13, fn: 8, tn: 63 });
  });
  it("copes with an empty cell and refuses a one-sided reference", () => {
    const zero = people([["yes", "pos", "pos", 8], ["no", "pos", "neg", 3], ["no", "neg", "neg", 20]]);
    const r = diagnosticAccuracy(zero, { reference: "ref", test: "a" });
    ok(r);
    expect(r.warnings.join(" ")).toMatch(/0\.5 was added/);
    const only = diagnosticAccuracy(people([["yes", "pos", "pos", 8], ["yes", "neg", "neg", 3]]), { reference: "ref", test: "a" });
    expect(only.status).toBe("refused");
    expectNoNaN(only);
  });
});
