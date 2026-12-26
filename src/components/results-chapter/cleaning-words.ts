/** Sorts the change log into the few groups a person thinks in. */
import type { IngestResult, Overrides } from "@/lib/results-chapter/ingest";
import { ANSWER, QUESTION } from "@/lib/results-chapter/ingest/columns";
import type { CleaningChange } from "@/lib/results-chapter/types";

const GROUPS: { title: string; rules: string[] }[] = [
  {
    title: "Spelling and categories",
    rules: ["spelling_merged", "same_category", "extra_spaces", "yes_no_code", "sex_code", "sex_in_heading", "unknown_category", "code_not_in_key", "key_guessed", "side_key"],
  },
  { title: "Missing values", rules: ["missing_code", "missing_number", "declared_missing", "blank_means_no"] },
  { title: "Numbers and units", rules: ["unit_removed", "unit_assumed", "stray_unit", "stray_mark", "decimal_comma", "split_pressure", "not_a_pressure", "diastolic_above_systolic", "diastolic_equals_systolic", "impossible_value", "implausible_value", "id_made_unique", "duplicate_id"] },
  { title: "Dates and ages", rules: ["date_from_text", "date_from_number", "day_month_swapped", "month_day_order", "impossible_date", "not_a_date", "unlikely_date", "dates_out_of_order", "age_computed", "birth_year_kept"] },
  { title: "Phone numbers and emails", rules: ["contact_removed"] },
  { title: "Your own corrections", rules: ["user_value", "user_row_removed", "user_row_kept", "user_row_not_patient", "copy_removed", "row_not_removed", "value_not_changed"] },
];
const LAYOUT = "Layout of the sheet";

export interface ChangeGroup {
  title: string;
  changes: CleaningChange[];
}

export function groupChanges(changes: CleaningChange[]): ChangeGroup[] {
  const groups = [LAYOUT, ...GROUPS.map((g) => g.title)].map((title): ChangeGroup => ({ title, changes: [] }));
  for (const change of changes) {
    const title = GROUPS.find((g) => g.rules.includes(change.rule))?.title ?? LAYOUT;
    groups.find((g) => g.title === title)?.changes.push(change);
  }
  return groups.filter((g) => g.changes.length > 0);
}

/** Changes that cannot be taken back one by one: undoing them has its own control. */
export const canUndo = (change: CleaningChange) => !["user_value", "user_row_kept", "row_not_removed", "value_not_changed"].includes(change.rule);

export const REPEATS_WARNING =
  "Some patients have more than one row in the sheet, and each row was counted as a separate patient. The P values may be too small. Go back to Clean and use one row for each patient.";

/** Whether rows still in the data repeat a patient, or copy another row. */
export function repeatsIn(cleaned: Pick<IngestResult, "changes" | "questions">, overrides: Overrides): { samePatient: boolean; copies: boolean } {
  const copies = cleaned.changes.some((c) => c.rule === "duplicate_row");
  if (overrides.keepOne?.by === "id") return { samePatient: false, copies };
  const asked = cleaned.questions.find((q) => q.id === QUESTION.visits || q.id === "repeat_rows");
  const said = overrides.answers?.[QUESTION.visits] ?? overrides.answers?.repeat_rows ?? asked?.assumed;
  const settled = said !== undefined && (said === ANSWER.wide || said.startsWith(ANSWER.strangers));
  return { samePatient: !settled && (said !== undefined || cleaned.changes.some((c) => c.rule === "duplicate_id")), copies };
}

export const KIND_NAMES: Record<string, string> = {
  continuous: "Number",
  ordinal: "Ordered categories",
  binary: "Two categories",
  nominal: "Categories",
  date: "Date",
  id: "Study number",
  text: "Free text (not analysed)",
};
