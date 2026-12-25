/**
 * The Freeman-Halton (r x c Fisher) test: an exact p-value where the work is
 * affordable, and a seeded simulation where it is not. Which one is used
 * depends only on the table, never on the clock, so every machine agrees.
 */
import { lgamma, qnorm } from "./distributions";
import { sum } from "./support";

/** Tables within this factor of the observed probability count as ties (as R). */
export const TIE_SLACK = 1 + 1e-7;

/** Path costs are kept on a fixed grid so that equal costs meet in one entry. */
const GRID = 2 ** 30;
/** What is left of a tail once a term is this small a share of the p-value is dropped. */
const SPENT = 1e-15;

function logFactorials(n: number): Float64Array {
  const lf = new Float64Array(n + 1);
  for (let i = 2; i <= n; i++) lf[i] = lgamma(i + 1);
  return lf;
}

const ascending = (a: number, b: number): number => a - b;

/** A copy of `a` with room for `size` entries. */
function ints(a: Int32Array, size: number): Int32Array<ArrayBuffer> {
  const b = new Int32Array(size);
  b.set(a);
  return b;
}
function reals(a: Float64Array, size: number): Float64Array<ArrayBuffer> {
  const b = new Float64Array(size);
  b.set(a);
  return b;
}

/**
 * The states between two columns. A node is the sorted row totals still to be
 * filled; its paths are the distinct values of sum(log x!) that lead to it,
 * each with the number of ways to get there. Both live in open-addressed hash
 * tables over typed arrays.
 */
class Layer {
  nodes = 0;
  left: Int32Array;
  /** Bounds on what the remaining columns can add to sum(log x!). */
  least = new Float64Array(256);
  most = new Float64Array(256);
  /** Log probability of all completions together, before the cost of the path. */
  mass = new Float64Array(256);
  count = new Int32Array(256);
  private nodeSlots = new Int32Array(1024).fill(-1);

  paths = 0;
  pathNode = new Int32Array(1024);
  pathCost = new Float64Array(1024);
  pathWays = new Float64Array(1024);
  private pathSlots = new Int32Array(4096).fill(-1);

  constructor(private readonly R: number) {
    this.left = new Int32Array(256 * R);
  }

  private hashNode(v: Int32Array, at: number): number {
    let h = 17;
    for (let i = 0; i < this.R - 1; i++) h = Math.imul(h ^ v[at + i], 0x9e3779b1) ^ (h >>> 15);
    return (h ^ (h >>> 13)) >>> 0;
  }

  /** Index of the node, or ~index if it had to be created. */
  node(v: Int32Array): number {
    const R = this.R;
    let mask = this.nodeSlots.length - 1;
    let s = this.hashNode(v, 0) & mask;
    for (let k = this.nodeSlots[s]; k >= 0; k = this.nodeSlots[s]) {
      let i = 0;
      while (i < R - 1 && this.left[k * R + i] === v[i]) i++;
      if (i === R - 1) return k; // the last total follows from the others
      s = (s + 1) & mask;
    }
    const k = this.nodes++;
    if (k >= this.count.length) {
      const size = 2 * k;
      this.left = ints(this.left, size * R);
      this.count = ints(this.count, size);
      this.least = reals(this.least, size);
      this.most = reals(this.most, size);
      this.mass = reals(this.mass, size);
    }
    this.left.set(v, k * R);
    this.nodeSlots[s] = k;
    if (this.nodes * 2 > this.nodeSlots.length) {
      this.nodeSlots = new Int32Array(this.nodeSlots.length * 2).fill(-1);
      mask = this.nodeSlots.length - 1;
      for (let j = 0; j < this.nodes; j++) {
        s = this.hashNode(this.left, j * R) & mask;
        while (this.nodeSlots[s] >= 0) s = (s + 1) & mask;
        this.nodeSlots[s] = j;
      }
    }
    return ~k;
  }

