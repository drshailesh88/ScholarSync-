import { describe, expect, it } from "vitest";
import { fisherExact } from "../categorical";
import { anova, kruskalWallis, mannWhitney } from "../compare";
import { datasetFromColumns } from "../design";
import { fisherNetwork, tableSampler } from "../fisher";
import { rocAnalysis } from "../roc";
import { pairwisePaired, wilcoxonSignedRank } from "../paired";
import { settle, trustedDecimals } from "../support";

describe("large Fisher tables", () => {
  const hairEye = [[68, 119, 26, 7], [20, 84, 17, 94], [15, 54, 14, 10], [5, 29, 14, 16]];
  const borderline = [[20, 12, 9, 14], [8, 15, 17, 10], [11, 9, 20, 12], [9, 14, 8, 12]];

  it("simulates at least 100,000 tables and states the error", () => {
    const r = fisherExact(hairEye);
    expect(r.details.exact).toBe(false);
    expect(r.details.simulations).toBe(100_000);
    expect(r.choices.join()).toMatch(/100000 simulated tables, seed 20240101, 99% error margin ±/);
  });

  it("draws more tables when p is near 0.05, and lands on the exact answer", () => {
    const r = fisherExact(borderline);
    expect(r.details.exact).toBe(false);
    expect(r.details.simulations).toBe(1_000_000);
    const exact = fisherNetwork(borderline, 1e9);
    expect(exact).toBeCloseTo(0.0834866942, 9);
    expect(exact).toBeGreaterThan(r.details.pLow as number);
    expect(exact).toBeLessThan(r.details.pHigh as number);
    expect((r.details.pHigh as number) - (r.details.pLow as number)).toBeLessThan(0.0015);
    expect(fisherExact(borderline).p).toBe(r.p);
  }, 60000);

  it("draws tables with the right probabilities", () => {
    const tables = [
      [[3, 0, 2, 9], [1, 6, 4, 2], [5, 2, 0, 1]],
      [[250, 24], [13, 2], [13, 0], [66, 5], [14, 9], [9, 0]],
      [[180, 60, 40, 35], [9, 1, 3, 3], [14, 0, 1, 0], [1, 0, 0, 0]],
    ];
    for (const [i, t] of tables.entries()) {
      const p = fisherNetwork(t, 1e8) ?? NaN;
      const B = 200_000;
      const seen = tableSampler(t, 99 + i)(B) / B;
      expect(Math.abs(seen - p) / Math.sqrt((p * (1 - p)) / B)).toBeLessThan(4);
    }
  }, 60000);

  it("gives the same exact p however much work is allowed", () => {
    const t = [[43, 6], [21, 7], [117, 11], [20, 4], [165, 12]];
    expect(fisherNetwork(t, 1e5)).toBe(fisherNetwork(t, 1e9));
  });
});

describe("rounding noise in computed values", () => {
  it("ties equal changes", () => {
    const x = [0.3, 0.4, 1.1, 2.3, 5.1, 7.7, 8.2, 9.9, 3.3, 4.6];
    const y = [0.2, 0.3, 1.0, 2.2, 5.0, 7.6, 8.3, 9.7, 3.0, 4.2];
    const r = wilcoxonSignedRank(x, y);
    expect(r.statistic?.value).toBe(51);
    expect(r.p).toBeCloseTo(0.0149, 4);
    expect(r.details.differenceDecimals).toBe(1);
    expect(r.choices.join()).toContain("round(x - y, 1)");
    expect(r.choices.join()).toContain("R 4.6 and later");
    const many = pairwisePaired([x, y], { test: "wilcoxon_signed_rank", adjust: "none" });
    expect((many.details.comparisons as { p: number }[])[0].p).toBe(r.p);
  });

  it("says why a small tied sample is not exact, and only then", () => {
    expect(mannWhitney([1, 2, 2, 5], [3, 5, 6, 7, 8]).choices.join()).toContain("because there are equal values");
    expect(mannWhitney([1, 2, 3, 5], [4, 6, 7, 8, 9]).choices.join()).toContain("exact p-value (no ties");
  });

  it("corrects the null p-value of an AUC for ties", () => {
    const cases = [3, 3, 4, 5, 5, 6, 7, 7, 8, 9];
    const controls = [1, 2, 3, 3, 4, 4, 5, 5, 6, 7, 7, 8];
    const r = rocAnalysis(datasetFromColumns({ y: [...cases.map(() => 1), ...controls.map(() => 0)], x: [...cases, ...controls] }, { y: { kind: "binary" }, x: { kind: "continuous" } }), { outcome: "y", marker: "x" });
    // R: wilcox.test(cases, controls, exact = FALSE, correct = FALSE)$p.value
    expect(r.details.pNullRankSum as number).toBeCloseTo(0.257417344564346, 12);
  });

  it("finds the decimal places in the data", () => {
    expect(trustedDecimals([120, 80, 95])).toBe(0);
    expect(trustedDecimals([1.25, 3, 7.5])).toBe(2);
    expect(trustedDecimals([1000000.1, 999999.7])).toBe(1);
    expect(trustedDecimals([1000000.3 - 1000000.1, 1000000.2 - 1000000.1])).toBe(1);
    expect(trustedDecimals([150.5 * 0.45359237, 151 * 0.45359237])).toBeLessThanOrEqual(9);
    expect(trustedDecimals([])).toBe(0);
  });

  it("never merges values that really differ", () => {
    const sets = [
      [1.2e-9, 1.3e-9, 4e-9], // mol/L
      [1.21, 1.22, 1e12], // a wild outlier
      [1 / 3, 1 / 3 + 1e-8, 2 / 7, 1e6 / 7],
      [0.1 + 1e-7, 0.1, 0.2],
      [1e-300, 2e-300, 5e-300],
      [123456789.01, 123456789.02],
    ];
    for (const s of sets) expect(new Set(settle(s)).size).toBe(s.length);
    expect(settle([0.1 + 0.2 - 0.3, 0.5])[0]).toBe(0);
  });
});

describe("effect sizes below zero", () => {
  const near = [[1, 4, 6], [2, 3, 7], [1.5, 5, 5.5]];
  const apart = [[1, 2, 3], [4, 5, 6], [7, 8, 9]];
  it.each([["eta squared (H)", kruskalWallis], ["omega squared", anova]] as const)("shows %s as 0 and says so", (name, test) => {
    const r = test(near);
    expect(r.estimates[1].value).toBe(0);
    expect(r.choices.join()).toContain(`${name} came out slightly negative (-0.`);
    expect(test(apart).choices.join()).not.toContain("negative");
  });
});
