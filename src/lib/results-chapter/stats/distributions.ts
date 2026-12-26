/**
 * Probability distributions for the results-chapter statistics engine.
 *
 * Names and argument order follow R (`pnorm`, `qt`, `ptukey`...). Every `p*`
 * and `q*` function takes `lowerTail` (default true); pass `false` for the
 * upper tail instead of computing `1 - p`, which loses all precision when p is
 * small. Out-of-range parameters give NaN; callers refuse before that happens.
 *
 * Method: regularised incomplete gamma and beta functions by series and
 * continued fraction, with the leading factor in Loader's saddle-point form so
 * that large degrees of freedom do not cancel. Studentized range by trapezoidal
 * quadrature of a positive integrand for whichever tail is asked for.
 */

const EPS = 2.220446049250313e-16;
const TINY = 1e-300;
const LN_2PI = 1.8378770664093454836;
const LN_SQRT_2PI = 0.91893853320467274178;
const EULER_GAMMA = 0.57721566490153286061;
const MAX_ITER = 200000;

// ── log-gamma and relatives ────────────────────────────────────────────────

/** zeta(k) - 1 for k = 0..60 (entries 0 and 1 unused). */
const ZETA_M1: readonly number[] = (() => {
  const out: number[] = [0, 0];
  const N = 12;
  for (let k = 2; k <= 60; k++) {
    // Euler-Maclaurin remainder from N, then the direct sum, smallest first.
    let s =
      Math.pow(N, 1 - k) / (k - 1) +
      Math.pow(N, -k) / 2 +
      (k * Math.pow(N, -k - 1)) / 12 -
      (k * (k + 1) * (k + 2) * Math.pow(N, -k - 3)) / 720 +
      (k * (k + 1) * (k + 2) * (k + 3) * (k + 4) * Math.pow(N, -k - 5)) / 30240 -
      (k * (k + 1) * (k + 2) * (k + 3) * (k + 4) * (k + 5) * (k + 6) * Math.pow(N, -k - 7)) /
        1209600;
    for (let n = N - 1; n >= 2; n--) s += Math.pow(n, -k);
    out.push(s);
  }
  return out;
})();

/** log(gamma(1 + a)), accurate for a near 0 and near 1. Requires a > -1. */
export function lgamma1p(a: number): number {
  if (Math.abs(a) > 0.5) return lgamma(1 + a);
  let sum = 0;
  let pow = a * a;
  for (let k = 2; k <= 60; k++) {
    const term = ((k % 2 === 0 ? 1 : -1) * ZETA_M1[k] * pow) / k;
    sum += term;
    if (Math.abs(term) <= EPS * 0.01 * Math.abs(sum)) break;
    pow *= a;
  }
  return -Math.log1p(a) + a * (1 - EULER_GAMMA) + sum;
}

/** Stirling series tail: lgamma(n+1) - [(n+1/2)log n - n + log(2 pi)/2]. */
function stirlerr(n: number): number {
  if (n < 10) return lgamma1p(n) - (n + 0.5) * Math.log(n) + n - LN_SQRT_2PI;
  const r = 1 / (n * n);
  return (
    (1 / 12 -
      r *
        (1 / 360 -
          r * (1 / 1260 - r * (1 / 1680 - r * (1 / 1188 - r * (691 / 360360 - r / 156)))))) /
    n
  );
}

/** Natural log of |gamma(x)|. */
export function lgamma(x: number): number {
  if (Number.isNaN(x)) return NaN;
  if (x === Infinity) return Infinity;
  if (x <= 0) {
    if (Number.isInteger(x)) return Infinity;
    return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgamma(1 - x);
  }
  if (x < 0.5) return lgamma1p(x) - Math.log(x);
  if (x <= 1.5) return lgamma1p(x - 1);
  if (x <= 2.5) return lgamma1p(x - 2) + Math.log1p(x - 2);
  if (x < 11) {
    let prod = 1;
    let y = x;
    while (y > 2.5) {
      y -= 1;
      prod *= y;
    }
    return Math.log(prod) + lgamma(y);
  }
  const n = x - 1;
  return (n + 0.5) * Math.log(n) - n + LN_SQRT_2PI + stirlerr(n);
}

