/**
 * Dense linear algebra for the statistics engine.
 *
 * Two levels of precision:
 *  - ordinary double precision for iterative fits (logistic, Cox, mixed);
 *  - double-double (about 31 digits) Householder QR for ordinary least squares,
 *    so nearly collinear problems (NIST Longley, Filip, Wampler) still come out
 *    right to far more digits than anyone prints.
 *
 * Matrices are row-major. Nothing here mutates its arguments.
 */

export interface Matrix {
  rows: number;
  cols: number;
  /** Row-major, length rows * cols. */
  data: Float64Array;
}

export function matrix(rows: number, cols: number, data?: ArrayLike<number>): Matrix {
  const out = new Float64Array(rows * cols);
  if (data) {
    if (data.length !== rows * cols) throw new Error("matrix: data length does not match dimensions");
    out.set(data);
  }
  return { rows, cols, data: out };
}

export function fromRows(rows: ReadonlyArray<ReadonlyArray<number>>, cols?: number): Matrix {
  const c = cols ?? rows[0]?.length ?? 0;
  const m = matrix(rows.length, c);
  rows.forEach((r, i) => {
    if (r.length !== c) throw new Error("fromRows: rows differ in length");
    m.data.set(r, i * c);
  });
  return m;
}

export function toRows(m: Matrix): number[][] {
  return Array.from({ length: m.rows }, (_, i) =>
    Array.from(m.data.subarray(i * m.cols, (i + 1) * m.cols)),
  );
}

export function identity(n: number): Matrix {
  const m = matrix(n, n);
  for (let i = 0; i < n; i++) m.data[i * n + i] = 1;
  return m;
}

export function transpose(m: Matrix): Matrix {
  const t = matrix(m.cols, m.rows);
  for (let i = 0; i < m.rows; i++)
    for (let j = 0; j < m.cols; j++) t.data[j * m.rows + i] = m.data[i * m.cols + j];
  return t;
}

export function multiply(a: Matrix, b: Matrix): Matrix {
  if (a.cols !== b.rows) throw new Error("multiply: dimensions do not agree");
  const out = matrix(a.rows, b.cols);
  for (let i = 0; i < a.rows; i++)
    for (let k = 0; k < a.cols; k++) {
      const v = a.data[i * a.cols + k];
      if (v === 0) continue;
      for (let j = 0; j < b.cols; j++) out.data[i * b.cols + j] += v * b.data[k * b.cols + j];
    }
  return out;
}

export function multiplyVector(a: Matrix, x: ArrayLike<number>): Float64Array {
  if (a.cols !== x.length) throw new Error("multiplyVector: dimensions do not agree");
  const out = new Float64Array(a.rows);
  for (let i = 0; i < a.rows; i++) {
    let s = 0;
    for (let j = 0; j < a.cols; j++) s += a.data[i * a.cols + j] * x[j];
    out[i] = s;
  }
  return out;
}

export function selectColumns(m: Matrix, columns: ReadonlyArray<number>): Matrix {
  const out = matrix(m.rows, columns.length);
  for (let i = 0; i < m.rows; i++)
    columns.forEach((c, k) => {
      out.data[i * columns.length + k] = m.data[i * m.cols + c];
    });
  return out;
}

export function submatrix(m: Matrix, rows: ReadonlyArray<number>, cols: ReadonlyArray<number>): Matrix {
  const out = matrix(rows.length, cols.length);
  rows.forEach((r, i) =>
    cols.forEach((c, j) => {
      out.data[i * cols.length + j] = m.data[r * m.cols + c];
    }),
  );
  return out;
}

export function column(m: Matrix, j: number): Float64Array {
  const out = new Float64Array(m.rows);
  for (let i = 0; i < m.rows; i++) out[i] = m.data[i * m.cols + j];
  return out;
}

/** a' S a for a symmetric S. */
export function quadraticForm(s: Matrix, a: ArrayLike<number>): number {
  let q = 0;
  for (let i = 0; i < s.rows; i++) {
    if (a[i] === 0) continue;
    let r = 0;
    for (let j = 0; j < s.cols; j++) r += s.data[i * s.cols + j] * a[j];
    q += a[i] * r;
  }
  return q;
}

