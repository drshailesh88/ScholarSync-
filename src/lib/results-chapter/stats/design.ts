/**
 * From a cleaned Dataset to the numbers a model needs: complete cases, coded
 * categories, interactions, redundant columns. Also the small helpers every
 * model shares for refusing in plain words and never returning NaN.
 */
import type { Column, Dataset, Estimate, Interval, Level, Row, StatResult } from "../types";
import { findAliased, leastSquares, matrix, selectColumns, column as matrixColumn, type Matrix } from "./matrix";

// ── Refusing and finishing ─────────────────────────────────────────────────

/** Thrown inside the engine when an analysis should not be printed. */
export class Refusal extends Error {
  readonly n: number;
  readonly details: Record<string, unknown>;
  constructor(reason: string, n = 0, details: Record<string, unknown> = {}) {
    super(reason);
    this.name = "Refusal";
    this.n = n;
    this.details = details;
  }
}

export function refused(
  method: string,
  label: string,
  n: number,
  refusal: string,
  details: Record<string, unknown> = {},
  choices: string[] = [],
): StatResult {
  return {
    method,
    label,
    n,
    estimates: [],
    details: cleanValue(details) as Record<string, unknown>,
    choices,
    assumptions: [],
    warnings: [],
    status: "refused",
    refusal,
  };
}

/** Replace NaN and infinities by null, and typed arrays by plain arrays, at any depth. */
function cleanValue(v: unknown): unknown {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v instanceof Float64Array) return Array.from(v, (x) => (Number.isFinite(x) ? x : null));
  if (Array.isArray(v)) return v.map(cleanValue);
  if (v !== null && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined) out[k] = cleanValue(x);
    return out;
  }
  return v;
}

/** Last gate before a result leaves the engine: nothing non-finite gets out. */
export function finish(result: StatResult): StatResult {
  const bad = result.estimates.find((e) => !Number.isFinite(e.value));
  const statBad = result.statistic !== undefined && !Number.isFinite(result.statistic.value);
  if (bad || statBad || (result.p !== undefined && !Number.isFinite(result.p)))
    return refused(
      result.method,
      result.label,
      result.n,
      bad
        ? `${bad.label} could not be calculated from these data, so the analysis is not shown.`
        : "The test statistic could not be calculated from these data, so the analysis is not shown.",
      result.details,
      result.choices,
    );
  const warnings = [...result.warnings];
  const estimates = result.estimates.map((e): Estimate => {
    const out: Estimate = { name: e.name, label: e.label, value: e.value };
    if (e.se !== undefined && Number.isFinite(e.se)) out.se = e.se;
    if (e.ci && Number.isFinite(e.ci.low) && Number.isFinite(e.ci.high)) out.ci = e.ci;
    else if (e.ci) warnings.push(`The confidence interval for ${e.label} has no finite limit, so it is not shown.`);
    if (e.p !== undefined && Number.isFinite(e.p)) out.p = e.p;
    return out;
  });
  return {
    ...result,
    estimates,
    warnings,
    details: cleanValue(result.details) as Record<string, unknown>,
  };
}

/** Run an analysis; a Refusal becomes a "refused" result, any other error is a bug and propagates. */
export function guard(method: string, label: string, run: () => StatResult): StatResult {
  try {
    return finish(run());
  } catch (e) {
    if (e instanceof Refusal) return refused(method, label, e.n, e.message, e.details);
    throw e;
  }
}

export function interval(low: number, high: number, level: number): Interval {
  return { low, high, level };
}

export function checkLevel(level: number | undefined): number {
  const v = level ?? 0.95;
  if (!(v > 0 && v < 1)) throw new Refusal(`A confidence level must be between 0 and 1; got ${v}.`);
  return v;
}

export function percent(level: number): string {
  return `${Number((level * 100).toPrecision(6))}%`;
}

// ── Reading columns ────────────────────────────────────────────────────────

export function getColumn(dataset: Dataset, id: string): Column {
  const c = dataset.columns.find((x) => x.id === id);
  if (!c) throw new Refusal(`The column "${id}" is not in the data.`);
  return c;
}

export function toNumber(v: string | number | null | undefined): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const x = Number(v);
    return Number.isFinite(x) ? x : null;
  }
  return null;
}

export function isBlank(v: string | number | null | undefined): boolean {
  return v === null || v === undefined || (typeof v === "string" && v.trim() === "") || (typeof v === "number" && !Number.isFinite(v));
}