/** log of the beta function. */
export function lbeta(a: number, b: number): number {
  if (!(a > 0 && b > 0)) return NaN;
  if (a < 10 || b < 10) {
    const s = Math.min(a, b);
    const l = Math.max(a, b);
    if (l < 100) return lgamma(s) + lgamma(l) - lgamma(s + l);
    // lgamma(l) - lgamma(l + s) without cancelling two large numbers.
    const d =
      -(l - 0.5) * Math.log1p(s / l) - s * Math.log(l + s) + s + stirlerr(l) - stirlerr(l + s);
    return lgamma(s) + d;
  }
  return (
    LN_SQRT_2PI -
    0.5 * Math.log(b) +
    (a - 0.5) * Math.log(a / (a + b)) +
    b * -Math.log1p(a / b) +
    stirlerr(a) +
    stirlerr(b) -
    stirlerr(a + b)
  );
}

/** log of the binomial coefficient (n choose k), real n and k allowed. */
export function lchoose(n: number, k: number): number {
  if (k < 0 || k > n) return -Infinity;
  if (k === 0 || k === n) return 0;
  return -Math.log(n + 1) - lbeta(n - k + 1, k + 1);
}

/** Loader's deviance term x log(x/np) + np - x, without cancellation. */
function bd0(x: number, np: number): number {
  if (Math.abs(x - np) < 0.1 * (x + np)) {
    const v = (x - np) / (x + np);
    let s = (x - np) * v;
    let ej = 2 * x * v;
    const v2 = v * v;
    for (let j = 1; j < 1000; j++) {
      ej *= v2;
      const s1 = s + ej / (2 * j + 1);
      if (s1 === s) return s1;
      s = s1;
    }
  }
  return x * Math.log(x / np) + np - x;
}

// ── Incomplete gamma ───────────────────────────────────────────────────────

export interface Tails {
  lower: number;
  upper: number;
}

/** x^a e^-x / gamma(a + 1). */
function gammaPrefix(a: number, x: number): number {
  if (a < 1) return Math.exp(a * Math.log(x) - x - lgamma1p(a));
  return Math.exp(-stirlerr(a) - bd0(a, x)) / Math.sqrt(2 * Math.PI * a);
}

function gammaTails(a: number, x: number): Tails {
  if (!(a > 0) || Number.isNaN(x)) return { lower: NaN, upper: NaN };
  if (x <= 0) return { lower: 0, upper: 1 };
  if (x === Infinity) return { lower: 1, upper: 0 };
  if (x < 1 && a < 1) {
    // Small x and a: keeps the upper tail accurate as well.
    let sum = 0;
    let c = a;
    for (let n = 1; n < MAX_ITER; n++) {
      c *= -x / n;
      const term = c / (a + n);
      sum += term;
      if (Math.abs(term) <= EPS * Math.abs(sum)) break;
    }
    const lf2 = a * Math.log(x) - lgamma1p(a);
    const f2m1 = Math.expm1(lf2);
    return { lower: (1 + sum) * Math.exp(lf2), upper: -(sum + f2m1 + sum * f2m1) };
  }
  const pre = gammaPrefix(a, x);
  if (x < a + 1) {
    let term = 1;
    let sum = 1;
    for (let n = 1; n < MAX_ITER; n++) {
      term *= x / (a + n);
      sum += term;
      if (term <= EPS * 0.1 * sum) break;
    }
    const lower = Math.min(1, pre * sum);
    return { lower, upper: 1 - lower };
  }
  // Lentz's method on the continued fraction for the upper tail.
  let b = x + 1 - a;
  let c = 1 / TINY;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < MAX_ITER; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < TINY) d = TINY;
    c = b + an / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) <= EPS) break;
  }
  const upper = Math.min(1, pre * a * h);
  return { lower: 1 - upper, upper };
}

// ── Incomplete beta ────────────────────────────────────────────────────────

