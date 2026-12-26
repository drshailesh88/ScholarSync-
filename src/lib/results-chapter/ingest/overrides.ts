/** Replays the user's corrections on the untouched file. */
import type { CleaningChange, ColumnKind, Level, RawWorkbook } from "../types";
import type { KeepOne } from "./visits";
import { cleanWorkbook, type CleanOptions, type IngestResult, type Overrides } from "./clean";
import type { ChangeRef } from "./recorder";

/** One thing the user did in the review screen. */
export type Correction =
  | { type: "rename"; columnId: string; label: string }
  | { type: "kind"; columnId: string; kind: ColumnKind }
  | { type: "unit"; columnId: string; unit: string }
  | { type: "levels"; columnId: string; levels: Level[] }
  | { type: "value"; columnId: string; row: number; value: string | number | null }
  /** Leaves a patient out, or takes the patient back in. `row` is the 1-based row of the original sheet. */
  | { type: "drop_row"; row: number }
  | { type: "keep_row"; row: number }
  /** "These are patients": rows (1-based) read as headings, notes or sums. */
  | { type: "patient_rows"; sheet: string; rows: number[] }
  /** "These are not": takes that back, or confirms rows that are headings or left out already. Never leaves out a patient; that is `drop_row`. */
  | { type: "not_patient_rows"; sheet: string; rows: number[] }
  /** Keeps the first or last row of every repeated patient; "keep_all" takes that back. */
  | ({ type: "keep_one" } & KeepOne)
  | { type: "keep_all" }
  | { type: "undo"; change: ChangeRef }
  | { type: "redo"; change: ChangeRef }
  | { type: "answer"; questionId: string; answer: string }
  | { type: "sheet"; sheet: string };

/** Names a line of the change log, for undoing it. */
export function changeRef(change: CleaningChange): ChangeRef {
  return { row: change.row, columnId: change.columnId, rule: change.rule, before: change.before };
}

const sameRef = (a: ChangeRef, b: ChangeRef) => a.row === b.row && a.columnId === b.columnId && a.rule === b.rule && (a.before ?? null) === (b.before ?? null);

const isCategory = (kind: ColumnKind) => kind === "binary" || kind === "nominal" || kind === "ordinal";
const without = <T>(from: Record<string, T>, id: string): Record<string, T> => Object.fromEntries(Object.entries(from).filter(([k]) => k !== id));

/** Adds one correction to those already made; a later one replaces an earlier one. */
export function addCorrection(overrides: Overrides, c: Correction): Overrides {
  switch (c.type) {
    case "rename":
      return { ...overrides, rename: { ...overrides.rename, [c.columnId]: c.label } };
    case "kind":
      // Amounts, dates and text have no codes to name.
      return { ...overrides, kinds: { ...overrides.kinds, [c.columnId]: c.kind }, ...(isCategory(c.kind) || !overrides.levels ? {} : { levels: without(overrides.levels, c.columnId) }) };
    case "unit":
      return { ...overrides, units: { ...overrides.units, [c.columnId]: c.unit } };
    case "levels":
      return { ...overrides, levels: { ...overrides.levels, [c.columnId]: c.levels }, ...(overrides.kinds && !isCategory(overrides.kinds[c.columnId] ?? "nominal") ? { kinds: without(overrides.kinds, c.columnId) } : {}) };
    case "value":
      return { ...overrides, setValues: [...(overrides.setValues ?? []).filter((v) => v.row !== c.row || v.columnId !== c.columnId), { row: c.row, columnId: c.columnId, value: c.value }] };
    case "drop_row":
      return { ...overrides, dropRows: [...(overrides.dropRows ?? []).filter((r) => r !== c.row), c.row] };
    case "keep_row":
      return { ...overrides, dropRows: (overrides.dropRows ?? []).filter((r) => r !== c.row) };
    case "patient_rows":
    case "not_patient_rows": {
      const others = (rows: Overrides["patientRows"] = []) => rows.filter((r) => r.sheet !== c.sheet || !c.rows.includes(r.row));
      const these = [...new Set(c.rows)].map((row) => ({ sheet: c.sheet, row }));
      const yes = c.type === "patient_rows";
      return { ...overrides, patientRows: [...others(overrides.patientRows), ...(yes ? these : [])], notPatientRows: [...others(overrides.notPatientRows), ...(yes ? [] : these)] };
    }
    case "keep_one":
      // A new choice starts afresh: rows kept by hand under the old one are forgotten.
      return { ...overrides, keepOne: { by: c.by, ...(c.columnId ? { columnId: c.columnId } : {}), keep: c.keep }, undo: (overrides.undo ?? []).filter((u) => u.rule !== "copy_removed") };
    case "keep_all": {
      const rest = { ...overrides };
      delete rest.keepOne;
      return rest;
    }
    case "undo":
      // Undoing the user's own removal takes the row back in.
      if (c.change.rule === "user_row_removed" && c.change.row !== null) return addCorrection(overrides, { type: "keep_row", row: c.change.row });
      if (c.change.rule === "user_row_kept") return { ...overrides, patientRows: (overrides.patientRows ?? []).filter((r) => r.row !== c.change.row) };
      if (c.change.rule === "user_row_not_patient") return { ...overrides, notPatientRows: (overrides.notPatientRows ?? []).filter((r) => r.row !== c.change.row || (c.change.before !== null && c.change.before !== r.sheet)) };
      return { ...overrides, undo: [...(overrides.undo ?? []).filter((u) => !sameRef(u, c.change)), c.change] };
    case "redo":
      return { ...overrides, undo: (overrides.undo ?? []).filter((u) => !sameRef(u, c.change)) };
    case "answer":
      return { ...overrides, answers: { ...overrides.answers, [c.questionId]: c.answer } };
    case "sheet":
      // Row numbers and column ids of another sheet mean nothing here.
      return { sheet: c.sheet };
  }
}

/** Cleans the file again with the user's corrections in force. */
export function applyOverrides(raw: RawWorkbook, overrides: Overrides, options: Omit<CleanOptions, "overrides"> = {}): IngestResult {
  return cleanWorkbook(raw, { ...options, overrides });
}
