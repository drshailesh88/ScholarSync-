/**
 * Network meta-analysis against R's netmeta, on published networks that include
 * trials with three or more arms.
 *
 * Reference values: fixtures/netmeta-reference.json, written by
 * fixtures/netmeta-reference.R (versions are recorded in the JSON).
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { computeNMA, NMAInputError, type NMAStudy } from "../network-meta-analysis";

interface ReferenceModel {
  tau2: number;
  TE: number[][];
  seTE: number[][];
  pscore: Record<string, number>;
  split: { comparison: string; direct: number; indirect: number; p: number }[];
}
interface ReferenceNetwork {
  data: NMAStudy[];
  treatments: string[];
  multiArmTrials: number;
  Q: number;
  df: number;
  Qhet: number;
  dfHet: number;
  pHet: number;
  Qinc: number;
  dfInc: number;
  pInc: number;
  fixed: ReferenceModel;
  random: ReferenceModel;
}

const { versions: _versions, ...networks } = JSON.parse(
  readFileSync(path.join(__dirname, "fixtures/netmeta-reference.json"), "utf8")
) as Record<string, ReferenceNetwork>;

/** toBeCloseTo(x, 5) means |difference| < 0.000005. */
const DECIMALS = 5;
const Z = 1.959963984540054;

describe.each(Object.entries(networks))("%s matches netmeta", (_name, reference) => {
  it("has multi-arm trials", () => {
    expect(reference.multiArmTrials).toBeGreaterThan(0);
  });

  it.each(["fixed", "random"] as const)("%s effects", (model) => {
    const expected = reference[model];
    const result = computeNMA(reference.data, model);
    expect([...result.treatments].sort()).toEqual([...reference.treatments].sort());
    expect(result.tau2).toBeCloseTo(expected.tau2, DECIMALS);

    reference.treatments.forEach((a, row) => {
      reference.treatments.forEach((b, col) => {
        if (a === b) return;
        const i = result.treatments.indexOf(a);
        const j = result.treatments.indexOf(b);
        const effect = expected.TE[row][col];
        const se = expected.seTE[row][col];
        expect(result.leagueTable[i][j]).toBeCloseTo(effect, DECIMALS);
        expect(result.leagueTableCI[i][j].lower).toBeCloseTo(effect - Z * se, DECIMALS);
        expect(result.leagueTableCI[i][j].upper).toBeCloseTo(effect + Z * se, DECIMALS);
      });
    });

    for (const { treatment, score } of result.pScores) {
      expect(score).toBeCloseTo(expected.pscore[treatment], DECIMALS);
    }
  });

  it.each(["fixed", "random"] as const)("%s direct against indirect evidence", (model) => {
    const result = computeNMA(reference.data, model);
    const expected = new Map(
      reference[model].split.map((s) => [s.comparison.split(":").sort().join(" vs "), s])
    );
    expect(result.inconsistency.map((r) => r.comparison).sort()).toEqual(
      [...expected.keys()].sort()
    );
    for (const row of result.inconsistency) {
      const s = expected.get(row.comparison)!;
      const sign = s.comparison.split(":").join(" vs ") === row.comparison ? 1 : -1;
      expect(row.direct).toBeCloseTo(sign * s.direct, DECIMALS);
      expect(row.indirect).toBeCloseTo(sign * s.indirect, DECIMALS);
      expect(row.pValue).toBeCloseTo(s.p, DECIMALS);
    }
  });

  it("splits Q into heterogeneity and inconsistency", () => {
    const { q } = computeNMA(reference.data, "fixed");
    expect(q!.total.Q).toBeCloseTo(reference.Q, DECIMALS);
    expect(q!.total.df).toBe(reference.df);
    expect(q!.heterogeneity.Q).toBeCloseTo(reference.Qhet, DECIMALS);
    expect(q!.heterogeneity.df).toBe(reference.dfHet);
    expect(q!.heterogeneity.pValue).toBeCloseTo(reference.pHet, DECIMALS);
    expect(q!.inconsistency.Q).toBeCloseTo(reference.Qinc, DECIMALS);
    expect(q!.inconsistency.df).toBe(reference.dfInc);
    expect(q!.inconsistency.pValue).toBeCloseTo(reference.pInc, DECIMALS);
  });
});

/** All pairs of one trial, from its arm means and arm variances. */
function trial(studyId: string, arms: Record<string, [mean: number, variance: number]>): NMAStudy[] {
  const names = Object.keys(arms);
  return names.flatMap((a, i) =>
    names.slice(i + 1).map((b) => ({
      studyId,
      treatment1: a,
      treatment2: b,
      effect: arms[a][0] - arms[b][0],
      se: Math.sqrt(arms[a][1] + arms[b][1]),
    }))
  );
}

