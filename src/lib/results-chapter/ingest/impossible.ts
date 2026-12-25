/**
 * Values that no patient can have. An unusual value is only flagged; one of
 * these stops the chapter from being final until a person has corrected it,
 * left it out, or kept it on purpose. The list is short on purpose: every
 * limit on it must be beyond argument.
 */
import type { CleaningChange } from "../types";
import { headingWords, isAgeHeading } from "./lexicon";

/** The rules in the change log that need such a decision. */
export const IMPOSSIBLE = ["impossible_value", "diastolic_above_systolic"];
export const isImpossible = (change: Pick<CleaningChange, "rule">): boolean => IMPOSSIBLE.includes(change.rule);

export const OLDEST = 120;

/** What it is that makes a value of this column impossible, or null for a column without such a limit. */
export function impossibleIn(label: string, unit: string | undefined, values: readonly (string | number | null)[]): ((value: number) => string | null) | null {
  const heading = ` ${headingWords(label)} `;
  const numbers = values.filter((v): v is number => typeof v === "number");
  if (numbers.length === 0) return null;
  // A change can go below zero and above 100, and so can a value after taking logs.
  if (/ (diff|differences?|change|changed|delta|z|sds?|log|ln|variation|variance|gap|excess|decreas\w*|increas\w*|reduc\w*|improv\w*|rise|fall|drop|gain|loss|growth) /.test(heading)) return null;

  if (isAgeHeading(label) && (unit === undefined || unit === "years") && !/ (days?|weeks?|months?|mo|hours?|hrs?|bone|mental) /.test(heading)) {
    // Ages of babies are often typed in months or days without saying so; then many are "over 120".
    const old = numbers.filter((v) => v > OLDEST).length;
    const years = unit === "years" || / (years?|yrs?) /.test(heading) || old <= Math.max(1, numbers.length * 0.05);
    return (v) => (v < 0 ? `An age cannot be below zero (${v}).` : years && v > OLDEST ? `An age of ${v} is not possible.` : null);
  }
  if (isShare(heading, unit, numbers)) return (v) => (v > 100 ? `${v}% is more than the whole.` : v < 0 ? `A percentage of a whole cannot be below zero (${v}).` : null);
  if (/ (duration|los|length of (hospital |icu |stay )?stay|(hospital|icu|ward|postoperative|post op) stay|stay|follow up (time|period|duration)|(operating|operative|operation) time) /.test(heading)) return (v) => (v < 0 ? `A length of time cannot be below zero (${v}).` : null);
  return null;
}

/** A share of a whole, which can never pass 100; not a percentage of something else, such as "FEV1 % predicted". */
function isShare(heading: string, unit: string | undefined, numbers: number[]): boolean {
  if (/ (predicted|pred|expected|ideal|normal|baseline|reference|control|recommended|rda|requirements?|intake|target|activity|factor|ratio|index|cv|recovery|inhibition|dose|adherence|compliance|standard|median|weight|height|protein|calori\w*|energy|p?50|p?90) /.test(heading)) return false;
  const middle = [...numbers].sort((a, b) => a - b)[Math.floor(numbers.length / 2)];
  // 0 to 1 is a share written as a fraction.
  if (middle <= 1.5) return false;
  if (/ (spo2|sao2|sp o2|oxygen saturation|o2 sat\w*|ef|lvef|ejection fraction|h(a)?ematocrit|hct|pcv|tbsa|burn(ed|t)? (surface )?area) /.test(heading) && middle <= 100) return true;
  const percent = unit === "%" || / (%|percent|percentage|pct) /.test(heading);
  // Several values over 100 mean that the column is a percentage of something else.
  return percent && middle <= 100 && numbers.filter((v) => v > 100).length <= Math.max(1, numbers.length * 0.03);
}

/** The id that the systolic column of this diastolic column has, whichever way the two are named. */
export function systolicOf(ids: readonly string[], diastolic: string): string | undefined {
  const stem = (id: string) => id.replace(/systolic|diastolic|sbp|dbp|sys|dia/g, "#");
  return ids.find((id) => id !== diastolic && /systolic|sbp|(^|_)sys(_|$)/.test(id) && stem(id) === stem(diastolic));
}