/** Levels as declared, or the distinct values in order when none were declared. */
export function columnLevels(column: Column, rows: ReadonlyArray<Row>): Level[] {
  if (column.levels && column.levels.length > 0) return column.levels;
  const seen = new Map<string, string | number>();
  for (const r of rows) {
    const v = r[column.id];
    if (!isBlank(v) && v !== null) seen.set(String(v), v);
  }
  const values = [...seen.values()];
  const numeric = values.every((v) => toNumber(v) !== null);
  values.sort((a, b) => (numeric ? Number(a) - Number(b) : String(a) < String(b) ? -1 : 1));
  return values.map((value) => ({ value, label: String(value) }));
}

export function levelIndex(levels: ReadonlyArray<Level>, v: string | number | null | undefined): number {
  if (v === null || v === undefined) return -1;
  const s = String(v).trim();
  return levels.findIndex((l) => l.value === v || String(l.value) === s);
}

export interface BinaryCoding {
  event: Level;
  nonEvent: Level;
}

/** Which of the two values counts as "yes". The second level, unless told otherwise. */
export function binaryCoding(dataset: Dataset, id: string, event?: string | number): BinaryCoding {
  const col = getColumn(dataset, id);
  const all = columnLevels(col, dataset.rows);
  const present = all.filter((l) => dataset.rows.some((r) => levelIndex([l], r[id]) === 0));
  const levels = all.length === 2 ? all : present;
  if (levels.length > 2)
    throw new Refusal(
      `"${col.label}" has ${levels.length} different values. This analysis needs a yes/no column.`,
      dataset.rows.length,
    );
  if (levels.length < 2 || present.length < 2)
    throw new Refusal(
      `Every patient has the same value of "${col.label}", so there is nothing to compare.`,
      dataset.rows.length,
    );
  if (event !== undefined) {
    const k = levelIndex(levels, event);
    if (k < 0) throw new Refusal(`"${String(event)}" is not a value of "${col.label}".`, dataset.rows.length);
    return { event: levels[k], nonEvent: levels[1 - k] };
  }
  return { event: levels[1], nonEvent: levels[0] };
}

/** 1 = event, 0 = not, null = missing. */
export function binaryValue(coding: BinaryCoding, v: string | number | null | undefined): 0 | 1 | null {
  if (levelIndex([coding.event], v) === 0) return 1;
  if (levelIndex([coding.nonEvent], v) === 0) return 0;
  return null;
}

// ── Complete cases ─────────────────────────────────────────────────────────

export interface DroppedRow {
  /** Zero-based index into Dataset.rows. */
  rowIndex: number;
  missing: string[];
}

export interface CompleteCases {
  rowIndex: number[];
  dropped: DroppedRow[];
  missingByColumn: Record<string, number>;
}

function isUsable(levels: Level[] | null, v: string | number | null | undefined): boolean {
  if (isBlank(v)) return false;
  return levels ? levelIndex(levels, v) >= 0 : toNumber(v) !== null;
}

function isCategorical(column: Column): boolean {
  return column.kind === "binary" || column.kind === "nominal" || column.kind === "ordinal";
}

export function completeCases(dataset: Dataset, ids: ReadonlyArray<string>): CompleteCases {
  const unique = [...new Set(ids)];
  const columns = unique.map((id) => getColumn(dataset, id));
  const levels = columns.map((c) => (isCategorical(c) ? columnLevels(c, dataset.rows) : null));
  const rowIndex: number[] = [];
  const dropped: DroppedRow[] = [];
  const missingByColumn: Record<string, number> = Object.fromEntries(unique.map((id) => [id, 0]));
  dataset.rows.forEach((row, i) => {
    const missing = columns.filter((c, k) => !isUsable(levels[k], row[c.id])).map((c) => c.id);
    if (missing.length === 0) rowIndex.push(i);
    else {
      dropped.push({ rowIndex: i, missing });
      for (const id of missing) missingByColumn[id] += 1;
    }
  });
  return { rowIndex, dropped, missingByColumn };
}

/** The block every result carries so the reader can see who was left out, and why. */
export function missingDetails(dataset: Dataset, cc: CompleteCases): Record<string, unknown> {
  return {
    total: dataset.rows.length,
    used: cc.rowIndex.length,
    dropped: cc.dropped.length,
    droppedRows: cc.dropped,
    missingByColumn: cc.missingByColumn,
  };
}

