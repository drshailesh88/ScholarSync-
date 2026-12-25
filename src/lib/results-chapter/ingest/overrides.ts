/** Replays the user's corrections on the untouched file. */
import type { CleaningChange, ColumnKind, Level, RawWorkbook } from "../types";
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
  | { type: "undo"; change: ChangeRef }
  | { type: "redo"; change: ChangeRef }
  | { type: "answer"; questionId: string; answer: string }
  | { type: "sheet"; sheet: string };

/** Names a line of the change log, for undoing it. */
export function changeRef(change: CleaningChange): ChangeRef {
  return { row: change.row, columnId: change.columnId, rule: change.rule, before: change.before };
}

const sameRef = (a: ChangeRef, b: ChangeRef) => a.row === b.row && a.columnId === b.columnId && a.rule === b.rule && (a.before ?? null) === (b.before ?? null);

/** Adds one correction to those already made; a later one replaces an earlier one. */
export function addCorrection(overrides: Overrides, c: Correction): Overrides {
  switch (c.type) {
    case "rename":
      return { ...overrides, rename: { ...overrides.rename, [c.columnId]: c.label } };
    case "kind":
      return { ...overrides, kinds: { ...overrides.kinds, [c.columnId]: c.kind } };
    case "unit":
      return { ...overrides, units: { ...overrides.units, [c.columnId]: c.unit } };
    case "levels":
      return { ...overrides, levels: { ...overrides.levels, [c.columnId]: c.levels } };
    case "value":
      return { ...overrides, setValues: [...(overrides.setValues ?? []).filter((v) => v.row !== c.row || v.columnId !== c.columnId), { row: c.row, columnId: c.columnId, value: c.value }] };
    case "drop_row":
      return { ...overrides, dropRows: [...(overrides.dropRows ?? []).filter((r) => r !== c.row), c.row] };
    case "keep_row":
      return { ...overrides, dropRows: (overrides.dropRows ?? []).filter((r) => r !== c.row) };
    case "undo":
      // Undoing the user's own removal takes the row back in.
      if (c.change.rule === "user_row_removed" && c.change.row !== null) return addCorrection(overrides, { type: "keep_row", row: c.change.row });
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
