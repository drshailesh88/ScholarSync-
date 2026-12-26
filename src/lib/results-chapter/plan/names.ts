/**
 * Names of categories on their way out and back. The profile cuts long names
 * and hides e-mails and numbers in them, so the planner writes the name it was
 * shown. The full one is put back where the rows are, in every formula, filter
 * and level; a name that could stand for two categories stays as it is, and
 * the check of the plan refuses it.
 */
import { profileDataset } from "../ingest/profile";
import type { AnalysisPlan, AnalysisSpec, Column, Dataset, Derivation, Filter } from "../types";
import type { PlanContext } from "./context";
import { oneLine } from "./oneLine";

type Name = string | number;
/** The name to write instead for one used with these columns; undefined leaves it. */
type Rename = (columns: readonly string[], name: string) => string | undefined;

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Names as the planner sees them. The profile's own rule is used, by passing them through as headings. */
function asShown(names: readonly string[]): string[] {
  const columns = names.map((label, i): Column => ({ id: `n${i}`, label, kind: "text", missing: 0, sourceIndex: i }));
  return profileDataset({ name: "", rows: [], columns }).columns.map((c) => oneLine(c.label));
}

/** Gives every category its full name again. */
export function withFullNames(plan: AnalysisPlan, dataset: Dataset): AnalysisPlan {
  const full = new Map<string, { full: string; shown: string }[]>();
  for (const { id, levels } of dataset.columns) full.set(id, pairs(levels ?? []));
  return renamed(plan, full, (columns, name) => {
    const known = columns.flatMap((id) => full.get(id) ?? []);
    if (known.some((k) => same(k.full, name))) return undefined;
    const meant = [...new Set(known.filter((k) => same(k.shown, oneLine(name))).map((k) => k.full))];
    return meant.length === 1 ? meant[0] : undefined;
  });
}

function pairs(levels: readonly { value: Name; label: string }[]): { full: string; shown: string }[] {
  const names = [...new Set(levels.flatMap(({ value, label }) => (typeof value === "string" ? [value, label] : [label])))];
  const shown = asShown(names);
  return names.map((name, i) => ({ full: name, shown: shown[i] }));
}

/** The other way: a plan on its way to the planner names the categories as the profile does. */
export function withShownNames(plan: AnalysisPlan, context: PlanContext): AnalysisPlan {
  const listed = new Map(context.columns.map((c) => [c.id, (c.levels ?? []).flatMap(({ value, label }) => [String(value), label])]));
  return renamed(plan, listed, (columns, name) => {
    const known = columns.flatMap((id) => listed.get(id) ?? []);
    if (known.some((k) => same(k, name))) return undefined;
    const [shown] = asShown([name]);
    return known.find((k) => same(k, shown));
  });
}

/** `rename` sees the columns of the sheet that a name is used with, through new columns too. */
function renamed(plan: AnalysisPlan, sheet: ReadonlyMap<string, unknown>, rename: Rename): AnalysisPlan {
  const from = new Map<string, string[]>([...sheet.keys()].map((id) => [id, [id]]));
  const name = <T extends Name>(columns: readonly string[], value: T): T => (typeof value === "string" ? ((rename(columns, value) ?? value) as T) : value);
  const filter = (f: Filter): Filter => {
    const columns = from.get(f.columnId) ?? [];
    if (f.value === undefined) return f;
    return { ...f, value: Array.isArray(f.value) ? f.value.map((v) => name(columns, v)) : name(columns, f.value) };
  };
  const derivations = plan.derivations.map((d): Derivation => {
    const words = d.expression.replace(QUOTED, " ").match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
    const columns = [...new Set(words.flatMap((word) => from.get(word) ?? []))];
    from.set(d.id, columns);
    return {
      ...d,
      expression: d.expression.replace(QUOTED, (literal) => {
        const now = rename(columns, literal.slice(1, -1));
        // Without a quote mark that the name itself does not hold, it cannot be written in a formula.
        const mark = now === undefined ? undefined : ['"', "'"].find((q) => !now.includes(q));
        return mark === undefined ? literal : `${mark}${now}${mark}`;
      }),
      ...(d.levels ? { levels: d.levels.map((l) => ({ value: name(columns, l.value), label: name(columns, l.label) })) } : {}),
      ...(d.cut?.among ? { cut: { ...d.cut, among: d.cut.among.map(filter) } } : {}),
    };
  });
  const analyses = plan.analyses.map((spec): AnalysisSpec => {
    const own = spec.filter ? { ...spec, filter: spec.filter.map(filter) } : spec;
    if (own.type === "regression" && own.reference) {
      return { ...own, reference: Object.fromEntries(Object.entries(own.reference).map(([id, level]) => [id, name(from.get(id) ?? [], level)])) };
    }
    if (own.type === "describe" && own.norms) {
      return { ...own, norms: Object.fromEntries(Object.entries(own.norms).map(([id, norm]) => [id, norm.level === undefined ? norm : { ...norm, level: name(from.get(id) ?? [], norm.level) }])) };
    }
    return own;
  });
  return { ...plan, derivations, analyses };
}

const QUOTED = /"[^"]*"|'[^']*'/g;