/** x^a y^b / B(a, b), where y = 1 - x is supplied by the caller. */
function betaPrefix(a: number, b: number, x: number, y: number): number {
  const n = a + b;
  const lc =
    stirlerr(n) - stirlerr(a) - stirlerr(b) - bd0(a, n * x) - bd0(b, n * y);
  return Math.exp(lc) * Math.sqrt((a * b) / (2 * Math.PI * n));
}

function betaFraction(a: number, b: number, x: number): number {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < TINY) d = TINY;
  d = 1 / d;
  let h = d;
  for (let m = 1; m < MAX_ITER; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) <= EPS) break;
  }
  return h;
}

/**
 * Both tails of the regularised incomplete beta function I_x(a, b). Pass
 * y = 1 - x computed without cancellation when x is close to 1.
 */
export function betaTails(x: number, y: number, a: number, b: number): Tails {
  if (!(a > 0 && b > 0) || Number.isNaN(x) || Number.isNaN(y)) {
    return { lower: NaN, upper: NaN };
  }
  if (x <= 0) return { lower: 0, upper: 1 };
  if (y <= 0) return { lower: 1, upper: 0 };
  const pre = betaPrefix(a, b, x, y);
  if (x < (a + 1) / (a + b + 2)) {
    const lower = Math.min(1, (pre * betaFraction(a, b, x)) / a);
    return { lower, upper: 1 - lower };
  }
  const upper = Math.min(1, (pre * betaFraction(b, a, y)) / b);
  return { lower: 1 - upper, upper };
}

// ── Root finding on the log-probability scale ──────────────────────────────

/**
 * Solve log(tail(u)) = logP for u. `at` returns the log tail and its slope.
 * `rising` says whether the tail grows with u. Newton steps, kept inside a
 * bracket that is tightened as we go.
 */
function solveLogTail(
  logP: number,
  start: number,
  rising: boolean,
  at: (u: number) => { logTail: number; slope: number },
): number {
  let lo = -Infinity;
  let hi = Infinity;
  let u = start;
  let maxStep = 4;
  for (let i = 0; i < 300; i++) {
    const { logTail, slope } = at(u);
    const g = logTail - logP;
    if (g === 0) return u;
    if (g > 0 === rising) hi = u;
    else lo = u;
    let step = -g / slope;
    if (!Number.isFinite(step) || step === 0) step = g > 0 === rising ? -maxStep : maxStep;
    if (Math.abs(step) > maxStep) {
      step = Math.sign(step) * maxStep;
      maxStep *= 2;
    }
    let next = u + step;
    if (!(next > lo && next < hi)) {
      if (Math.abs(step) <= 4 * EPS * Math.max(1, Math.abs(u))) return u;
      next = Number.isFinite(lo) && Number.isFinite(hi) ? (lo + hi) / 2 : u + step;
    }
    if (Math.abs(next - u) <= 2 * EPS * Math.max(EPS, Math.abs(u)) || next === u) return next;
    u = next;
  }
  return u;
}

// ── Normal ─────────────────────────────────────────────────────────────────

export function dnorm(x: number): number {
  return Math.exp(-0.5 * x * x - LN_SQRT_2PI);
}

const PN_A = [
  2.2352520354606839287, 161.02823106855587881, 1067.6894854603709582, 18154.981253343561249,
  0.065682337918207449113,
];
const PN_B = [
  47.20258190468824187, 976.09855173777669322, 10260.932208618978205, 45507.789335026729956,
];
const PN_C = [
  0.39894151208813466764, 8.8831497943883759412, 93.506656132177855979, 597.27027639480026226,
  2494.5375852903726711, 6848.1904505362823326, 11602.651437647350124, 9842.7148383839780218,
  1.0765576773720192317e-8,
];
const PN_D = [
  22.266688044328115691, 235.38790178262499861, 1519.377599407554805, 6485.558298266760755,
  18615.571640885098091, 34900.952721145977266, 38912.003286093271411, 19685.429676859990727,
];
const PN_P = [
  0.21589853405795699, 0.1274011611602473639, 0.022235277870649807, 0.001421619193227893466,
  2.9112874951168792e-5, 0.02307344176494017303,
];
const PN_Q = [
  1.28426009614491121, 0.468238212480865118, 0.0659881378689285515, 0.00378239633202758244,
  7.29751555083966205e-5,
];

