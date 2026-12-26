/** Association between two numeric or ordinal columns. */
import type { StatResult } from "../types";
import { pnorm, ptTwoSided, qnorm } from "./distributions";
import {
  DEFAULT_LEVEL,
  completeRows,
  finish,
  interval,
  isNegligible,
  mean,
  moments,
  rank,
  refuse,
  settle,
  sum,
  tailsAt,
  type Nums,
} from "./support";

export interface CorrelationOptions {
  confLevel?: number;
}

/** Pearson r of two complete columns of equal length. */
export function pearsonR(x: readonly number[], y: readonly number[]): number {
  const dx = x.map((v) => v - x[0]);
  const dy = y.map((v) => v - y[0]);
  const mx = mean(dx);
  const my = mean(dy);
  const sx = Math.sqrt(sum(dx.map((v) => (v - mx) ** 2)));
  const sy = Math.sqrt(sum(dy.map((v) => (v - my) ** 2)));
  const r = sum(dx.map((v, i) => ((v - mx) / sx) * ((dy[i] - my) / sy)));
  return Math.max(-1, Math.min(1, r));
}

function pairUp(x: Nums, y: Nums): { a: number[]; b: number[]; n: number; missing: number } {
  const { rows, missing } = completeRows([x, y]);
  return { a: rows.map((r) => r[0]), b: rows.map((r) => r[1]), n: rows.length, missing };
}

function problem(a: number[], b: number[], n: number): string | null {
  if (n < 3) return "Needs at least 3 complete pairs.";
  for (const v of [a, b]) {
    const m = moments(v);
    if (isNegligible(m.sd, m.mean)) return "One of the two columns has the same value for everyone.";
  }
  return null;
}

const missingWarning = (missing: number): string[] =>
  missing ? [`${missing} rows with a missing value were left out.`] : [];

const isPerfect = (r: number): boolean => 1 - Math.abs(r) < 1e-14;

function fisherInterval(r: number, se: number, level: number) {
  const z = Math.atanh(r);
  const h = qnorm((1 + level) / 2) * se;
  return interval(Math.tanh(z - h), Math.tanh(z + h), level);
}

export function pearson(x: Nums, y: Nums, opts: CorrelationOptions = {}): StatResult {
  const method = "pearson";
  const label = "Pearson correlation";
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  const { a, b, n, missing } = pairUp(x, y);
  const bad = problem(a, b, n);
  if (bad) return refuse(method, label, n, bad, { missing });
  const r = pearsonR(a, b);
  if (isPerfect(r)) {
    return refuse(method, label, n, "The two columns lie exactly on a straight line, so one is probably calculated from the other.", { missing, r });
  }
  const df = n - 2;
  const t = r * Math.sqrt(df / ((1 - r) * (1 + r)));
  return finish({
    method,
    label,
    n,
    statistic: { name: "t", value: t, df },
    p: ptTwoSided(t, df),
    estimates: [
      {
        name: "r",
        label: "Pearson r",
        value: r,
        ci: n > 3 ? fisherInterval(r, 1 / Math.sqrt(n - 3), level) : undefined,
      },
      { name: "r_squared", label: "R squared", value: r * r },
    ],
    details: { missing },
    choices: ["confidence interval by Fisher's z", "two-sided"],
    warnings: missingWarning(missing),
  });
}

// ── Spearman ───────────────────────────────────────────────────────────────

