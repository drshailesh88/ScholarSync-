import { afterAll, describe, expect, it } from "vitest";
import fixture from "../../../../../eval/results-chapter/r-fixtures/models-regression.json";
import { datasetFromColumns } from "../design";
import { linearRegression, logisticRegression, negativeBinomialRegression, poissonRegression, riskRatioRegression } from "../regression";
import { coefs, Errors, expectNoNaN, ok, terms, toDataset, type FixtureData, type Term } from "./model-fixture";

const TOL = 1e-6;
/** Iterative profile intervals. */
const PROFILE = 1e-5;
const errors = new Errors();
afterAll(() => errors.report("regression, worst relative errors"));

const byId = (r: Record<string, unknown>) => new Map((r.terms as Term[]).map((t) => [t.id, t]));

describe("linear regression against R lm, car, lmtest, sandwich", () => {
  for (const c of fixture.linear)
    it(c.name, () => {
      const data = toDataset(c.dataset as unknown as FixtureData);
      const options = { outcome: c.outcome, predictors: terms(c.predictors), allowOverfit: "allowOverfit" in c };
      const r = linearRegression(data, options);
      const rows = coefs(r);
      const d = r.details;
      expect(r.n).toBe(c.n);
      expect(rows.map((x) => x.name)).toEqual(c.names);
      errors.checkAll("lm coefficient", c.name, rows.map((x) => x.estimate), c.coef, TOL);
      errors.checkAll("lm se", c.name, rows.map((x) => x.se), c.se, TOL);
      errors.checkAll("lm t", c.name, rows.map((x) => x.statistic), c.t, TOL);
      errors.checkAll("lm p", c.name, rows.map((x) => x.p), c.p, TOL);
      errors.checkAll("lm ci low", c.name, rows.map((x) => x.ci.low), c.low, TOL);
      errors.checkAll("lm ci high", c.name, rows.map((x) => x.ci.high), c.high, TOL);
      errors.checkAll("lm standardised beta", c.name, rows.slice(1).map((x) => x.beta), c.beta, TOL);
      errors.check("lm r2", c.name, d.r2 as number, c.r2, TOL);
      errors.check("lm adjusted r2", c.name, d.adjustedR2 as number, c.adjR2, TOL);
      errors.check("lm residual sd", c.name, d.residualSd as number, c.sigma, TOL);
      errors.check("lm F", c.name, r.statistic?.value, c.f, TOL);
      errors.check("lm F p", c.name, r.p, c.pF, TOL);
      errors.check("lm aic", c.name, d.aic as number, c.aic, TOL);
      errors.check("lm bic", c.name, d.bic as number, c.bic, TOL);
      const t = byId(d);
      for (const [id, v] of Object.entries(c.vif ?? {})) errors.check("lm vif", `${c.name} ${id}`, t.get(id)?.vif, v as number, TOL);
      for (const [id, v] of Object.entries(c.drop1)) errors.check("lm term F", `${c.name} ${id}`, t.get(id)?.statistic, v as number, TOL);
      for (const [id, v] of Object.entries(c.drop1p)) errors.check("lm term p", `${c.name} ${id}`, t.get(id)?.p, v as number, TOL);
      const sw = d.shapiroWilk as { w: number; p: number };
      errors.check("Shapiro-Wilk W", c.name, sw.w, c.shapiro.w, TOL);
      errors.check("Shapiro-Wilk p", c.name, sw.p, c.shapiro.p, TOL);
      const bp = d.breuschPagan as { statistic: number; p: number };
      errors.check("Breusch-Pagan", c.name, bp.statistic, c.bp.stat, TOL);
      errors.check("Breusch-Pagan p", c.name, bp.p, c.bp.p, TOL);
      errors.check("Durbin-Watson", c.name, d.durbinWatson as number, c.dw, TOL);
      errors.check("Cook max", c.name, Math.max(...(d.cooksDistance as number[])), c.cook, TOL);
      errors.check("studentised max", c.name, Math.max(...(d.studentisedResiduals as number[]).map(Math.abs)), c.student, TOL);
      const hc = linearRegression(data, { ...options, standardErrors: "HC3" });
      errors.checkAll("HC3 se", c.name, coefs(hc).map((x) => x.se), c.hc3.se, TOL);
      errors.checkAll("HC3 p", c.name, coefs(hc).map((x) => x.p), c.hc3.p, TOL);
      errors.check("HC3 F", c.name, hc.statistic?.value, c.hc3.f, TOL);
    });

  it("sets a redundant predictor aside and says which", () => {
    const c = fixture.aliased;
    const r = linearRegression(toDataset(c.dataset as unknown as FixtureData), { outcome: c.outcome, predictors: c.predictors });
    errors.checkAll("lm coefficient", "aliased", coefs(r).map((x) => x.estimate), c.coef, TOL);
    expect(r.details.aliased).toEqual([{ name: "wt2", label: "wt2", determinedBy: ["wt", "hp"] }]);
    expect(r.warnings.join(" ")).toContain('"wt2" was left out');
  });
});

