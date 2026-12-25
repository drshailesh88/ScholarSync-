/** Counts and proportions: association tests, risk measures, balance measures. */
import type { Estimate, StatResult } from "../types";
import { brent, lchoose, lgamma, pchisq, pnorm, qnorm } from "./distributions";
import {
  DEFAULT_LEVEL,
  clean,
  finish,
  groupLabels,
  interval,
  isNegligible,
  moments,
  percent,
  refuse,
  sum,
  type Nums,
} from "./support";

/** Rows of non-negative whole counts. */
export type Counts = readonly (readonly number[])[];

export interface TableOptions {
  rowLabels?: readonly string[];
  colLabels?: readonly string[];
}

interface Table {
  cells: number[][];
  rowLabels: string[];
  colLabels: string[];
  rows: number[];
  cols: number[];
  n: number;
  dropped: string[];
}

function tableProblem(t: Counts): string | null {
  if (t.length === 0 || t[0].length === 0) return "The table is empty.";
  if (t.some((r) => r.length !== t[0].length)) return "The table rows have different lengths.";
  if (t.some((r) => r.some((v) => !(v >= 0) || !Number.isInteger(v)))) {
    return "The table must hold whole counts of 0 or more.";
  }
  return null;
}

/** Margins of the table after removing rows and columns with no one in them. */
function readTable(t: Counts, opts: TableOptions): Table {
  const rl = Array.from({ length: t.length }, (_, i) => opts.rowLabels?.[i] ?? `Row ${i + 1}`);
  const cl = Array.from({ length: t[0].length }, (_, j) => opts.colLabels?.[j] ?? `Column ${j + 1}`);
  const rowSum = t.map((r) => r.reduce((a, b) => a + b, 0));
  const colSum = cl.map((_, j) => t.reduce((a, r) => a + r[j], 0));
  const ri = rowSum.flatMap((v, i) => (v > 0 ? [i] : []));
  const ci = colSum.flatMap((v, j) => (v > 0 ? [j] : []));
  return {
    cells: ri.map((i) => ci.map((j) => t[i][j])),
    rowLabels: ri.map((i) => rl[i]),
    colLabels: ci.map((j) => cl[j]),
    rows: ri.map((i) => rowSum[i]),
    cols: ci.map((j) => colSum[j]),
    n: rowSum.reduce((a, b) => a + b, 0),
    dropped: [
      ...rl.filter((_, i) => rowSum[i] === 0),
      ...cl.filter((_, j) => colSum[j] === 0),
    ],
  };
}

function droppedWarning(t: Table): string[] {
  return t.dropped.length ? [`Left out because nobody is in it: ${t.dropped.join(", ")}.`] : [];
}

/** Cross-tabulate two columns, dropping rows with either value missing. */
export function crossTab<A extends string | number, B extends string | number>(
  a: readonly (A | null | undefined)[],
  b: readonly (B | null | undefined)[],
  rowLevels?: readonly A[],
  colLevels?: readonly B[],
): { table: number[][]; rowLevels: A[]; colLevels: B[]; missing: number } {
  const levels = <T extends string | number>(x: readonly (T | null | undefined)[]): T[] => {
    const seen = new Set<T>();
    for (const v of x) if (v !== null && v !== undefined) seen.add(v);
    return [...seen].sort((p, q) =>
      typeof p === "number" && typeof q === "number" ? p - q : String(p).localeCompare(String(q)),
    );
  };
  const r = rowLevels ? [...rowLevels] : levels(a);
  const c = colLevels ? [...colLevels] : levels(b);
  const ri = new Map(r.map((v, i) => [v, i]));
  const ci = new Map(c.map((v, i) => [v, i]));
  const table = r.map(() => c.map(() => 0));
  let missing = 0;
  const n = Math.max(a.length, b.length);
  for (let k = 0; k < n; k++) {
    const va = a[k];
    const vb = b[k];
    const i = va === null || va === undefined ? undefined : ri.get(va);
    const j = vb === null || vb === undefined ? undefined : ci.get(vb);
    if (i === undefined || j === undefined) missing++;
    else table[i][j]++;
  }
  return { table, rowLevels: r, colLevels: c, missing };
}

// ── Chi-square ─────────────────────────────────────────────────────────────

