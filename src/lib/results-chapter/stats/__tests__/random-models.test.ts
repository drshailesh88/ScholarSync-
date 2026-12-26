/**
 * Small random data sets with rare categories, empty cells, ties, holes and
 * separation. The engine must agree with R on every number, and on which
 * models have no finite answer.
 */
import { afterAll, describe, expect, it } from "vitest";
import fixture from "../../../../../eval/results-chapter/r-fixtures/models-random.json";
import type { StatResult } from "../../types";
import { datasetFromColumns } from "../design";
import { logisticRegression, poissonRegression } from "../regression";
import { coxRegression, type PhTestRow } from "../survival";
import { coefs, Errors, expectNoNaN, terms, toDataset, type FixtureData } from "./model-fixture";

const TOL = 1e-6;
const errors = new Errors();
afterAll(() => errors.report("random data sets, worst relative errors"));

interface RFit {
  b: (number | null)[];
  se: (number | null)[];
}

const beyondWriting = (w: RFit) => w.b.some((b, i) => Math.abs(b ?? 0) + 4 * (w.se[i] ?? 0) >= 690);

function compare(kind: string, where: string, r: StatResult, want: RFit): void {
  // A ratio per whole unit beyond what a computer can hold is declined, with advice on units.
  if (beyondWriting(want)) {
    expect(r.refusal, where).toMatch(/too extreme to write down/);
    return;
  }
  const rows = coefs(r);
  expect(rows.length, `${where} ${kind} columns`).toBe(want.b.length);
  rows.forEach((x, i) => {
    // An estimate near zero is judged against its standard error.
    errors.check(`${kind} coefficient`, `${where}[${i}]`, x.estimate, want.b[i], TOL, want.se[i] ?? 0);
    errors.check(`${kind} se`, `${where}[${i}]`, x.se, want.se[i], TOL);
  });
}

describe("random data sets against R", () => {
  for (const c of fixture.random) {
    const where = `seed ${c.seed}`;
    const ds = toDataset(c.data as unknown as FixtureData);
    const predictors = terms(c.terms);
    it(where, () => {
      if (c.glm) {
        const r = logisticRegression(ds, { outcome: "y", predictors, allowOverfit: true });
        expectNoNaN(r);
        expect(Boolean(r.details.separation), `${where}: separation, as detectseparation finds it`).toBe(c.glm.sep);
        if (c.glm.sep) {
          expect(r.status).toBe("refused");
          const firth = logisticRegression(ds, { outcome: "y", predictors, allowOverfit: true, firth: true });
          expect(coefs(firth).every((x) => x.profileCi !== undefined)).toBe(true);
        } else compare("logistic", where, r, c.glm);
      }
      if (c.cox) {
        const r = coxRegression(ds, { time: "t", event: "e", predictors, allowOverfit: true });
        expectNoNaN(r);
        if (c.cox.inf) expect(r.status, `${where}: R warns of an infinite hazard ratio`).toBe("refused");
        else if (r.status === "refused" && !beyondWriting(c.cox)) expect(r.refusal).toMatch(/does not differ between the patients who were still being followed/);
        else {
          compare("Cox", where, r, c.cox);
          if (c.cox.zph && r.status === "ok") {
            const z = r.details.proportionalHazards as PhTestRow[];
            z.forEach((x, i) => errors.check("cox.zph", `${where} ${x.term}`, x.chiSquare, (c.cox.zph as number[])[i], TOL, 0.01));
          }
        }
      }
      if (c.pois) {
        const r = poissonRegression(ds, { outcome: "k", predictors, allowOverfit: true });
        expectNoNaN(r);
        // R drives the fitted count of a group without events towards zero and stops somewhere around exp(-30).
        if (c.pois.zero) expect(r.status).toBe("refused");
        else compare("Poisson", where, r, c.pois);
      }
    });
  }
});

describe("measurements in unsuitable units", () => {
  const n = 80;
  const event = Array.from({ length: n }, (_, i) => (i % 5 < 2 ? 1 : 0));
  // Varies by about 0.0002, so a "one unit" ratio is astronomically large.
  const x = Array.from({ length: n }, (_, i) => 0.001 + 1e-4 * Math.sin(i * 1.7) + 1e-4 * event[i]);
  const time = Array.from({ length: n }, (_, i) => 10 + ((i * 7) % 23) - 5 * event[i]);
  const ds = datasetFromColumns({ x, event, time }, { x: { kind: "continuous" }, event: { kind: "binary" }, time: { kind: "continuous" } });
  it("asks for smaller units instead of printing infinity", () => {
    for (const r of [logisticRegression(ds, { outcome: "event", predictors: ["x"] }), coxRegression(ds, { time: "time", event: "event", predictors: ["x"] })]) {
      expect(r.refusal).toMatch(/one whole unit of "x" is too extreme/);
      expectNoNaN(r);
    }
  });
});
