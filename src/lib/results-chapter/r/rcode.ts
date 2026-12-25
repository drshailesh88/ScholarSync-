/** Helpers for writing R: names, strings, per-analysis data frames. */
import type { AnalysisSpec, Column, Dataset, Filter, Level } from "../types";
import { columnOf, isCategorical, isScore, levelsOf } from "../run/context";
import { rString } from "../run/expression";
export { rString };
import { settle, trustedDecimals } from "../stats/support";
import { describeFilters, matchLevel } from "../run/prepare";

const RESERVED = new Set(["if", "else", "repeat", "while", "function", "for", "next", "break", "in"]);
const TICK = String.fromCharCode(96);
export const rName = (id: string): string => (RESERVED.has(id) ? TICK + id + TICK : id);
export const rValue = (v: string | number): string => (typeof v === "number" ? String(v) : rString(v));
export const rVector = (items: readonly (string | number)[]): string => `c(${items.map(rValue).join(", ")})`;

/** A comment wrapped at about 90 characters. */
export function note(s: string): string {
  const out: string[] = [];
  let at = "#";
  for (const w of s.replace(/\s+/g, " ").trim().split(" ")) {
    if (at.length + w.length > 90) {
      out.push(at);
      at = "#";
    }
    at += ` ${w}`;
  }
  out.push(at);
  return out.join("\n");
}

/**
 * Numbers a spreadsheet calculated carry noise (0.30000000000000004), which would
 * stop equal values from sharing a rank. Rounds them in R as the engine does.
 */
export function settled(at: string, values: readonly number[]): string {
  const places = trustedDecimals(values);
  return values.some((v) => settle([v], places)[0] !== v) ? `round(${at}, ${places})` : at;
}

/** Factor labels must be unique, or R would merge two categories. */
export function rLevels(levels: readonly Level[]): { value: string | number; label: string }[] {
  const count = new Map<string, number>();
  for (const l of levels) count.set(l.label, (count.get(l.label) ?? 0) + 1);
  return levels.map((l) => ({
    value: l.value,
    label: (count.get(l.label) ?? 0) > 1 || l.label === "" ? `${l.label} [${l.value}]` : l.label,
  }));
}
export function rLabel(data: Dataset, column: Column, value: string | number): string {
  const levels = levelsOf(data, column);
  const hit = matchLevel(levels, value);
  return rString(rLevels(levels).find((l) => l.value === hit?.value)?.label ?? String(value));
}

export const frameName = (spec: AnalysisSpec): string => `data_${spec.id.replace(/[^A-Za-z0-9_]/g, "_")}`;
export const ref = (frame: string, id: string): string => `${frame}$${rName(id)}`;

/** A column as numbers: measurements as they are, categories by their stored number or their order. */
export function rNumeric(data: Dataset, frame: string, column: Column): string {
  const at = ref(frame, column.id);
  if (!isCategorical(column) || isScore(column)) return at;
  const levels = levelsOf(data, column);
  return levels.every((l) => typeof l.value === "number")
    ? `${rVector(levels.map((l) => l.value))}[as.integer(${at})]`
    : `as.integer(${at})`;
}

/** Is the column stored as numbers in the CSV? */
export function isNumericColumn(c: Column): boolean {
  if (c.levels?.length) return c.levels.every((l) => typeof l.value === "number");
  return c.kind === "continuous" || c.kind === "ordinal" || c.kind === "binary";
}

export function filterCode(data: Dataset, f: Filter): string {
  const column = columnOf(data, f.columnId);
  const at = `raw$${rName(f.columnId)}`;
  if (f.op === "notMissing") return `!is.na(${at})`;
  const list = f.value === undefined ? [] : Array.isArray(f.value) ? f.value : [f.value];
  const wanted = list.map((v) => {
    const hit = column.levels?.length ? matchLevel(column.levels, v) : undefined;
    return hit ? hit.value : isNumericColumn(column) ? Number(v) : v;
  });
  if (f.op === "in" || (f.op === "==" && wanted.length > 1)) return `${at} %in% ${rVector(wanted)}`;
  if (f.op === "!=" && wanted.length > 1) return `!is.na(${at}) & !(${at} %in% ${rVector(wanted)})`;
  if (column.kind === "date") return `as.Date(${at}) ${f.op} as.Date(${rValue(wanted[0])})`;
  if (column.levels?.length && !isNumericColumn(column) && f.op !== "==" && f.op !== "!=") {
    const order = rVector(column.levels.map((l) => l.value));
    return `match(${at}, ${order}) ${f.op} match(${rValue(wanted[0])}, ${order})`;
  }
  return `${at} ${f.op} ${rValue(wanted[0])}`;
}

/** The data frame one analysis works on: everyone, or the filtered rows. */
export function frameCode(data: Dataset, spec: AnalysisSpec): string {
  const frame = frameName(spec);
  if (!spec.filter?.length) return `${frame} <- d`;
  return [
    note(`Only patients with ${describeFilters(data, spec.filter)}`),
    `${frame} <- d[which(${spec.filter.map((f) => filterCode(data, f)).join(" & ")}), ]`,
  ].join("\n");
}

/** One labelled line of output: report("a1.age.p", x, "P value"). */
export const report = (id: string, expression: string, what: string): string =>
  `report(${rString(id)}, ${expression}, ${rString(what)})`;
