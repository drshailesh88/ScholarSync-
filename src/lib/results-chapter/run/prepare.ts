/** Derived columns and row filters, applied before any analysis runs. */
import type { AnalysisPlan, AnalysisSpec, Column, Dataset, Derivation, Filter, Level, Row } from "../types";
import { settle } from "../stats/support";
import { columnsUsed, columnType, dayNumber, evaluate, parseExpression, type Expr } from "./expression";
import { cutSample } from "./cuts";
import { dataDecimals, formatNumber, listText } from "../write/format";

export interface Prepared {
  dataset: Dataset;
  /** Derivation id → why it could not be made. */
  failed: Map<string, string>;
  warnings: string[];
}

const NO_YES: Level[] = [{ value: 0, label: "No" }, { value: 1, label: "Yes" }];

export function isBlank(v: string | number | null | undefined): v is null | undefined | "" {
  return v === null || v === undefined || (typeof v === "string" && v.trim() === "") || (typeof v === "number" && !Number.isFinite(v));
}

function isoFromDay(day: number): string {
  return new Date(Math.round(day) * 86400000).toISOString().slice(0, 10);
}

export function matchLevel(levels: readonly Level[], v: string | number): Level | undefined {
  const s = String(v).trim().toLowerCase();
  return levels.find((l) => l.value === v)
    ?? levels.find((l) => String(l.value).trim().toLowerCase() === s)
    ?? levels.find((l) => l.label.trim().toLowerCase() === s);
}

export function prepare(dataset: Dataset, plan: Pick<AnalysisPlan, "derivations">): Prepared {
  const columns: Column[] = [...dataset.columns];
  const rows: Row[] = dataset.rows.map((r) => ({ ...r }));
  const failed = new Map<string, string>();
  const warnings: string[] = [];
  for (const d of plan.derivations) {
    // Checked first: the clean-up below must never touch a column that was there already.
    if (columns.some((c) => c.id === d.id)) {
      const why = "a column with this id already exists";
      failed.set(d.id, why);
      warnings.push(`The new column "${d.label}" could not be made: ${why}`);
      continue;
    }
    try {
      if (!/^[a-z][a-z0-9_]*$/.test(d.id)) throw new Error("the id must be lower-case letters, digits and underscores");
      const tree = parseExpression(d.expression, columns);
      if (d.cut) {
        const { column, stored } = cutColumn({ name: dataset.name, columns, rows }, d, d.cut, tree);
        rows.forEach((r, i) => { r[d.id] = stored[i]; });
        columns.push(column);
        continue;
      }
      const categorical = d.kind === "binary" || d.kind === "nominal" || d.kind === "ordinal";
      let levels = d.levels?.length ? d.levels : d.kind === "binary" ? NO_YES : undefined;
      const values = rows.map((r) => {
        const v = evaluate(tree, r);
        if (v === null) return null;
        if (typeof v === "boolean") return v ? 1 : 0;
        return tree.type === "date" ? isoFromDay(Number(v)) : v;
      });
      if (categorical && !levels) {
        const seen = [...new Set(values.filter((v): v is string | number => v !== null))];
        levels = seen
          .sort((a, b) => (typeof a === "number" && typeof b === "number" ? a - b : String(a) < String(b) ? -1 : 1))
          .map((value) => ({ value, label: String(value) }));
      }
      let stray = 0;
      const stored = values.map((v) => {
        if (v === null || !levels || !categorical) return v;
        const hit = matchLevel(levels, v);
        if (!hit) stray++;
        return hit ? hit.value : null;
      });
      if (stray > 0)
        warnings.push(`"${d.label}" gave a value outside its listed categories for ${stray} patient${stray === 1 ? "" : "s"}; those were treated as missing.`);
      rows.forEach((r, i) => { r[d.id] = stored[i]; });
      const missing = stored.filter((v) => v === null).length;
      if (missing === rows.length && rows.length > 0) throw new Error("it is missing for every patient");
      columns.push({ id: d.id, label: d.label, kind: d.kind, unit: d.unit, levels, missing, sourceIndex: -1 });
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      failed.set(d.id, why);
      rows.forEach((r) => { delete r[d.id]; });
      const i = columns.findIndex((c) => c.id === d.id && c.sourceIndex === -1);
      if (i >= 0) columns.splice(i, 1);
      warnings.push(`The new column "${d.label}" could not be made: ${why}`);
    }
  }
  return { dataset: { name: dataset.name, columns, rows }, failed, warnings };
}

