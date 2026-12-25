import { describe, expect, it } from "vitest";
import { blandAltman, cohenKappa, cronbachAlpha, fleissKappa, icc, kappaFromRatings } from "../agreement";
import {
  chiSquare,
  chiSquareGof,
  cochranArmitage,
  crossTab,
  fisherExact,
  riskMeasures,
  smdCategorical,
  smdContinuous,
} from "../categorical";
import { anova, kruskalWallis, mannWhitney, oneSampleT, postHoc, tTest, welchAnova, type PostHocMethod } from "../compare";
import { kendall, pearson, spearman } from "../correlation";
import { bartlett, describe as summary, levene, quantile, shapiroWilk, varianceRatio } from "../descriptive";
import { cochranQ, friedman, mcnemar, pairedT, pairwisePaired, rmAnova, wilcoxonSignedRank } from "../paired";
import type { StatResult } from "../../types";

type Nums = (number | null)[];

/** Paths of every NaN inside a result. */
function nans(v: unknown, path = ""): string[] {
  if (typeof v === "number") return Number.isNaN(v) ? [path] : [];
  if (v !== null && typeof v === "object") return Object.entries(v).flatMap(([k, w]) => nans(w, `${path}.${k}`));
  return [];
}
function sane(r: StatResult, what: string): void {
  expect(nans(r), what).toEqual([]);
  if (r.p !== undefined) {
    expect(r.p, what).toBeGreaterThanOrEqual(0);
    expect(r.p, what).toBeLessThanOrEqual(1);
  }
  if (r.status === "refused") {
    expect(r.refusal, what).toMatch(/^[A-Z].{10,}\.$/);
    expect(r.p, what).toBeUndefined();
    expect(r.estimates, what).toEqual([]);
  } else expect(r.choices.length, `${what} states its choices`).toBeGreaterThan(0);
  for (const e of r.estimates) if (e.ci) expect(e.ci.low, `${what} ${e.name}`).toBeLessThanOrEqual(e.ci.high);
}

const columns: Record<string, Nums> = {
  empty: [],
  allMissing: [null, null, null],
  single: [4],
  two: [1, 2],
  constant: [5, 5, 5, 5, 5],
  constantDecimal: [0.1, 0.1, 0.1, 0.1, 0.1],
  zeros: [0, 0, 0, 0, 0],
  almost: [5, 5, 5, 5, 6],
  line: [1, 2, 3, 4, 5],
  shifted: [3, 4, 5, 6, 7],
  holes: [1, null, 3, null, 9],
  huge: [1e300, 2e300, 3e300, 1e300, 5e300],
  tiny: [1e-200, 3e-200, 2e-200, 5e-200, 4e-200],
  binary: [0, 1, 1, 0, 1],
  normalish: [2.1, 3.4, 1.9, 5.6, 4.4],
};
const names = Object.keys(columns);

describe("never NaN, always a plain reason", () => {
  it("one column", () => {
    for (const a of names) {
      sane(summary(columns[a]), `describe ${a}`);
      sane(shapiroWilk(columns[a]), `shapiro ${a}`);
      sane(oneSampleT(columns[a], 3), `one-sample ${a}`);
    }
  });

  it("two columns", () => {
    for (const a of names) {
      for (const b of names) {
        const x = columns[a];
        const y = columns[b];
        const id = `${a} / ${b}`;
        sane(tTest(x, y), `welch ${id}`);
        sane(tTest(x, y, { variant: "student" }), `student ${id}`);
        for (const mode of ["auto", "exact", "asymptotic"] as const) {
          sane(mannWhitney(x, y, { mode }), `mann-whitney ${mode} ${id}`);
          sane(wilcoxonSignedRank(x, y, { mode }), `signed rank ${mode} ${id}`);
        }
        sane(pairedT(x, y), `paired t ${id}`);
        sane(pearson(x, y), `pearson ${id}`);
        sane(spearman(x, y), `spearman ${id}`);
        sane(kendall(x, y), `kendall ${id}`);
        sane(varianceRatio(x, y), `variance ratio ${id}`);
        sane(blandAltman(x, y), `bland-altman ${id}`);
        sane(smdContinuous(x, y), `smd ${id}`);
      }
    }
  });

  it("three columns", () => {
    for (const a of names) {
      for (const b of names) {
        if (a > b) continue; // order adds nothing here
        const g = [columns[a], columns[b], columns.normalish];
        const id = `${a} / ${b}`;
        for (const f of [anova, welchAnova, kruskalWallis, levene, bartlett, friedman, icc, cronbachAlpha, cochranQ, rmAnova]) {
          sane(f(g), `${f.name} ${id}`);
        }
        for (const method of ["tukey", "games_howell", "bonferroni", "holm", "lsd", "dunn"] as PostHocMethod[]) {
          sane(postHoc(g, { method }), `${method} ${id}`);
        }
        sane(rmAnova(g, { group: ["a", "a", "b", "b", "b"] }), `mixed ${id}`);
        sane(pairwisePaired(g, { test: "wilcoxon_signed_rank" }), `pairwise ${id}`);
        sane(fleissKappa(g), `fleiss ${id}`);
      }
    }
  }, 60000);

  it("count tables", () => {
    const tables = [
      [[0, 0], [0, 0]],
      [[5, 0], [7, 0]],
      [[5, 6], [0, 0]],
      [[5, 0], [0, 6]],
      [[1, 0], [0, 0]],
      [[1, 0], [0, 1]],
      [[3, 4], [5, 6]],
      [[0, 9], [4, 0]],
      [[1.5, 2], [3, 4]],
      [[-1, 2], [3, 4]],
      [[1, 2, 0], [3, 4, 0]],
      [[1, 0, 0], [0, 2, 0], [0, 0, 3]],
      [[1, 2, 3]],
      [[]],
      [],
    ];
    for (const t of tables) {
      const id = JSON.stringify(t);
      sane(chiSquare(t), `chi ${id}`);
      sane(chiSquare(t, { yates: true }), `yates ${id}`);
      sane(fisherExact(t), `fisher ${id}`);
      sane(riskMeasures(t), `risk ${id}`);
      sane(riskMeasures(t, { zeroCorrection: false }), `risk uncorrected ${id}`);
      for (const variant of ["corrected", "uncorrected", "exact"] as const) sane(mcnemar(t, { variant }), `mcnemar ${id}`);
      for (const weights of ["none", "linear", "quadratic"] as const) sane(cohenKappa(t, { weights }), `kappa ${id}`);
      if (t.length === 2) {
        sane(smdCategorical(t[0], t[1]), `smd ${id}`);
        sane(cochranArmitage(t[0], t[1]), `trend ${id}`);
      }
      if (t.length) sane(chiSquareGof(t[0]), `gof ${id}`);
    }
  });
});