  private hashPath(node: number, cost: number): number {
    let h = Math.imul(node, 0x9e3779b1) ^ Math.imul((cost * GRID) | 0, 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 15), 0xc2b2ae35);
    return (h ^ (h >>> 13)) >>> 0;
  }

  /** Index of the path, or ~slot where it would go. */
  path(node: number, cost: number): number {
    const mask = this.pathSlots.length - 1;
    let s = this.hashPath(node, cost) & mask;
    for (let k = this.pathSlots[s]; k >= 0; k = this.pathSlots[s]) {
      if (this.pathCost[k] === cost && this.pathNode[k] === node) return k;
      s = (s + 1) & mask;
    }
    return ~s;
  }

  addPath(node: number, cost: number, ways: number): void {
    const found = this.path(node, cost);
    if (found >= 0) {
      this.pathWays[found] += ways;
      return;
    }
    const k = this.paths++;
    if (k >= this.pathNode.length) {
      this.pathNode = ints(this.pathNode, 2 * k);
      this.pathCost = reals(this.pathCost, 2 * k);
      this.pathWays = reals(this.pathWays, 2 * k);
    }
    this.pathNode[k] = node;
    this.pathCost[k] = cost;
    this.pathWays[k] = ways;
    this.count[node]++;
    this.pathSlots[~found] = k;
    if (this.paths * 2 > this.pathSlots.length) {
      this.pathSlots = new Int32Array(this.pathSlots.length * 4).fill(-1);
      const mask = this.pathSlots.length - 1;
      for (let j = 0; j < this.paths; j++) {
        let s = this.hashPath(this.pathNode[j], this.pathCost[j]) & mask;
        while (this.pathSlots[s] >= 0) s = (s + 1) & mask;
        this.pathSlots[s] = j;
      }
    }
  }
}

/** The largest sum(log x!) of `total` split into parts no bigger than `caps` (ascending). */
function packed(lf: Float64Array, total: number, caps: ArrayLike<number>): number {
  let s = 0;
  for (let i = caps.length - 1, todo = total; i >= 0 && todo > 0; i--) {
    const x = Math.min(todo, caps[i]);
    s += lf[x];
    todo -= x;
  }
  return s;
}

/** A step that visits every index below n once, in a scattered order. */
function scatterStep(n: number): number {
  const shared = (a: number, b: number): number => (b === 0 ? a : shared(b, a % b));
  let step = Math.max(1, Math.floor(n * 0.618));
  while (shared(step, n) > 1) step++;
  return step;
}

/**
 * A rough count of the steps the exact method needs, from the margins and the
 * observed probability alone: for each column, the states that lead to it times
 * the ways to fill it. Each count is the number of whole points in the ellipsoid
 * where a hypergeometric fill is still likelier than the observed table. Good
 * to a factor of about ten, mostly on the high side, which is enough to turn
 * away hopeless tables.
 */
function workGuess(rows: ArrayLike<number>, cols: readonly number[], logObs: number): number {
  const R = rows.length;
  const n = sum(cols);
  /** Ways to put `total` of `pool` patients in the rows, counting the first D rows only. */
  const fills = (total: number, pool: number, D: number): number => {
    const spread = pool > 1 ? (total * (pool - total)) / (pool - 1) : 0;
    let shared = D === R - 1 ? rows[R - 1] / n : 1; // rows hold each other back
    let logPeak = 0;
    const sd: number[] = [];
    for (let i = 0; i < D; i++) {
      const q = rows[i] / n;
      const v = spread * q * (1 - q);
      if (D === R - 1) shared /= 1 - q;
      sd.push(Math.sqrt(v));
      logPeak -= 0.5 * Math.log(2 * Math.PI * (v + 0.16)); // 0.16 = 1 / (2 pi): a cell that cannot vary adds nothing
    }
    shared = Math.min(1, Math.max(1e-3, shared));
    logPeak -= 0.5 * Math.log(shared);
    const radius = Math.sqrt(2 * Math.max(0.5, logPeak - logObs));
    const ball = Math.PI ** (D / 2) / Math.exp(lgamma(D / 2 + 1));
    return Math.max(1, sd.reduce((a, s) => a * (s * radius + 0.5), ball * Math.sqrt(shared)));
  };
  let states = 1;
  let used = 0;
  let total = 0;
  for (let j = 0; j < cols.length - 1; j++) {
    const last = j === cols.length - 2;
    const steps = states * fills(cols[j], n - used, last ? R - 2 : R - 1);
    total += steps;
    used += cols[j];
    states = Math.min(steps, fills(used, n, R - 1));
  }
  return total;
}

