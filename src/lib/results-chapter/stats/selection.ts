/**
 * Backward selection for logistic and Cox models. The patients are fixed first:
 * those with every candidate recorded. Each step removes one whole variable, a
 * categorical one with all its categories, and refits. As R's step() for the AIC
 * and as repeated drop1() for the P value.
 */
import type { Dataset } from "../types";
import { buildDesign, Refusal, type Design } from "./design";
import { pchisq } from "./distributions";
import { findAliased, matrix, selectColumns, type Matrix } from "./matrix";
import { logisticFitter, waldTerm, type ModelFit } from "./regression";
import { coxFitter } from "./survival";

export type SelectionRule = { by: "p"; removeAbove: number; test?: "lr" | "wald" } | { by: "aic" };

export interface SelectionOptions {
  family: "logistic" | "cox";
  outcome: string;
  /** Follow-up time, for Cox models. */
  time?: string;
  /** Every candidate, forced ones included, in the order of the full model. */
  predictors: string[];
  /** Never removed. */
  keep?: string[];
  reference?: Record<string, string | number>;
  rule: SelectionRule;
}

/** What removing one variable from the current model would do. */
export interface RemovalTest {
  id: string;
  label: string;
  df: number;
  /** Null when the variable repeats what the others say, so that nothing changes without it. */
  statistic: number | null;
  p: number | null;
  /** AIC of the model without it. */
  aic: number;
}
export interface SelectionStep extends RemovalTest {
  step: number;
}
export interface Selected {
  by: "p" | "aic";
  /** Null for the AIC. */
  removeAbove: number | null;
  test: "lr" | "wald";
  n: number;
  start: string[];
  kept: string[];
  steps: SelectionStep[];
  final: string[];
  aicStart: number;
  aicFinal: number;
  /** The tests at the last step, which removed nothing; empty when nothing was left to remove. */
  last: RemovalTest[];
  /** Rows of the dataset that every model used. */
  rowIndex: number[];
}

/** Two tests closer than this are equal; the variable listed first is then removed. */
const SAME = 1e-9;

interface Fitted extends ModelFit {
  rank: number;
  /** Columns of each variable among those fitted. */
  own: Map<string, number[]>;
}

/** Throws a Refusal when a model cannot be fitted. Check the full model with the usual function first. */
export function backwardSelection(dataset: Dataset, o: SelectionOptions): Selected {
  const { rule } = o;
  if (rule.by === "p" && !(rule.removeAbove > 0 && rule.removeAbove < 1)) throw new Refusal("The P value for removal must be between 0 and 1, for example 0.10.", dataset.rows.length);
  if (o.family === "cox" && !o.time) throw new Refusal("Cox regression needs a follow-up time.", dataset.rows.length);
  const start = [...new Set(o.predictors)];
  const kept = start.filter((id) => o.keep?.includes(id));
  const test = rule.by === "p" ? rule.test ?? "lr" : "lr";
  const design = buildDesign(dataset, {
    terms: start, reference: o.reference, intercept: o.family === "logistic", dropAliased: false,
    require: [o.outcome, ...(o.time ? [o.time] : [])],
  });
  const run = o.family === "cox"
    ? coxFitter(dataset, o.time ?? "", o.outcome, design.rowIndex)
    : logisticFitter(dataset, o.outcome, design.rowIndex);
  const label = (id: string): string => design.terms.find((t) => t.id === id)?.label ?? id;
  const redundant = usable(design, design.x).length < design.x.cols;
  const memory = new Map<string, Fitted>();
  /** Variables in the order given; with redundant columns the order decides whose columns are used. */
  const fit = (ids: string[]): Fitted => {
    const key = ids.join(" ");
    const before = memory.get(key);
    if (before) return before;
    const all = [...(design.intercept ? [0] : []), ...ids.flatMap((id) => design.terms.find((t) => t.id === id)?.columns ?? [])];
    const kept = redundant ? usable(design, selectColumns(design.x, all)).map((j) => all[j]) : all;
    const model = run(kept.length ? selectColumns(design.x, kept) : matrix(design.n, 0));
    if (!model.converged) throw new Refusal("One of the smaller models did not settle on an answer, so backward selection was stopped.", design.n);
    const own = new Map(ids.map((id) => {
      const mine = new Set(design.terms.find((t) => t.id === id)?.columns ?? []);
      return [id, kept.flatMap((j, k) => (mine.has(j) ? [k] : []))];
    }));
    const out = { ...model, rank: kept.length, own };
    memory.set(key, out);
    return out;
  };
  const aic = (f: Fitted): number => -2 * f.logLik + 2 * f.rank;

  let current = start;
  let now = fit(current);
  const aicStart = aic(now);
  const steps: SelectionStep[] = [];
  let last: RemovalTest[] = [];
  for (;;) {
    last = current.filter((id) => !kept.includes(id)).map((id): RemovalTest => {
      const rest = current.filter((x) => x !== id);
      const without = fit(rest);
      const df = now.rank - without.rank;
      let statistic: number | null = null;
      if (df > 0) {
        // Entered last, a variable keeps only the columns that the others do not already give.
        const model = redundant && test === "wald" ? fit([...rest, id]) : now;
        statistic = test === "wald" ? waldTerm(model.beta, model.cov, model.own.get(id) ?? []) : Math.max(0, 2 * (now.logLik - without.logLik));
      }
      return { id, label: label(id), df, statistic, p: statistic === null ? null : pchisq(statistic, df, false), aic: aic(without) };
    });
    const out = choose(last, rule, aic(now));
    if (!out) break;
    steps.push({ step: steps.length + 1, ...out });
    current = current.filter((id) => id !== out.id);
    now = fit(current);
  }
  return {
    by: rule.by, removeAbove: rule.by === "p" ? rule.removeAbove : null, test, n: design.n,
    start, kept, steps, final: current, aicStart, aicFinal: aic(now), last, rowIndex: design.rowIndex,
  };
}

function choose(tests: RemovalTest[], rule: SelectionRule, aicNow: number): RemovalTest | null {
  // A variable that repeats the others goes first, the later one before the earlier, as in step().
  const repeated = tests.filter((t) => t.df === 0);
  if (repeated.length) return repeated[repeated.length - 1];
  if (!tests.length) return null;
  if (rule.by === "aic") {
    const best = tests.reduce((a, b) => (b.aic < a.aic - SAME ? b : a));
    return best.aic < aicNow - SAME ? best : null;
  }
  const worst = tests.reduce((a, b) => ((b.p ?? 0) > (a.p ?? 0) + SAME ? b : a));
  return (worst.p ?? 0) > rule.removeAbove ? worst : null;
}

/** Columns that say something the earlier ones do not. A Cox model has no intercept, but a constant still says nothing. */
function usable(design: Design, x: Matrix): number[] {
  if (design.intercept) return findAliased(x).kept;
  const wide = matrix(x.rows, x.cols + 1);
  for (let i = 0; i < x.rows; i++) {
    wide.data[i * wide.cols] = 1;
    for (let j = 0; j < x.cols; j++) wide.data[i * wide.cols + j + 1] = x.data[i * x.cols + j];
  }
  return findAliased(wide).kept.map((j) => j - 1).filter((j) => j >= 0);
}
