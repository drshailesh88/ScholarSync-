/**
 * Backward selection, cut-offs from the sample and published norms on random
 * data sets, against R's step(), a loop over drop1(), quantile(), t.test(),
 * wilcox.test(), binom.test() and prop.test().
 */
import { afterAll, describe, expect, it } from "vitest";
import fixture from "../../../../../eval/results-chapter/r-fixtures/selection-random.json";
import type { SampleCut } from "../../types";
import { cutSample } from "../../run/cuts";
import { meanAgainstNorm, medianAgainstNorm, proportionAgainstNorm } from "../oneSample";
import { logisticRegression } from "../regression";
import { backwardSelection, type SelectionRule } from "../selection";
import { coxRegression } from "../survival";
import { Errors, expectNoNaN, toDataset, type FixtureData } from "./model-fixture";

const TOL = 1e-6;
const errors = new Errors();
afterAll(() => errors.report(`${fixture.models.length} models and ${fixture.samples.length} samples, worst relative errors`));

interface Trail { out: string[]; aic: number[] }
interface ByP { limit: number; test: string; out: string[]; df: number[]; chi: (number | null)[]; p: (number | null)[]; aic: number[]; left: string[] }
interface ModelCase { seed: number; family: string; vars: string[]; keep: string[]; n: number; infinite: boolean; aic0?: number; step?: Trail; final?: string[]; p?: ByP[] }
interface SampleCase {
  x: number[]; k: number[]; norm: number; t?: number[]; w?: number[];
  cuts: Record<string, { at: number[]; lower: number[]; upper: number[] }>;
  prop: { count: number; n: number; p0: number; exact: number[]; z: number[] };
}

describe("backward selection against R", () => {
  for (const c of fixture.models as unknown as (ModelCase & { data: FixtureData })[]) {
    it(`${c.family}, seed ${c.seed}`, () => {
      const ds = toDataset(c.data);
      const cox = c.family === "cox";
      const full = cox ? coxRegression(ds, { time: "t", event: "e", predictors: c.vars, allowOverfit: true })
        : logisticRegression(ds, { outcome: "y", predictors: c.vars, allowOverfit: true });
      if (c.infinite) return void expect(full.status, "R finds no finite answer").toBe("refused");
      expect(full.status, full.refusal).toBe("ok");
      const select = (rule: SelectionRule) => backwardSelection(ds, { family: cox ? "cox" : "logistic", outcome: cox ? "e" : "y", ...(cox ? { time: "t" } : {}), predictors: c.vars, keep: c.keep, rule });

      const a = select({ by: "aic" });
      expectNoNaN(a);
      expect(a.n).toBe(c.n);
      expect(a.steps.map((s) => s.id)).toEqual(c.step?.out);
      expect([...a.final].sort()).toEqual([...(c.final ?? [])].sort());
      errors.checkAll("AIC", `seed ${c.seed}`, [a.aicStart, ...a.steps.map((s) => s.aic)], c.step?.aic ?? [], TOL);

      for (const want of c.p ?? []) {
        const r = select({ by: "p", removeAbove: want.limit, test: want.test as "lr" | "wald" });
        const where = `seed ${c.seed} ${want.test}`;
        expectNoNaN(r);
        expect(r.steps.map((s) => s.id), where).toEqual(want.out);
        expect(r.final, where).toEqual(want.left);
        expect(r.steps.map((s) => s.df), where).toEqual(want.df);
        r.steps.forEach((s, i) => {
          // A statistic near zero is what is left of two large log-likelihoods, so it is judged against one unit.
          errors.check(`${want.test} statistic`, `${where}[${i}]`, s.statistic, want.chi[i], TOL, 1);
          errors.check(`${want.test} P`, `${where}[${i}]`, s.p, want.p[i], TOL);
          errors.check("AIC", `${where}[${i}]`, s.aic, want.aic[i], TOL);
        });
      }
    });
  }
});

describe("cut-offs from the sample against R", () => {
  it("cuts at the same values and puts as many patients in each group", () => {
    let made = 0;
    (fixture.samples as unknown as SampleCase[]).forEach((c, i) => {
      for (const [at, want] of Object.entries(c.cuts)) for (const equal of ["lower", "upper"] as const) {
        const rule = { at, equal, ...(at === "mean_sd" ? { sd: c.k } : {}) } as SampleCut;
        const where = `sample ${i} ${at} ${equal}`;
        let got: ReturnType<typeof cutSample>;
        try { got = cutSample(c.x, c.x, rule, "X"); } catch (e) {
          // Refused only when a group is empty, two cut-offs coincide or nothing varies.
          const tiny = 1e-9 * Math.max(...c.x.map(Math.abs));
          const empty = want[equal].filter((n) => n > 0).length < 2 || (at !== "mean_sd" && want[equal].some((n) => n === 0));
          const same = want.at.some((v, j) => j > 0 && v - want.at[j - 1] <= tiny);
          expect(empty || same || new Set(c.x).size === 1, `${where}: ${String(e)}`).toBe(true);
          continue;
        }
        made++;
        errors.checkAll("cut-off", where, got.cut.at, want.at, TOL);
        expect(got.levels.map((_, g) => got.group.filter((v) => v === g).length), where).toEqual(want[equal]);
      }
    });
    expect(made).toBeGreaterThan(fixture.samples.length * 4);
  });
});

describe("published norms against R", () => {
  (fixture.samples as unknown as SampleCase[]).forEach((c, i) => it(`sample ${i}`, () => {
    const t = meanAgainstNorm(c.x, c.norm);
    if (c.t) {
      const e = t.estimates[0];
      // The scale is the size of the values: a difference is what is left of two of them.
      const scale = Math.max(...c.x.map(Math.abs)) * 1e-6;
      ["difference", "low", "high"].forEach((name, k) => errors.check(`t ${name}`, `sample ${i}`, [e.value, e.ci?.low, e.ci?.high][k], c.t?.[k], TOL, scale));
      errors.check("t", `sample ${i}`, t.statistic?.value, c.t[3], TOL, 1e-6);
      errors.check("t P", `sample ${i}`, t.p, c.t[5], TOL);
    } else expect(t.status).toBe("refused");
    const w = medianAgainstNorm(c.x, c.norm);
    if (c.w) {
      errors.check("signed rank V", `sample ${i}`, w.statistic?.value, c.w[0], TOL);
      errors.check("signed rank P", `sample ${i}`, w.p, c.w[1], TOL);
    } else expect(w.status).toBe("refused");
    const { count, n, p0, exact, z } = c.prop;
    const b = proportionAgainstNorm(count, n, p0, "exact_binomial"), s = proportionAgainstNorm(count, n, p0, "z_proportion");
    [b, s, t, w].forEach((r) => expectNoNaN(r));
    errors.check("exact binomial P", `sample ${i}`, b.p, exact[0], TOL);
    errors.check("z", `sample ${i}`, s.statistic?.value, z[0], TOL, 1e-6);
    errors.check("z P", `sample ${i}`, s.p, z[1], TOL);
    for (const [r, low, high] of [[b, exact[1], exact[2]], [s, z[2], z[3]]] as const) {
      errors.check("share low", `sample ${i}`, (r.estimates[0].ci?.low ?? NaN) + p0, low, TOL);
      errors.check("share high", `sample ${i}`, (r.estimates[0].ci?.high ?? NaN) + p0, high, TOL);
    }
  }));
});