describe("a single trial with several arms", () => {
  it("gives back exactly what the trial reported", () => {
    const rows = trial("T", { A: [1, 0.1], B: [0.4, 0.2], C: [0, 0.3], D: [-1, 0.05] });
    const result = computeNMA(rows, "random");
    for (const row of rows) {
      const i = result.treatments.indexOf(row.treatment1);
      const j = result.treatments.indexOf(row.treatment2);
      const { lower, upper } = result.leagueTableCI[i][j];
      expect(result.leagueTable[i][j]).toBeCloseTo(row.effect, 10);
      expect((upper - lower) / (2 * Z)).toBeCloseTo(row.se, 10);
    }
    expect(result.tau2).toBe(0);
    expect(result.inconsistency).toEqual([]);
    expect(result.q!.total).toMatchObject({ df: 0, pValue: 1 });
  });

  it("counts the trial once per treatment, not once per pair", () => {
    const { networkGeometry } = computeNMA(
      trial("T", { A: [1, 0.1], B: [0.4, 0.2], C: [0, 0.3] }),
      "fixed"
    );
    expect(networkGeometry.nodes.map((n) => n.size)).toEqual([1, 1, 1]);
  });
});

describe("trials that all compare the same arms", () => {
  it("does not make up indirect evidence out of slightly different arm sizes", () => {
    // netmeta 3.3-1: netsplit() gives no indirect estimate for any of the three pairs
    const rows = [
      ...trial("T1", { A: [0.3, 0.02], B: [0, 0.02], C: [0.1, 0.02] }),
      ...trial("T2", { A: [-0.2, 0.0303], B: [0.2, 0.03], C: [0.1, 0.03] }),
    ];
    expect(computeNMA(rows, "fixed").inconsistency).toEqual([]);
  });
});

describe("input that cannot be analysed is refused, not guessed", () => {
  const complete = trial("Big", { A: [1, 0.1], B: [0.4, 0.2], C: [0, 0.3] });

  it("names the pairs missing from a multi-arm trial", () => {
    const run = () => computeNMA(complete.slice(0, 2), "fixed");
    expect(run).toThrow(NMAInputError);
    expect(run).toThrow(/"Big" has 3 arms.*B vs C/);
  });

  it("refuses a pair entered twice in a multi-arm trial", () => {
    expect(() => computeNMA([...complete, complete[0]], "fixed")).toThrow(/A vs B.*more than once/);
  });

  it("refuses effects that contradict each other within a trial", () => {
    const rows = complete.map((r, i) => (i === 0 ? { ...r, effect: r.effect + 1 } : r));
    expect(() => computeNMA(rows, "fixed")).toThrow(/"Big".*do not add up/);
  });

  it("accepts effects and standard errors rounded to two decimals", () => {
    const rows = complete.map((r) => ({
      ...r,
      effect: Math.round(r.effect * 100) / 100 + 0.005,
      se: Math.round(r.se * 100) / 100,
    }));
    expect(() => computeNMA(rows, "fixed")).not.toThrow();
  });

  it("refuses standard errors no trial could produce", () => {
    const rows = complete.map((r, i) => ({ ...r, se: [0.1, 0.1, 0.5][i] }));
    expect(() => computeNMA(rows, "fixed")).toThrow(/standard errors of study "Big"/);
  });
});

describe("general behaviour", () => {
  it("still treats repeated rows of a two-arm trial as separate strata", () => {
    const row = { treatment1: "A", treatment2: "B", se: 0.2 };
    const rows = [
      { studyId: "S", ...row, effect: 0.2 },
      { studyId: "S", ...row, effect: 0.4 },
    ];
    const result = computeNMA(rows, "fixed");
    expect(result.leagueTable[0][1]).toBeCloseTo(0.3, 10);
    expect(result.leagueTableCI[0][1].upper).toBeCloseTo(0.3 + Z * 0.2 * Math.SQRT1_2, 10);
  });

  it.each([1e-6, 1e6])("does not depend on the unit of measurement (x %s)", (scale) => {
    const { data } = networks.Senn2013;
    const base = computeNMA(data, "random");
    const scaled = computeNMA(
      data.map((r) => ({ ...r, effect: r.effect * scale, se: r.se * scale })),
      "random"
    );
    expect(scaled.leagueTable[0][1] / scale).toBeCloseTo(base.leagueTable[0][1], 8);
    expect(scaled.leagueTableCI[0][1].upper / scale).toBeCloseTo(
      base.leagueTableCI[0][1].upper,
      8
    );
  });

  it("can rank treatments when a lower value is better", () => {
    const { data, treatments } = networks.Senn2013;
    const high = computeNMA(data, "random").pScores;
    const low = computeNMA(data, "random", { lowerIsBetter: true }).pScores;
    expect(low.map((s) => s.treatment)).toEqual(high.map((s) => s.treatment).reverse());
    expect(low).toHaveLength(treatments.length);
  });
});