/** Standard normal cumulative probability (Cody 1969). */
export function pnorm(x: number, lowerTail = true): number {
  if (Number.isNaN(x)) return NaN;
  const y = Math.abs(x);
  if (y <= 0.67448975) {
    let num = 0;
    let den = 0;
    if (y > EPS * 0.5) {
      const xsq = x * x;
      num = PN_A[4] * xsq;
      den = xsq;
      for (let i = 0; i < 3; i++) {
        num = (num + PN_A[i]) * xsq;
        den = (den + PN_B[i]) * xsq;
      }
    }
    const t = (x * (num + PN_A[3])) / (den + PN_B[3]);
    return lowerTail ? 0.5 + t : 0.5 - t;
  }
  let small: number;
  if (y <= 5.656854249492380195206754896838) {
    let num = PN_C[8] * y;
    let den = y;
    for (let i = 0; i < 7; i++) {
      num = (num + PN_C[i]) * y;
      den = (den + PN_D[i]) * y;
    }
    small = (num + PN_C[7]) / (den + PN_D[7]);
  } else if (y < 40) {
    const xsq = 1 / (x * x);
    let num = PN_P[5] * xsq;
    let den = xsq;
    for (let i = 0; i < 4; i++) {
      num = (num + PN_P[i]) * xsq;
      den = (den + PN_Q[i]) * xsq;
    }
    const t = (xsq * (num + PN_P[4])) / (den + PN_Q[4]);
    small = (0.3989422804014326779399460599343818684758586311649 - t) / y;
  } else {
    small = 0;
  }
  // exp(-y^2/2) split to keep full precision for large y.
  const xs = Math.trunc(y * 16) / 16;
  const del = (y - xs) * (y + xs);
  small *= Math.exp(-xs * xs * 0.5) * Math.exp(-del * 0.5);
  return x > 0 === lowerTail ? 1 - small : small;
}

/** Standard normal quantile (Wichura, AS 241). */
export function qnorm(p: number, lowerTail = true): number {
  if (!(p >= 0 && p <= 1)) return NaN;
  if (p === 0) return lowerTail ? -Infinity : Infinity;
  if (p === 1) return lowerTail ? Infinity : -Infinity;
  const sign = lowerTail ? 1 : -1;
  const q = p - 0.5;
  if (Math.abs(q) <= 0.425) {
    const r = 0.180625 - q * q;
    return (
      (sign *
        q *
        (((((((r * 2509.0809287301226727 + 33430.575583588128105) * r + 67265.770927008700853) * r +
          45921.953931549871457) *
          r +
          13731.693765509461125) *
          r +
          1971.5909503065514427) *
          r +
          133.14166789178437745) *
          r +
          3.387132872796366608)) /
      (((((((r * 5226.495278852854561 + 28729.085735721942674) * r + 39307.89580009271061) * r +
        21213.794301586595867) *
        r +
        5394.1960214247511077) *
        r +
        687.1870074920579083) *
        r +
        42.313330701600911252) *
        r +
        1)
    );
  }
  let r = Math.sqrt(-Math.log(q < 0 ? p : 1 - p));
  let val: number;
  if (r <= 5) {
    r -= 1.6;
    val =
      (((((((r * 7.7454501427834140764e-4 + 0.0227238449892691845833) * r +
        0.24178072517745061177) *
        r +
        1.27045825245236838258) *
        r +
        3.64784832476320460504) *
        r +
        5.7694972214606914055) *
        r +
        4.6303378461565452959) *
        r +
        1.42343711074968357734) /
      (((((((r * 1.05075007164441684324e-9 + 5.475938084995344946e-4) * r +
        0.0151986665636164571966) *
        r +
        0.14810397642748007459) *
        r +
        0.68976733498510000455) *
        r +
        1.6763848301838038494) *
        r +
        2.05319162663775882187) *
        r +
        1);
  } else {
    r -= 5;
    val =
      (((((((r * 2.01033439929228813265e-7 + 2.71155556874348757815e-5) * r +
        0.0012426609473880784386) *
        r +
        0.026532189526576123093) *
        r +
        0.29656057182850489123) *
        r +
        1.7848265399172913358) *
        r +
        5.4637849111641143699) *
        r +
        6.6579046435011037772) /
      (((((((r * 2.04426310338993978564e-15 + 1.4215117583164458887e-7) * r +
        1.8463183175100546818e-5) *
        r +
        7.868691311456132591e-4) *
        r +
        0.0148753612908506148525) *
        r +
        0.13692988092273580531) *
        r +
        0.59983220655588793769) *
        r +
        1);
  }
  return q < 0 ? -sign * val : sign * val;
}

