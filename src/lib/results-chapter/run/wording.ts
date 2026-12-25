/**
 * The engine's own messages, put into words for the resident: "1 patient lies",
 * not "1 patient(s) lie", and the sheet's own row number instead of a position
 * in the cleaned data. Sending someone to the wrong row means the wrong patient.
 */
import type { Dataset, StatResult } from "../types";
import { listText } from "../write/format";

/** Where each cleaned row was in the file, as `IngestResult.rowOrigins` gives it. `row` is 1-based, as Excel shows it. */
export type RowOrigins = readonly { sheet: string; row: number }[];
/** Names one or more patients, given their 0-based positions in the analysed data. */
export type PatientNamer = (positions: readonly number[]) => string;

/** `data` is `whole` after its filter; a filter keeps the row objects, so a position can be followed back. */
export function patientNamer(whole: Dataset, data: Dataset, origins?: RowOrigins): PatientNamer {
  // Origins that do not match the data row for row would name the wrong patients.
  const known = origins && origins.length === whole.rows.length ? origins : null;
  const position = data === whole ? null : new Map(whole.rows.map((r, i) => [r, i]));
  const sheets = new Set(known?.map((o) => o.sheet)).size;
  return (positions) => {
    const at = positions.map((i) => position?.get(data.rows[i]) ?? i);
    if (!known) return `patient${at.length === 1 ? "" : "s"} ${listText(at.map((i) => String(i + 1)))} in the cleaned data`;
    const bySheet = new Map<string, number[]>();
    for (const i of at) bySheet.set(known[i].sheet, [...(bySheet.get(known[i].sheet) ?? []), known[i].row]);
    return listText([...bySheet].map(([sheet, rows]) => `row${rows.length === 1 ? "" : "s"} ${listText(rows.map(String))} of ${sheets > 1 ? `the sheet "${sheet}"` : "your sheet"}`));
  };
}

const ONE: Record<string, string> = { lie: "lies", have: "has", were: "was", are: "is", pairs: "pair", rows: "row", people: "person" };

export function readable(text: string, name: PatientNamer): string {
  return text
    .replace(/\bdata rows? (\d+(?:, \d+)*)/g, (_, list: string) => name(list.split(", ").map((n) => Number(n) - 1)))
    .replace(/\b(\d+) ([a-z]+)\(s\)(?: (lie|have|were|are)\b)?/g, (_, n: string, noun: string, verb?: string) =>
      `${n} ${n === "1" ? noun : `${noun}s`}${verb ? ` ${n === "1" ? ONE[verb] : verb}` : ""}`)
    .replace(/^(1 patient lies .*)Check those entries\./, "$1Check that entry.")
    .replace(/\brows with a missing rating\b/, "patients with a missing rating")
    .replace(/^1 (pairs|patients|people) (with a missing \w+) were\b/, (_, noun: string, rest: string) => `1 ${ONE[noun] ?? "patient"} ${rest} was`);
}

export function readableResult(r: StatResult, name: PatientNamer): StatResult {
  const say = (s: string): string => readable(s, name);
  return {
    ...r,
    warnings: r.warnings.map(say),
    choices: r.choices.map(say),
    assumptions: r.assumptions.map((a) => ({ ...a, detail: say(a.detail) })),
    ...(r.refusal === undefined ? {} : { refusal: say(r.refusal) }),
  };
}
