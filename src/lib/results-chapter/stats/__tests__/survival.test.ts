import { afterAll, describe, expect, it } from "vitest";
import fixture from "../../../../../eval/results-chapter/r-fixtures/models-survival.json";
import { datasetFromColumns } from "../design";
import {
  coxRegression,
  kaplanMeier,
  logRankTest,
  proportionalHazardsTest,
  type KaplanMeierCurve,
  type PhTestRow,
  type SurvivalAt,
  type SurvivalQuantile,
  type TieMethod,
} from "../survival";
import { fromRows } from "../matrix";
import { coefs, Errors, expectNoNaN, ok, terms, toDataset, type FixtureData, type Term } from "./model-fixture";

const TOL = 1e-6;
const errors = new Errors();
afterAll(() => errors.report("survival, worst relative errors"));

interface KmGroup {
  label: string;
  curve: KaplanMeierCurve;
  median: SurvivalQuantile;
  mean: { mean: number; se: number };
  medianFollowUp: SurvivalQuantile;
  at: SurvivalAt[];
}

describe("Kaplan-Meier against survival::survfit", () => {
  for (const c of fixture.km)
    for (const [ciType, want] of [["log-log", c.loglog], ["log", c.log], ["plain", c.plain]] as const)
      it(`${c.name}, ${ciType}`, () => {
        const r = kaplanMeier(toDataset(c.dataset as unknown as FixtureData), { time: c.time, event: c.event, group: c.group ?? undefined, at: c.at, ciType });
        const groups = ok(r).groups as KmGroup[];
        expect(groups.length).toBe(want.length);
        want.forEach((w, g) => {
          const got = groups[g];
          const where = `${c.name} ${ciType} ${w.level}`;
          expect(got.curve.nRisk).toEqual(w.nRisk);
          expect(got.curve.nEvent).toEqual(w.nEvent);
          errors.checkAll("KM time", where, got.curve.time, w.time, TOL);
          errors.checkAll("KM survival", where, got.curve.survival, w.surv, TOL);
          errors.checkAll("KM se", where, got.curve.se, w.se, TOL);
          // R leaves the limits blank where the curve is exactly 0 or, for log-log, exactly 1.
          errors.checkAll(`KM ${ciType} low`, where, got.curve.low, w.low.map((v, i) => (w.surv[i] === 0 ? null : v)), TOL);
          errors.checkAll(`KM ${ciType} high`, where, got.curve.high, w.high.map((v, i) => (w.surv[i] === 0 ? null : v)), TOL);
          errors.check("KM median", where, got.median.value, w.median, TOL);
          errors.check("KM median low", where, got.median.low, w.medianLow, TOL);
          errors.check("KM median high", where, got.median.high, w.medianHigh, TOL);
          errors.check("KM mean", where, got.mean.mean, w.mean, TOL);
          errors.check("KM mean se", where, got.mean.se, w.meanSe, TOL);
          errors.check("KM follow-up", where, got.medianFollowUp.value, w.followUp, TOL);
          const at = got.at.slice(0, w.at.length);
          errors.checkAll("KM at t", where, at.map((a) => a.survival), w.atSurv, TOL);
          errors.checkAll("KM at t se", where, at.map((a) => a.se), w.atSurv.map((s, i) => (s === 0 ? 0 : w.atSe[i])), TOL);
          errors.checkAll("KM at t low", where, at.map((a) => a.low), w.atLow.map((v, i) => (w.atSurv[i] === 0 ? null : v)), TOL);
          expect(at.map((a) => a.nRisk)).toEqual(w.atRisk);
        });
      });
  it("does not extend a curve past the last patient seen", () => {
    const c = fixture.km[1];
    const r = kaplanMeier(toDataset(c.dataset as unknown as FixtureData), { time: c.time, event: c.event, group: "sex", at: [2000] });
    expect((r.details.groups as KmGroup[])[1].at[0]).toMatchObject({ survival: null, nRisk: 0 });
  });
});

describe("log-rank family against survival::survdiff", () => {
  for (const c of fixture.ranks)
    it(c.name, () => {
      const ds = toDataset(c.dataset as unknown as FixtureData);
      const base = { time: c.time, event: c.event, group: c.group };
      const r = logRankTest(ds, base);
      errors.check("log-rank chi-square", c.name, r.statistic?.value, c.chi, TOL);
      errors.check("log-rank chi-square", `${c.name} (Cox exact score)`, r.statistic?.value, c.exactScore, TOL);
      errors.check("log-rank p", c.name, r.p, c.p, TOL);
      const g = ok(r).groups as { observed: number; expected: number }[];
      errors.checkAll("log-rank observed", c.name, g.map((x) => x.observed), c.obs, TOL);
      errors.checkAll("log-rank expected", c.name, g.map((x) => x.expected), c.exp, TOL);
      errors.check("Breslow chi-square", c.name, logRankTest(ds, { ...base, weights: "breslow" }).statistic?.value, c.breslow, TOL);
      errors.check("Tarone-Ware chi-square", c.name, logRankTest(ds, { ...base, weights: "tarone_ware" }).statistic?.value, c.tarone, TOL);
      errors.check("Peto-Peto chi-square", c.name, logRankTest(ds, { ...base, weights: "peto" }).statistic?.value, c.peto, TOL);
      if (typeof c.trend === "number") errors.check("trend chi-square", c.name, logRankTest(ds, { ...base, trend: true }).statistic?.value, c.trend, TOL);
    });
});