// ── Gamma and chi-square ───────────────────────────────────────────────────

export function dgamma(x: number, shape: number, rate = 1): number {
  if (!(shape > 0 && rate > 0)) return NaN;
  if (x < 0) return 0;
  if (x === 0) return shape < 1 ? Infinity : shape === 1 ? rate : 0;
  return (gammaPrefix(shape, x * rate) * shape) / x;
}

export function pgamma(x: number, shape: number, rate = 1, lowerTail = true): number {
  const t = gammaTails(shape, x * rate);
  return lowerTail ? t.lower : t.upper;
}

export function qgamma(p: number, shape: number, rate = 1, lowerTail = true): number {
  if (!(p >= 0 && p <= 1 && shape > 0 && rate > 0)) return NaN;
  if (p === 0) return lowerTail ? 0 : Infinity;
  if (p === 1) return lowerTail ? Infinity : 0;
  const lower = p <= 0.5 ? lowerTail : !lowerTail;
  const tail = p <= 0.5 ? p : 1 - p;
  // Wilson-Hilferty start, or the small-x power law when that fails.
  const z = qnorm(tail, lower);
  const wh = 1 - 1 / (9 * shape) + z / (3 * Math.sqrt(shape));
  const smallX = (Math.log(lower ? tail : 1 - tail) + lgamma1p(shape)) / shape;
  const start = wh > 0.2 && shape > 0.3 ? Math.log(shape) + 3 * Math.log(wh) : Math.min(smallX, 6);
  const u = solveLogTail(Math.log(tail), start, lower, (v) => {
    const x = Math.exp(v);
    const t = gammaTails(shape, x);
    const val = lower ? t.lower : t.upper;
    const dens = gammaPrefix(shape, x) * shape;
    return { logTail: Math.log(val), slope: (lower ? dens : -dens) / val };
  });
  return Math.exp(u) / rate;
}

export function dchisq(x: number, df: number): number {
  return dgamma(x, df / 2, 0.5);
}
export function pchisq(x: number, df: number, lowerTail = true): number {
  return pgamma(x, df / 2, 0.5, lowerTail);
}
export function qchisq(p: number, df: number, lowerTail = true): number {
  return qgamma(p, df / 2, 0.5, lowerTail);
}

// ── Beta ───────────────────────────────────────────────────────────────────

export function dbeta(x: number, a: number, b: number): number {
  if (!(a > 0 && b > 0)) return NaN;
  if (x < 0 || x > 1) return 0;
  if (x === 0) return a < 1 ? Infinity : a === 1 ? b : 0;
  if (x === 1) return b < 1 ? Infinity : b === 1 ? a : 0;
  return betaPrefix(a, b, x, 1 - x) / (x * (1 - x));
}

export function pbeta(x: number, a: number, b: number, lowerTail = true): number {
  const t = betaTails(x, 1 - x, a, b);
  return lowerTail ? t.lower : t.upper;
}

