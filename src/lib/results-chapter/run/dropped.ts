/**
 * What happens to an analysis when a new column could not be made. A variable that
 * is one of several is left out and the rest goes on. A column that the question
 * itself rests on (group, outcome, time, occasion, item of a scale, filter) refuses it.
 */
import type { AnalysisSpec, Derivation } from "../types";
import { correlationPairs } from "./measures";
import { columnsOf, type Prepared } from "./prepare";

export interface Dropped {
  id: string;
  label: string;
  /** Why it could not be made, for the resident: reads on after "could not be made: ". */
  why: string;
  /** Combined ROC models that needed it and went with it. */
  models?: string[];
}

/** Thrown when the analysis cannot do without the column. */
export class ColumnNeeded extends Error {
  constructor(message: string, readonly needed: Dropped) { super(message); }
}

const LONGEST_QUOTE = 90;
const shorten = (s: string): string => (s.length <= LONGEST_QUOTE ? s : `${s.slice(0, LONGEST_QUOTE).replace(/\s+\S*$/, "")} …`);

/** The parser speaks to the planner, in column ids. This says the same with the names in the sheet. */
function plainWhy(why: string, prepared: Prepared, derivations: readonly Derivation[]): string {
  const label = (id: string): string => prepared.dataset.columns.find((c) => c.id === id)?.label ?? derivations.find((d) => d.id === id)?.label ?? id;
  const absent = /^There is no column called "(.+)"\.$/.exec(why)?.[1];
  if (absent !== undefined) return prepared.failed.has(absent) ? `it is made from "${label(absent)}", which could not be made either` : `its formula uses a column called "${absent}", which is not in the data`;
  const answer = /^"([\s\S]*)" is not a category of (\w+)\. It has: /.exec(why);
  if (answer) return `its formula looks for "${shorten(answer[1])}" in "${label(answer[2])}", and that answer is not in the data`;
  const plain = why.trim().replace(/\.$/, "");
  return /^[A-Z][a-z]/.test(plain) ? plain[0].toLowerCase() + plain.slice(1) : plain;
}

/** The analysis without the columns in `gone`, or null when it cannot do without them. */
function without(spec: AnalysisSpec, gone: ReadonlySet<string>): AnalysisSpec | null {
  if (spec.filter?.some((f) => gone.has(f.columnId))) return null;
  const left = (ids: readonly string[]): string[] => ids.filter((id) => !gone.has(id));
  const entries = <T,>(o: Record<string, T> | undefined): Record<string, T> | undefined => o && Object.fromEntries(Object.entries(o).filter(([id]) => !gone.has(id)));
  switch (spec.type) {
    case "describe": {
      const now = { ...spec, variables: left(spec.variables), ...(spec.norms ? { norms: entries(spec.norms) } : {}) };
      return now.variables.length || Object.keys(now.norms ?? {}).length ? now : null;
    }
    case "compare_groups": {
      const now = { ...spec, variables: left(spec.variables), ...(spec.tests ? { tests: entries(spec.tests) } : {}) };
      return !gone.has(spec.group) && now.variables.length ? now : null;
    }
    case "correlation": {
      const now = { ...spec, variables: left(spec.variables), ...(spec.with ? { with: left(spec.with) } : {}) };
      // Without its other side, `with` must not turn into every pair of the first side.
      if ((spec.by !== undefined && gone.has(spec.by)) || (spec.with?.length && !now.with?.length)) return null;
      return correlationPairs(now).length ? now : null;
    }
    case "regression": {
      if (gone.has(spec.outcome) || (spec.time !== undefined && gone.has(spec.time))) return null;
      const now = { ...spec, predictors: left(spec.predictors), ...(spec.keep ? { keep: left(spec.keep) } : {}) };
      // What is always kept only adjusts for something: alone it does not answer the question.
      const studied = (ids: readonly string[]): number => ids.filter((id) => !spec.keep?.includes(id)).length;
      return now.predictors.length && (studied(spec.predictors) === 0 || studied(now.predictors) > 0) ? now : null;
    }
    case "roc": {
      if (gone.has(spec.outcome)) return null;
      // A combined model without one of its markers would be another model.
      const now = { ...spec, markers: left(spec.markers), ...(spec.models ? { models: spec.models.filter((m) => !m.predictors.some((id) => gone.has(id))) } : {}) };
      return now.markers.length || now.models?.length ? now : null;
    }
    case "diagnostic": {
      const now = { ...spec, tests: left(spec.tests) };
      return !gone.has(spec.reference) && now.tests.length ? now : null;
    }
    // Every occasion, item, time and event is part of the question.
    case "paired": case "survival": case "agreement": return null;
  }
}

export function withoutFailed(spec: AnalysisSpec, prepared: Prepared, derivations: readonly Derivation[]): { spec: AnalysisSpec; dropped: Dropped[] } {
  const there = new Set(prepared.dataset.columns.map((c) => c.id));
  const missing = columnsOf(spec).filter((id) => !there.has(id));
  const unknown = missing.find((id) => !prepared.failed.has(id));
  if (unknown !== undefined) throw new Error(`The data have no column called "${unknown}".`);
  if (!missing.length) return { spec, dropped: [] };
  const dropped = missing.map((id): Dropped => {
    const models = spec.type === "roc" ? (spec.models ?? []).filter((m) => m.predictors.includes(id)).map((m) => m.label) : [];
    return { id, label: derivations.find((d) => d.id === id)?.label ?? id, why: plainWhy(prepared.failed.get(id) ?? "", prepared, derivations), ...(models.length ? { models } : {}) };
  });
  const now = without(spec, new Set(missing));
  if (!now) throw new ColumnNeeded(`It needs the new column "${missing[0]}", which could not be made: ${prepared.failed.get(missing[0]) ?? ""}`, dropped[0]);
  return { spec: now, dropped };
}