function expectedCounts(t: Table): number[][] {
  return t.rows.map((r) => t.cols.map((c) => (r * c) / t.n));
}

export interface ExpectedCheck {
  expected: number[][];
  minExpected: number;
  cellsBelow5: number;
  cells: number;
  /** Cochran's rule: none below 1 and at most 20% below 5 (2 x 2: none below 5). */
  ok: boolean;
}

export function expectedCheck(table: Counts): ExpectedCheck | null {
  if (tableProblem(table)) return null;
  const t = readTable(table, {});
  if (t.rows.length < 2 || t.cols.length < 2) return null;
  return checkExpected(t);
}

function checkExpected(t: Table): ExpectedCheck {
  const expected = expectedCounts(t);
  const flat = expected.flat();
  const below = flat.filter((e) => e < 5).length;
  const min = Math.min(...flat);
  return {
    expected,
    minExpected: min,
    cellsBelow5: below,
    cells: flat.length,
    ok: flat.length === 4 ? below === 0 : min >= 1 && below / flat.length <= 0.2,
  };
}

export interface ChiSquareOptions extends TableOptions {
  /** Yates continuity correction; applies to 2 x 2 tables only. Default false. */
  yates?: boolean;
}

/** Pearson chi-square test of association. */
export function chiSquare(table: Counts, opts: ChiSquareOptions = {}): StatResult {
  const yates = opts.yates ?? false;
  const method = yates ? "chi_square_yates" : "chi_square";
  const label = yates ? "Chi-square test with Yates' correction" : "Pearson's chi-square test";
  const bad = tableProblem(table);
  if (bad) return refuse(method, label, 0, bad);
  const t = readTable(table, opts);
  if (t.rows.length < 2 || t.cols.length < 2) {
    return refuse(method, label, t.n, "Everyone falls in one row or one column, so there is nothing to compare.", {}, droppedWarning(t));
  }
  const check = checkExpected(t);
  const E = check.expected;
  const twoByTwo = t.rows.length === 2 && t.cols.length === 2;
  const df = (t.rows.length - 1) * (t.cols.length - 1);
  const plain = sum(t.cells.flatMap((r, i) => r.map((o, j) => (o - E[i][j]) ** 2 / E[i][j])));
  let corrected: number | null = null;
  if (twoByTwo) {
    const c = Math.min(0.5, Math.abs(t.cells[0][0] - E[0][0]));
    corrected = sum(
      t.cells.flatMap((r, i) => r.map((o, j) => (Math.abs(o - E[i][j]) - c) ** 2 / E[i][j])),
    );
  }
  const useYates = yates && corrected !== null;
  const X2 = useYates && corrected !== null ? corrected : plain;
  const v = Math.sqrt(plain / (t.n * Math.min(t.rows.length - 1, t.cols.length - 1)));
  const estimates: Estimate[] = [{ name: "cramers_v", label: "Cramér's V", value: v }];
  if (twoByTwo) {
    const det = t.cells[0][0] * t.cells[1][1] - t.cells[0][1] * t.cells[1][0];
    estimates.push({ name: "phi", label: "Phi", value: Math.sign(det) * v });
  }
  const warnings = droppedWarning(t);
  if (yates && !twoByTwo) warnings.push("Yates' correction only applies to 2 × 2 tables; it was not used.");
  if (!check.ok) {
    warnings.push(
      `${check.cellsBelow5} of ${check.cells} cells have an expected count below 5; Fisher's exact test is safer.`,
    );
  }
  return finish({
    method,
    label,
    n: t.n,
    statistic: { name: "X-squared", value: X2, df },
    p: pchisq(X2, df, false),
    estimates,
    details: {
      observed: t.cells,
      expected: E,
      rowLabels: t.rowLabels,
      colLabels: t.colLabels,
      minExpected: check.minExpected,
      cellsBelow5: check.cellsBelow5,
      residuals: t.cells.map((r, i) => r.map((o, j) => (o - E[i][j]) / Math.sqrt(E[i][j]))),
      adjustedResiduals: t.cells.map((r, i) =>
        r.map(
          (o, j) =>
            (o - E[i][j]) / Math.sqrt(E[i][j] * (1 - t.rows[i] / t.n) * (1 - t.cols[j] / t.n)),
        ),
      ),
      uncorrected: { statistic: plain, p: pchisq(plain, df, false) },
      yates: corrected === null ? null : { statistic: corrected, p: pchisq(corrected, df, false) },
      likelihoodRatio: likelihoodRatio(t, E, df),
    },
    choices: twoByTwo
      ? [
          `continuity correction: ${useYates ? "yes (R's default for 2 × 2)" : "no (SPSS “Pearson Chi-Square” row)"}`,
          "Cramér's V and phi from the uncorrected chi-square",
        ]
      : ["no continuity correction"],
    assumptions: [
      {
        name: "Expected counts",
        passed: check.ok,
        detail: `Smallest expected count ${Number(check.minExpected.toFixed(2))}; ${check.cellsBelow5} of ${check.cells} cells below 5.`,
      },
    ],
    warnings,
  });
}

