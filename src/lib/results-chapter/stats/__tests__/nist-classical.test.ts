import { describe, expect, it } from "vitest";
import { anova } from "../compare";
import { summarise } from "../descriptive";
import fixture from "./fixtures/nist-classical.json";

interface Packed {
  distinct?: number[];
  codes?: string;
  values?: number[];
}
const unpack = (p: Packed): number[] =>
  p.values ?? [...(p.codes ?? "")].map((c) => (p.distinct ?? [])[parseInt(c, 36)]);
const rel = (got: number, want: number): number =>
  want === 0 ? Math.abs(got) : Math.abs(got - want) / Math.abs(want);

/** One-way ANOVA in exact arithmetic on the stored doubles (all are multiples of 2^-13 here). */
function exactAnova(groups: number[][]): { ssB: number; ssW: number; F: number } {
  const SCALE = 2 ** 13;
  const G = groups.map((g) => g.map((v) => BigInt(v * SCALE)));
  const base = G[0][0];
  const D = G.map((g) => g.map((v) => v - base));
  const add = (x: bigint[]): bigint => x.reduce((a, b) => a + b, BigInt(0));
  const n = groups[0].length; // the NIST sets are balanced
  const k = groups.length;
  const T = D.map(add);
  const all = add(T);
  // Everything over the common denominator n * k.
  const sq = add(D.map((g) => add(g.map((v) => v * v))));
  const between = BigInt(k) * add(T.map((t) => t * t)) - all * all; // / (n k)
  const within = BigInt(n) * sq - add(T.map((t) => t * t)); // / n
  const ssB = Number(between) / (n * k) / SCALE ** 2;
  const ssW = Number(within) / n / SCALE ** 2;
  return { ssB, ssW, F: ssB / (k - 1) / (ssW / (n * k - k)) };
}

describe("NIST StRD univariate summaries", () => {
  for (const s of fixture.univariate) {
    it(s.name, () => {
      const r = summarise(unpack(s.data));
      expect(r?.n).toBe(s.n);
      const em = rel(r?.mean ?? NaN, s.mean);
      const es = rel(r?.sd ?? NaN, s.sd);
      if (process.env.STATS_REPORT) console.log(`${s.name}: mean ${em.toExponential(1)}, SD ${es.toExponential(1)}`);
      expect(em).toBeLessThan(1e-14);
      // NumAcc4 is 1e7 + 0.1: the stored doubles themselves carry the 1e-8.
      expect(es).toBeLessThan(s.name === "NumAcc4" ? 1e-7 : s.name === "NumAcc3" ? 1e-9 : 1e-13);
    });
  }
});

describe("NIST StRD one-way ANOVA", () => {
  for (const s of fixture.anova) {
    it(s.name, () => {
      const groups = s.groups.map((g) => unpack(g));
      const r = anova(groups);
      const d = r.details as Record<string, number>;
      const errs = {
        ssB: rel(d.ssBetween, s.ssB),
        ssW: rel(d.ssWithin, s.ssW),
        F: rel(r.statistic?.value ?? NaN, s.F),
        r2: rel(r.estimates[0].value, s.r2),
        residualSD: rel(d.residualSD, s.residualSD),
      };
      const worst = Math.max(...Object.values(errs));
      if (process.env.STATS_REPORT) console.log(`${s.name}: ANOVA worst ${worst.toExponential(1)}`);
      expect(r.statistic?.df).toEqual([s.dfB, s.dfW]);
      if (/SmLs0[789]/.test(s.name)) {
        // Data are 1e12 + 0.1: a double cannot hold them to better than 1e-4, so no
        // program reading doubles reaches the certified digits. Check instead that
        // we lose nothing beyond that, against exact arithmetic on the doubles.
        const x = exactAnova(groups);
        expect(rel(d.ssBetween, x.ssB)).toBeLessThan(1e-12);
        expect(rel(d.ssWithin, x.ssW)).toBeLessThan(1e-12);
        expect(rel(r.statistic?.value ?? NaN, x.F)).toBeLessThan(1e-12);
      } else {
        expect(worst).toBeLessThan(/SmLs0[456]|AtmWtAg/.test(s.name) ? 1e-8 : 1e-12);
      }
    });
  }
});