describe("logistic regression against R glm", () => {
  for (const c of fixture.logistic)
    it(c.name, () => {
      const r = logisticRegression(toDataset(c.dataset as unknown as FixtureData), { outcome: c.outcome, predictors: terms(c.predictors), allowOverfit: true });
      const rows = coefs(r);
      const d = r.details;
      expect(r.n).toBe(c.n);
      expect(rows.map((x) => x.name)).toEqual(c.names);
      errors.checkAll("glm coefficient", c.name, rows.map((x) => x.estimate), c.coef, TOL);
      errors.checkAll("glm se", c.name, rows.map((x) => x.se), c.se, TOL);
      errors.checkAll("glm p", c.name, rows.map((x) => x.p), c.p, TOL);
      errors.checkAll("glm Wald low", c.name, rows.map((x) => x.ci.low), c.low, TOL);
      errors.checkAll("glm Wald high", c.name, rows.map((x) => x.ci.high), c.high, TOL);
      errors.checkAll("glm odds ratio", c.name, rows.map((x) => x.ratio), c.coef.map(Math.exp), TOL);
      errors.checkAll("glm profile low", c.name, rows.map((x) => Math.log(x.profileCi!.low)), c.profLow, PROFILE);
      errors.checkAll("glm profile high", c.name, rows.map((x) => Math.log(x.profileCi!.high)), c.profHigh, PROFILE);
      // R's own confint interpolates a spline through the profile, so it is itself only good to a few
      // digits; on the nearly separated set it misses the exact limit by 0.015 standard errors.
      if (!c.name.startsWith("near")) rows.forEach((x, i) => {
        expect(Math.abs(Math.log(x.profileCi!.low) - c.massLow[i]) / x.se).toBeLessThan(2e-3);
        expect(Math.abs(Math.log(x.profileCi!.high) - c.massHigh[i]) / x.se).toBeLessThan(2e-3);
      });
      errors.check("glm logLik", c.name, d.logLik as number, c.logLik, TOL);
      errors.check("glm LR", c.name, r.statistic?.value, c.lr, TOL);
      errors.check("glm LR p", c.name, r.p, c.lrP, TOL);
      errors.check("glm aic", c.name, d.aic as number, c.aic, TOL);
      errors.check("glm bic", c.name, d.bic as number, c.bic, TOL);
      errors.check("Cox-Snell R2", c.name, d.coxSnellR2 as number, c.coxSnell, TOL);
      errors.check("Nagelkerke R2", c.name, d.nagelkerkeR2 as number, c.nagelkerke, TOL);
      const hl = d.hosmerLemeshow as { statistic: number; p: number; df: number };
      errors.check("Hosmer-Lemeshow", c.name, hl.statistic, c.hl.stat, TOL);
      errors.check("Hosmer-Lemeshow p", c.name, hl.p, c.hl.p, TOL);
      expect(hl.df).toBe(c.hl.df);
      errors.check("glm AUC", c.name, d.auc as number, c.auc, TOL);
      errors.check("glm AUC se", c.name, d.aucSe as number, c.aucSe, TOL);
      expect(d.classification).toMatchObject({ tp: c.tp, tn: c.tn });
      const t = byId(d);
      for (const [id, v] of Object.entries(c.vif ?? {})) errors.check("glm vif", `${c.name} ${id}`, t.get(id)?.vif, v as number, TOL);
      for (const [id, v] of Object.entries(c.drop1)) errors.check("glm term LR", `${c.name} ${id}`, t.get(id)?.statistic, v as number, TOL);
      for (const [id, v] of Object.entries(c.drop1p)) errors.check("glm term LR p", `${c.name} ${id}`, t.get(id)?.p, v as number, TOL);
    });
});