function likelihoodRatio(t: Table, E: number[][], df: number): { statistic: number; p: number } {
  const g = 2 * sum(t.cells.flatMap((r, i) => r.map((o, j) => (o > 0 ? o * Math.log(o / E[i][j]) : 0))));
  return { statistic: Math.max(0, g), p: pchisq(Math.max(0, g), df, false) };
}

/** Cramér's V for a table; null when it is not defined. */
export function cramersV(table: Counts): number | null {
  const r = chiSquare(table);
  return r.status === "ok" ? r.estimates[0].value : null;
}

/** Chi-square goodness of fit; equal proportions unless stated. */
export function chiSquareGof(
  counts: readonly number[],
  proportions?: readonly number[],
): StatResult {
  const method = "chi_square_gof";
  const label = "Chi-square goodness-of-fit test";
  const n = counts.reduce((a, b) => a + b, 0);
  const bad = tableProblem([counts]);
  if (bad) return refuse(method, label, 0, bad);
  if (counts.length < 2) return refuse(method, label, n, "Needs at least two categories.");
  if (n === 0) return refuse(method, label, 0, "The table is empty.");
  const w = proportions ?? counts.map(() => 1);
  if (w.length !== counts.length || w.some((v) => !(v > 0))) {
    return refuse(method, label, n, "Every category needs an expected share above 0.");
  }
  const total = sum(w);
  const E = w.map((v) => (n * v) / total);
  const X2 = sum(counts.map((o, i) => (o - E[i]) ** 2 / E[i]));
  const df = counts.length - 1;
  return finish({
    method,
    label,
    n,
    statistic: { name: "X-squared", value: X2, df },
    p: pchisq(X2, df, false),
    estimates: [],
    details: { observed: [...counts], expected: E },
    choices: [proportions ? "expected shares as stated" : "equal shares expected in every category"],
    warnings: E.some((e) => e < 5) ? ["Some expected counts are below 5; the p-value is rough."] : [],
  });
}

// ── Fisher's exact test ────────────────────────────────────────────────────

export interface FisherOptions extends TableOptions {
  confLevel?: number;
  /** Work allowed for the exact calculation before switching to simulation. */
  maxWork?: number;
  /** Tables drawn when simulating. */
  simulations?: number;
  seed?: number;
}

/** Relative slack when deciding that a table is "as likely" as the observed one (R's value). */
const TIE_SLACK = 1 + 1e-7;