/**
 * Exact p for an r x c table, in the spirit of Mehta and Patel's network
 * algorithm. The table is filled column by column, cell by cell, and a part-
 * filled table is settled in one step as soon as either
 *  - all its completions together are no likelier than the observed table, or
 *    even the likeliest one is not (they all count: their total probability is
 *    a hypergeometric product in closed form); or
 *  - even the least likely completion is likelier than the observed table
 *    (none counts).
 * Returns null when the work would exceed `maxWork`. That is judged from the
 * margins before starting and again from the first few states of each column,
 * so a hopeless table is given up early.
 */
export function fisherNetwork(cells: readonly (readonly number[])[], maxWork: number): number | null {
  const byRow = cells.map((r) => sum(r));
  const byCol = cells[0].map((_, j) => sum(cells.map((r) => r[j])));
  const flip = byRow.length > byCol.length;
  const rows = Int32Array.from(flip ? byCol : byRow).sort();
  // Largest column last: it is fixed by the others, so it costs nothing.
  const cols = [...(flip ? byRow : byCol)].sort(ascending);
  const R = rows.length;
  const n = sum(cols);
  const widest = rows[R - 1];
  const lf = logFactorials(n);
  const logFacts = (x: readonly number[]): number => sum(x.map((v) => lf[v]));
  // Log probability of a table = K - its cost, the sum of log x!.
  const K = logFacts([...rows]) + logFacts(cols) - lf[n];
  /** A table counts when its cost reaches this. */
  const cut = logFacts(cells.flat()) - Math.log(TIE_SLACK);
  const negligible = Math.exp(K - cut) * 1e-18;

  if (workGuess(rows, cols, K - cut) > 3 * maxWork) return null;

  let p = 0;
  let work = 0;
  let layer = new Layer(R);
  layer.node(rows);
  layer.addPath(0, 0, 1);

  // State of the column and node being worked on, shared by the functions below.
  let next = layer;
  let after: number[] = [];
  let last = false;
  let base = 0; // log mass of everything from this node on
  let afterMass = 0; // the same for the later columns, before the row totals
  let first = 0; // cost of the cheapest path
  let cost = new Float64Array(0); // path costs, ascending
  let ways = new Float64Array(0);
  let tail = new Float64Array(0); // tail[i] = weight of paths i.. relative to the cheapest
  const left = new Int32Array(R);
  const pooled = new Int32Array(R + 1);
  const remains = new Int32Array(R);
  const sorted = new Int32Array(R);
  // For the bounds on the later columns.
  const logU = new Float64Array(widest + 1);
  const rowMost = new Float64Array(widest + 1);
  let V: number[] = [];
  let logV: number[] = [];
  let colConst = 0;

  /** First of the paths [0, open) that costs at least x. */
  const search = (x: number, open: number): number => {
    if (open === 0 || cost[open - 1] < x) return open;
    if (cost[0] >= x) return 0;
    let a = 0;
    let b = open - 1;
    while (b - a > 1) {
      const m = (a + b) >> 1;
      if (cost[m] >= x) b = m;
      else a = m;
    }
    return b;
  };

  /** Bounds and mass for a node just created. */
  const measure = (k: number): void => {
    const A = after.length;
    work += R * A;
    // Least: for any multipliers u, v the sum over cells of min(log x! - x log(uv))
    // plus the margins times log u, log v is a lower bound (weak duality), and the
    // minimum over whole x is at floor(uv). These u, v are close to the best.
    let least = colConst;
    let most = 0;
    let facts = 0;
    for (let i = 0; i < R; i++) {
      const r = sorted[i];
      least += r * logU[r];
      most += rowMost[r];
      facts += lf[r];
      for (let j = 0; j < A; j++) {
        const x = Math.min(n, Math.floor((r + A / 2) * V[j]));
        least += lf[x] - x * (logU[r] + logV[j]);
      }
    }
    // Most: every row packed into the fewest columns, or every column into the fewest rows.
    let other = 0;
    for (let j = 0; j < A; j++) other += packed(lf, after[j], sorted);
    next.least[k] = least - 1e-8;
    next.most[k] = Math.min(most, other) + 1e-8;
    next.mass[k] = afterMass - facts;
  };

  /** A finished column: settle what can be settled and pass the rest on. */
  const arrive = (added: number, open: number): void => {
    for (let a = 0; a < R; a++) {
      const x = remains[a];
      let b = a - 1;
      for (; b >= 0 && sorted[b] > x; b--) sorted[b + 1] = sorted[b];
      sorted[b + 1] = x;
    }
    let k = next.node(sorted);
    if (k < 0) {
      k = ~k;
      measure(k);
    }
    const allCount = search(cut - added - next.least[k], open);
    if (allCount < open) p += (tail[allCount] - tail[open]) * Math.exp(next.mass[k] - added - first);
    const noneCount = search(cut - added - next.most[k], allCount);
    work += 4 + 4 * (allCount - noneCount);
    for (let q = noneCount; q < allCount; q++) {
      next.addPath(k, Math.round((cost[q] + added) * GRID) / GRID, ways[q]);
    }
  };

  /**
   * The last free cell when only one column follows: each value v is one whole
   * table. Walks outwards from the likeliest value `mode`, skipping tables
   * likelier than the observed one; each probability follows from its neighbour's.
   */
  const finishTable = (v: number, dir: 1 | -1, lo: number, hi: number, todo: number, acc: number, open: number): void => {
    if (v < lo || v > hi) return;
    const a = left[R - 2];
    const b = left[R - 1];
    const spare = b - todo;
    const top = base + acc + lf[a] + lf[b];
    const enough = cut - K + top - cost[open - 1];
    while (lf[v] + lf[a - v] + lf[todo - v] + lf[spare + v] < enough) {
      work++;
      const z = v + 8 * dir;
      // The cost is convex in v, so a jump that lands below `enough` skipped nothing.
      if (z >= lo && z <= hi && lf[z] + lf[a - z] + lf[todo - z] + lf[spare + z] < enough) v = z;
      else v += dir;
      if (v < lo || v > hi) return;
    }
    let prob = Math.exp(top - first - (lf[v] + lf[a - v] + lf[todo - v] + lf[spare + v]));
    let m = open;
    for (;;) {
      work++;
      if (m > 0) m = search(cut - K + top - (lf[v] + lf[a - v] + lf[todo - v] + lf[spare + v]), open);
      const lump = (tail[m] - tail[open]) * prob;
      p += lump;
      if (m === 0 && lump <= Math.max(negligible, p * SPENT)) return;
      if (dir === 1) {
        if (v === hi) return;
        prob *= ((a - v) * (todo - v)) / ((v + 1) * (spare + v + 1));
        v++;
      } else {
        if (v === lo) return;
        prob *= (v * (spare + v)) / ((a - v + 1) * (todo - v + 1));
        v--;
      }
    }
  };

  /**
   * Fill row i of this column with `todo` still to place. `acc` is the log
   * weight of the cells fixed so far, `spent` their sum of log x!, and paths
   * [0, open) are those not settled yet. False when the work limit is reached.
   */
  const fill = (i: number, todo: number, acc: number, spent: number, open: number): boolean => {
    const here = left[i];
    const below = pooled[i + 1];
    const lo = Math.max(0, todo - below);
    const hi = Math.min(here, todo);
    const mode = Math.min(hi, Math.max(lo, Math.floor(((todo + 1) * (here + 1)) / (pooled[i] + 2))));
    if (last && i === R - 2) {
      finishTable(mode, 1, lo, hi, todo, acc, open);
      finishTable(mode - 1, -1, lo, hi, todo, acc, open);
      return work <= maxWork;
    }
    for (let dir = 1; dir >= -1; dir -= 2) {
      for (let v = dir === 1 ? mode : mode - 1; v >= lo && v <= hi; v += dir) {
        if (++work > maxWork) return false;
        const rest = todo - v;
        const own = acc + lf[here] - lf[v] - lf[here - v];
        // Log probability of everything that can follow, before the path's own cost.
        const mass = base + own + lf[below] - lf[rest] - lf[below - rest];
        const m = search(mass - K + cut, open);
        if (m < open) {
          const lump = (tail[m] - tail[open]) * Math.exp(mass - first);
          p += lump;
          if (m === 0) {
            if (lump <= Math.max(negligible, p * SPENT)) break;
            continue;
          }
        }
        remains[i] = here - v;
        if (i < R - 2) {
          if (!fill(i + 1, rest, own, spent + lf[v], m)) return false;
        } else {
          remains[R - 1] = left[R - 1] - rest;
          arrive(spent + lf[v] + lf[rest], m);
        }
      }
    }
    return true;
  };

  for (let stage = 0; stage < cols.length - 1; stage++) {
    last = stage === cols.length - 2;
    after = cols.slice(stage + 1);
    const S = sum(after);
    const A = after.length;
    afterMass = K + lf[S] - logFacts(after);
    V = after.map((c) => (c + R / 2) / (S + (R * A) / 2));
    logV = V.map((v) => Math.log(v));
    colConst = sum(after.map((c, j) => c * logV[j]));
    if (!last) {
      for (let r = 0; r <= widest; r++) {
        logU[r] = Math.log(r + A / 2);
        rowMost[r] = packed(lf, r, after);
      }
    }
    next = new Layer(R);

    // Group the paths by node.
    const N = layer.nodes;
    const start = new Int32Array(N + 1);
    for (let k = 0; k < N; k++) start[k + 1] = start[k] + layer.count[k];
    const at = start.slice();
    const grouped = new Float64Array(layer.paths);
    for (let q = 0; q < layer.paths; q++) grouped[at[layer.pathNode[q]]++] = layer.pathCost[q];

    // Nodes are taken in a scattered order, so the first ones are a fair sample
    // of what the whole column will cost.
    const before = work;
    const step = scatterStep(N);
    for (let turn = 0, k = 0; turn < N; turn++, k = (k + step) % N) {
      const used = work - before;
      if (turn >= 20 && used > maxWork / 50 && before + (used / turn) * N > maxWork) return null;
      const P = layer.count[k];
      if (P === 0) continue;
      work += 20 + 4 * P;
      cost = grouped.subarray(start[k], start[k + 1]);
      if (P > 1) cost.sort();
      first = cost[0];
      ways = new Float64Array(P);
      tail = new Float64Array(P + 1);
      for (let q = P - 1; q >= 0; q--) {
        ways[q] = layer.pathWays[layer.path(k, cost[q])];
        tail[q] = tail[q + 1] + ways[q] * Math.exp(first - cost[q]);
      }
      base = afterMass;
      for (let i = R - 1; i >= 0; i--) {
        left[i] = layer.left[k * R + i];
        pooled[i] = pooled[i + 1] + left[i];
        base -= lf[left[i]];
      }
      if (!fill(0, cols[stage], 0, 0, P)) return null;
    }
    layer = next;
  }
  return Math.min(1, p);
}