describe("Cox regression against survival::coxph", () => {
  for (const c of fixture.cox)
    it(c.name, () => {
      const r = coxRegression(toDataset(c.dataset as unknown as FixtureData), { time: c.time, event: c.event, predictors: terms(c.predictors), ties: c.ties as TieMethod });
      const rows = coefs(r);
      const d = r.details;
      expect(rows.map((x) => x.name)).toEqual(c.names);
      expect([r.n, d.events]).toEqual([c.n, c.events]);
      errors.checkAll("Cox coefficient", c.name, rows.map((x) => x.estimate), c.coef, TOL);
      errors.checkAll("Cox se", c.name, rows.map((x) => x.se), c.se, TOL);
      errors.checkAll("Cox p", c.name, rows.map((x) => x.p), c.p, TOL);
      errors.checkAll("Cox HR low", c.name, r.estimates.map((x) => x.ci?.low), c.low, TOL);
      errors.checkAll("Cox HR high", c.name, r.estimates.map((x) => x.ci?.high), c.high, TOL);
      errors.checkAll("Cox logLik", c.name, [d.nullLogLik as number, d.logLik as number], c.loglik, TOL);
      const test = (k: string) => d[k] as { value: number; p: number };
      errors.check("Cox LR", c.name, test("likelihoodRatioTest").value, c.lr, TOL);
      errors.check("Cox LR p", c.name, test("likelihoodRatioTest").p, c.lrP, TOL);
      errors.check("Cox Wald", c.name, test("waldTest").value, c.wald, TOL);
      errors.check("Cox score", c.name, test("scoreTest").value, c.score, TOL);
      errors.check("Cox score p", c.name, test("scoreTest").p, c.scoreP, TOL);
      const conc = d.concordance as { c: number; se: number };
      errors.check("concordance", c.name, conc.c, c.c, TOL);
      errors.check("concordance se", c.name, conc.se, c.cSe, TOL);
      const z = d.proportionalHazards as PhTestRow[];
      errors.checkAll("cox.zph chi-square", c.name, z.map((x) => x.chiSquare), c.zph, TOL);
      errors.checkAll("cox.zph p", c.name, z.map((x) => x.p), c.zphP, TOL);
      const t = new Map((d.terms as Term[]).map((x) => [x.id, x]));
      for (const [id, v] of Object.entries(c.drop1)) errors.check("Cox term LR", `${c.name} ${id}`, t.get(id)?.statistic, v as number, TOL);
    });
  it("cox.zph with rank-transformed time", () => {
    const c = fixture.cox.find((x) => x.name === "ovarian, efron")!;
    const ds = toDataset(c.dataset as unknown as FixtureData);
    const r = coxRegression(ds, { time: c.time, event: c.event, predictors: terms(c.predictors) });
    const x = fromRows(ds.rows.map((row) => [row.age as number, row.rx === "b" ? 1 : 0]));
    const z = proportionalHazardsTest(x, { eta: Float64Array.from(r.details.linearPredictor as number[]) }, Float64Array.from(ds.rows, (q) => q[c.time] as number), Float64Array.from(ds.rows, (q) => q[c.event] as number), "efron", [{ id: "age", label: "age", columns: [0] }, { id: "rx", label: "rx", columns: [1] }], "rank");
    errors.checkAll("cox.zph chi-square", "ovarian rank", z.map((v) => v.chiSquare), c.zphRank, TOL);
  });
});

describe("survival refusals", () => {
  const n = 60;
  const time = Array.from({ length: n }, (_, i) => 1 + ((i * 17) % 40));
  const arm = Array.from({ length: n }, (_, i) => (i % 2 ? "new" : "old"));
  it("a group without any event has no hazard ratio", () => {
    const event = arm.map((a, i) => (a === "new" ? 0 : i % 4 === 0 ? 1 : i % 3 === 0 ? 1 : 0));
    const ds = datasetFromColumns({ time, arm, event }, { time: { kind: "continuous" }, arm: { kind: "binary" }, event: { kind: "binary" } });
    const r = coxRegression(ds, { time: "time", event: "event", predictors: ["arm"] });
    expect(r.refusal).toMatch(/none of the 30 patients with "arm" = "new" had the event/);
    expectNoNaN(r);
    expect(logRankTest(ds, { time: "time", event: "event", group: "arm" }).status).toBe("ok");
    const km = kaplanMeier(ds, { time: "time", event: "event", group: "arm" });
    expect(km.warnings.join(" ")).toMatch(/Nobody in arm: new/);
    expectNoNaN(km);
  });
  it("too few events, no events, and negative times", () => {
    const few = datasetFromColumns({ time, arm, event: time.map((_, i) => (i < 4 ? 1 : 0)) }, { time: { kind: "continuous" }, arm: { kind: "binary" }, event: { kind: "binary" } });
    expect(coxRegression(few, { time: "time", event: "event", predictors: ["arm"] }).refusal).toMatch(/4 events for 1 predictor term/);
    const none = datasetFromColumns({ time, arm, event: time.map(() => 0) }, { time: { kind: "continuous" }, arm: { kind: "binary" }, event: { kind: "binary" } });
    expect(kaplanMeier(none, { time: "time", event: "event" }).refusal).toMatch(/Nobody had the event/);
    const negative = datasetFromColumns({ time: time.map((t, i) => (i === 3 ? -5 : t)), event: time.map((_, i) => i % 2) }, { time: { kind: "continuous" }, event: { kind: "binary" } });
    expect(kaplanMeier(negative, { time: "time", event: "event" }).refusal).toMatch(/negative for 1 patient/);
  });
  it("everyone had the event", () => {
    const all = datasetFromColumns({ time, event: time.map(() => 1) }, { time: { kind: "continuous" }, event: { kind: "binary" } });
    const r = kaplanMeier(all, { time: "time", event: "event" });
    expect((ok(r).groups as KmGroup[])[0].curve.survival.at(-1)).toBe(0);
  });
});