/** X' diag(w) X (w omitted = 1). */
export function weightedCrossProduct(x: Matrix, w?: ArrayLike<number>): Matrix {
  const p = x.cols;
  const out = matrix(p, p);
  for (let i = 0; i < x.rows; i++) {
    const wi = w ? w[i] : 1;
    if (wi === 0) continue;
    const o = i * p;
    for (let j = 0; j < p; j++) {
      const v = wi * x.data[o + j];
      if (v === 0) continue;
      for (let k = j; k < p; k++) out.data[j * p + k] += v * x.data[o + k];
    }
  }
  for (let j = 0; j < p; j++) for (let k = 0; k < j; k++) out.data[j * p + k] = out.data[k * p + j];
  return out;
}

// ── Cholesky ───────────────────────────────────────────────────────────────

/**
 * Lower-triangular L with A = L L'. Returns null when A is not positive
 * definite (or is singular relative to its own scale).
 */
export function cholesky(a: Matrix, tolerance = 1e-13): Matrix | null {
  const n = a.rows;
  if (a.cols !== n) throw new Error("cholesky: matrix is not square");
  const l = matrix(n, n);
  for (let j = 0; j < n; j++) {
    let d = a.data[j * n + j];
    for (let k = 0; k < j; k++) d -= l.data[j * n + k] ** 2;
    if (!(d > tolerance * Math.abs(a.data[j * n + j]))) return null;
    const ljj = Math.sqrt(d);
    l.data[j * n + j] = ljj;
    for (let i = j + 1; i < n; i++) {
      let s = a.data[i * n + j];
      for (let k = 0; k < j; k++) s -= l.data[i * n + k] * l.data[j * n + k];
      l.data[i * n + j] = s / ljj;
    }
  }
  return l;
}

/** Solve A x = b given L from cholesky(A). */
export function choleskySolve(l: Matrix, b: ArrayLike<number>): Float64Array {
  const n = l.rows;
  const x = Float64Array.from(b);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < i; k++) x[i] -= l.data[i * n + k] * x[k];
    x[i] /= l.data[i * n + i];
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let k = i + 1; k < n; k++) x[i] -= l.data[k * n + i] * x[k];
    x[i] /= l.data[i * n + i];
  }
  return x;
}

export function logDeterminantFromCholesky(l: Matrix): number {
  let s = 0;
  for (let i = 0; i < l.rows; i++) s += Math.log(l.data[i * l.cols + i]);
  return 2 * s;
}

/** Scale to unit diagonal first: keeps mixed units (age, platelet count) harmless. */
function equilibrate(a: Matrix): { scaled: Matrix; d: Float64Array } | null {
  const n = a.rows;
  const d = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const v = a.data[i * n + i];
    if (!(v > 0) || !Number.isFinite(v)) return null;
    d[i] = 1 / Math.sqrt(v);
  }
  const scaled = matrix(n, n);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) scaled.data[i * n + j] = a.data[i * n + j] * d[i] * d[j];
  return { scaled, d };
}

/** Inverse and log-determinant of a symmetric positive-definite matrix; null if singular. */
export function symmetricInverse(a: Matrix): { inverse: Matrix; logDet: number } | null {
  const n = a.rows;
  if (n === 0) return { inverse: matrix(0, 0), logDet: 0 };
  const eq = equilibrate(a);
  if (!eq) return null;
  const l = cholesky(eq.scaled);
  if (!l) return null;
  const inverse = matrix(n, n);
  const e = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    e.fill(0);
    e[j] = 1;
    const x = choleskySolve(l, e);
    for (let i = 0; i < n; i++) inverse.data[i * n + j] = x[i] * eq.d[i] * eq.d[j];
  }
  for (let i = 0; i < n; i++)
    for (let j = 0; j < i; j++) {
      const m = (inverse.data[i * n + j] + inverse.data[j * n + i]) / 2;
      inverse.data[i * n + j] = m;
      inverse.data[j * n + i] = m;
    }
  let logDet = logDeterminantFromCholesky(l);
  for (let i = 0; i < n; i++) logDet -= 2 * Math.log(eq.d[i]);
  return { inverse, logDet };
}

/** Solve A x = b for symmetric positive-definite A; null if singular. */
export function symmetricSolve(a: Matrix, b: ArrayLike<number>): Float64Array | null {
  const n = a.rows;
  if (n === 0) return new Float64Array(0);
  const eq = equilibrate(a);
  if (!eq) return null;
  const l = cholesky(eq.scaled);
  if (!l) return null;
  const rhs = Float64Array.from({ length: n }, (_, i) => b[i] * eq.d[i]);
  const x = choleskySolve(l, rhs);
  for (let i = 0; i < n; i++) x[i] *= eq.d[i];
  return x;
}

