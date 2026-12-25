import { afterAll, describe, expect, it } from "vitest";
import type { Level } from "../../types";
import fixture from "../../../../../eval/results-chapter/r-fixtures/models-mixed.json";
import { datasetFromColumns } from "../design";
import { mixedModel, mixedModelWide, type ContrastResult, type MixedMethod } from "../mixed";
import { coefs, Errors, expectNoNaN, ok, terms, toDataset, type FixtureData } from "./model-fixture";

const TOL = 1e-5;
const errors = new Errors();
afterAll(() => errors.report("mixed models, worst relative errors"));

type Case = (typeof fixture.mixed)[number];
interface MixedTerm {
  id: string;
  f: number;
  numDf: number;
  denDf: number;
  p: number;
}

function check(c: Case | typeof fixture.boundary): void {
  const r = mixedModel(toDataset(c.dataset as unknown as FixtureData), { outcome: c.outcome, subject: c.subject, fixed: terms(c.fixed), method: c.method as MixedMethod });
  const rows = coefs(r);
  const d = r.details;
  expect(rows.map((x) => x.name)).toEqual(c.names);
  errors.checkAll("lmer coefficient", c.name, rows.map((x) => x.estimate), c.coef, TOL);
  errors.checkAll("lmer se", c.name, rows.map((x) => x.se), c.se, TOL);
  errors.checkAll("Satterthwaite df", c.name, rows.map((x) => x.df), c.df, TOL);
  errors.checkAll("lmerTest p", c.name, rows.map((x) => x.p), c.p, TOL);
  errors.checkAll("lmerTest ci low", c.name, rows.map((x) => x.ci.low), c.low, TOL);
  errors.checkAll("lmerTest ci high", c.name, rows.map((x) => x.ci.high), c.high, TOL);
  errors.check("variance between", c.name, d.varianceBetween as number, c.between, TOL);
  errors.check("variance residual", c.name, d.varianceResidual as number, c.residual, TOL);
  errors.check("-2 log-likelihood", c.name, d.minusTwoLogLik as number, c.dev, TOL);
  const t = new Map((d.terms as MixedTerm[]).map((x) => [x.id, x]));
  c.terms.forEach((id, i) => {
    const got = t.get(id)!;
    const where = `${c.name} ${id}`;
    errors.check("Type III F", where, got.f, c.f[i], TOL);
    expect(got.numDf).toBe(c.numDf[i]);
    errors.check("Type III df", where, got.denDf, c.denDf[i], TOL);
    errors.check("Type III p", where, got.p, c.pF[i], TOL);
  });
  if (!(d.varianceBetween === 0)) {
    errors.checkAll("nlme coefficient", c.name, rows.map((x) => x.estimate), c.nlmeCoef, TOL);
    if (c.method === "REML") errors.checkAll("nlme se", c.name, rows.map((x) => x.se), c.nlmeSe, TOL);
  }
}

describe("random-intercept model against lmerTest and nlme", () => {
  for (const c of fixture.mixed) it(c.name, () => check(c));
  it("falls back to ordinary regression when patients do not differ", () => {
    check(fixture.boundary);
    const c = fixture.boundary;
    const r = mixedModel(toDataset(c.dataset as unknown as FixtureData), { outcome: c.outcome, subject: c.subject, fixed: terms(c.fixed) });
    expect(r.details.varianceBetween).toBe(0);
    expect(r.warnings.join(" ")).toMatch(/variation between patients is zero/);
  });
});