/** A column whose groups come from the sample's own values. `data` holds the columns made so far. */
function cutColumn(data: Dataset, d: Derivation, cut: NonNullable<Derivation["cut"]>, tree: Expr): { column: Column; stored: (string | number | null)[] } {
  if (tree.type !== "number") throw new Error("groups can only be cut from a number");
  const value = (r: Row): number | null => { const v = evaluate(tree, r); return typeof v === "number" && Number.isFinite(v) ? v : null; };
  const values = data.rows.map(value);
  const chosen = cut.among?.length ? applyFilters(data, cut.among).rows.map(value) : values;
  const own = chosen.filter((v): v is number => v !== null);
  const from = columnsUsed(tree);
  const source = tree.kind === "column" ? data.columns.find((c) => c.id === tree.id) : undefined;
  const units = new Set(from.map((id) => data.columns.find((c) => c.id === id)?.unit));
  const plain = tree.kind === "column" || (tree.kind === "binary" && (tree.op === "-" || tree.op === "+"));
  const unit = d.unit ?? (plain && units.size === 1 ? [...units][0] : undefined);
  const decimals = dataDecimals(source ?? { id: d.id, label: d.label, kind: "continuous", missing: 0, sourceIndex: -1 }, settle(own));
  const whose = cut.among?.length ? `the patients with ${describeFilters(data, cut.among)}` : "all patients";
  const g = cutSample(values, own, cut, d.label, d.levels, unit, decimals, whose);
  const stored = g.group.map((k) => (k === null ? null : g.levels[k].value));
  return { stored, column: { id: d.id, label: d.label, kind: g.kind, levels: g.levels, missing: stored.filter((v) => v === null).length, sourceIndex: -1, cut: { ...g.cut, from } } };
}

/**
 * A warning when the numbers of a column look like two scales put together: neighbours
 * a hundredfold apart, or a range of a million. Both are rare in one honest measurement.
 */
export function scaleWarning(column: Column, rows: readonly Row[]): string | null {
  if (column.kind !== "continuous") return null;
  const sizes = rows.flatMap((r) => { const v = r[column.id]; return typeof v === "number" && Number.isFinite(v) && v !== 0 ? [Math.abs(v)] : []; }).sort((a, b) => a - b);
  if (sizes.length < 5) return null;
  const [low, high] = [sizes[0], sizes[sizes.length - 1]];
  const gap = sizes.findIndex((v, i) => i > 0 && v >= 100 * sizes[i - 1]);
  if (gap < 0 && high < 1e6 * low) return null;
  const show = (v: number): string => formatNumber(v, "decimal", v >= 100 || Number.isInteger(v) ? 0 : v >= 1 ? 1 : 3);
  return `"${column.label}" runs from ${show(low)} to ${show(high)}${gap > 0 ? `, with nothing between ${show(sizes[gap - 1])} and ${show(sizes[gap])}` : ""}. It may mix two units or two scales. Check these values against the case records before you use any result that depends on them.`;
}

// ── Filters ────────────────────────────────────────────────────────────────
function filterValues(column: Column, f: Filter): (string | number)[] {
  const list = f.value === undefined ? [] : Array.isArray(f.value) ? f.value : [f.value];
  if (f.op !== "notMissing" && list.length === 0) throw new Error(`The filter on "${column.label}" has no value.`);
  return list.map((v) => {
    if (column.levels?.length) {
      const hit = matchLevel(column.levels, v);
      if (hit) return hit.value;
      if (!["<", "<=", ">", ">="].includes(f.op)) throw new Error(`The filter on "${column.label}" uses "${v}", which is not one of its categories.`);
    }
    if (columnType(column) === "number") {
      const n = Number(v);
      if (!Number.isFinite(n)) throw new Error(`The filter on "${column.label}" needs a number, not "${v}".`);
      return n;
    }
    return v;
  });
}