export function fisherExact(table: Counts, opts: FisherOptions = {}): StatResult {
  const method = "fisher";
  const label = "Fisher's exact test";
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  const bad = tableProblem(table);
  if (bad) return refuse(method, label, 0, bad);
  const t = readTable(table, opts);
  const warnings = droppedWarning(t);
  if (t.rows.length < 2 || t.cols.length < 2) {
    return refuse(method, label, t.n, "Everyone falls in one row or one column, so there is nothing to compare.", {}, warnings);
  }
  const base = { observed: t.cells, rowLabels: t.rowLabels, colLabels: t.colLabels };
  if (t.rows.length === 2 && t.cols.length === 2) {
    const r = fisher2x2(t.cells, level);
    return finish({
      method,
      label,
      n: t.n,
      p: r.p,
      estimates: [
        {
          name: "odds_ratio_conditional",
          label: "Odds ratio (conditional estimate)",
          value: r.or,
          ci: interval(r.low, r.high, level),
        },
      ],
      details: { ...base, exact: true },
      choices: [
        "two-sided p: sum of all tables no more likely than the observed one (as R and SPSS)",
        "odds ratio is the conditional maximum-likelihood estimate with an exact interval (as R), not the cross-product ratio",
      ],
      warnings,
    });
  }
  const exact = fisherNetwork(t, opts.maxWork ?? 2e7);
  if (exact !== null) {
    return finish({
      method,
      label: "Fisher's exact test (Freeman-Halton)",
      n: t.n,
      p: exact,
      estimates: [],
      details: { ...base, exact: true },
      choices: ["exact p-value over all tables with the same margins"],
      warnings,
    });
  }
  const seed = opts.seed ?? 20240101;
  const B = opts.simulations ?? Math.max(10000, Math.min(100000, Math.floor(5e7 / t.n)));
  const hits = fisherSimulate(t, B, seed);
  const p = (hits + 1) / (B + 1);
  const half = qnorm(0.995) * Math.sqrt((p * (1 - p)) / B);
  warnings.push(
    `The table is too large to enumerate, so the p-value is a simulation of ${B} tables (99% range ${Math.max(0, p - half).toPrecision(3)} to ${Math.min(1, p + half).toPrecision(3)}).`,
  );
  return finish({
    method,
    label: "Fisher's exact test (Monte Carlo)",
    n: t.n,
    p,
    estimates: [],
    details: { ...base, exact: false, simulations: B, seed, pLow: Math.max(0, p - half), pHigh: Math.min(1, p + half) },
    choices: [`Monte Carlo p-value: ${B} simulated tables, seed ${seed}`],
    warnings,
  });
}

interface Fisher2x2 {
  p: number;
  or: number;
  low: number;
  high: number;
}

function fisher2x2(c: number[][], level: number): Fisher2x2 {
  const m = c[0][0] + c[1][0];
  const n = c[0][1] + c[1][1];
  const k = c[0][0] + c[0][1];
  const x = c[0][0];
  const lo = Math.max(0, k - n);
  const hi = Math.min(k, m);
  const support = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  const base = support.map((v) => lchoose(m, v) + lchoose(n, k - v));
  /** Noncentral hypergeometric probabilities at log odds ratio b. */
  const probs = (b: number): number[] => {
    const l = support.map((v, i) => base[i] + b * v);
    const top = Math.max(...l);
    const w = l.map((v) => Math.exp(v - top));
    const s = sum(w);
    return w.map((v) => v / s);
  };
  const p0 = probs(0);
  const obs = p0[x - lo];
  const p = Math.min(1, sum(p0.filter((v) => v <= obs * TIE_SLACK)));
  const solve = (f: (b: number) => number): number => {
    let a = -1;
    let b = 1;
    let fa = f(a);
    let fb = f(b);
    for (let i = 0; i < 60 && fa * fb > 0; i++) {
      a *= 2;
      b *= 2;
      fa = f(a);
      fb = f(b);
    }
    return Math.exp(brent(f, a, b, fa, fb, 1e-14));
  };
  const alpha = (1 - level) / 2;
  let or: number;
  if (x === lo) or = 0;
  else if (x === hi) or = Infinity;
  else or = solve((b) => sum(probs(b).map((q, i) => q * (support[i] - x))));
  // Tails from the small side only, so extreme limits keep their digits.
  const low =
    x === lo ? 0 : solve((b) => sum(probs(b).filter((_, i) => support[i] >= x)) - alpha);
  const high =
    x === hi ? Infinity : solve((b) => sum(probs(b).filter((_, i) => support[i] <= x)) - alpha);
  return { p, or, low, high };
}

/**
 * Exact p for an r x c table, in the spirit of Mehta and Patel's network
 * algorithm. The table is filled column by column, cell by cell. The total
 * probability of every way to finish a part-filled table is known in closed
 * form (a hypergeometric product), so as soon as that total is no larger than
 * the observed table's probability, all of its completions count and are added
 * in one step. Columns are joined through nodes: the multiset of row totals
 * still to fill, with the distinct values of sum(log x!) that lead there.
 * Returns null when the work limit is reached.
 */
