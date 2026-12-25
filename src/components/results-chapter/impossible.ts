/** Values nobody can have: which are still waiting for a decision, and which patient each belongs to. */
import { isImpossible, systolicOf, type IngestResult } from "@/lib/results-chapter/ingest";
import type { AnalysisPlan, CleaningChange } from "@/lib/results-chapter/types";
import { columnsIn } from "./codes";

export interface Reading {
  columnId: string;
  label: string;
  value: string | number;
}
export interface ImpossibleValue {
  change: CleaningChange;
  row: number;
  /** The value; for a reversed blood pressure the systolic, then the diastolic. */
  readings: Reading[];
  /** "S No 20, row 21": for the screen only, never for a file that is passed on. */
  who: string;
}

export function impossibleValues({ changes, dataset, rowOrigins }: Pick<IngestResult, "changes" | "dataset" | "rowOrigins">): ImpossibleValue[] {
  const ids = dataset.columns.map((c) => c.id);
  const number = dataset.columns.find((c) => c.kind === "id");
  return changes.flatMap((change): ImpossibleValue[] => {
    const { row, columnId, before } = change;
    if (!isImpossible(change) || row === null || columnId === null || before === null || typeof before === "boolean") return [];
    const at = rowOrigins.findIndex((o) => o.row === row || o.rows?.includes(row));
    const label = (id: string) => dataset.columns.find((c) => c.id === id)?.label ?? dataset.columns.find((c) => c.id.startsWith(`${id}_`))?.label ?? id;
    const systolic = change.rule === "diastolic_above_systolic" ? systolicOf(ids, columnId) : undefined;
    const top = systolic === undefined ? null : (dataset.rows[at]?.[systolic] ?? null);
    const known = number ? (dataset.rows[at]?.[number.id] ?? null) : null;
    return [
      {
        change,
        row,
        readings: [...(systolic !== undefined && top !== null ? [{ columnId: systolic, label: label(systolic), value: top }] : []), { columnId, label: label(columnId), value: before }],
        who: `${number && known !== null ? `${number.label} ${known}, ` : ""}row ${row}`,
      },
    ];
  });
}

/** Those that a result rests on. Visits joined into one row carry the name of the visit after the column's own. */
export function impossibleIn(plan: AnalysisPlan, values: ImpossibleValue[]): ImpossibleValue[] {
  const used = [...columnsIn(plan)];
  return values.filter((v) => v.readings.some((r) => used.some((id) => id === r.columnId || id.startsWith(`${r.columnId}_`))));
}

export const NOT_FINAL = "Provisional: a value in the sheet cannot be right";

/** "Age 570", or "BP systolic 90 with BP diastolic 140". */
export const inShort = (value: ImpossibleValue): string => value.readings.map((r) => `${r.label} ${r.value}`).join(" with ");

export function listed(values: ImpossibleValue[], say: (value: ImpossibleValue) => string = inShort): string {
  const all = values.map(say);
  if (all.length > 4) return `${all.slice(0, 3).join("; ")}; and ${all.length - 3} more`;
  return all.join("; ");
}
