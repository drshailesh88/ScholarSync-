/**
 * Tests for trend across 3 to 8 ordered groups on random data sets with ties, tiny
 * groups, empty cells and unequal spreads, against R: prop.trend.test(), coin,
 * lm() with contr.poly(), sandwich, DescTools and PMCMRplus.
 */
import { afterAll, describe, expect, it } from "vitest";
import fixture from "../../../../../eval/results-chapter/r-fixtures/trend-random.json";
import type { StatResult } from "../../types";
import { jonckheereTerpstra, linearByLinear, linearContrast, trendInProportions } from "../trend";
import { Errors, expectNoNaN } from "./model-fixture";

const TOL = 1e-6;
const errors = new Errors();
afterAll(() => errors.report(`${fixture.sets.length} sets of groups, worst relative errors`));

interface Mean { slope: number; se: number; t: number; p: number; df: number; low: number; high: number }
interface Case {
  seed: number; n: number[]; scores: number[]; kind: string; x: number[][]; events: number[]; table: number[][]; rows: number[];
  share?: { chi: number; p: number; exact?: number };
  category?: { chi: number; p: number; r: number };
  mean?: Mean; welch?: Mean;
  rank?: { z: number; p: number; tau: number; J: number; exact?: number };
}
const towards = (v: number): string => (Math.abs(v) < 1e-12 ? "none" : v > 0 ? "up" : "down");

describe("tests for trend against R", () => {
  for (const c of fixture.sets as unknown as Case[]) {
    it(`${c.n.length} groups, ${c.kind}, seed ${c.seed}`, () => {
      const { scores } = c;
      const at = `seed ${c.seed}`;
      const ran = (r: StatResult): StatResult => { expect(r.status, `${at} ${r.refusal ?? ""}`).toBe("ok"); expectNoNaN(r); return r; };
      // A statistic near zero is what is left after subtraction, so it is judged against one unit.
      const near = (kind: string, got: number | undefined, want: number): void => errors.check(kind, at, got, want, TOL, 1);

      if (!c.share) expect(trendInProportions(c.events, c.n, { scores }).status, at).toBe("refused");
      else {
        const r = ran(trendInProportions(c.events, c.n, { scores }));
        near("proportions z squared", (r.statistic?.value ?? NaN) ** 2, c.share.chi);
        errors.check("proportions P", at, r.p, c.share.p, TOL);
        const exact = ran(trendInProportions(c.events, c.n, { scores, exact: true }));
        expect(exact.statistic).toEqual(r.statistic);
        if (c.share.exact !== undefined) { expect(exact.details.exact).toBe(true); errors.check("proportions exact P", at, exact.p, c.share.exact, TOL); }
      }

      const l = linearByLinear(c.table, { scores, rowScores: c.rows });
      if (!c.category) expect(l.status, at).toBe("refused");
      else {
        ran(l);
        near("categories chi-square", l.statistic?.value, c.category.chi);
        errors.check("categories P", at, l.p, c.category.p, TOL);
        near("categories r", l.estimates[0].value, c.category.r);
        expect(l.details.direction, at).toBe(towards(c.category.r));
      }

      for (const equal of [true, false]) {
        const want = equal ? c.mean : c.welch;
        const kind = equal ? "contrast" : "Welch contrast";
        const r = linearContrast(c.x, { scores, equal });
        if (!want) { expect(r.status, `${at} ${kind}`).toBe("refused"); continue; }
        ran(r);
        const [e] = r.estimates;
        near(`${kind} t`, r.statistic?.value, want.t);
        errors.check(`${kind} df`, at, r.statistic?.df as number, want.df, TOL);
        errors.check(`${kind} P`, at, r.p, want.p, TOL);
        errors.check(`${kind} slope`, at, e.value, want.slope, TOL, want.se);
        errors.check(`${kind} limits`, at, e.ci?.low, want.low, TOL, want.se);
        errors.check(`${kind} limits`, at, e.ci?.high, want.high, TOL, want.se);
      }

      const j = jonckheereTerpstra(c.x, { scores });
      if (!c.rank) { expect(j.status, at).toBe("refused"); return; }
      ran(j);
      near("ranks z", j.statistic?.value, c.rank.z);
      errors.check("ranks J", at, j.details.J as number, c.rank.J, TOL);
      near("ranks tau-b", j.estimates[0].value, c.rank.tau);
      expect(j.details.exact, at).toBe(c.rank.exact !== undefined);
      errors.check("ranks P", at, jonckheereTerpstra(c.x, { scores, mode: "asymptotic" }).p, c.rank.p, TOL);
      if (c.rank.exact !== undefined) errors.check("ranks exact P", at, j.p, c.rank.exact, TOL);
      expect(j.details.direction, at).toBe(towards(c.rank.tau));
    });
  }
});