export function missingNotes(dataset: Dataset, cc: CompleteCases): { choices: string[]; warnings: string[] } {
  const d = cc.dropped.length;
  const total = dataset.rows.length;
  if (d === 0) return { choices: ["missing data: none among the variables used"], warnings: [] };
  const why = Object.entries(cc.missingByColumn)
    .filter(([, k]) => k > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([id, k]) => `${getColumn(dataset, id).label} (${k})`)
    .join(", ");
  const choices = [
    `missing data: complete cases only; ${d} of ${total} patients left out because a value was missing in ${why}`,
  ];
  const warnings =
    d / total > 0.1
      ? [
          `${d} of ${total} patients (${((100 * d) / total).toFixed(0)}%) were left out because of missing values. If the missing patients differ from the rest, the result may be biased.`,
        ]
      : [];
  return { choices, warnings };
}

// ── Design matrix ──────────────────────────────────────────────────────────

/** A column id, or several ids for their interaction. */
export type TermSpec = string | string[];

export interface DesignOptions {
  terms: TermSpec[];
  /** Baseline value per categorical predictor. Default: the first level. */
  reference?: Record<string, string | number>;
  /** "categorical" (default): each level against the baseline. "linear": one slope per step. */
  ordinal?: "categorical" | "linear";
  /** Default true. Cox models have none. */
  intercept?: boolean;
  /** Other columns that must be present (outcome, time, subject). */
  require?: string[];
  /** "full" gives every level its own column (used internally for Type III tests). */
  contrasts?: "treatment" | "full";
  /** Set redundant columns aside (default) or leave them in. */
  dropAliased?: boolean;
}

export interface DesignColumn {
  /** As R names it: "age", "sexMale", "sexMale:age". */
  name: string;
  label: string;
  /** Index into Design.terms; -1 for the intercept. */
  term: number;
  /** Level compared, per component; null for a numeric component. */
  levels: (Level | null)[];
}

export interface DesignTerm {
  /** "sex" or "sex:drug". */
  id: string;
  label: string;
  columnIds: string[];
  /** Positions in Design.columns (aliased ones excluded). */
  columns: number[];
  kind: "continuous" | "categorical" | "interaction";
  reference?: Level;
  levels?: Level[];
}

export interface AliasedColumn {
  name: string;
  label: string;
  /** Columns that together already determine it. */
  determinedBy: string[];
}

export interface Design {
  x: Matrix;
  columns: DesignColumn[];
  terms: DesignTerm[];
  intercept: boolean;
  cases: CompleteCases;
  /** Dataset.rows index per design row. */
  rowIndex: number[];
  n: number;
  aliased: AliasedColumn[];
  choices: string[];
  warnings: string[];
}

interface CodedVariable {
  column: Column;
  /** One entry per design column: value for row i, level, name, label. */
  parts: { value: (i: number) => number; level: Level | null; name: string; label: string }[];
  reference?: Level;
  levels?: Level[];
}