/** log(x / (1 - x)) at the beta quantile: keeps both x and 1 - x precise. */
function qbetaLogit(p: number, a: number, b: number, lowerTail: boolean): number {
  if (p === 0) return lowerTail ? -Infinity : Infinity;
  if (p === 1) return lowerTail ? Infinity : -Infinity;
  const lower = p <= 0.5 ? lowerTail : !lowerTail;
  const tail = p <= 0.5 ? p : 1 - p;
  return solveLogTail(Math.log(tail), Math.log(a / b), lower, (u) => {
    const x = 1 / (1 + Math.exp(-u));
    const y = 1 / (1 + Math.exp(u));
    const t = betaTails(x, y, a, b);
    const val = lower ? t.lower : t.upper;
    const dens = betaPrefix(a, b, x, y); // density of the logit
    return { logTail: Math.log(val), slope: (lower ? dens : -dens) / val };
  });
}

export function qbeta(p: number, a: number, b: number, lowerTail = true): number {
  if (!(p >= 0 && p <= 1 && a > 0 && b > 0)) return NaN;
  return 1 / (1 + Math.exp(-qbetaLogit(p, a, b, lowerTail)));
}

// ── Student t ──────────────────────────────────────────────────────────────

export function dt(t: number, df: number): number {
  if (!(df > 0)) return NaN;
  if (df === Infinity) return dnorm(t);
  if (t === 0) return Math.exp(-lbeta(df / 2, 0.5)) / Math.sqrt(df);
  const t2 = t * t;
  return betaPrefix(df / 2, 0.5, df / (df + t2), t2 / (df + t2)) / Math.abs(t);
}

/** P(|T| > |t|), the usual two-sided p-value. */
export function ptTwoSided(t: number, df: number): number {
  if (Number.isNaN(t) || !(df > 0)) return NaN;
  if (df === Infinity) return 2 * pnorm(-Math.abs(t));
  const t2 = t * t;
  if (t2 === Infinity) return 0;
  return betaTails(df / (df + t2), t2 / (df + t2), df / 2, 0.5).lower;
}

export function pt(t: number, df: number, lowerTail = true): number {
  if (df === Infinity) return pnorm(t, lowerTail);
  const half = ptTwoSided(t, df) / 2;
  return t > 0 === lowerTail ? 1 - half : half;
}

export function qt(p: number, df: number, lowerTail = true): number {
  if (!(p >= 0 && p <= 1 && df > 0)) return NaN;
  if (df === Infinity) return qnorm(p, lowerTail);
  if (p === 0.5) return 0;
  if (p === 0 || p === 1) return (p === 1) === lowerTail ? Infinity : -Infinity;
  const tail = p < 0.5 ? p : 1 - p;
  const sign = p < 0.5 === lowerTail ? -1 : 1;
  return sign * Math.sqrt(df * Math.exp(-qbetaLogit(2 * tail, df / 2, 0.5, true)));
}

// ── F ──────────────────────────────────────────────────────────────────────

/** Density of F. (Named `dFisherF` because `df` always means degrees of freedom here.) */
export function dFisherF(f: number, df1: number, df2: number): number {
  if (!(df1 > 0 && df2 > 0)) return NaN;
  if (f < 0) return 0;
  if (f === 0) return df1 < 2 ? Infinity : df1 === 2 ? 1 : 0;
  if (df2 === Infinity) return dgamma(f, df1 / 2, df1 / 2);
  const den = df1 * f + df2;
  return betaPrefix(df1 / 2, df2 / 2, (df1 * f) / den, df2 / den) / f;
}

export function pf(f: number, df1: number, df2: number, lowerTail = true): number {
  if (Number.isNaN(f) || !(df1 > 0 && df2 > 0)) return NaN;
  if (f <= 0) return lowerTail ? 0 : 1;
  if (f === Infinity) return lowerTail ? 1 : 0;
  if (df2 === Infinity) return pchisq(f * df1, df1, lowerTail);
  const den = df1 * f + df2;
  const t = betaTails((df1 * f) / den, df2 / den, df1 / 2, df2 / 2);
  return lowerTail ? t.lower : t.upper;
}

export function qf(p: number, df1: number, df2: number, lowerTail = true): number {
  if (!(p >= 0 && p <= 1 && df1 > 0 && df2 > 0)) return NaN;
  if (df2 === Infinity) return qchisq(p, df1, lowerTail) / df1;
  return (Math.exp(qbetaLogit(p, df1 / 2, df2 / 2, lowerTail)) * df2) / df1;
}