describe("Firth logistic regression against logistf", () => {
  for (const c of fixture.firth)
    it(c.name, () => {
      const r = logisticRegression(toDataset(c.dataset as unknown as FixtureData), { outcome: c.outcome, predictors: c.predictors, firth: true, allowOverfit: true });
      const rows = coefs(r);
      expect(rows.map((x) => x.name)).toEqual(c.names);
      errors.checkAll("Firth coefficient", c.name, rows.map((x) => x.estimate), c.coef, TOL);
      errors.checkAll("Firth se", c.name, rows.map((x) => x.se), c.se, TOL);
      errors.checkAll("Firth p", c.name, rows.map((x) => x.p), c.p, TOL);
      errors.checkAll("Firth profile low", c.name, rows.map((x) => Math.log(x.profileCi!.low)), c.low, PROFILE);
      errors.checkAll("Firth profile high", c.name, rows.map((x) => Math.log(x.profileCi!.high)), c.high, PROFILE);
      errors.checkAll("logistf coefficient", c.name, rows.map((x) => x.estimate), c.logistf.coef, TOL);
      errors.checkAll("brglm2 se", c.name, rows.map((x) => x.se), c.brglmSe, TOL);
      errors.checkAll("logistf p", c.name, rows.map((x) => x.p), c.logistf.p, TOL);
      errors.checkAll("logistf profile low", c.name, rows.map((x) => Math.log(x.profileCi!.low)), c.logistf.low, PROFILE);
      errors.checkAll("logistf profile high", c.name, rows.map((x) => Math.log(x.profileCi!.high)), c.logistf.high, PROFILE);
      errors.check("logistf LR", c.name, r.statistic?.value, c.logistf.lr, TOL);
    });
});

describe("counts and risk ratios against R", () => {
  for (const c of fixture.poisson)
    it(`Poisson: ${c.name}`, () => {
      const r = poissonRegression(toDataset(c.dataset as unknown as FixtureData), { outcome: c.outcome, predictors: terms(c.predictors), exposure: "exposure" in c ? c.exposure ?? undefined : undefined });
      const rows = coefs(r);
      expect(rows.map((x) => x.name)).toEqual(c.names);
      errors.checkAll("Poisson coefficient", c.name, rows.map((x) => x.estimate), c.coef, TOL);
      errors.checkAll("Poisson se", c.name, rows.map((x) => x.se), c.se, TOL);
      errors.checkAll("Poisson p", c.name, rows.map((x) => x.p), c.p, TOL);
      errors.check("Poisson logLik", c.name, r.details.logLik as number, c.logLik, TOL);
      errors.check("Poisson deviance", c.name, r.details.deviance as number, c.deviance, TOL);
      errors.check("Poisson dispersion", c.name, r.details.dispersion as number, c.dispersion, TOL);
      const t = byId(r.details);
      for (const [id, v] of Object.entries(c.drop1)) errors.check("Poisson term LR", `${c.name} ${id}`, t.get(id)?.statistic, v as number, TOL);
    });
  for (const c of fixture.negativeBinomial)
    it(`negative binomial: ${c.name}`, () => {
      const r = negativeBinomialRegression(toDataset(c.dataset as unknown as FixtureData), { outcome: c.outcome, predictors: terms(c.predictors) });
      const rows = coefs(r);
      errors.checkAll("NB coefficient", c.name, rows.map((x) => x.estimate), c.coef, TOL);
      errors.checkAll("NB se", c.name, rows.map((x) => x.se), c.se, TOL);
      errors.checkAll("NB p", c.name, rows.map((x) => x.p), c.p, TOL);
      errors.check("NB theta", c.name, r.details.theta as number, c.theta, TOL);
      errors.check("NB theta se", c.name, r.details.thetaSe as number, c.thetaSe, TOL);
      errors.check("NB logLik", c.name, r.details.logLik as number, c.logLik, TOL);
    });
  for (const c of fixture.riskRatio)
    it(`robust Poisson: ${c.name}`, () => {
      const r = riskRatioRegression(toDataset(c.dataset as unknown as FixtureData), { outcome: c.outcome, predictors: c.predictors });
      const rows = coefs(r);
      errors.checkAll("robust Poisson coefficient", c.name, rows.map((x) => x.estimate), c.coef, TOL);
      errors.checkAll("robust Poisson se", c.name, rows.map((x) => x.se), c.se, TOL);
      errors.checkAll("robust Poisson p", c.name, rows.map((x) => x.p), c.p, TOL);
      errors.check("robust Poisson Wald", c.name, r.statistic?.value, c.wald, TOL);
    });
});

