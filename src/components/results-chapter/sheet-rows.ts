/** Rows of the sheet that may be patients though they were not read as such, and what is said about them. */
import type { Correction, IngestResult, Overrides } from "@/lib/results-chapter/ingest";
import { ranges } from "@/lib/results-chapter/ingest/text";
import type { OpeningNotice } from "@/lib/results-chapter/opening";
import type { CleaningChange } from "@/lib/results-chapter/types";

export type OnCorrect = (correction: Correction, label: string, change?: CleaningChange) => void;
export type LeftRow = IngestResult["rowsLeftOut"][number];
export interface RowRef {
  sheet: string;
  row: number;
}

export const keyOf = ({ sheet, row }: RowRef): string => JSON.stringify([sheet, row]);
export const capital = (text: string): string => text[0].toUpperCase() + text.slice(1);

/** "row 4", "rows 4 and 7 to 9", with the sheet's name where rows of more than one sheet are meant. */
export function named(rows: readonly RowRef[]): string {
  const sheets = [...new Set(rows.map((r) => r.sheet))];
  return sheets
    .map((sheet) => {
      const numbers = [...new Set(rows.filter((r) => r.sheet === sheet).map((r) => r.row))];
      return `${numbers.length === 1 ? "row" : "rows"} ${ranges(numbers)}${sheets.length > 1 ? ` of the sheet “${sheet}”` : ""}`;
    })
    .join("; ");
}

/** One correction for each sheet that the rows come from. */
export function sendRows(type: "patient_rows" | "not_patient_rows", rows: readonly RowRef[], label: string, onCorrect: OnCorrect): void {
  for (const sheet of new Set(rows.map((r) => r.sheet))) onCorrect({ type, sheet, rows: rows.filter((r) => r.sheet === sheet).map((r) => r.row) }, label);
}

/** Left out because the person asked for it: that is no surprise to them. */
const ON_PURPOSE = ["user_row_removed", "copy_removed"];
/** Read as patients or visits, but with nowhere to go. Only the file, or another answer, can change that. */
const NO_PLACE = ["not_in_main_sheet", "visit_twice", "visit_unknown"];

export const canPutBack = (row: Pick<LeftRow, "rule">): boolean => !NO_PLACE.includes(row.rule);

/** The rows left out without anyone asking, those that look like patients apart from the rest. */
export function rowsLeftOut(cleaned: Pick<IngestResult, "rowsLeftOut">): { patients: LeftRow[]; others: LeftRow[] } {
  const rows = cleaned.rowsLeftOut.filter((r) => !ON_PURPOSE.includes(r.rule));
  return { patients: rows.filter((r) => r.likePatient), others: rows.filter((r) => !r.likePatient) };
}

const KINDS: Record<string, string> = {
  summary_row: "totals",
  note_row: "notes",
  title_row: "titles",
  row_above_table: "titles",
  repeated_heading: "repeated headings",
  second_headings: "repeated headings",
  column_numbers: "column numbers",
  empty_form_row: "rows with nothing but zeros",
  second_table: "another table",
  not_in_main_sheet: "patients of another sheet",
  visit_twice: "visits",
  visit_unknown: "visits",
};

/** What sorts of rows these are, in a few words. */
export const kindsOf = (rows: readonly Pick<LeftRow, "rule">[]): string => [...new Set(rows.map((r) => KINDS[r.rule] ?? "other lines"))].join(", ");

/** The warning that counts the changes still to be checked, brought up to date after rows were confirmed. */
export function recount(warnings: string[], toCheck: number): string[] {
  const words = toCheck === 1 ? "1 cleaning change needs" : `${toCheck} cleaning changes need`;
  return warnings.flatMap((w) => {
    const now = w.replace(/^[\d,]+ cleaning changes? needs?(?= your check)/, words);
    return now !== w && toCheck === 0 ? [] : [now];
  });
}

/** Whether a correction about patients' rows can change the names of the columns: only the rows that stand among the headings can. */
export function changesHeadings(correction: Correction, cleaned: Pick<IngestResult, "headingRows" | "rowOrigins"> | null, overrides: Overrides): boolean {
  if (correction.type === "undo" || correction.type === "redo") return correction.change.rule === "stacked_headings";
  if (correction.type !== "patient_rows" && correction.type !== "not_patient_rows") return false;
  if (!cleaned) return true;
  const { sheet, rows } = correction;
  if (correction.type === "patient_rows") return cleaned.headingRows.some((h) => h.sheet === sheet && rows.includes(h.row));
  const said = new Set((overrides.patientRows ?? []).map(keyOf));
  const first = Math.min(...cleaned.rowOrigins.filter((o) => o.sheet === sheet && !said.has(keyOf(o))).map((o) => o.row));
  // To confirm that a row is no patient, when nobody had said it was one, moves nothing.
  return rows.some((row) => said.has(keyOf({ sheet, row })) && row < first);
}

export const ROWS_LEFT_OUT = "Rows left out";

/** How many rows and which, without anything that is written in them. */
export const sayRowsLeftOut = (rows: readonly RowRef[]): string =>
  rows.length === 1
    ? `One row of the sheet looks like a patient and was left out of this chapter: ${named(rows)}.`
    : `${rows.length} rows of the sheet look like patients and were left out of this chapter: ${named(rows)}.`;

/** Written into the chapter itself, so that the Word file, Studio, the R script and a saved copy carry it too. */
export function rowsNotice(rows: readonly RowRef[]): OpeningNotice[] {
  if (rows.length === 0) return [];
  const text = `${sayRowsLeftOut(rows)} Compare ${rows.length === 1 ? "it" : "them"} with the case records before this chapter is submitted.`;
  return [{ text: `<b>${ROWS_LEFT_OUT}.</b> ${text}`, script: `${ROWS_LEFT_OUT}. ${text.replace(/\s+/g, " ")}` }];
}
