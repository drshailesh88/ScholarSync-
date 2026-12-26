import { describe, expect, it } from "vitest";
import {
  cholesky,
  findAliased,
  fromRows,
  leastSquares,
  matrix,
  multiply,
  powerTerms,
  symmetricEigen,
  symmetricInverse,
  symmetricSolve,
  transpose,
  type Matrix,
} from "../matrix";
import nist from "../../../../../eval/results-chapter/r-fixtures/nist-lls.json";

interface NistSet {
  intercept: boolean;
  degree: number | null;
  coefficients: { estimate: number; se: number }[];
  residualSd: number;
  r2: number;
  f: number | null;
  rss: number;
  y: number[];
  x: number[][];
}

function design(set: NistSet): { x: Matrix; low: Matrix } {
  const n = set.y.length;
  const cols: { hi: Float64Array; lo: Float64Array }[] = [];
  if (set.intercept) cols.push(powerTerms(set.x.map(() => 1), 1));
  if (set.degree !== null) {
    const x = set.x.map((r) => r[0]);
    for (let d = 1; d <= set.degree; d++) cols.push(powerTerms(x, d));
  } else set.x[0].forEach((_, j) => cols.push(powerTerms(set.x.map((r) => r[j]), 1)));
  const x = matrix(n, cols.length);
  const low = matrix(n, cols.length);
  cols.forEach((c, j) => {
    for (let i = 0; i < n; i++) {
      x.data[i * cols.length + j] = c.hi[i];
      low.data[i * cols.length + j] = c.lo[i];
    }
  });
  return { x, low };
}

const rel = (got: number, want: number) => (want === 0 ? Math.abs(got) : Math.abs(got - want) / Math.abs(want));

describe("NIST StRD linear regression, certified values", () => {
  for (const [name, raw] of Object.entries(nist)) {
    it(name, () => {
      const set = raw as NistSet;
      const { x, low } = design(set);
      const fit = leastSquares(x, set.y, { xLow: low, tolerance: 1e-14 });
      const df = set.y.length - x.cols;
      const sd = Math.sqrt(fit.rss / df);
      expect(fit.rank).toBe(x.cols);
      let worst = 0;
      set.coefficients.forEach((c, j) => {
        worst = Math.max(
          worst,
          rel(fit.coefficients[j], c.estimate),
          rel(sd * Math.sqrt(fit.unscaledCovariance.data[j * x.cols + j]), c.se),
        );
      });
      worst = Math.max(worst, rel(sd, set.residualSd));
      if (process.env.SHOW_ERRORS) console.log(name, worst.toExponential(1));
      expect(worst).toBeLessThan(1e-12);
    });
  }
});

describe("matrix basics", () => {
  const a = fromRows([
    [4, 2, 0.6],
    [2, 5, 1.5],
    [0.6, 1.5, 3],
  ]);
  it("inverts, solves and gives the log-determinant", () => {
    const inv = symmetricInverse(a)!;
    const id = multiply(a, inv.inverse);
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) expect(id.data[i * 3 + j]).toBeCloseTo(i === j ? 1 : 0, 13);
    // det = 4(15-2.25) - 2(6-0.9) + 0.6(3-3) = 40.8
    expect(inv.logDet).toBeCloseTo(Math.log(40.8), 13);
    const x = symmetricSolve(a, [1, 2, 3])!;
    expect(4 * x[0] + 2 * x[1] + 0.6 * x[2]).toBeCloseTo(1, 13);
    const l = cholesky(a)!;
    expect(Array.from(multiply(l, transpose(l)).data)).toEqual(
      Array.from(a.data, (v) => expect.closeTo(v, 13)),
    );
  });
  it("returns null, not NaN, for a singular matrix", () => {
    expect(symmetricInverse(fromRows([[1, 1], [1, 1]]))).toBeNull();
    expect(symmetricInverse(fromRows([[1, 0], [0, 0]]))).toBeNull();
  });
  it("diagonalises", () => {
    const e = symmetricEigen(a);
    const d = matrix(3, 3);
    e.values.forEach((v, i) => (d.data[i * 4] = v));
    const back = multiply(multiply(e.vectors, d), transpose(e.vectors));
    back.data.forEach((v, i) => expect(v).toBeCloseTo(a.data[i], 13));
    expect(e.values[0]).toBeGreaterThan(e.values[1]);
  });
  it("sets aside redundant columns, keeping the earlier ones", () => {
    const x = fromRows([
      [1, 1, 2, 5],
      [1, 2, 3, 1],
      [1, 3, 4, 4],
      [1, 4, 5, 2],
      [1, 5, 6, 8],
    ]);
    expect(findAliased(x)).toEqual({ kept: [0, 1, 3], aliased: [2] });
    const fit = leastSquares(x, [1, 2, 3, 4, 7]);
    expect(fit.aliased).toEqual([2]);
    expect(fit.rank).toBe(3);
    expect(fit.leverage.reduce((s, v) => s + v, 0)).toBeCloseTo(3, 12);
  });
  it("matches weighting by repeating rows", () => {
    const y = [1, 3, 2, 5];
    const rows = [[1, 1], [1, 2], [1, 3], [1, 4]];
    const w = [1, 2, 3, 1];
    const a1 = leastSquares(fromRows(rows), y, { weights: w });
    const big = rows.flatMap((r, i) => Array.from({ length: w[i] }, () => r));
    const a2 = leastSquares(fromRows(big), y.flatMap((v, i) => Array.from({ length: w[i] }, () => v)));
    expect(a1.coefficients[0]).toBeCloseTo(a2.coefficients[0], 13);
    expect(a1.coefficients[1]).toBeCloseTo(a2.coefficients[1], 13);
    expect(a1.rss).toBeCloseTo(a2.rss, 13);
  });
});