function fisherNetwork(t: Table, maxWork: number): number | null {
  const flip = t.rows.length > t.cols.length;
  const rows = flip ? t.cols : t.rows;
  // Largest column last: it is fixed by the others, so it costs nothing.
  const cols = [...(flip ? t.rows : t.cols)].sort((a, b) => a - b);
  const R = rows.length;
  const n = t.n;
  const lf = new Float64Array(n + 1);
  for (let i = 2; i <= n; i++) lf[i] = lgamma(i + 1);
  const logFacts = (x: readonly number[]): number => sum(x.map((v) => lf[v]));
  // log probability of a table = K - sum(log x_ij!)
  const K = logFacts(rows) + logFacts(cols) - lf[n];
  const logObs = K - logFacts(t.cells.flat()) + Math.log(TIE_SLACK);
  const negligible = Math.exp(logObs) * 1e-18;

  /** Distinct past costs, keyed by the rounded cost, with how many paths share each. */
  type Past = Map<number, { cost: number; weight: number }>;
  interface Node {
    left: number[];
    past: Past;
  }
  let layer = new Map<string, Node>();
  const root = [...rows].sort((a, b) => a - b);
  layer.set(root.join(","), { left: root, past: new Map([[0, { cost: 0, weight: 1 }]]) });

  let p = 0;
  let work = 0;
  for (let stage = 0; stage < cols.length - 1; stage++) {
    const last = stage === cols.length - 2;
    const nextLayer = new Map<string, Node>();
    const after = cols.slice(stage + 1);
    const constant = lf[after.reduce((a, b) => a + b, 0)] - logFacts(after);
    for (const { left, past } of layer.values()) {
      const paths = [...past.values()].sort((a, b) => a.cost - b.cost);
      const first = paths[0].cost;
      // suffix[i] = total weight of paths i.. relative to the cheapest path.
      const suffix = new Float64Array(paths.length + 1);
      for (let i = paths.length - 1; i >= 0; i--) {
        suffix[i] = suffix[i + 1] + paths[i].weight * Math.exp(first - paths[i].cost);
      }
      const pooled = new Array<number>(R + 1).fill(0);
      for (let i = R - 1; i >= 0; i--) pooled[i] = pooled[i + 1] + left[i];
      const next = new Array<number>(R).fill(0);
      const base = K + constant - logFacts(left);

      /**
       * Fill row i of this column with `todo` still to place. `acc` is the log
       * weight of the cells fixed so far, `cost` their sum of log x!, and
       * paths[0..open) are those whose completions are not settled yet.
       */
      const fill = (i: number, todo: number, acc: number, cost: number, open: number): boolean => {
        const lo = Math.max(0, todo - pooled[i + 1]);
        const hi = Math.min(left[i], todo);
        const mode = Math.min(hi, Math.max(lo, Math.floor(((todo + 1) * (left[i] + 1)) / (pooled[i] + 2))));
        for (const dir of [1, -1]) {
          for (let v = dir === 1 ? mode : mode - 1; v >= lo && v <= hi; v += dir) {
            if (++work > maxWork) return false;
            const rest = todo - v;
            const own = acc + lf[left[i]] - lf[v] - lf[left[i] - v];
            const S = pooled[i + 1];
            // Log probability of everything that can follow, before the path's own cost.
            const mass = base + own + lf[S] - lf[rest] - lf[S - rest];
            let m = open;
            while (m > 0 && mass - paths[m - 1].cost <= logObs) m--;
            if (m < open) {
              const lump = (suffix[m] - suffix[open]) * Math.exp(mass - first);
              p += lump;
              if (m === 0 && lump <= negligible) break;
            }
            if (m === 0) continue;
            next[i] = left[i] - v;
            if (i < R - 2) {
              if (!fill(i + 1, rest, own, cost + lf[v], m)) return false;
              continue;
            }
            // One row left, so the column is complete. If only one more column
            // follows, the whole table is fixed and is likelier than observed.
            if (last) continue;
            next[R - 1] = left[R - 1] - rest;
            const node = [...next].sort((a, b) => a - b);
            const key = node.join(",");
            let target = nextLayer.get(key);
            if (!target) {
              target = { left: node, past: new Map() };
              nextLayer.set(key, target);
            }
            const added = cost + lf[v] + lf[rest];
            work += 10 + 4 * m; // map work costs more than a loop step
            for (let q = 0; q < m; q++) {
              const total = paths[q].cost + added;
              const id = Math.round(total * 1e9);
              const same = target.past.get(id);
              if (same) same.weight += paths[q].weight;
              else target.past.set(id, { cost: total, weight: paths[q].weight });
            }
          }
        }
        return true;
      };
      if (!fill(0, cols[stage], 0, 0, paths.length)) return null;
    }
    layer = nextLayer;
  }
  return Math.min(1, p);
}

