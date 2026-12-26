/**
 * What a formula can give when some of its columns are blank and others are
 * not known: used to see, without any patient rows, whether a new column turns
 * a blank into a category.
 */
import { evaluate, parseExpression, type Expr } from "../run/expression";
import type { AnalysisPlan, Column } from "../types";
import type { PlanContext } from "./context";

/** Some recorded value that is not known here. */
export const ANY = Symbol("any recorded value");
export type Possible = string | number | null | typeof ANY;
type Inner = Possible | boolean;

/** Column id → null (blank) or one fixed value. Columns not named hold some recorded value. */
export type Given = ReadonlyMap<string, string | number | null>;

export function possibleValues(tree: Expr, given: Given): Set<Possible> {
  return new Set([...values(tree, given)].map((v) => (typeof v === "boolean" ? Number(v) : v)));
}

function values(e: Expr, given: Given): Set<Inner> {
  switch (e.kind) {
    case "na": return new Set([null]);
    case "literal": return new Set([e.value]);
    case "column": return new Set([given.has(e.id) ? (given.get(e.id) ?? null) : ANY]);
    case "unary": {
      const known = truths(values(e.arg, given), e.op === "not");
      return combine([known], (args) => ({ ...e, arg: args[0] }));
    }
    case "binary": {
      const logic = e.op === "and" || e.op === "or";
      const sides = [truths(values(e.left, given), logic), truths(values(e.right, given), logic)];
      const compares = ["==", "!=", "<", "<=", ">", ">="].includes(e.op);
      return combine(sides, ([left, right]) => ({ ...e, left, right }), compares ? [true, false] : [ANY]);
    }
    case "call": return called(e, given);
  }
}

function called(e: Extract<Expr, { kind: "call" }>, given: Given): Set<Inner> {
  const args = e.args.map((arg) => values(arg, given));
  if (e.fn === "if") {
    const out = new Set<Inner>();
    for (const c of truths(args[0], true)) (c === null ? new Set<Inner>([null]) : args[c === true ? 1 : 2]).forEach((v) => out.add(v));
    return out;
  }
  if (e.fn === "missing") return new Set([...args[0]].map((v) => v === null));
  if (e.fn === "coalesce") {
    const out = new Set<Inner>();
    for (const arg of args) {
      arg.forEach((v) => { if (v !== null) out.add(v); });
      if (!arg.has(null)) return out;
    }
    return out.add(null);
  }
  if (["min", "max", "sum", "mean"].includes(e.fn)) {
    const out = new Set<Inner>();
    if (args.every((arg) => arg.has(null))) out.add(null);
    if (args.some((arg) => [...arg].some((v) => v !== null))) out.add(ANY);
    return out;
  }
  return combine(args, (literals) => ({ ...e, args: literals }));
}

function truths(set: Set<Inner>, wanted: boolean): Set<Inner> {
  return wanted && set.has(ANY) ? new Set([...set].flatMap((v): Inner[] => (v === ANY ? [true, false] : [v]))) : set;
}

/** Every combination of the arguments; one that is not known gives `unknown`, unless another is blank. */
function combine(args: Set<Inner>[], build: (literals: Expr[]) => Expr, unknown: Inner[] = [ANY]): Set<Inner> {
  let rows: Inner[][] = [[]];
  for (const arg of args) rows = rows.flatMap((row) => [...arg].map((v): Inner[] => [...row, v]));
  const out = new Set<Inner>();
  for (const row of rows) {
    if (row.includes(ANY)) (row.includes(null) ? [null] : unknown).forEach((v) => out.add(v));
    else out.add(evaluate(build(row.map(literal)), {}));
  }
  return out;
}
function literal(v: Inner): Expr {
  if (v === null || v === ANY) return { kind: "na", type: "number" };
  return typeof v === "number" ? { kind: "literal", type: "number", value: v } : typeof v === "string" ? { kind: "literal", type: "string", value: v } : { kind: "literal", type: "boolean", value: v };
}

export function walk(tree: Expr, visit: (node: Expr) => void): void {
  visit(tree);
  if (tree.kind === "unary") walk(tree.arg, visit);
  if (tree.kind === "binary") [tree.left, tree.right].forEach((side) => walk(side, visit));
  if (tree.kind === "call") tree.args.forEach((arg) => walk(arg, visit));
}

/** Each new column's formula written in the sheet's own columns only. Formulas that cannot be read, and groups cut from the sample, are left out. */
export function formulas(plan: AnalysisPlan, context: PlanContext): Map<string, Expr> {
  const known: Column[] = context.columns.map(({ id, label, kind, levels, present }) => ({ id, label, kind, levels, missing: context.n - present, sourceIndex: 0 }));
  const out = new Map<string, Expr>();
  for (const d of plan.derivations) {
    if (!d.cut) {
      try {
        out.set(d.id, inlined(parseExpression(d.expression, known), out));
      } catch {
        // The plan's own check reports what is wrong with it.
      }
    }
    known.push({ id: d.id, label: d.label, kind: d.kind, levels: d.levels, missing: 0, sourceIndex: 0 });
  }
  return out;
}
function inlined(e: Expr, made: ReadonlyMap<string, Expr>): Expr {
  if (e.kind === "column") return made.get(e.id) ?? e;
  if (e.kind === "unary") return { ...e, arg: inlined(e.arg, made) };
  if (e.kind === "binary") return { ...e, left: inlined(e.left, made), right: inlined(e.right, made) };
  return e.kind === "call" ? { ...e, args: e.args.map((arg) => inlined(arg, made)) } : e;
}