/** Small, fast, seeded generator (mulberry32); fine for simulation. */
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

/**
 * Draws tables with the observed margins and counts those no likelier than the
 * observed one. Each cell is drawn from its hypergeometric distribution given
 * the cells before it (as Patefield's AS 159), so the cost depends on the
 * number of cells and hardly on the number of patients. Calling the returned
 * function again carries on with the same random stream.
 */
export function tableSampler(cells: readonly (readonly number[])[], seed: number): (tables: number) => number {
  const random = seededRandom(seed);
  // Largest row and column last: they are fixed by the others.
  const rows = Int32Array.from(cells.map((r) => sum(r))).sort();
  const cols = Int32Array.from(cells[0].map((_, j) => sum(cells.map((r) => r[j])))).sort();
  const R = rows.length;
  const C = cols.length;
  const n = sum([...cols]);
  const lf = logFactorials(n);
  const cut = sum(cells.flat().map((v) => lf[v])) - Math.log(TIE_SLACK);
  const left = new Int32Array(R);

  /** Hypergeometric draw: how many of `take` picks out of a + b land among the a. */
  const draw = (a: number, b: number, take: number): number => {
    const lo = Math.max(0, take - b);
    const hi = Math.min(a, take);
    if (lo === hi) return lo;
    const mode = Math.min(hi, Math.max(lo, Math.floor(((take + 1) * (a + 1)) / (a + b + 2))));
    // Uses up a uniform number on the values nearest the mode first.
    let u = random();
    const peak = Math.exp(
      lf[a] + lf[b] + lf[take] + lf[a + b - take] - lf[a + b] - lf[mode] - lf[a - mode] - lf[take - mode] - lf[b - take + mode],
    );
    u -= peak;
    let up = mode;
    let down = mode;
    let pUp = peak;
    let pDown = peak;
    while (u >= 0) {
      if (up === hi && down === lo) return mode; // rounding error only
      if (up < hi) {
        pUp *= ((a - up) * (take - up)) / ((up + 1) * (b - take + up + 1));
        up++;
        u -= pUp;
        if (u < 0) return up;
      }
      if (down > lo) {
        pDown *= (down * (b - take + down)) / ((a - down + 1) * (take - down + 1));
        down--;
        u -= pDown;
        if (u < 0) return down;
      }
    }
    return mode;
  };

  return (tables) => {
    let hits = 0;
    for (let t = 0; t < tables; t++) {
      let cost = 0;
      let open = n;
      left.set(rows);
      for (let j = 0; j < C - 1; j++) {
        let todo = cols[j];
        let below = open;
        open -= todo;
        for (let i = 0; i < R - 1 && todo > 0; i++) {
          below -= left[i];
          if (left[i] === 0) continue;
          const x = draw(left[i], below, todo);
          cost += lf[x];
          left[i] -= x;
          todo -= x;
        }
        cost += lf[todo];
        left[R - 1] -= todo;
      }
      for (let i = 0; i < R; i++) cost += lf[left[i]];
      if (cost >= cut) hits++;
    }
    return hits;
  };
}

export interface Simulated {
  p: number;
  tables: number;
  /** Half-width of the 99% range that simulation error leaves. */
  margin: number;
}

/**
 * Monte Carlo p-value: 100,000 tables, and up to ten times as many when the
 * first ones put p near 0.05, where the error could change the conclusion.
 */
export function fisherSimulate(cells: readonly (readonly number[])[], seed: number, tables?: number): Simulated {
  const more = tableSampler(cells, seed);
  let B = tables ?? 100_000;
  let hits = more(B);
  if (tables === undefined && hits > 0.02 * B && hits < 0.1 * B) {
    const draws = (cells.length - 1) * (cells[0].length - 1);
    const all = Math.max(B, Math.min(1_000_000, Math.floor(1200 / draws) * 10_000));
    hits += more(all - B);
    B = all;
  }
  const p = (hits + 1) / (B + 1);
  return { p, tables: B, margin: qnorm(0.995) * Math.sqrt((p * (1 - p)) / B) };
}