// ── Quadrature over the scale s = sqrt(chi-square / df) ────────────────────

/**
 * Integral over u = log(s) of density(u) * g(s), where s^2 df is chi-square
 * with df degrees of freedom and g is smooth and non-negative. The trapezoidal
 * rule converges geometrically here because the integrand is analytic and
 * vanishes at both ends.
 */
function averageOverScale(df: number, g: (s: number) => number): number {
  const a = df / 2;
  const logConst = Math.log(2) + 0.5 * (Math.log(a) - LN_2PI) - stirlerr(a);
  const logF = (u: number): number => {
    const gs = g(Math.exp(u));
    if (!(gs > 0)) return -Infinity;
    return logConst - a * (Math.expm1(2 * u) - 2 * u) + Math.log(gs);
  };
  // Peak of the (log-concave) integrand: walk left until it falls, then golden section.
  const STEP = 0.25;
  let best = -Infinity;
  let peak = 0;
  for (let u = Math.log(1 + 12 / Math.sqrt(df)) + 0.5; u > -200; u -= STEP) {
    const f = logF(u);
    if (f > best) {
      best = f;
      peak = u;
    } else if (best > -Infinity) break;
  }
  if (best === -Infinity) return 0;
  let lo = peak - STEP;
  let hi = peak + STEP;
  const R = 0.6180339887498949;
  let x1 = hi - R * (hi - lo);
  let x2 = lo + R * (hi - lo);
  let f1 = logF(x1);
  let f2 = logF(x2);
  while (hi - lo > 0.05 / Math.sqrt(1 + df)) {
    if (f1 >= f2) {
      hi = x2;
      x2 = x1;
      f2 = f1;
      x1 = hi - R * (hi - lo);
      f1 = logF(x1);
    } else {
      lo = x1;
      x1 = x2;
      f1 = f2;
      x2 = lo + R * (hi - lo);
      f2 = logF(x2);
    }
  }
  const mid = (lo + hi) / 2;
  const fm = logF(mid);
  if (fm === -Infinity) return 0;
  const e = 0.3 / Math.sqrt(1 + 2 * df);
  const curv = -(logF(mid + e) - 2 * fm + logF(mid - e)) / (e * e);
  const sd = curv > 0 && Number.isFinite(curv) ? 1 / Math.sqrt(curv) : 1;
  const h = Math.min(0.15, 0.4 * sd);
  let sum = 1;
  for (const dir of [1, -1]) {
    for (let i = 1; i < 20000; i++) {
      const term = Math.exp(logF(mid + dir * i * h) - fm);
      sum += term;
      if (term < 1e-17 * sum) break;
    }
  }
  return sum * h * Math.exp(fm);
}

// ── Studentized range ──────────────────────────────────────────────────────

/** Tail of the range of k standard normals, relative accuracy kept in either tail. */
function rangeTail(w: number, k: number, lowerTail: boolean): number {
  if (w <= 0) return lowerTail ? 0 : 1;
  if (w === Infinity) return lowerTail ? 1 : 0;
  const n = k - 1;
  const h = 0.2;
  // The upper-tail integrand sits near w/2, the lower-tail one near zero.
  const centre = lowerTail ? 0 : w / 2;
  let sum = 0;
  for (let i = -46; i <= 46; i++) {
    const z = centre + i * h;
    const dens = Math.exp(-0.5 * z * z);
    const big = pnorm(z);
    const small = pnorm(z - w);
    if (big === 0) continue;
    const ratio = small / big;
    if (lowerTail) {
      // Phi(z) - Phi(z - w), from whichever tail is smaller.
      const diff = z > w / 2 ? pnorm(z - w, false) - pnorm(z, false) : big - small;
      sum += dens * Math.pow(Math.max(0, diff), n);
    } else {
      sum += dens * Math.pow(big, n) * -Math.expm1(n * Math.log1p(-ratio));
    }
  }
  return Math.min(1, (k * sum * h) / Math.sqrt(2 * Math.PI));
}