describe("refusals, in plain words", () => {
  const yesNo = [{ value: "no", label: "No" }, { value: "yes", label: "Yes" }];
  for (const c of fixture.separated)
    it(`${c.name} separation is refused, not printed`, () => {
      const r = logisticRegression(toDataset(c.dataset as unknown as FixtureData), { outcome: c.outcome, predictors: c.predictors });
      expect(r.status).toBe("refused");
      expect(r.estimates).toEqual([]);
      expect(r.details.separation).toMatchObject({ kind: c.kind, terms: [c.predictors[0]] });
      expect(r.refusal).toMatch(/infinite.*Firth/);
      expectNoNaN(r);
    });
  it("refuses a perfect model on 43 patients built from many predictors", () => {
    let s = 7;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const n = 43;
    const data: Record<string, (string | number)[]> = { y: Array.from({ length: n }, (_, i) => (i % 3 === 0 ? "yes" : "no")) };
    const predictors = Array.from({ length: 14 }, (_, k) => `x${k}`);
    for (const id of predictors) data[id] = Array.from({ length: n }, () => Math.round(rnd() * 1000) / 10);
    const ds = datasetFromColumns(data, { y: { kind: "binary", levels: yesNo }, ...Object.fromEntries(predictors.map((id) => [id, { kind: "continuous" as const }])) });
    const r = logisticRegression(ds, { outcome: "y", predictors });
    expect(r.status).toBe("refused");
    const fewer = logisticRegression(ds, { outcome: "y", predictors: predictors.slice(0, 5) });
    expect(fewer.status).toBe("refused");
    expect(fewer.refusal).toMatch(/too big for the data: 15 events for 5 predictor terms: 3\.0 per term/);
    const allowed = logisticRegression(ds, { outcome: "y", predictors: predictors.slice(0, 2) });
    expect(allowed.status).toBe("ok");
    expect(allowed.warnings.join(" ")).toMatch(/Few events/);
  });
  it("refuses a nearly perfect classifier on a small sample", () => {
    const x = Array.from({ length: 40 }, (_, i) => i);
    const y: string[] = x.map((i) => (i < 20 ? "no" : "yes"));
    [y[19], y[20]] = [y[20], y[19]];
    const r = logisticRegression(datasetFromColumns({ x, y }, { x: { kind: "continuous" }, y: { kind: "binary", levels: yesNo } }), { outcome: "y", predictors: ["x"] });
    expect(r.status).toBe("refused");
    expect(r.refusal).toMatch(/almost perfectly/);
  });
  it("refuses an outcome computed from its predictors", () => {
    const a = Array.from({ length: 30 }, (_, i) => 50 + ((i * 7) % 13));
    const b = Array.from({ length: 30 }, (_, i) => 1.5 + ((i * 5) % 11) / 20);
    const ds = datasetFromColumns({ a, b, y: a.map((v, i) => 2 * v + 3 * b[i]) }, { a: { kind: "continuous" }, b: { kind: "continuous" }, y: { kind: "continuous" } });
    expect(linearRegression(ds, { outcome: "y", predictors: ["a", "b"] }).refusal).toMatch(/exactly/);
  });
  it("refuses unusable predictors and outcomes instead of failing", () => {
    const ds = datasetFromColumns(
      { y: ["no", "yes", "no", "yes"], c: [1, 1, 1, 1], id: ["a", "b", "c", "d"], g: ["x", "y", "z", "x"], e: [null, null, null, null] },
      { y: { kind: "binary", levels: yesNo }, c: { kind: "continuous" }, id: { kind: "id" }, g: { kind: "nominal" }, e: { kind: "continuous" } },
    );
    expect(logisticRegression(ds, { outcome: "y", predictors: ["c"] }).refusal).toMatch(/same for every patient/);
    expect(logisticRegression(ds, { outcome: "y", predictors: ["id"] }).refusal).toMatch(/identifier/);
    expect(logisticRegression(ds, { outcome: "g", predictors: ["c"] }).refusal).toMatch(/yes\/no/);
    expect(logisticRegression(ds, { outcome: "y", predictors: ["e"] }).refusal).toMatch(/No patient/);
    expect(logisticRegression(ds, { outcome: "y", predictors: ["nope"] }).refusal).toMatch(/not in the data/);
    expect(linearRegression(ds, { outcome: "y", predictors: [] }).refusal).toMatch(/at least one/);
    expect(poissonRegression(ds, { outcome: "y", predictors: ["c"] }).status).toBe("refused");
  });
  it("refuses a count model when one group has no events", () => {
    const g = Array.from({ length: 40 }, (_, i) => (i < 20 ? "a" : "b"));
    const y = g.map((v, i) => (v === "a" ? 0 : i % 4));
    const ds = datasetFromColumns({ g, y }, { g: { kind: "nominal" }, y: { kind: "continuous" } });
    expect(poissonRegression(ds, { outcome: "y", predictors: ["g"] }).refusal).toMatch(/no events at all/);
    expect(riskRatioRegression(datasetFromColumns({ g, y: y.map((v) => (v > 0 ? "yes" : "no")) }, { g: { kind: "nominal" }, y: { kind: "binary", levels: yesNo } }), { outcome: "y", predictors: ["g"] }).refusal).toMatch(/no events at all/);
  });
  it("reports who was dropped and why", () => {
    const c = fixture.linear.find((x) => x.name.startsWith("airquality"))!;
    const r = linearRegression(toDataset(c.dataset as unknown as FixtureData), { outcome: c.outcome, predictors: terms(c.predictors) });
    const m = ok(r).missing as { total: number; used: number; dropped: number; missingByColumn: Record<string, number>; droppedRows: { rowIndex: number; missing: string[] }[] };
    expect(m).toMatchObject({ total: 153, used: 111, dropped: 42, missingByColumn: { ozone: 37, solar: 7, wind: 0, temp: 0 } });
    expect(m.droppedRows[0]).toEqual({ rowIndex: 4, missing: ["ozone", "solar"] });
    expect(r.warnings.join(" ")).toMatch(/42 of 153 patients \(27%\)/);
  });
  it("moves the baseline when asked", () => {
    const c = fixture.linear[1];
    const ds = toDataset(c.dataset as unknown as FixtureData);
    const r = linearRegression(ds, { outcome: "bwt", predictors: ["race"], reference: { race: "other" } });
    expect(coefs(r).map((x) => x.name)).toEqual(["(Intercept)", "racewhite", "raceblack"]);
    expect(r.choices).toContain('baseline for "race": other');
  });
});