describe("one row per patient", () => {
  const w = fixture.wide;
  const r = mixedModelWide(toDataset(w.dataset as unknown as FixtureData), { measures: w.measures, group: w.group });
  const levelOf = (x: { group: Level }) => String(x.group.value);
  it("agrees with the long-format fit and keeps patients with missed visits", () => {
    const long = fixture.mixed.find((c) => c.name === "trial with missed visits")!;
    errors.checkAll("lmer coefficient", "wide", coefs(r).map((x) => x.estimate), long.coef, TOL);
    expect(r.n).toBe(24);
    expect(r.details.measurements).toBe(66);
    expect(r.details.testShown).toBe("arm:visit_");
    errors.check("Type III F", "wide headline", r.statistic?.value, long.f[2], TOL);
  });
  it("model means, changes and group differences against emmeans", () => {
    const d = r.details as unknown as {
      cells: { group: Level; measure: string; modelMean: ContrastResult }[];
      changesFromFirst: (ContrastResult & { group: Level; to: string })[];
      groupDifferences: (ContrastResult & { measure: string; group: Level; versus: Level })[];
    };
    const compare = (where: string, got: ContrastResult | undefined, want: { se: number; df: number; p?: number }, est: number) => {
      errors.check("emmeans estimate", where, got?.estimate, est, TOL);
      errors.check("emmeans se", where, got?.se, want.se, TOL);
      errors.check("emmeans df", where, got?.df, want.df, TOL);
      if (want.p !== undefined) errors.check("emmeans p", where, got?.p, want.p, TOL);
    };
    for (const c of w.cells) compare(`${c.arm} ${c.visit}`, d.cells.find((x) => levelOf(x) === c.arm && x.measure === c.visit)?.modelMean, c, c.mean);
    expect(w.within.length).toBe(d.changesFromFirst.length);
    for (const c of w.within) compare(`${c.arm} ${c.contrast}`, d.changesFromFirst.find((x) => levelOf(x) === c.arm && c.contrast === `${x.to} - m0`), c, c.est);
    expect(w.between.length).toBe(d.groupDifferences.length);
    for (const c of w.between)
      compare(`${c.visit} ${c.contrast}`, d.groupDifferences.find((x) => x.measure === c.visit && c.contrast === `${x.group.value} - ${x.versus.value}`), c, c.est);
  });
  it("fits a straight line when given visit times", () => {
    const s = mixedModelWide(toDataset(w.dataset as unknown as FixtureData), { measures: w.measures, group: w.group, timeValues: [0, 3, 6] });
    expect(coefs(s).map((x) => x.name)).toEqual(["(Intercept)", "armdrug", "armboth", "visit_", "armdrug:visit_", "armboth:visit_"]);
  });
});

describe("mixed-model refusals", () => {
  it("needs repeated measurements, variation and enough patients", () => {
    const once = datasetFromColumns({ id: ["a", "b", "c", "d", "e", "f"], y: [1, 4, 2, 6, 3, 7], g: ["u", "v", "u", "v", "u", "v"] }, { id: { kind: "id" }, y: { kind: "continuous" }, g: { kind: "nominal" } });
    expect(mixedModel(once, { outcome: "y", subject: "id", fixed: ["g"] }).refusal).toMatch(/only once/);
    const few = datasetFromColumns({ a: [1, 2, 3], b: [2, 4, 3] }, { a: { kind: "continuous" }, b: { kind: "continuous" } });
    expect(mixedModelWide(few, { measures: ["a", "b"] }).refusal).toMatch(/Only 3 patients/);
    expect(mixedModelWide(few, { measures: ["a"] }).refusal).toMatch(/at least two/);
    const flat = datasetFromColumns({ a: [1, 2, 3, 4, 5, 6], b: [2, 3, 4, 5, 6, 7] }, { a: { kind: "continuous" }, b: { kind: "continuous" } });
    const r = mixedModelWide(flat, { measures: ["a", "b"] });
    expect(r.refusal).toMatch(/do not vary beyond/);
    expectNoNaN(r);
    ok(mixedModelWide(datasetFromColumns({ a: [1, 2, 3, 4, 5, 6], b: [2, 3, 5, 5, 6, 9] }, { a: { kind: "continuous" }, b: { kind: "continuous" } }), { measures: ["a", "b"] }));
  });
});