/** Studentized range distribution for k means and df error degrees of freedom. */
export function ptukey(q: number, k: number, df: number, lowerTail = true): number {
  if (Number.isNaN(q) || !(k >= 2) || !(df > 0)) return NaN;
  if (q <= 0) return lowerTail ? 0 : 1;
  if (q === Infinity) return lowerTail ? 1 : 0;
  if (df === Infinity) return rangeTail(q, k, lowerTail);
  return Math.min(1, averageOverScale(df, (s) => rangeTail(q * s, k, lowerTail)));
}

export function qtukey(p: number, k: number, df: number, lowerTail = true): number {
  if (!(p >= 0 && p <= 1 && k >= 2 && df > 0)) return NaN;
  if (p === 0) return lowerTail ? 0 : Infinity;
  if (p === 1) return lowerTail ? Infinity : 0;
  const lower = p <= 0.5 ? lowerTail : !lowerTail;
  const target = Math.log(p <= 0.5 ? p : 1 - p);
  const f = (v: number): number => Math.log(ptukey(Math.exp(v), k, df, lower)) - target;
  let a = Math.log(3);
  let fa = f(a);
  let step = fa > 0 === lower ? -0.4 : 0.4;
  let b = a + step;
  let fb = f(b);
  while (fa * fb > 0 && Math.abs(b) < 60) {
    a = b;
    fa = fb;
    step *= 1.7;
    b += step;
    fb = f(b);
  }
  return Math.exp(brent(f, a, b, fa, fb, 1e-14));
}

/** Root of f in [a, b] by Brent's method; f(a) and f(b) must differ in sign. */
export function brent(
  f: (x: number) => number,
  a: number,
  b: number,
  fa = f(a),
  fb = f(b),
  tol = 1e-15,
): number {
  if (fa === 0) return a;
  if (fb === 0) return b;
  if (fa * fb > 0 || Number.isNaN(fa * fb)) return NaN;
  let c = a;
  let fc = fa;
  let d = b - a;
  let e = d;
  for (let i = 0; i < 500; i++) {
    if (fb * fc > 0) {
      c = a;
      fc = fa;
      d = b - a;
      e = d;
    }
    if (Math.abs(fc) < Math.abs(fb)) {
      a = b;
      b = c;
      c = a;
      fa = fb;
      fb = fc;
      fc = fa;
    }
    const tol1 = 2 * EPS * Math.abs(b) + 0.5 * tol;
    const xm = 0.5 * (c - b);
    if (Math.abs(xm) <= tol1 || fb === 0) return b;
    if (Math.abs(e) >= tol1 && Math.abs(fa) > Math.abs(fb) && Number.isFinite(fa)) {
      const s = fb / fa;
      let p: number;
      let q: number;
      if (a === c) {
        p = 2 * xm * s;
        q = 1 - s;
      } else {
        const r1 = fa / fc;
        const r2 = fb / fc;
        p = s * (2 * xm * r1 * (r1 - r2) - (b - a) * (r2 - 1));
        q = (r1 - 1) * (r2 - 1) * (s - 1);
      }
      if (p > 0) q = -q;
      p = Math.abs(p);
      if (2 * p < Math.min(3 * xm * q - Math.abs(tol1 * q), Math.abs(e * q))) {
        e = d;
        d = p / q;
      } else {
        d = xm;
        e = d;
      }
    } else {
      d = xm;
      e = d;
    }
    a = b;
    fa = fb;
    b += Math.abs(d) > tol1 ? d : xm > 0 ? tol1 : -tol1;
    fb = f(b);
  }
  return b;
}

// ── Noncentral t (for confidence intervals of a standardised difference) ───

export function pnct(t: number, df: number, ncp: number, lowerTail = true): number {
  if (Number.isNaN(t) || Number.isNaN(ncp) || !(df > 0)) return NaN;
  if (df === Infinity) return pnorm(t - ncp, lowerTail);
  return Math.min(1, averageOverScale(df, (s) => pnorm(t * s - ncp, lowerTail)));
}