export function buildDesign(dataset: Dataset, options: DesignOptions): Design {
  const intercept = options.intercept ?? true;
  const specs = options.terms.map((t) => (Array.isArray(t) ? t : [t]));
  const choices: string[] = [];
  const warnings: string[] = [];

  // Keep the hierarchy: an interaction always comes with its main effects.
  const terms: string[][] = [];
  const has = (t: string[]) => terms.some((u) => u.length === t.length && t.every((id) => u.includes(id)));
  for (const t of specs)
    for (const id of t)
      if (!has([id])) {
        if (t.length > 1 && !specs.some((u) => u.length === 1 && u[0] === id))
          choices.push(`"${getColumn(dataset, id).label}" was added on its own because its interaction is in the model`);
        terms.push([id]);
      }
  // R's order again: components as their main effects appear, simpler interactions first.
  const rank = (id: string) => terms.findIndex((u) => u.length === 1 && u[0] === id);
  const interactions = specs.filter((t) => t.length > 1).map((t) => [...new Set(t)].sort((a, b) => rank(a) - rank(b)));
  for (const t of [...interactions].sort((a, b) => a.length - b.length)) if (t.length > 1 && !has(t)) terms.push(t);

  const variables = [...new Set(terms.flat())];
  for (const id of variables) {
    const c = getColumn(dataset, id);
    if (c.kind === "id" || c.kind === "text" || c.kind === "date")
      throw new Refusal(
        `"${c.label}" is ${c.kind === "id" ? "an identifier" : c.kind === "date" ? "a date" : "free text"}, so it cannot be used as a predictor.`,
        dataset.rows.length,
      );
    if (options.require?.includes(id))
      throw new Refusal(`"${c.label}" is the outcome, so it cannot also be a predictor.`, dataset.rows.length);
  }
  const cases = completeCases(dataset, [...(options.require ?? []), ...variables]);
  const rows = cases.rowIndex.map((i) => dataset.rows[i]);
  const n = rows.length;
  if (n === 0)
    throw new Refusal("No patient has all the values this analysis needs.", 0, {
      missing: missingDetails(dataset, cases),
    });
  const notes = missingNotes(dataset, cases);
  choices.push(...notes.choices);
  warnings.push(...notes.warnings);

  const coded = new Map<string, CodedVariable>();
  for (const id of variables) coded.set(id, codeVariable(dataset, rows, id, options, choices, warnings));

  const columns: DesignColumn[] = [];
  const values: ((i: number) => number)[] = [];
  if (intercept) {
    columns.push({ name: "(Intercept)", label: "Intercept", term: -1, levels: [] });
    values.push(() => 1);
  }
  const designTerms: DesignTerm[] = terms.map((ids, t) => {
    const vars = ids.map((id) => coded.get(id) as CodedVariable);
    let parts = vars[0].parts.map((p) => [p]);
    // R's order: the first factor varies fastest.
    for (const v of vars.slice(1)) parts = v.parts.flatMap((p) => parts.map((q) => [...q, p]));
    const cols: number[] = [];
    for (const combo of parts) {
      cols.push(columns.length);
      columns.push({
        name: combo.map((c) => c.name).join(":"),
        label: combo.map((c) => c.label).join(" × "),
        term: t,
        levels: combo.map((c) => c.level),
      });
      values.push((i) => combo.reduce((s, c) => s * c.value(i), 1));
    }
    const single = vars.length === 1 ? vars[0] : null;
    return {
      id: ids.join(":"),
      label: vars.map((v) => v.column.label).join(" × "),
      columnIds: ids,
      columns: cols,
      kind: single ? (single.reference ? "categorical" : "continuous") : "interaction",
      reference: single?.reference,
      levels: single?.levels,
    };
  });

  const full = matrix(n, columns.length);
  for (let i = 0; i < n; i++) values.forEach((f, j) => (full.data[i * columns.length + j] = f(i)));

  if (options.dropAliased === false)
    return { x: full, columns, terms: designTerms, intercept, cases, rowIndex: cases.rowIndex, n, aliased: [], choices, warnings };

  // Without an intercept (Cox) a column is still redundant if it is constant
  // given the others, so test against an implicit constant.
  const test = intercept ? full : withConstant(full);
  const offset = intercept ? 0 : 1;
  const found = findAliased(test);
  const keptCols = found.kept.map((j) => j - offset).filter((j) => j >= 0);
  const aliased: AliasedColumn[] = found.aliased
    .map((j) => j - offset)
    .filter((j) => j >= 0)
    .map((j) => {
      const earlier = keptCols.filter((k) => k < j);
      const fit = leastSquares(selectColumns(test, [0, ...earlier.filter((k) => k + offset !== 0).map((k) => k + offset)]), matrixColumn(full, j));
      const names = ["", ...earlier.filter((k) => k + offset !== 0)];
      const determinedBy: string[] = [];
      names.forEach((k, idx) => {
        if (typeof k === "number" && Math.abs(fit.coefficients[idx]) > 1e-6) determinedBy.push(columns[k].label);
      });
      return { name: columns[j].name, label: columns[j].label, determinedBy };
    });
  for (const a of aliased)
    warnings.push(
      a.determinedBy.length > 0
        ? `"${a.label}" was left out: it adds nothing beyond ${a.determinedBy.map((d) => `"${d}"`).join(" and ")} (one can be worked out exactly from the other).`
        : `"${a.label}" was left out: it does not vary, or no patient has that combination.`,
    );
  if (aliased.length > 0) choices.push(`redundant predictors left out, as R and SPSS do: ${aliased.map((a) => a.label).join(", ")}`);

  const position = new Map(keptCols.map((j, k) => [j, k]));
  return {
    x: aliased.length > 0 ? selectColumns(full, keptCols) : full,
    columns: keptCols.map((j) => columns[j]),
    terms: designTerms.map((t) => ({
      ...t,
      columns: t.columns.flatMap((j) => {
        const k = position.get(j);
        return k === undefined ? [] : [k];
      }),
    })),
    intercept,
    cases,
    rowIndex: cases.rowIndex,
    n,
    aliased,
    choices,
    warnings,
  };
}