describe("choices a reader could dispute", () => {
  const a = [12, 15, 11, 19, 22, 13, 15];
  const b = [18, 21, 25, 19, 30, 24];

  it("drops missing values and says how many", () => {
    const r = tTest([...a, null, null], [null, ...b]);
    expect(r.n).toBe(13);
    expect(r.details.missing).toBe(3);
    expect(r.p).toBe(tTest(a, b).p);
  });

  it("offers both the R and the SPSS p-value for Mann-Whitney", () => {
    const r = mannWhitney(a, b);
    const spss = mannWhitney(a, b, { continuity: false });
    expect(r.p).toBe(r.details.pAsymptoticCorrected);
    expect(spss.p).toBe(r.details.pAsymptotic);
    expect(r.choices.join()).toContain("continuity correction: yes");
    expect(spss.choices.join()).toContain("continuity correction: no");
  });

  it("offers both quartile definitions", () => {
    expect(quantile([1, 2, 3, 4, 5, 6], 0.25)).toBe(2.25);
    expect(quantile([1, 2, 3, 4, 5, 6], 0.25, 6)).toBe(1.75);
  });

  it("simulates a table too large to enumerate, says so, and repeats itself", () => {
    const t = [[6, 9, 5, 7], [4, 11, 9, 6], [10, 3, 8, 8], [5, 7, 12, 4]];
    const exact = fisherExact(t);
    const one = fisherExact(t, { maxWork: 1000, simulations: 40000, seed: 7 });
    expect(exact.details.exact).toBe(true);
    expect(one.details.exact).toBe(false);
    expect(one.warnings.join()).toContain("simulation of 40000 tables");
    expect(one.choices.join()).toContain("seed 7");
    expect(one.p).toBe(fisherExact(t, { maxWork: 1000, simulations: 40000, seed: 7 }).p);
    expect(exact.p).toBeGreaterThan(one.details.pLow as number);
    expect(exact.p).toBeLessThan(one.details.pHigh as number);
  });

  it("warns when expected counts are too small for chi-square", () => {
    const r = chiSquare([[1, 9], [8, 3]]);
    expect(r.assumptions[0].passed).toBe(false);
    expect(r.warnings.join()).toContain("Fisher's exact test");
  });

  it("applies the sphericity correction that Mauchly's test calls for", () => {
    const wide = [[1, 2, 3, 4, 5, 6, 7, 8], [2, 3, 4, 5, 6, 7, 8, 9.1], [1, 9, 2, 14, 3, 20, 4, 30]];
    const r = rmAnova(wide);
    expect(r.details.correctionUsed).toBe("greenhouse_geisser");
    expect(rmAnova(wide, { correction: "none" }).statistic?.df).toEqual([2, 14]);
  });

  it("keeps unused categories when weighting kappa", () => {
    const x = [1, 2, 4, 4, 2, 1, 1, null];
    const y = [1, 2, 4, 2, 2, 2, 4, 1];
    const r = kappaFromRatings(x, y, { weights: "linear", levels: [1, 2, 3, 4] });
    expect(r.details.missing).toBe(1);
    expect(r.estimates[0].value).not.toBeCloseTo(kappaFromRatings(x, y, { weights: "linear" }).estimates[0].value, 3);
  });

  it("cross-tabulates with missing values left out", () => {
    expect(crossTab(["a", "b", null, "a"], [1, 0, 1, 1])).toEqual({ table: [[0, 2], [1, 0]], rowLevels: ["a", "b"], colLevels: [0, 1], missing: 1 });
  });
});