describe("tests for trend by hand", () => {
  it("counts every ordering of four patients in three groups", () => {
    // 12 ways to share four values out as 1, 1 and 2; one gives J = 5 and none a J of more.
    const r = jonckheereTerpstra([[1], [2], [3, 4]]);
    expect(r.details.J).toBe(5);
    expect(r.p).toBeCloseTo(2 / 12, 12);
  });
  it("finds the same trend, turned round, when the values are turned round", () => {
    const x = [[3.1, 4.7, 5.2], [5.9, 6.4], [7.7, 6.1, 9.3, 8.8]];
    const back = x.map((g) => g.map((v) => -v));
    for (const f of [(g: number[][]) => linearContrast(g), (g: number[][]) => linearContrast(g, { equal: false }), (g: number[][]) => jonckheereTerpstra(g)]) {
      const [a, b] = [f(x), f(back)];
      expect(a.details.direction).toBe("up");
      expect(b.details.direction).toBe("down");
      expect(b.p).toBeCloseTo(a.p ?? NaN, 10);
    }
  });
  it("says there is no direction when the ends are alike", () => {
    expect(linearContrast([[1, 3], [5, 7], [1, 3]]).details.direction).toBe("none");
    expect(jonckheereTerpstra([[1, 3], [5, 7], [1, 3]]).details.direction).toBe("none");
    expect(trendInProportions([2, 5, 2], [10, 10, 10]).details.direction).toBe("none");
    expect(trendInProportions([2, 5, 2], [10, 10, 10], { exact: true }).p).toBe(1);
  });
  it("gives a plain reason instead of a number when there is no trend to test", () => {
    const reasons = [
      linearContrast([[1, 2], [3, 4]]), linearContrast([[1], [2], [3]]), linearContrast([[2, 2], [3, 3], [4, 4]]), linearContrast([[1, 2], [3], [4, 5]], { equal: false }),
      jonckheereTerpstra([[1], [2]]), jonckheereTerpstra([[2, 2], [2], [2]]), jonckheereTerpstra([[1], [], [2]]),
      trendInProportions([0, 0, 0], [5, 5, 5]), trendInProportions([1, 2], [5, 5]), trendInProportions([1, 0, 2], [5, 0, 5]),
      linearByLinear([[4, 5, 6]]), linearByLinear([[1, 2], [3, 4]]), linearContrast([[1, 2], [2, 4], [3, 5]], { scores: [1, 3, 2] }),
    ];
    for (const r of reasons) { expect(r.status).toBe("refused"); expect(r.refusal).toMatch(/^[A-Z].*\.$/); expectNoNaN(r); }
  });
  it("stays exact with many events and falls back, and says so, when there is too much to count", () => {
    const big = trendInProportions([900, 850, 3], [1800, 1700, 9], { exact: true });
    expect(big.details.exact).toBe(false);
    expect(big.choices.join(" ")).toMatch(/too many patients to count/);
    expect(big.p).toBe(big.details.asymptoticP);
  });
});