/** Small, fast, seeded generator (mulberry32); fine for shuffling. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fisherSimulate(t: Table, B: number, seed: number): number {
  const random = seededRandom(seed);
  const n = t.n;
  const lf = new Float64Array(n + 1);
  for (let i = 2; i <= n; i++) lf[i] = lgamma(i + 1);
  const c = t.cols.length;
  const colOf = new Int32Array(n);
  let at = 0;
  t.cols.forEach((v, j) => {
    for (let i = 0; i < v; i++) colOf[at++] = j;
  });
  const obs = sum(t.cells.flat().map((v) => lf[v])) - Math.log(TIE_SLACK);
  const counts = new Int32Array(t.rows.length * c);
  let hits = 0;
  for (let b = 0; b < B; b++) {
    counts.fill(0);
    let pos = 0;
    for (let i = 0; i < t.rows.length; i++) {
      for (let q = 0; q < t.rows[i]; q++, pos++) {
        const j = pos + Math.floor(random() * (n - pos));
        const tmp = colOf[j];
        colOf[j] = colOf[pos];
        colOf[pos] = tmp;
        counts[i * c + tmp]++;
      }
    }
    let cost = 0;
    for (const v of counts) cost += lf[v];
    if (cost >= obs) hits++;
  }
  return hits;
}

// ── Trend ──────────────────────────────────────────────────────────────────

/** Cochran-Armitage test for a trend in proportions across ordered groups. */
export function cochranArmitage(
  events: readonly number[],
  totals: readonly number[],
  scores?: readonly number[],
  opts: { labels?: readonly string[] } = {},
): StatResult {
  const method = "cochran_armitage";
  const label = "Cochran-Armitage test for trend";
  const bad = tableProblem([events, totals]);
  if (bad) return refuse(method, label, 0, bad);
  const s = scores ?? events.map((_, i) => i + 1);
  if (s.length !== events.length) return refuse(method, label, 0, "Each group needs one score.");
  if (events.some((v, i) => v > totals[i])) {
    return refuse(method, label, 0, "A group has more events than people.");
  }
  const keep = totals.flatMap((v, i) => (v > 0 ? [i] : []));
  const N = totals.reduce((a, b) => a + b, 0);
  if (keep.length < 2) return refuse(method, label, N, "Needs at least two groups with people in them.");
  const p = events.reduce((a, b) => a + b, 0) / N;
  if (p === 0 || p === 1) {
    return refuse(method, label, N, "The outcome is the same for everyone, so there is no trend to test.");
  }
  const sbar = sum(keep.map((i) => totals[i] * s[i])) / N;
  const Sxx = sum(keep.map((i) => totals[i] * (s[i] - sbar) ** 2));
  if (!(Sxx > 0)) return refuse(method, label, N, "All groups have the same score.");
  const T = sum(keep.map((i) => (events[i] - totals[i] * p) * (s[i] - sbar)));
  const z = T / Math.sqrt(p * (1 - p) * Sxx);
  const labels = groupLabels(events.length, opts.labels);
  const lbl = (z * z * (N - 1)) / N;
  return finish({
    method,
    label,
    n: N,
    statistic: { name: "z", value: z },
    p: Math.min(1, 2 * pnorm(-Math.abs(z))),
    estimates: [
      { name: "trend_slope", label: "Change in proportion per unit score", value: T / Sxx },
    ],
    details: {
      groups: keep.map((i) => ({ label: labels[i], events: events[i], n: totals[i], proportion: events[i] / totals[i], score: s[i] })),
      chiSquare: z * z,
      linearByLinear: { statistic: lbl, df: 1, p: pchisq(lbl, 1, false) },
    },
    choices: [
      `scores: ${s.join(", ")}`,
      "two-sided; z² equals R prop.trend.test",
      "SPSS “Linear-by-Linear Association” is this chi-square times (N − 1)/N",
    ],
  });
}