function withConstant(x: Matrix): Matrix {
  const out = matrix(x.rows, x.cols + 1);
  for (let i = 0; i < x.rows; i++) {
    out.data[i * out.cols] = 1;
    for (let j = 0; j < x.cols; j++) out.data[i * out.cols + j + 1] = x.data[i * x.cols + j];
  }
  return out;
}

function codeVariable(
  dataset: Dataset,
  rows: Row[],
  id: string,
  options: DesignOptions,
  choices: string[],
  warnings: string[],
): CodedVariable {
  const column = getColumn(dataset, id);
  const constant = () =>
    new Refusal(
      `"${column.label}" is the same for every patient who has complete data, so its effect cannot be estimated.`,
      rows.length,
    );
  if (!isCategorical(column)) {
    const v = rows.map((r) => toNumber(r[id]) as number);
    if (v.every((x) => x === v[0])) throw constant();
    const unit = column.unit ? ` (per ${column.unit})` : "";
    return { column, parts: [{ value: (i) => v[i], level: null, name: id, label: `${column.label}${unit}` }] };
  }
  const declared = columnLevels(column, dataset.rows);
  const index = rows.map((r) => levelIndex(declared, r[id]));
  const used = declared.filter((_, k) => index.includes(k));
  if (used.length < 2) throw constant();

  if (column.kind === "ordinal" && options.ordinal === "linear") {
    const allNumeric = declared.every((l) => typeof l.value === "number");
    const score = index.map((k) => (allNumeric ? (declared[k].value as number) : k + 1));
    choices.push(
      `"${column.label}" entered as one straight-line trend across its ordered levels, scored ${declared
        .map((l, k) => (allNumeric ? l.value : k + 1))
        .join(", ")}`,
    );
    return { column, parts: [{ value: (i) => score[i], level: null, name: id, label: `${column.label} (per step)` }] };
  }

  const unused = declared.filter((l) => !used.includes(l));
  if (unused.length > 0 && declared.length > 2)
    warnings.push(
      `No patient with complete data has ${unused.map((l) => `"${l.label}"`).join(" or ")} for "${column.label}", so it is not in the model.`,
    );
  let reference = used[0];
  const wanted = options.reference?.[id];
  if (wanted !== undefined) {
    const k = levelIndex(used, wanted);
    if (k < 0) {
      if (levelIndex(declared, wanted) < 0)
        throw new Refusal(`"${String(wanted)}" is not a value of "${column.label}", so it cannot be the baseline.`, rows.length);
      warnings.push(`No patient with complete data has "${String(wanted)}" for "${column.label}", so "${reference.label}" is the baseline instead.`);
    } else reference = used[k];
  }
  const others = used.filter((l) => l !== reference);
  choices.push(
    `baseline for "${column.label}": ${reference.label}${column.kind === "ordinal" ? " (ordered levels compared one by one with the baseline, not as a trend)" : ""}`,
  );
  return {
    column,
    reference,
    levels: used,
    parts: (options.contrasts === "full" ? used : others).map((l) => {
      const k = declared.indexOf(l);
      return {
        value: (i: number) => (index[i] === k ? 1 : 0),
        level: l,
        name: `${id}${l.value}`,
        label: `${column.label}: ${l.label} (vs ${reference.label})`,
      };
    }),
  };
}

/** Outcome values for the rows a design kept. */
export function numericValues(dataset: Dataset, id: string, rowIndex: ReadonlyArray<number>): Float64Array {
  return Float64Array.from(rowIndex, (i) => toNumber(dataset.rows[i][id]) ?? NaN);
}

export function binaryValues(
  dataset: Dataset,
  id: string,
  rowIndex: ReadonlyArray<number>,
  coding: BinaryCoding,
): Float64Array {
  return Float64Array.from(rowIndex, (i) => binaryValue(coding, dataset.rows[i][id]) ?? NaN);
}

/** Convenience for tests and callers that already hold plain arrays. */
export function datasetFromColumns(
  data: Record<string, (string | number | null)[]>,
  columns: Record<string, Partial<Column> & { kind: Column["kind"] }>,
  name = "data",
): Dataset {
  const ids = Object.keys(columns);
  const n = data[ids[0]]?.length ?? 0;
  const rows: Row[] = Array.from({ length: n }, (_, i) => Object.fromEntries(ids.map((id) => [id, data[id][i] ?? null])));
  return {
    name,
    rows,
    columns: ids.map((id, k) => ({
      label: id,
      missing: rows.filter((r) => isBlank(r[id])).length,
      sourceIndex: k,
      ...columns[id],
      id,
    })),
  };
}