export function logDeterminant(a: Matrix): number | null {
  return symmetricInverse(a)?.logDet ?? null;
}

/** Eigenvalues (descending) and eigenvectors (columns) of a symmetric matrix, by Jacobi rotations. */
export function symmetricEigen(a: Matrix): { values: Float64Array; vectors: Matrix } {
  const n = a.rows;
  const m = matrix(n, n, a.data);
  const v = identity(n);
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    let diag = 0;
    for (let i = 0; i < n; i++) {
      diag += m.data[i * n + i] ** 2;
      for (let j = i + 1; j < n; j++) off += m.data[i * n + j] ** 2;
    }
    if (off <= 1e-32 * diag || off === 0) break;
    for (let p = 0; p < n - 1; p++)
      for (let q = p + 1; q < n; q++) {
        const apq = m.data[p * n + q];
        if (apq === 0) continue;
        const theta = (m.data[q * n + q] - m.data[p * n + p]) / (2 * apq);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.hypot(1, theta));
        const c = 1 / Math.hypot(1, t);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const x = m.data[k * n + p];
          const y = m.data[k * n + q];
          m.data[k * n + p] = c * x - s * y;
          m.data[k * n + q] = s * x + c * y;
        }
        for (let k = 0; k < n; k++) {
          const x = m.data[p * n + k];
          const y = m.data[q * n + k];
          m.data[p * n + k] = c * x - s * y;
          m.data[q * n + k] = s * x + c * y;
        }
        for (let k = 0; k < n; k++) {
          const x = v.data[k * n + p];
          const y = v.data[k * n + q];
          v.data[k * n + p] = c * x - s * y;
          v.data[k * n + q] = s * x + c * y;
        }
      }
  }
  const order = Array.from({ length: n }, (_, i) => i).sort(
    (i, j) => m.data[j * n + j] - m.data[i * n + i],
  );
  return {
    values: Float64Array.from(order, (i) => m.data[i * n + i]),
    vectors: selectColumns(v, order),
  };
}

// ── Double-double arithmetic ───────────────────────────────────────────────
// A value is an unevaluated sum hi + lo. Functions write to the module-level
// registers rh/rl instead of allocating, because QR calls them millions of times.

let rh = 0;
let rl = 0;
const SPLIT = 134217729; // 2^27 + 1

function ddMul(ah: number, al: number, bh: number, bl: number): void {
  const p = ah * bh;
  let t = SPLIT * ah;
  const a1 = t - (t - ah);
  const a2 = ah - a1;
  t = SPLIT * bh;
  const b1 = t - (t - bh);
  const b2 = bh - b1;
  const e = a1 * b1 - p + a1 * b2 + a2 * b1 + a2 * b2 + (ah * bl + al * bh);
  rh = p + e;
  rl = e - (rh - p);
}

function ddAdd(ah: number, al: number, bh: number, bl: number): void {
  const s = ah + bh;
  const v = s - ah;
  let e = ah - (s - v) + (bh - v);
  const t = al + bl;
  const w = t - al;
  const f = al - (t - w) + (bl - w);
  e += t;
  const s2 = s + e;
  e = e - (s2 - s) + f;
  rh = s2 + e;
  rl = e - (rh - s2);
}

function ddDiv(ah: number, al: number, bh: number, bl: number): void {
  const q1 = ah / bh;
  ddMul(bh, bl, q1, 0);
  ddAdd(ah, al, -rh, -rl);
  const h = rh;
  const l = rl;
  const q2 = h / bh;
  ddMul(bh, bl, q2, 0);
  ddAdd(h, l, -rh, -rl);
  const q3 = rh / bh;
  ddAdd(q1, 0, q2, 0);
  ddAdd(rh, rl, q3, 0);
}

function ddSqrt(ah: number, al: number): void {
  if (ah <= 0) {
    rh = 0;
    rl = 0;
    return;
  }
  const x = Math.sqrt(ah);
  ddMul(x, 0, x, 0);
  ddAdd(ah, al, -rh, -rl);
  const e = rh / (2 * x);
  ddAdd(x, 0, e, 0);
}