/** A missing value never passes a filter, whatever the operator. */
function passes(column: Column, f: Filter, wanted: (string | number)[], cell: string | number | null | undefined): boolean {
  if (isBlank(cell)) return false;
  if (f.op === "notMissing") return true;
  const same = (w: string | number) => w === cell || String(w) === String(cell);
  if (f.op === "==" || f.op === "in") return wanted.some(same);
  if (f.op === "!=") return !wanted.some(same);
  let a: number;
  let b: number;
  if (column.kind === "date") {
    a = dayNumber(String(cell)) ?? NaN;
    b = dayNumber(String(wanted[0])) ?? NaN;
  } else if (column.levels?.length && columnType(column) === "string") {
    a = column.levels.findIndex((l) => l.value === cell);
    b = column.levels.findIndex((l) => l.value === wanted[0]);
    if (a < 0 || b < 0) return false;
  } else {
    a = Number(cell);
    b = Number(wanted[0]);
  }
  switch (f.op) {
    case ">": return a > b;
    case ">=": return a >= b;
    case "<": return a < b;
    default: return a <= b;
  }
}

export function applyFilters(dataset: Dataset, filters: readonly Filter[] | undefined): Dataset {
  if (!filters?.length) return dataset;
  const tests = filters.map((f) => {
    const column = dataset.columns.find((c) => c.id === f.columnId);
    if (!column) throw new Error(`The filter uses "${f.columnId}", which is not in the data.`);
    const wanted = filterValues(column, f);
    return (r: Row) => passes(column, f, wanted, r[f.columnId]);
  });
  const rows = dataset.rows.filter((r) => tests.every((t) => t(r)));
  return {
    ...dataset,
    rows,
    columns: dataset.columns.map((c) => ({ ...c, missing: rows.filter((r) => isBlank(r[c.id])).length })),
  };
}

const OP_WORDS: Record<Filter["op"], string> = {
  "==": "", "!=": "not ", ">": "above ", ">=": "at least ", "<": "below ", "<=": "at most ", in: "", notMissing: "recorded",
};
/** "Sex: Male; Age: at least 60". */
export function describeFilters(dataset: Dataset, filters: readonly Filter[] | undefined): string {
  return (filters ?? []).map((f) => {
    const column = dataset.columns.find((c) => c.id === f.columnId);
    const list = f.value === undefined ? [] : Array.isArray(f.value) ? f.value : [f.value];
    const names = list.map((v) => (column?.levels && matchLevel(column.levels, v)?.label) || String(v));
    return `${column?.label ?? f.columnId}: ${OP_WORDS[f.op]}${listText(names, "or")}`;
  }).join("; ");
}

/** Every column id an analysis reads. */
export function columnsOf(spec: AnalysisSpec): string[] {
  const own: (string | undefined)[] = (() => {
    switch (spec.type) {
      case "describe": return [...spec.variables, ...Object.keys(spec.norms ?? {})];
      case "compare_groups": return [spec.group, ...spec.variables];
      case "paired": return [...spec.measures, spec.group];
      case "correlation": return [...spec.variables, ...(spec.with ?? []), spec.by];
      case "regression": return [spec.outcome, spec.time, ...spec.predictors, ...(spec.keep ?? [])];
      case "survival": return [spec.time, spec.event, spec.group];
      case "roc": return [spec.outcome, ...spec.markers, ...(spec.models ?? []).flatMap((m) => m.predictors)];
      case "diagnostic": return [spec.reference, ...spec.tests];
      case "agreement": return spec.raters;
    }
  })();
  return [...new Set([...own, ...(spec.filter ?? []).map((f) => f.columnId)].filter((x): x is string => x !== undefined))];
}