// ── Risk measures for a 2 x 2 table ────────────────────────────────────────

export interface RiskOptions extends TableOptions {
  confLevel?: number;
  /** Add 0.5 to every cell when one is zero (Haldane-Anscombe). Default true. */
  zeroCorrection?: boolean;
}

/**
 * Odds ratio (Woolf), risk ratio (log method) and risk difference (Wald, and
 * Newcombe) for [[exposed event, exposed no event], [unexposed event, unexposed no event]].
 */
export function riskMeasures(table: Counts, opts: RiskOptions = {}): StatResult {
  const method = "risk_measures";
  const label = "Odds ratio, risk ratio and risk difference";
  const level = opts.confLevel ?? DEFAULT_LEVEL;
  const bad = tableProblem(table);
  if (bad) return refuse(method, label, 0, bad);
  if (table.length !== 2 || table[0].length !== 2) {
    return refuse(method, label, 0, "These measures need a 2 × 2 table.");
  }
  const [[a, b], [c, d]] = table as readonly [readonly [number, number], readonly [number, number]];
  const n1 = a + b;
  const n2 = c + d;
  const n = n1 + n2;
  if (n1 === 0 || n2 === 0) return refuse(method, label, n, "One of the two groups is empty.");
  if (a + c === 0 || b + d === 0) {
    return refuse(method, label, n, "The outcome is the same for everyone, so risks cannot be compared.");
  }
  const zero = a * b * c * d === 0;
  const add = zero && (opts.zeroCorrection ?? true) ? 0.5 : 0;
  const [A, B, C, D] = [a + add, b + add, c + add, d + add];
  const z = qnorm((1 + level) / 2);
  const expCI = (v: number, se: number) => {
    const l = Math.log(v);
    return { se, ci: interval(Math.exp(l - z * se), Math.exp(l + z * se), level), p: Math.min(1, 2 * pnorm(-Math.abs(l / se))) };
  };
  const warnings: string[] = [];
  const estimates: Estimate[] = [];
  if (zero && add === 0) {
    warnings.push("A cell is zero, so the odds ratio and risk ratio have no usable interval.");
  } else {
    const or = (A * D) / (B * C);
    const rr = A / (A + B) / (C / (C + D));
    estimates.push(
      { name: "odds_ratio", label: "Odds ratio", value: or, ...expCI(or, Math.sqrt(1 / A + 1 / B + 1 / C + 1 / D)) },
      {
        name: "risk_ratio",
        label: "Risk ratio",
        value: rr,
        ...expCI(rr, Math.sqrt(1 / A - 1 / (A + B) + 1 / C - 1 / (C + D))),
      },
    );
    if (zero) warnings.push("A cell is zero, so 0.5 was added to every cell for the odds ratio and risk ratio.");
  }
  const p1 = a / n1;
  const p2 = c / n2;
  const rd = p1 - p2;
  const seRD = Math.sqrt((p1 * (1 - p1)) / n1 + (p2 * (1 - p2)) / n2);
  const wilson = (x: number, m: number): [number, number] => {
    const p = x / m;
    const mid = (x + (z * z) / 2) / (m + z * z);
    const half = (z / (m + z * z)) * Math.sqrt(m * p * (1 - p) + (z * z) / 4);
    return [Math.max(0, mid - half), Math.min(1, mid + half)];
  };
  const [l1, u1] = wilson(a, n1);
  const [l2, u2] = wilson(c, n2);
  estimates.push({
    name: "risk_difference",
    label: "Risk difference",
    value: rd,
    se: seRD,
    ci: interval(rd - z * seRD, rd + z * seRD, level),
  });
  return finish({
    method,
    label,
    n,
    estimates,
    details: {
      risk1: p1,
      risk2: p2,
      newcombe: {
        low: rd - Math.sqrt((p1 - l1) ** 2 + (u2 - p2) ** 2),
        high: rd + Math.sqrt((u1 - p1) ** 2 + (p2 - l2) ** 2),
        level,
      },
      numberNeededToTreat: rd === 0 ? null : 1 / Math.abs(rd),
      zeroCorrection: add > 0,
    },
    choices: [
      "odds ratio: cross-product with Woolf (log) interval, as SPSS",
      "risk ratio: log-normal interval, as SPSS",
      "risk difference: Wald interval; Newcombe interval also calculated",
      "p-values are Wald tests",
      ...(add ? ["0.5 added to every cell because one is zero"] : []),
    ],
    warnings,
  });
}