/** Integer power to double-double accuracy, for polynomial terms. */
export function powerTerms(x: ArrayLike<number>, degree: number): { hi: Float64Array; lo: Float64Array } {
  const hi = new Float64Array(x.length);
  const lo = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) {
    let h = 1;
    let l = 0;
    for (let k = 0; k < degree; k++) {
      ddMul(h, l, x[i], 0);
      h = rh;
      l = rl;
    }
    hi[i] = h;
    lo[i] = l;
  }
  return { hi, lo };
}

// ── Least squares ──────────────────────────────────────────────────────────

export interface LeastSquaresFit {
  /** One per column of X; 0 for an aliased (redundant) column. */
  coefficients: Float64Array;
  /** Indices of the columns kept, in order. */
  kept: number[];
  /** Columns that are linear combinations of earlier columns. */
  aliased: number[];
  rank: number;
  fitted: Float64Array;
  residuals: Float64Array;
  /** Residual sum of squares (weighted if weights were given). */
  rss: number;
  /** (X'WX)^-1 for the kept columns, rank x rank. */
  unscaledCovariance: Matrix;
  /** Diagonal of the hat matrix. */
  leverage: Float64Array;
  /** log |X'WX| over the kept columns. */
  logDet: number;
}

export interface LeastSquaresOptions {
  /** A column is redundant when less than this share of it is new. R's lm uses 1e-7. */
  tolerance?: number;
  weights?: ArrayLike<number>;
  /** Low-order parts of X, when columns were computed in double-double. */
  xLow?: Matrix;
}

/**
 * Householder QR least squares in double-double, with R-style limited pivoting:
 * a column that adds nothing beyond the columns before it is set aside.
 */
