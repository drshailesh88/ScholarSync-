/** A 0/1 column that says the opposite of a column beside it. */
import type { TypedColumn, Value } from "./columns";
import { headingWords, yesNo } from "./lexicon";

const SAYS_NO = /\b(absent|absence|no|non|not|without|free|negative|nil|normal|never)\b/;
const COUNTS = /\b(number|no|nos|num|count|how many|total|amount|quantity|units?|per day|per week|frequency)$/;
const FILLER = /\b(present|presence|yes|status|any|history|of|h o|the|number|no|nos|num|count|how many|total|amount|quantity|units?|per|day|week|frequency|code|coded|positive)\b/g;

export interface Conflict {
  with: TypedColumn;
  /** Both filled. */
  rows: number;
  opposite: number;
  /** Rows where the other column says "none", and how many of them hold 1. */
  none: number;
  noneIsOne: number;
  counts: boolean;
}

const subject = (label: string) => new Set(headingWords(label.replace(/\s*\(\d+\)$/, "")).replace(FILLER, " ").split(" ").filter(Boolean));

/** "Present" is 1 exactly where "Number" is 0: then 1 cannot simply mean Yes. */
export function conflictOf(column: TypedColumn, all: TypedColumn[], unnamed: Set<string>): Conflict | null {
  const about = subject(column.column.label);
  if (about.size === 0 || SAYS_NO.test(headingWords(column.column.label))) return null;
  for (const other of all) {
    if (other === column || unnamed.has(other.column.id)) continue;
    const words = headingWords(other.column.label);
    const theirs = subject(other.column.label);
    if (theirs.size !== about.size || ![...about].every((w) => theirs.has(w))) continue;
    const filled = other.values.filter((v): v is string | number => v !== null);
    const counts = COUNTS.test(words) && filled.every((v) => typeof v === "number" && v >= 0) && new Set(filled).size >= 3;
    const says = (v: Value): number => (counts ? (Number(v) > 0 ? 1 : -1) : yesNo(String(other.column.levels?.find((l) => l.value === v)?.label ?? v)));
    if (!counts && (SAYS_NO.test(words) || filled.some((v) => typeof v === "number" && !other.column.levels))) continue;
    // "I don't know" beside Yes and No says nothing either way.
    if (filled.filter((v) => says(v) !== 0).length < filled.length * 0.5) continue;
    const seen = { rows: 0, opposite: 0, none: 0, noneIsOne: 0, ones: 0 };
    column.values.forEach((v, at) => {
      const o = other.values[at];
      if ((v !== 0 && v !== 1) || o === null || says(o) === 0) return;
      const yes = says(o) > 0;
      seen.rows++;
      if (v === 1) seen.ones++;
      if ((v === 1) !== yes) seen.opposite++;
      if (!yes) {
        seen.none++;
        if (v === 1) seen.noneIsOne++;
      }
    });
    if (seen.rows < 10 || seen.none < 3 || seen.rows - seen.none < 3 || seen.ones < 3 || seen.opposite < seen.rows * 0.9) continue;
    return { with: other, rows: seen.rows, opposite: seen.opposite, none: seen.none, noneIsOne: seen.noneIsOne, counts };
  }
  return null;
}