// ── Balance between groups ─────────────────────────────────────────────────

/** Standardised mean difference for a numeric variable (average of the two variances). */
export function smdContinuous(
  x: Nums,
  y: Nums,
  opts: { confLevel?: number } = {},
): StatResult {
  const method = "smd";
  const label = "Standardised mean difference";
  const a = clean(x).values;
  const b = clean(y).values;
  const n = a.length + b.length;
  if (a.length < 2 || b.length < 2) return refuse(method, label, n, "Each group needs at least 2 values.");
  const ma = moments(a);
  const mb = moments(b);
  const sd = Math.sqrt((ma.variance + mb.variance) / 2);
  if (isNegligible(sd, Math.max(Math.abs(ma.mean), Math.abs(mb.mean)))) {
    return refuse(method, label, n, "All values are identical, so there is no SD to standardise by.");
  }
  return smdResult((ma.mean - mb.mean) / sd, a.length, b.length, opts.confLevel ?? DEFAULT_LEVEL, [
    "divided by the square root of the average of the two variances (as R tableone)",
  ]);
}

/** Standardised difference for a categorical variable (Yang and Dalton 2012). */
export function smdCategorical(
  counts1: readonly number[],
  counts2: readonly number[],
  opts: { confLevel?: number } = {},
): StatResult {
  const method = "smd";
  const label = "Standardised mean difference";
  const bad = tableProblem([counts1, counts2]);
  if (bad) return refuse(method, label, 0, bad);
  const n1 = counts1.reduce((a, b) => a + b, 0);
  const n2 = counts2.reduce((a, b) => a + b, 0);
  if (n1 === 0 || n2 === 0) return refuse(method, label, n1 + n2, "One of the two groups is empty.");
  const keep = counts1.flatMap((v, i) => (v + counts2[i] > 0 ? [i] : []));
  if (keep.length < 2) {
    return refuse(method, label, n1 + n2, "Everyone is in one category, so there is no difference to standardise.");
  }
  // Drop the first category; the rest carry all the information.
  const idx = keep.slice(1);
  const p = idx.map((i) => counts1[i] / n1);
  const q = idx.map((i) => counts2[i] / n2);
  const S = idx.map((_, i) =>
    idx.map((__, j) =>
      i === j ? (p[i] * (1 - p[i]) + q[i] * (1 - q[i])) / 2 : -(p[i] * p[j] + q[i] * q[j]) / 2,
    ),
  );
  const d = p.map((v, i) => v - q[i]);
  const w = solveSymmetric(S, d);
  if (!w) return refuse(method, label, n1 + n2, "The two groups share no categories, so the difference is not defined.");
  const dist = Math.sqrt(Math.max(0, sum(d.map((v, i) => v * w[i]))));
  const value = idx.length === 1 ? Math.sign(d[0]) * dist : dist;
  return smdResult(value, n1, n2, opts.confLevel ?? DEFAULT_LEVEL, [
    idx.length === 1
      ? "difference in proportions over the average binomial SD"
      : "Mahalanobis distance between the category proportions (Yang and Dalton), always positive",
  ]);
}

function smdResult(d: number, n1: number, n2: number, level: number, choices: string[]): StatResult {
  const se = Math.sqrt((n1 + n2) / (n1 * n2) + (d * d) / (2 * (n1 + n2)));
  const z = qnorm((1 + level) / 2);
  return finish({
    method: "smd",
    label: "Standardised mean difference",
    n: n1 + n2,
    estimates: [
      { name: "smd", label: "Standardised mean difference", value: d, se, ci: interval(d - z * se, d + z * se, level) },
    ],
    choices: [...choices, `large-sample ${percent(level)} interval`],
  });
}

/** Solve S w = d by Gaussian elimination with pivoting; null when singular. */
function solveSymmetric(S: readonly (readonly number[])[], d: readonly number[]): number[] | null {
  const n = d.length;
  const M = S.map((r, i) => [...r, d[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-13) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const w = new Array<number>(n);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * w[k];
    w[r] = s / M[r][r];
  }
  return w;
}