export function leastSquares(x: Matrix, y: ArrayLike<number>, options: LeastSquaresOptions = {}): LeastSquaresFit {
  const n = x.rows;
  const p = x.cols;
  if (y.length !== n) throw new Error("leastSquares: X and y differ in length");
  const tol = options.tolerance ?? 1e-7;

  // Column-major working copy; last column is y.
  const width = p + 1;
  const ah = new Float64Array(n * width);
  const al = new Float64Array(n * width);
  for (let i = 0; i < n; i++) {
    let sh = 1;
    let sl = 0;
    if (options.weights) {
      ddSqrt(options.weights[i], 0);
      sh = rh;
      sl = rl;
    }
    for (let j = 0; j < width; j++) {
      const v = j < p ? x.data[i * p + j] : y[i];
      const low = j < p && options.xLow ? options.xLow.data[i * p + j] : 0;
      if (options.weights) {
        ddMul(v, low, sh, sl);
        ah[j * n + i] = rh;
        al[j * n + i] = rl;
      } else {
        ah[j * n + i] = v;
        al[j * n + i] = low;
      }
    }
  }
  const original = new Float64Array(p);
  for (let j = 0; j < p; j++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += ah[j * n + i] ** 2;
    original[j] = Math.sqrt(s);
  }

  const kept: number[] = [];
  const aliased: number[] = [];
  const diagH: number[] = [];
  const diagL: number[] = [];
  const betaH: number[] = [];
  const betaL: number[] = [];
  for (let j = 0; j < p; j++) {
    const k = kept.length;
    const cj = j * n;
    let sh = 0;
    let sl = 0;
    for (let i = k; i < n; i++) {
      ddMul(ah[cj + i], al[cj + i], ah[cj + i], al[cj + i]);
      ddAdd(sh, sl, rh, rl);
      sh = rh;
      sl = rl;
    }
    ddSqrt(sh, sl);
    let nh = rh;
    let nl = rl;
    if (k >= n || !(nh > tol * original[j]) || original[j] === 0) {
      aliased.push(j);
      continue;
    }
    if (ah[cj + k] > 0) {
      nh = -nh;
      nl = -nl;
    }
    // Householder vector v = a - alpha e_k stored in place; H = I - v v' / b.
    ddAdd(ah[cj + k], al[cj + k], -nh, -nl);
    ah[cj + k] = rh;
    al[cj + k] = rl;
    ddMul(rh, rl, -nh, -nl); // b = -alpha * v_k
    const bh = rh;
    const bl = rl;
    for (let c = j + 1; c < width; c++) {
      const cc = c * n;
      let dh = 0;
      let dl = 0;
      for (let i = k; i < n; i++) {
        ddMul(ah[cj + i], al[cj + i], ah[cc + i], al[cc + i]);
        ddAdd(dh, dl, rh, rl);
        dh = rh;
        dl = rl;
      }
      ddDiv(dh, dl, bh, bl);
      const fh = -rh;
      const fl = -rl;
      for (let i = k; i < n; i++) {
        ddMul(fh, fl, ah[cj + i], al[cj + i]);
        ddAdd(ah[cc + i], al[cc + i], rh, rl);
        ah[cc + i] = rh;
        al[cc + i] = rl;
      }
    }
    kept.push(j);
    diagH.push(nh);
    diagL.push(nl);
    betaH.push(bh);
    betaL.push(bl);
  }

  const r = kept.length;
  const cy = p * n;

  // Back-substitution for the coefficients.
  const solH = new Float64Array(r);
  const solL = new Float64Array(r);
  for (let i = r - 1; i >= 0; i--) {
    let sh = ah[cy + i];
    let sl = al[cy + i];
    for (let c = i + 1; c < r; c++) {
      const o = kept[c] * n + i;
      ddMul(-ah[o], -al[o], solH[c], solL[c]);
      ddAdd(sh, sl, rh, rl);
      sh = rh;
      sl = rl;
    }
    ddDiv(sh, sl, diagH[i], diagL[i]);
    solH[i] = rh;
    solL[i] = rl;
  }

  // R^-1, then (X'X)^-1 = R^-1 R^-T.
  const invH = new Float64Array(r * r);
  const invL = new Float64Array(r * r);
  for (let c = 0; c < r; c++) {
    ddDiv(1, 0, diagH[c], diagL[c]);
    invH[c * r + c] = rh;
    invL[c * r + c] = rl;
    for (let i = c - 1; i >= 0; i--) {
      let sh = 0;
      let sl = 0;
      for (let k = i + 1; k <= c; k++) {
        const o = kept[k] * n + i;
        ddMul(-ah[o], -al[o], invH[k * r + c], invL[k * r + c]);
        ddAdd(sh, sl, rh, rl);
        sh = rh;
        sl = rl;
      }
      ddDiv(sh, sl, diagH[i], diagL[i]);
      invH[i * r + c] = rh;
      invL[i * r + c] = rl;
    }
  }
  const unscaledCovariance = matrix(r, r);
  for (let i = 0; i < r; i++)
    for (let j = i; j < r; j++) {
      let sh = 0;
      let sl = 0;
      for (let k = j; k < r; k++) {
        ddMul(invH[i * r + k], invL[i * r + k], invH[j * r + k], invL[j * r + k]);
        ddAdd(sh, sl, rh, rl);
        sh = rh;
        sl = rl;
      }
      unscaledCovariance.data[i * r + j] = sh;
      unscaledCovariance.data[j * r + i] = sh;
    }

  // Residual sum of squares from the rotated y, residuals by rotating back.
  let ssH = 0;
  let ssL = 0;
  const resH = new Float64Array(n);
  const resL = new Float64Array(n);
  for (let i = r; i < n; i++) {
    resH[i] = ah[cy + i];
    resL[i] = al[cy + i];
    ddMul(resH[i], resL[i], resH[i], resL[i]);
    ddAdd(ssH, ssL, rh, rl);
    ssH = rh;
    ssL = rl;
  }
  for (let k = r - 1; k >= 0; k--) {
    const cj = kept[k] * n;
    let dh = 0;
    let dl = 0;
    for (let i = k; i < n; i++) {
      ddMul(ah[cj + i], al[cj + i], resH[i], resL[i]);
      ddAdd(dh, dl, rh, rl);
      dh = rh;
      dl = rl;
    }
    ddDiv(dh, dl, betaH[k], betaL[k]);
    const fh = -rh;
    const fl = -rl;
    for (let i = k; i < n; i++) {
      ddMul(fh, fl, ah[cj + i], al[cj + i]);
      ddAdd(resH[i], resL[i], rh, rl);
      resH[i] = rh;
      resL[i] = rl;
    }
  }
  const residuals = new Float64Array(n);
  const fitted = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const w = options.weights ? Math.sqrt(options.weights[i]) : 1;
    residuals[i] = w > 0 ? resH[i] / w : 0;
    fitted[i] = y[i] - residuals[i];
  }

  // Leverage: squared row norms of the thin Q, accumulated from the reflectors.
  const leverage = new Float64Array(n);
  const q = new Float64Array(n);
  for (let c = 0; c < r; c++) {
    q.fill(0);
    q[c] = 1;
    for (let k = c; k >= 0; k--) {
      const cj = kept[k] * n;
      let d = 0;
      for (let i = k; i < n; i++) d += ah[cj + i] * q[i];
      d /= betaH[k];
      for (let i = k; i < n; i++) q[i] -= d * ah[cj + i];
    }
    for (let i = 0; i < n; i++) leverage[i] += q[i] * q[i];
  }

  const coefficients = new Float64Array(p);
  let logDet = 0;
  kept.forEach((j, k) => {
    coefficients[j] = solH[k];
    logDet += 2 * Math.log(Math.abs(diagH[k]));
  });
  return {
    coefficients,
    kept,
    aliased,
    rank: r,
    fitted,
    residuals,
    rss: ssH,
    unscaledCovariance,
    leverage,
    logDet,
  };
}