/** Exact counts of sum(d^2) over all n! orderings, n <= 9. Index = sum(d^2) / 2. */
function spearmanExact(n: number): Float64Array {
  const top = (n ** 3 - n) / 6;
  let layer = new Map<number, Float64Array>([[0, Float64Array.of(1)]]);
  for (let i = 0; i < n; i++) {
    const next = new Map<number, Float64Array>();
    for (const [mask, counts] of layer) {
      for (let j = 0; j < n; j++) {
        if (mask & (1 << j)) continue;
        const m = mask | (1 << j);
        let out = next.get(m);
        if (!out) {
          out = new Float64Array(2 * top + 1);
          next.set(m, out);
        }
        const d = (i - j) ** 2;
        for (let s = 0; s < counts.length; s++) if (counts[s]) out[s + d] += counts[s];
      }
    }
    layer = next;
  }
  const full = layer.get((1 << n) - 1) ?? new Float64Array(1);
  let total = 0;
  for (const v of full) total += v;
  const dist = new Float64Array(top + 1);
  for (let s = 0; s <= top; s++) dist[s] = full[2 * s] / total;
  return dist;
}

/** One tail of S = sum(d^2): P(S <= s) or P(S >= s). R's prho (AS 89). */
function spearmanTail(s: number, n: number, lower: boolean): number {
  if (n <= 9) {
    const t = tailsAt(spearmanExact(n), Math.round(s / 2));
    return lower ? t.atMost : t.atLeast;
  }
  const is = lower ? s + 2 : s;
  if (is <= 0) return lower ? 0 : 1;
  if (is > (n ** 3 - n) / 3) return lower ? 1 : 0;
  const b = 1 / n;
  const x = ((6 * (is - 1) * b) / (n * n - 1) - 1) * Math.sqrt(1 / b - 1);
  const y = x * x;
  const u =
    x *
    b *
    (0.2274 +
      b * (0.2531 + 0.1745 * b) +
      y *
        (-0.0758 +
          b * (0.1033 + 0.3932 * b) -
          y * b * (0.0879 + 0.0151 * b - y * (0.0072 - 0.0831 * b + y * b * (0.0131 - 4.6e-4 * y)))));
  const e = u / Math.exp(y / 2);
  return Math.min(1, Math.max(0, (lower ? -e : e) + pnorm(x, lower)));
}

export interface SpearmanOptions extends CorrelationOptions {
  /**
   * "auto" follows R: exact or AS 89 when there are no ties and n <= 1290, else
   * the t approximation. "t" is what SPSS always prints.
   */
  pMethod?: "auto" | "t";
}

export function spearman(x: Nums, y: Nums, opts: SpearmanOptions = {}): StatResult {
  const method = "spearman";
  const label = "Spearman rank correlation";
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  const { a, b, n, missing } = pairUp(x, y);
  const bad = problem(a, b, n);
  if (bad) return refuse(method, label, n, bad, { missing });
  const ra = rank(settle(a));
  const rb = rank(settle(b));
  const rho = pearsonR(ra.ranks, rb.ranks);
  const ties = ra.hasTies || rb.hasTies;
  const S = ((n ** 3 - n) * (1 - rho)) / 6;
  const useAS89 = (opts.pMethod ?? "auto") === "auto" && !ties && n <= 1290;
  const df = n - 2;
  const perfect = isPerfect(rho);
  if (perfect && !useAS89) {
    return refuse(method, label, n, "The two columns put everyone in exactly the same (or opposite) order, so the usual p-value does not apply.", { missing, rho });
  }
  const t = perfect ? NaN : rho * Math.sqrt(df / ((1 - rho) * (1 + rho)));
  const pT = perfect ? NaN : ptTwoSided(t, df);
  let p = pT;
  if (useAS89) {
    const s = Math.round(S);
    p = Math.min(1, 2 * spearmanTail(s, n, s <= (n ** 3 - n) / 6));
  }
  const se = n > 3 ? Math.sqrt((1 + (rho * rho) / 2) / (n - 3)) : NaN;
  return finish({
    method,
    label,
    n,
    statistic: useAS89 ? { name: "S", value: S } : { name: "t", value: t, df },
    p,
    estimates: [
      {
        name: "rho",
        label: "Spearman rho",
        value: rho,
        ci: n > 3 && !perfect ? fisherInterval(rho, se, level) : undefined,
      },
    ],
    details: { missing, S, ties, t, pT },
    choices: [
      useAS89
        ? n <= 9
          ? "exact p-value over all orderings (as R)"
          : "p-value from the Edgeworth series AS 89 (as R); SPSS uses the t approximation"
        : `p-value from the t approximation${ties ? " because there are ties (as R)" : " (as SPSS)"}`,
      "confidence interval: Fisher's z with the Bonett-Wright standard error",
      "two-sided",
    ],
    warnings: missingWarning(missing),
  });
}