/** Which columns of X are redundant given the columns before them (R's rule). */
export function findAliased(x: Matrix, tolerance = 1e-7): { kept: number[]; aliased: number[] } {
  const n = x.rows;
  const p = x.cols;
  const kept: number[] = [];
  const aliased: number[] = [];
  const basis: Float64Array[] = [];
  for (let j = 0; j < p; j++) {
    const v = column(x, j);
    let norm0 = 0;
    for (let i = 0; i < n; i++) norm0 += v[i] * v[i];
    norm0 = Math.sqrt(norm0);
    // Gram-Schmidt twice is as orthogonal as Householder.
    for (let pass = 0; pass < 2; pass++)
      for (const b of basis) {
        let d = 0;
        for (let i = 0; i < n; i++) d += b[i] * v[i];
        for (let i = 0; i < n; i++) v[i] -= d * b[i];
      }
    let norm = 0;
    for (let i = 0; i < n; i++) norm += v[i] * v[i];
    norm = Math.sqrt(norm);
    if (basis.length >= n || !(norm > tolerance * norm0) || norm0 === 0) {
      aliased.push(j);
      continue;
    }
    for (let i = 0; i < n; i++) v[i] /= norm;
    basis.push(v);
    kept.push(j);
  }
  return { kept, aliased };
}

/**
 * X = Q R with orthonormal Q; returns Q and R^-1. Iterative fits work on Q, so
 * the units of the predictors cannot spoil the arithmetic; coefficients come
 * back as R^-1 g. Requires full column rank.
 */
export function orthonormalise(x: Matrix): { q: Matrix; rInverse: Matrix } {
  const n = x.rows;
  const p = x.cols;
  const q = matrix(n, p);
  const r = matrix(p, p);
  const cols: Float64Array[] = [];
  for (let j = 0; j < p; j++) {
    const v = column(x, j);
    for (let pass = 0; pass < 2; pass++)
      for (let k = 0; k < j; k++) {
        const b = cols[k];
        let d = 0;
        for (let i = 0; i < n; i++) d += b[i] * v[i];
        r.data[k * p + j] += d;
        for (let i = 0; i < n; i++) v[i] -= d * b[i];
      }
    let norm = 0;
    for (let i = 0; i < n; i++) norm += v[i] * v[i];
    norm = Math.sqrt(norm);
    if (!(norm > 0)) throw new Error("orthonormalise: columns are linearly dependent");
    r.data[j * p + j] = norm;
    for (let i = 0; i < n; i++) v[i] /= norm;
    cols.push(v);
    for (let i = 0; i < n; i++) q.data[i * p + j] = v[i];
  }
  const rInverse = matrix(p, p);
  for (let c = 0; c < p; c++) {
    rInverse.data[c * p + c] = 1 / r.data[c * p + c];
    for (let i = c - 1; i >= 0; i--) {
      let s = 0;
      for (let k = i + 1; k <= c; k++) s -= r.data[i * p + k] * rInverse.data[k * p + c];
      rInverse.data[i * p + c] = s / r.data[i * p + i];
    }
  }
  return { q, rInverse };
}

/** B S B' for symmetric S. */
export function sandwich(b: Matrix, s: Matrix): Matrix {
  return multiply(multiply(b, s), transpose(b));
}