// ── Kendall ────────────────────────────────────────────────────────────────

export interface KendallOptions extends CorrelationOptions {
  /** "auto" follows R: exact below 50 pairs with no ties, else the normal approximation. */
  mode?: "auto" | "asymptotic";
}

export function kendall(x: Nums, y: Nums, opts: KendallOptions = {}): StatResult {
  const method = "kendall";
  const label = "Kendall's tau-b";
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  const { a: rawA, b: rawB, n, missing } = pairUp(x, y);
  const bad = problem(rawA, rawB, n);
  if (bad) return refuse(method, label, n, bad, { missing });
  const a = settle(rawA);
  const b = settle(rawB);
  let concordant = 0;
  let discordant = 0;
  for (let i = 1; i < n; i++) {
    for (let j = 0; j < i; j++) {
      const s = Math.sign(a[i] - a[j]) * Math.sign(b[i] - b[j]);
      if (s > 0) concordant++;
      else if (s < 0) discordant++;
    }
  }
  const S = concordant - discordant;
  const ta = rank(a).tieSizes;
  const tb = rank(b).tieSizes;
  const tot = (n * (n - 1)) / 2;
  const s2 = (t: number[]): number => t.reduce((s, v) => s + v * (v - 1), 0);
  const s3 = (t: number[]): number => t.reduce((s, v) => s + v * (v - 1) * (v - 2), 0);
  const s5 = (t: number[]): number => t.reduce((s, v) => s + v * (v - 1) * (2 * v + 5), 0);
  const tau = S / (Math.sqrt(tot - s2(ta) / 2) * Math.sqrt(tot - s2(tb) / 2));
  const ties = s2(ta) + s2(tb) > 0;
  const varS =
    (n * (n - 1) * (2 * n + 5) - s5(ta) - s5(tb)) / 18 +
    (s2(ta) * s2(tb)) / (2 * n * (n - 1)) +
    (s3(ta) * s3(tb)) / (9 * n * (n - 1) * (n - 2));
  const z = S / Math.sqrt(varS);
  const pZ = Math.min(1, 2 * pnorm(-Math.abs(z)));
  const exact = (opts.mode ?? "auto") === "auto" && !ties && n < 50;
  let pExact: number | null = null;
  if (exact) {
    // Number of concordant pairs is a sum of independent uniforms on 0..i-1.
    let dist = Float64Array.of(1);
    for (let i = 2; i <= n; i++) {
      const next = new Float64Array(dist.length + i - 1);
      for (let s = 0; s < dist.length; s++) for (let q = 0; q < i; q++) next[s + q] += dist[s] / i;
      dist = next;
    }
    const t = tailsAt(dist, concordant);
    pExact = Math.min(1, 2 * Math.min(t.atMost, t.atLeast));
  }
  return finish({
    method,
    label,
    n,
    statistic: exact ? { name: "T", value: concordant } : { name: "z", value: z },
    p: pExact ?? pZ,
    estimates: [
      {
        name: "tau",
        label: "Kendall tau-b",
        value: tau,
        ci: n > 4 && !isPerfect(tau) ? fisherInterval(tau, Math.sqrt(0.437 / (n - 4)), level) : undefined,
      },
    ],
    details: { missing, concordant, discordant, ties, z, pZ, pExact },
    choices: [
      exact ? "exact p-value (no ties, fewer than 50 pairs), as R" : "normal approximation with tie correction",
      "confidence interval: Fisher's z with the Fieller standard error",
      "two-sided",
    ],
    warnings: missingWarning(missing),
  });
}
