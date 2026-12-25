/** Deciding what one column holds, and tidying its cells to match. */
import type { Cell, Column, ColumnKind, Level } from "../types";
import type { Key } from "./legend";
import type { ColumnInfo } from "./meta";
import { impossibleIn } from "./impossible";
import type { Recorder } from "./recorder";
import {
  cannotBeNegative,
  eventRank,
  headingWords,
  isAgeHeading,
  isDateHeading,
  isGroupHeading,
  isMeasureHeading,
  isNominalHeading,
  isUnclearAmount,
  isOrdinalHeading,
  isPressureHeading,
  isSexHeading,
  ordinalRanks,
  plausibleRange,
  sexWord,
  yesNo,
  yesNoPair,
} from "./lexicon";
import { cellText, count, editDistance, list, plain, quantile } from "./text";
import {
  convertTime,
  dateExists,
  type DateParts,
  excelSerial,
  fromExcelSerial,
  isMissingText,
  isNil,
  isoDate,
  isBuddhistYear,
  isRange,
  isTimeUnit,
  ISO_DATE,
  parseDate,
  parseNumber,
  parsePair,
  trailingWord,
  usesDecimalComma,
  type DateOrder,
  type ParsedNumber,
} from "./values";

export type Value = string | number | null;

export interface ColumnInput {
  id: string;
  label: string;
  unit?: string;
  key: Key | null;
  info: ColumnInfo | null;
  sourceIndex: number;
  cells: Cell[];
  /** First column of the table. */
  first: boolean;
  unnamed: boolean;
  /** One of a run of like questions (Q1, Q2, Q3…). */
  series: boolean;
  /** The run is rated on one long scale such as 0 to 10, so all its columns are scores. */
  scored?: boolean;
  forcedKind?: ColumnKind;
  /** The user has said what the codes mean, so there is nothing to ask. */
  named: boolean;
}

export interface TypedColumn {
  column: Column;
  values: Value[];
}

/** Columns that share a question, so the user is asked once. */
export interface Pending {
  zeroOne: { id: string; label: string }[];
  oneTwo: string[];
  codes: string[];
  blankNo: string[];
  similar: string[];
  dates: string[];
  /** Ids of columns whose codes were given names nobody confirmed. */
  assumed: Set<string>;
}
export const newPending = (): Pending => ({ zeroOne: [], oneTwo: [], codes: [], blankNo: [], similar: [], dates: [], assumed: new Set() });

export interface Context {
  rec: Recorder;
  pending: Pending;
  dateOrder: DateOrder;
}

export const QUESTION = {
  zeroOne: "codes_0_1",
  oneTwo: "codes_1_2",
  codes: "codes_many",
  blankNo: "blank_means_no",
  similar: "similar_spellings",
  dates: "date_order",
  sex: "sex_codes",
  /** Followed by ":" and the column id when it is about one column. */
  opposite: "codes_opposite",
  visits: "visit_rows",
} as const;

export const ANSWER = {
  oneIsYes: "1 = Yes, 0 = No",
  oneIsNo: "1 = No, 0 = Yes",
  oneYesTwoNo: "1 = Yes, 2 = No",
  oneNoTwoYes: "1 = No, 2 = Yes",
  other: "They mean something else",
  wide: "Repeat visits: put each patient on one row, with a column for each visit",
  long: "Repeat visits: keep one row for each visit",
  strangers: "Each row is a different patient",
  categories: "They are categories",
  amounts: "They are amounts or scores",
  blankNo: "Blank means No",
  blankMissing: "Blank means not known",
  merge: "Merge them",
  separate: "Keep them separate",
  dayFirst: "Day first (3 April)",
  monthFirst: "Month first (March 4)",
} as const;

const isInt = (x: number) => Number.isInteger(x);
const present = (vs: Value[]) => vs.filter((v): v is string | number => v !== null);

// ── Entry point ────────────────────────────────────────────────────────────

export function typeColumn(input: ColumnInput, ctx: Context): TypedColumn[] {
  const { rec } = ctx;
  const { id } = input;

  // Tidy text, then set aside everything that means "no value".
  let spaces = 0;
  let cells: Value[] = input.cells.map((v) => {
    if (typeof v === "string") {
      const t = plain(v);
      if (t !== v && t.toLowerCase() !== v.toLowerCase()) spaces++;
      return t === "" ? null : t;
    }
    return typeof v === "boolean" ? (v ? "Yes" : "No") : v;
  });
  if (spaces > 0) rec.change({ rule: "extra_spaces", at: null, columnId: id, before: null, after: null, reason: `Extra spaces or unusual characters were tidied in ${spaces} ${spaces === 1 ? "cell" : "cells"}.` });

  const signs = cells.some((v) => typeof v === "string" && /^(\+{1,4}|\+\s?ve|-\s?ve|ve[+-])$/i.test(v));
  const ticks = tickColumn(cells);
  const declared = new Set((input.info?.missing ?? []).map(String));
  cells = cells.map((v, i) => {
    if (v === null) return null;
    if (declared.has(String(v))) {
      return rec.change({ rule: "declared_missing", at: i, columnId: id, before: v, after: null, reason: `The file itself marks ${v} as "missing" for this column, so the cell was left blank.`, many: (n) => `The file itself marks ${v} as "missing" for this column, so ${n} cells were left blank.` }) ? null : v;
    }
    if (typeof v !== "string" || (signs && /^-$/.test(v)) || (ticks && /^x+$/i.test(v))) return v;
    if (!isMissingText(v)) return v;
    const what = v.startsWith("#") ? "is an Excel error or empty marker" : "stands for no value";
    return rec.change({ rule: "missing_code", at: i, columnId: id, before: v, after: null, reason: `"${v}" ${what}, so the cell was left blank.`, many: (n) => `"${v}" ${what}, so ${n} cells were left blank.` }) ? null : v;
  });

  const kind = input.forcedKind;
  if (kind === "text") return [textColumn(input, cells, "text")];
  if (kind === "id") return [textColumn(input, cells, "id")];
  if (kind === "date") return [dateColumn(input, cells, ctx)];
  if (kind === "continuous") return [numberColumn(input, cells, ctx, true)];
  if (kind === "binary" || kind === "nominal" || kind === "ordinal") return [categoryColumn(input, cells, ctx, kind)];

  if (present(cells).length === 0) return [textColumn(input, cells, "text")];
  if (isDateColumn(input, cells)) return [dateColumn(input, cells, ctx)];
  if (isPairColumn(input, cells)) return pressureColumns(input, cells, ctx);
  if (ticks) return [tickedColumn(input, cells, ctx)];
  if (onlyOnes(input, cells)) return [onesColumn(input, cells, ctx)];
  if (isId(input, cells)) return [textColumn(input, cells, "id")];
  const sex = sexColumn(input, cells, ctx);
  if (sex) return [sex];
  const yn = yesNoColumn(input, cells, ctx);
  if (yn) return [yn];
  if (isNumeric(input, cells)) return [numberColumn(input, cells, ctx, false)];
  return [categoryColumn(input, cells, ctx)];
}

const base = (input: ColumnInput, kind: ColumnKind, values: Value[], more: Partial<Column> = {}): TypedColumn => ({
  column: { id: input.id, label: input.label, kind, ...(input.unit ? { unit: input.unit } : {}), ...more, missing: values.filter((v) => v === null).length, sourceIndex: input.sourceIndex },
  values,
});

function textColumn(input: ColumnInput, cells: Value[], kind: "text" | "id"): TypedColumn {
  return base(input, kind, cells);
}

// ── Identifiers and row numbers ────────────────────────────────────────────

const ID_HEADING = /^((s|sr|sl|ser|serial|si|case|patients?|pt|study|subject|participants?|record|sample|enrol\w*|questionnaire|respondent|anonymi[sz]ed record|nih sample|client|household|house hold|hh|family|sub|unique|random\w*|cow|animal|mouse|rat) ?)?(no|nos|number|num|id|code|ids|identifier|#)$|^(code number|serial|serials|id no|id number|id code|sampling id|sample id no|sno|slno|srno|snо|sn|s n|casenum|case|patients?|pt|pat|subject|participants?|subjectid|patientid|studyid|studynumber|n|cn|id|record|uid|index|key|seq|sequence)$/;

function isId(input: ColumnInput, cells: Value[]): boolean {
  if (input.key || input.info?.values) return false;
  const values = present(cells);
  const distinct = new Set(values).size;
  if (values.length < 3 || distinct < 3) return false;
  const h = headingWords(input.label).replace(/^q ?\d+ (?=\S)/, "") || (input.label.includes("#") ? "no" : "");
  const headed = ID_HEADING.test(h) || /^(study|patient|subject|participant|record|sample|case|enrol\w*) .{0,12}\b(id|no|number|code)( assigned)?$/.test(h) || h === "n0" || /^(questionnaire|sample) (number|no|id|code)$/.test(h);
  if (values.some((v) => typeof v === "number" && !isInt(v))) return false;
  const numbers = values.filter((v): v is number => typeof v === "number" && isInt(v));
  const allInts = numbers.length === values.length;
  const unique = distinct === values.length;
  if (headed && !/\d\s*-\s*\d/.test(input.label)) {
    // "No" over 0/1/2 is an answer, not a serial number.
    if (allInts) return unique || distinct >= Math.max(8, values.length * 0.1);
    return distinct >= values.length * 0.3 || distinct > 20;
  }
  // 005, 009, 010: nobody writes an amount like that.
  if (unique && values.length >= 8 && values.some((v) => /^0\d+$/.test(String(v))) && values.every((v) => typeof v === "string" && /^\d{3,}$/.test(v) && v.length === String(values[0]).length)) return true;
  if (!allInts) return unique && values.length >= 8 && values.every((v) => typeof v === "string" && v.length <= 24 && !/\s\S+\s/.test(v) && /\d/.test(v)) && new Set(values.map((v) => String(v).replace(/\d+/g, "#"))).size <= Math.max(2, values.length * 0.1) && values.filter((v) => parseNumber(String(v)) !== null).length === 0;
  const steps = numbers.slice(1).map((x, i) => x - numbers[i]);
  const counting = steps.filter((s) => s === 1).length;
  if (input.first && distinct >= values.length * 0.95 && counting >= steps.length * 0.9 && values.length >= 8 && !isMeasureHeading(input.label)) return true;
  if (unique && counting >= steps.length * 0.9 && values.length >= 8 && !isMeasureHeading(input.label)) return true;
  // First column counting patients who fill several rows: 1 1 1 2 2 2.
  if (input.first && input.unnamed && distinct >= 5 && counting >= steps.length * 0.8) return true;
  return input.first && distinct >= 8 && numbers[0] <= 1 && steps.every((s) => s === 0 || s === 1) && !isMeasureHeading(input.label);
}

// ── Dates ──────────────────────────────────────────────────────────────────

function isDateColumn(input: ColumnInput, cells: Value[]): boolean {
  const values = present(cells).filter((v) => v !== 0 && v !== "0");
  if (values.length === 0) return false;
  const dates = values.filter((v) => typeof v === "string" && (ISO_DATE.test(v) ? Number(v.slice(0, 4)) > 1905 : parseDate(v, "dmy") !== null)).length;
  if (dates >= values.length * 0.6) return true;
  if (!isDateHeading(input.label)) return false;
  const serials = values.filter((v) => typeof v === "number" && ((v > 7000 && v < 60_000) || (v > 205_000 && v < 256_000))).length;
  return dates + serials >= values.length * 0.4;
}

function dateColumn(input: ColumnInput, cells: Value[], ctx: Context): TypedColumn {
  const { rec } = ctx;
  const { id } = input;
  const order = ctx.dateOrder;

  // Excel on American settings reads 03/04/2021 (3 April) as 4 March but keeps
  // 25/04/2021 as text. Then every true date has a day of 12 or less.
  const real = cells.filter((v): v is string => typeof v === "string" && ISO_DATE.test(v));
  const typed = cells.filter((v): v is string => typeof v === "string" && !ISO_DATE.test(v)).map((v) => parseDate(v, "dmy")).filter((p) => p?.numeric);
  const swapped = order === "dmy" && real.length >= 5 && typed.length >= 3 && real.every((d) => Number(d.slice(8, 10)) <= 12) && typed.every((p) => p !== null && p.d > 12 && p.m <= 12);

  const thaiDate = (v: Value): DateParts | null => {
    const p = typeof v === "string" ? parseDate(v, order) : typeof v === "number" && v > 205_000 && v < 256_000 ? parseDate(fromExcelSerial(v), order) : null;
    return p && isBuddhistYear(p.y) ? p : null;
  };
  // One odd year is a slip of the finger; several are a calendar.
  const thaiYears = cells.filter((v) => thaiDate(v) !== null).length >= Math.max(3, present(cells).length * 0.1);
  const buddhist = (p: DateParts, put: (after: Value, rule: string, reason: string, needsReview?: boolean, many?: (n: number, e: string) => string) => Value): Value => {
    const after = isoDate({ ...p, y: p.y - 543 });
    return put(dateExists({ ...p, y: p.y - 543 }) ? after : null, "buddhist_year", `The year ${p.y} is in the Buddhist calendar, so the date was read as ${after}. Please check it.`, true, (n, e) => `${n} dates have years in the Buddhist calendar; 543 was taken off the year (${e}). Please check them.`);
  };

  let numeric = false;
  let withTime = 0;
  const values = cells.map((v, i): Value => {
    if (v === null) return null;
    const put = (after: Value, rule: string, reason: string, needsReview = false, many?: (n: number, e: string) => string): Value =>
      rec.change({ rule, at: i, columnId: id, before: v, after, reason, needsReview, many }) ? after : typeof v === "string" && ISO_DATE.test(v) ? v : null;
    const thai = thaiYears ? thaiDate(v) : null;
    if (thai) return buddhist(thai, put);
    if (typeof v === "number") {
      if (v > 7000 && v < 60_000) return put(fromExcelSerial(v), "date_from_number", `${v} is how Excel stores the date ${fromExcelSerial(v)}, so it was turned back into a date.`, false, (n, e) => `${n} dates were stored as Excel day numbers and were turned back into dates (${e}).`);
      if (/^(19|20)\d{6}$/.test(String(v))) {
        const s = String(v);
        const p = { y: Number(s.slice(0, 4)), m: Number(s.slice(4, 6)), d: Number(s.slice(6)), numeric: false };
        if (dateExists(p)) return put(isoDate(p), "date_from_text", `${v} was read as the date ${isoDate(p)}.`, false, (n, e) => `${n} dates written without separators were read (${e}).`);
      }
      return put(null, "not_a_date", `${v} is not a date, so the cell was left blank. Please check it.`, true);
    }
    if (ISO_DATE.test(v)) {
      const p = parseDate(v, order);
      if (!p || !dateExists(p)) return put(null, "impossible_date", `"${v}" is not a real date, so the cell was left blank. Please check it.`, true);
      if (swapped) {
        const flipped = isoDate({ ...p, m: p.d, d: p.m });
        return put(flipped, "day_month_swapped", `Excel seems to have read day and month the wrong way round, so ${v} was changed to ${flipped}. Please check it.`, true, (n, e) => `Excel seems to have read day and month the wrong way round in ${n} cells; they were swapped back (${e}). Please check them.`);
      }
      if (p.time) withTime++;
      return isoDate(p);
    }
    let p = parseDate(v, order);
    if (!p) return put(null, "not_a_date", `"${v}" could not be read as a date, so the cell was left blank. Please check it.`, true, (n) => `"${v}" could not be read as a date, so ${n} cells were left blank. Please check them.`);
    if (!dateExists(p)) {
      const other = parseDate(v, order === "dmy" ? "mdy" : "dmy");
      if (p.numeric && other && dateExists(other)) {
        return put(isoDate(other), "month_day_order", `"${v}" only works as a date with the ${order === "dmy" ? "month" : "day"} first, so it was read as ${isoDate(other)}. Please check it.`, true);
      }
      return put(null, "impossible_date", `"${v}" is not a real date, so the cell was left blank. Please check it.`, true);
    }
    p = { ...p };
    if (p.time) withTime++;
    if (p.numeric) numeric = true;
    return put(isoDate(p), "date_from_text", `"${v}" was read as the date ${isoDate(p)}.`, false, (n, e) => `${n} dates typed as text were turned into real dates (${e}).`);
  });
  if (numeric) ctx.pending.dates.push(input.label);
  // The clock time matters only if the column really records it.
  const keepTime = withTime >= present(values).length * 0.2;
  return base({ ...input, unit: undefined }, "date", keepTime ? values : values.map((v) => (typeof v === "string" ? v.slice(0, 10) : v)));
}

// ── 120/80 ─────────────────────────────────────────────────────────────────

function isPairColumn(input: ColumnInput, cells: Value[]): boolean {
  const values = present(cells);
  const pairs = values.map((v) => (typeof v === "string" ? parsePair(v) : null)).filter((p): p is [number, number] => p !== null);
  if (pairs.length < values.length * (isPressureHeading(input.label) ? 0.4 : 0.6)) return false;
  const like = pairs.filter(([a, b]) => a >= 50 && a <= 300 && b >= 20 && b <= 200 && a > b).length;
  return like >= pairs.length * (isPressureHeading(input.label) ? 0.5 : 0.95);
}

function pressureColumns(input: ColumnInput, cells: Value[], ctx: Context): TypedColumn[] {
  const { rec } = ctx;
  if (!rec.change({ rule: "split_pressure", at: null, columnId: input.id, before: null, after: null, reason: `"${input.label}" held two numbers in one cell (such as 120/80), so it was split into systolic and diastolic columns.` })) {
    return [textColumn(input, cells, "text")];
  }
  const parts = cells.map((v, i): [number | null, number | null] => {
    if (v === null) return [null, null];
    const p = parsePair(String(v));
    if (p) return p;
    rec.change({ rule: "not_a_pressure", at: i, columnId: input.id, before: v, after: null, reason: `"${v}" is not a pair such as 120/80, so both blood pressure cells were left blank. Please check it.`, needsReview: true });
    return [null, null];
  });
  const make = (k: 0 | 1, word: string): TypedColumn => {
    const values = parts.map((p) => p[k]);
    const id = `${input.id}_${word}`;
    const label = `${input.label} ${word}`;
    checkPlausible(id, label, "mmHg", values, ctx);
    return base({ ...input, id, label, unit: "mmHg" }, "continuous", values, { decimals: 0 });
  };
  return [make(0, "systolic"), make(1, "diastolic")];
}

// ── Ticks ──────────────────────────────────────────────────────────────────

/** Only ticks or "yes" are typed and the other cells are empty. */
function tickColumn(cells: Value[]): boolean {
  const values = present(cells);
  if (values.length === 0 || values.length === cells.length) return false;
  return new Set(values.map((v) => String(v).toLowerCase())).size <= 2 && values.every((v) => (typeof v === "string" ? /^(x|yes|y|✓|√|✔|\+|present|\+ve|positive)$/i.test(v) : false));
}

function tickedColumn(input: ColumnInput, cells: Value[], ctx: Context): TypedColumn {
  const { rec, pending } = ctx;
  pending.blankNo.push(input.label);
  const no = rec.answer(QUESTION.blankNo) !== ANSWER.blankMissing;
  const [low, high] = yesNoPair(present(cells).map(String));
  const blanks = cells.filter((v) => v === null).length;
  const fill = no && rec.change({ rule: "blank_means_no", at: null, columnId: input.id, before: null, after: low, reason: `Only "${present(cells)[0]}" is ever typed here, so the ${blanks} blank cells were taken to mean "${low}". Please confirm.`, needsReview: true });
  const values = cells.map((v) => (v === null ? (fill ? low : null) : high));
  return base({ ...input, unit: undefined }, "binary", values, { levels: [low, high].map((v) => ({ value: v, label: v })) });
}

/** Only the number 1 is typed, for the patients who had it, and the other cells are empty. */
function onlyOnes(input: ColumnInput, cells: Value[]): boolean {
  const values = present(cells);
  // "NA" or "-" says the answer is missing, and so does a gap in a column of nearly all 1.
  if (cells.some((v, i) => v === null && cellText(input.cells[i]) !== "") || values.length > cells.length * 0.8) return false;
  if (cells.length < 10 || values.length === cells.length || values.some((v) => v !== 1 && v !== "1")) return false;
  if (input.key || input.unit || input.info?.values?.length) return false;
  return ![isMeasureHeading, isNominalHeading, isGroupHeading, isSexHeading, isAgeHeading].some((is) => is(input.label));
}

function onesColumn(input: ColumnInput, cells: Value[], ctx: Context): TypedColumn {
  const { rec, pending } = ctx;
  if (!input.named) pending.blankNo.push(input.label);
  const blanks = cells.filter((v) => v === null).length;
  const fill =
    rec.answer(QUESTION.blankNo) !== ANSWER.blankMissing &&
    rec.change({ rule: "blank_means_no", at: null, columnId: input.id, before: null, after: 0, reason: `Only 1 is ever typed here, so 1 was taken to mean "Yes" and the ${blanks} blank cells to mean "No" (0). Please confirm.`, needsReview: true });
  return base({ ...input, unit: undefined }, "binary", cells.map((v) => (v === null ? (fill ? 0 : null) : 1)), { levels: [{ value: 0, label: "No" }, { value: 1, label: "Yes" }] });
}

// ── Sex and yes/no ─────────────────────────────────────────────────────────

function sexColumn(input: ColumnInput, cells: Value[], ctx: Context): TypedColumn | null {
  const { rec } = ctx;
  const values = present(cells);
  const headed = isSexHeading(input.label);
  const words = values.map((v) => (typeof v === "string" ? sexWord(v) : null));
  const known = words.filter((w) => w === "Male" || w === "Female").length;
  const distinct = new Set(values.map((v) => String(v).toLowerCase()));
  const codes = new Set(values.map((v) => (typeof v === "number" ? v : Number(v))).filter((x) => !Number.isNaN(x)));

  if (known >= values.length * (headed ? 0.5 : 0.95) && known > 0) {
    if (!headed && !["male", "female"].some((w) => distinct.has(w)) && !(distinct.has("m") && distinct.has("f"))) return null;
    const out = cells.map((v, i): Value => {
      if (v === null) return null;
      const w = sexWord(String(v));
      const coded = v === 1 || v === "1" ? "Male" : v === 2 || v === "2" ? "Female" : null;
      if (w === null && coded) {
        return rec.change({ rule: "sex_code", at: i, columnId: input.id, before: v, after: coded, reason: `"${v}" sits among words such as Male and Female; it was read as ${coded}. Please check it.`, needsReview: true, many: (n) => `"${v}" sits among words such as Male and Female; it was read as ${coded} in ${n} cells. Please check them.` }) ? coded : null;
      }
      if (w === null) {
        rec.change({ rule: "unknown_category", at: i, columnId: input.id, before: v, after: null, reason: `"${v}" is not a sex we recognise, so the cell was left blank. Please check it.`, needsReview: true });
        return null;
      }
      return same(rec, input.id, i, String(v), w);
    });
    const other = out.includes("Other");
    const levels = ["Male", "Female", ...(other ? ["Other"] : [])].map((v) => ({ value: v, label: v }));
    return base({ ...input, unit: undefined }, other ? "nominal" : "binary", out, { levels });
  }

  if (!headed || input.key || (input.info?.values?.length ?? 0) > 1) return null;
  if (codes.size === 0 || codes.size > 2 || values.some((v) => Number.isNaN(Number(v)))) return null;
  const pair = [...codes].sort((a, b) => a - b);
  const low = pair[0] === 0 || (pair.length === 1 && pair[0] === 0) ? 0 : 1;
  if (pair.some((c) => c !== low && c !== low + 1)) return null;
  const numbers = cells.map((v) => (v === null ? null : Number(v)));
  const told = new RegExp(`\\b(${low}|${low + 1})\\s*[=:-]?\\s*(female|male)`, "i").exec(input.label);
  if (told) {
    const firstIsMale = (Number(told[1]) === low) === (told[2].toLowerCase() === "male");
    return base({ ...input, unit: undefined }, "binary", numbers, { levels: (firstIsMale ? ["Male", "Female"] : ["Female", "Male"]).map((label, k) => ({ value: low + k, label })) });
  }
  // "Female gender" with 0 and 1 answers yes or no to its own heading.
  const heading = headingWords(input.label).split(" ").map((w) => (w.length > 1 ? sexWord(w) : null)).filter((w) => w === "Male" || w === "Female");
  if (low === 0 && new Set(heading).size === 1 && !input.named) {
    const [one, zero] = heading[0] === "Male" ? ["Male", "Female"] : ["Female", "Male"];
    if (rec.change({ rule: "sex_in_heading", at: null, columnId: input.id, before: null, after: `1 = ${one}`, needsReview: true, reason: `The heading "${input.label}" names one sex, so 1 was taken to mean ${one} and 0 to mean ${zero}. Please confirm.` })) {
      return base({ ...input, unit: undefined }, "binary", numbers, { levels: [{ value: 0, label: zero }, { value: 1, label: one }] });
    }
  }
  const options = [`${low} = Male, ${low + 1} = Female`, `${low} = Female, ${low + 1} = Male`];
  // 1 = male, 2 = female is common, but a wrong guess would turn every result round.
  const reply = input.named ? undefined : rec.ask({
    id: `${QUESTION.sex}:${input.id}`,
    columnId: input.id,
    question: `"${input.label}" uses the codes ${low} and ${low + 1} with no key. Which is which?`,
    options,
    assumed: `Nothing was assumed. The tables will say "code ${low}" and "code ${low + 1}" until you answer.`,
  });
  const labels = reply === options[1] ? ["Female", "Male"] : reply === options[0] ? ["Male", "Female"] : [`code ${low}`, `code ${low + 1}`];
  return base({ ...input, unit: undefined }, "binary", numbers, { levels: labels.map((label, k) => ({ value: low + k, label })) });
}

/** Records a spelling change and returns the standard word. */
function same(rec: Recorder, id: string, at: number, before: string, after: string): string {
  if (before === after) return after;
  return rec.change({ rule: "same_category", at, columnId: id, before, after, reason: `"${before}" and "${after}" mean the same, so it was written as "${after}".`, many: (n) => `"${before}" and "${after}" mean the same, so ${n} cells were written as "${after}".` }) ? after : before;
}

function yesNoColumn(input: ColumnInput, cells: Value[], ctx: Context): TypedColumn | null {
  const { rec } = ctx;
  if (input.key && input.key.size > 2) return null;
  const values = present(cells);
  const words = values.filter((v): v is string => typeof v === "string" && !/^\d+(\.\d+)?$/.test(v));
  if (words.length === 0 || !values.every((v) => yesNo(String(v)) !== 0 || v === 0 || v === 1 || v === "0" || v === "1")) return null;
  // "Nil" and "None" alone say nothing about yes or no.
  if (words.every((w) => isNil(w)) || new Set(words.map((w) => w.toLowerCase())).size === 1 && /^(t|f|n|p)$/i.test(words[0])) return null;
  // Y and F are amino acids, T and N are bases: letters from both pairs are not yes and no.
  const letters = new Set(words.map((w) => w.trim().toLowerCase()));
  if (["y", "n"].some((l) => letters.has(l)) && ["t", "f"].some((l) => letters.has(l))) return null;
  if (values.length - words.length > words.length) return null;
  const pair = yesNoPair(words);
  const undoneTo = new Set<string>();
  const out = cells.map((v, i): Value => {
    if (v === null) return null;
    const t = String(v);
    const yes = yesNo(t) === 1 || t === "1";
    const after = pair[yes ? 1 : 0];
    if (/^[01]$/.test(t)) {
      const ok = rec.change({ rule: "yes_no_code", at: i, columnId: input.id, before: v, after, reason: `"${t}" sits among words such as ${pair[1]} and ${pair[0]}; it was read as "${after}". Please check it.`, needsReview: true, many: (n) => `"${t}" sits among words such as ${pair[1]} and ${pair[0]}; it was read as "${after}" in ${n} cells. Please check them.` });
      return ok ? after : null;
    }
    const w = same(rec, input.id, i, t, after);
    if (w !== after) undoneTo.add(w);
    return w;
  });
  const levels = [...pair, ...undoneTo].map((v) => ({ value: v, label: v }));
  return base({ ...input, unit: undefined }, levels.length > 2 ? "nominal" : "binary", out, { levels });
}

// ── Numbers ────────────────────────────────────────────────────────────────

/** "1,2,4" is a list of answers, not a number. */
function isCodeList(values: (string | number)[]): boolean {
  const lists = values.filter((v) => typeof v === "string" && /^\d{1,2}(\s*[,&;+/]\s*\d{1,2})+$/.test(v)) as string[];
  if (lists.length === 0) return false;
  // Two or three odd cells do not make a list of a column of many different amounts.
  if (lists.length <= values.length * 0.01 && new Set(values).size > 20) return false;
  if (lists.some((v) => v.split(/[,&;+/]/).length > 2 && !/^\d{1,3}(,\d{2,3})*,\d{3}$/.test(v))) return true;
  if (lists.some((v) => /[&;+]/.test(v))) return true;
  const rising = lists.filter((v) => { const [a, b] = v.split(/[,/]/).map(Number); return a < b && b <= 15; }).length;
  const others = values.filter((v) => !lists.includes(v as string)).map(Number);
  return rising === lists.length && others.every((x) => isInt(x) && x <= 15);
}

function reads(v: string | number, comma: boolean): boolean {
  if (typeof v === "number") return true;
  return parseNumber(v, comma) !== null || isRange(v) || isNil(v) || (ISO_DATE.test(v) && Number(v.slice(0, 4)) <= 1905);
}

function isNumeric(input: ColumnInput, cells: Value[]): boolean {
  const values = present(cells);
  if (isCodeList(values)) return false;
  const texts = values.filter((v): v is string => typeof v === "string");
  if (texts.length === 0) return true;
  const comma = usesDecimalComma(texts);
  // 1+, 2+, 3+ and trace are grades.
  if (texts.filter((t) => /^\+?\d\+?$/.test(t) && t.includes("+")).length > values.length * 0.2) return false;
  // Bands such as "20-29" are categories.
  const ranges = values.filter((v) => typeof v === "string" && isRange(v)).length;
  if (ranges > values.length * 0.3) return false;
  const ok = values.filter((v) => reads(v, comma)).length;
  const firm = values.filter((v) => typeof v === "number" || parseNumber(v, comma) !== null).length;
  if (firm === 0) return false;
  // "<5", ">5" as the only values are bands too.
  const limits = texts.filter((t) => /^[<>≤≥]/.test(t));
  if (limits.length === values.length && new Set(limits).size <= 4) return false;
  // "<0.5 L", "0.5-0.99 L", ">=1.0 L".
  if (ranges > 0 && limits.length + ranges >= values.length * 0.95 && new Set(values).size <= 8) return false;
  // 0 for "none" beside "2/day for 3 years", "occasionally", "10 years"…
  const unread = values.filter((v): v is string => typeof v === "string" && !reads(v, comma) && !isNil(v) && trailingWord(v) === null);
  if (new Set(unread).size >= 3 && values.some((v) => String(v) === "0") && unread.length > values.filter((v) => String(v) !== "0").length * 0.5) return false;
  // "1" typed for Yes among Yes, No and Unsure.
  const plainWords = texts.filter((t) => !/\d/.test(t));
  if (new Set(values.filter((v) => typeof v === "number")).size === 1 && plainWords.length >= 3 && plainWords.some((t) => yesNo(t) !== 0 && !isNil(t))) return false;
  // Words such as "ten" and "two" pass only with digits around.
  if (ok >= values.length * 0.8) return true;
  const trailing = values.filter((v) => typeof v === "number" || trailingWord(v) !== null).length;
  const word = count(texts.map((t) => trailingWord(t)?.word ?? ""));
  if (trailing >= values.length * 0.8 && Math.max(0, ...[...word].filter(([w]) => w).map(([, n]) => n)) >= texts.length * 0.5) return true;
  const rest = new Set(values.filter((v) => !reads(v, comma)).map((v) => String(v).toLowerCase()));
  const numbers = new Set(values.filter((v) => reads(v, comma)));
  return ok >= values.length * 0.5 && rest.size <= 3 && numbers.size >= 10 && numbers.size > rest.size * 4;
}

const LENGTH_HEADING = /\b(height|ht|length|stature|tall|size|diameter|depth|distance|width|circumference|girth)\b/;

/** Whether the heading speaks of what the unit measures: "Duration" and hours, "Weight" and kg. */
function unitFits(label: string, unit: string): boolean {
  const h = headingWords(label);
  if (isTimeUnit(unit) || unit === "seconds" || unit === "ms") return /\b(age|duration|time|stay|los|since|period|follow ?up|interval|delay|days?|weeks?|months?|years?|hours?|hrs?|minutes?|survival|gestation\w*|onset|when|how long)\b/.test(h);
  if (unit in LENGTH) return LENGTH_HEADING.test(h);
  if (unit in MASS) return /\b(weight|wt|mass|dose|dosage|loss|protein|intake)\b/.test(h);
  return !/^.$/.test(unit);
}

const LENGTH: Record<string, number> = { mm: 0.1, cm: 1, m: 100, inches: 2.54, feet: 30.48 };
const MASS: Record<string, number> = { mg: 0.001, g: 1, kg: 1000 };

function convert(value: number, from: string, to: string): number | null {
  for (const t of [LENGTH, MASS]) if (from in t && to in t) return Number(((value * t[from]) / t[to]).toPrecision(4));
  return isTimeUnit(from) && isTimeUnit(to) ? convertTime(value, from, to) : null;
}

function numberColumn(input: ColumnInput, cells: Value[], ctx: Context, forced: boolean): TypedColumn {
  const { rec } = ctx;
  const { id } = input;
  const texts = present(cells).filter((v): v is string => typeof v === "string");
  const comma = usesDecimalComma(texts);
  const trailing = count(texts.map((t) => trailingWord(t)?.word ?? ""));
  const parsed = cells.map((v): ParsedNumber | null => (typeof v === "string" ? (parseNumber(v, comma) ?? tail(v)) : null));
  function tail(v: string): ParsedNumber | null {
    const t = trailingWord(v);
    return t && (trailing.get(t.word) ?? 0) >= Math.max(2, texts.length * 0.3) ? { value: t.value, unit: t.word, note: "unit" } : null;
  }

  // The unit everything should be in.
  parsed.forEach((p, i) => {
    if (p?.note !== "stray_mark") return;
    // 5' and 62" are heights only where the heading or the other cells speak of a length.
    const same = parsed.filter((q) => q?.mark === p.mark).length;
    const tall = LENGTH_HEADING.test(headingWords(input.label)) || input.unit === "feet" || input.unit === "inches" || parsed.some((q) => q?.note === "feet_inches") || (same >= 3 && same >= present(cells).length * 0.3);
    if (tall && p.mark === "'") parsed[i] = { value: p.value * 12, unit: "inches", note: "feet_inches" };
    else if (tall && /^("|'')$/.test(p.mark ?? "")) parsed[i] = { value: p.value, unit: "inches", note: "unit" };
    else if (same >= 3 && same >= present(cells).length * 0.3) parsed[i] = { value: p.value, note: "text" };
  });
  const allUnits = count(parsed.flatMap((p) => (p?.unit && p.note !== "feet_inches" ? [p.unit] : [])));
  // One cell with a letter after the digit does not make the column a length or a time.
  const backed = (u: string, n: number) => u === input.unit || (n >= 3 && n >= present(cells).length * 0.1) || n >= present(cells).length * 0.5 || (n >= 2 && texts.length <= n * 2) || unitFits(input.label, u);
  const typedUnits = new Map([...allUnits].filter(([u, n]) => backed(u, n)));
  const common = [...typedUnits].sort((a, b) => b[1] - a[1])[0];
  const plainNumbers = cells.filter((v): v is number => typeof v === "number");
  const heights = parsed.filter((p) => p?.note === "feet_inches").length;
  let unit = input.unit;
  if (!unit && isAgeHeading(input.label) && common && isTimeUnit(common[0])) unit = plainNumbers.length > 0 || typedUnits.has("years") ? "years" : common[0];
  if (!unit && heights > 0) unit = plainNumbers.length > 0 && quantile([...plainNumbers].sort((a, b) => a - b), 0.5) < 3 ? "m" : "cm";
  if (!unit && common) unit = common[0];
  const fresh = unit !== input.unit && unit !== undefined;

  const values = cells.map((v, i): Value => {
    if (v === null || typeof v === "number") return v;
    const review = (rule: string, reason: string, after: number | null = null, many?: (n: number, e: string) => string) => (rec.change({ rule, at: i, columnId: id, before: v, after, reason, needsReview: true, many }) ? after : null);
    if (ISO_DATE.test(v)) {
      if (Number(v.slice(0, 4)) <= 1905) {
        const n = excelSerial(v);
        return review("number_shown_as_date", `Excel was showing the number ${n} as a date (${v}); it was turned back into ${n}.`, n);
      }
      return review("number_became_date", `Excel seems to have turned what was typed here into the date ${v}. The original cannot be recovered, so the cell was left blank.`);
    }
    if (isNil(v)) return review("nil_in_numbers", `"${v}" was typed in a column of numbers, so the cell was left blank. If it means zero, type 0.`, null, (n) => `"${v}" was typed in a column of numbers, so ${n} cells were left blank. If it means zero, type 0.`);
    const p = parsed[i];
    if (!p) {
      if (isRange(v)) return review("range_not_number", `"${v}" is a range, not one number, so the cell was left blank. Please type a single value.`);
      return review("not_a_number", `"${v}" could not be read as a number, so the cell was left blank. Please check it.`, null, (n) => `"${v}" could not be read as a number, so ${n} cells were left blank. Please check them.`);
    }
    let x = p.value;
    if (p.note === "stray_mark") return review("stray_mark", `"${v}" has a stray mark after the number, so it was read as ${x}. Please check it.`, x, (n) => `"${v}" has a stray mark after the number, so it was read as ${x} in ${n} cells. Please check them.`);
    if (p.unit && !unit && !typedUnits.has(p.unit)) return review("stray_unit", `"${v}" names a unit that neither the heading nor the other cells mention. The number was kept as ${x}; please check it.`, x, (n) => `"${v}" names a unit that neither the heading nor the other cells mention. The number was kept in ${n} cells; please check them.`);
    let changedUnit = false;
    if (p.unit && unit && p.unit !== unit) {
      const y = convert(x, p.unit, unit);
      if (y === null) return review("different_unit", `"${v}" is in ${p.unit} while the column is in ${unit}. The number was kept as ${x}; please check it.`, x, (n) => `"${v}" is in ${p.unit} while the column is in ${unit}. The number was kept in ${n} cells; please check them.`);
      x = y;
      changedUnit = true;
    }
    const go = (rule: string, reason: string, many?: (n: number, e: string) => string) => (rec.change({ rule, at: i, columnId: id, before: v, after: x, reason, many }) ? x : null);
    switch (p.note) {
      case "below_limit":
        return review("below_limit", `"${v}" is below what the test can measure. It was stored as ${x}, the limit itself; ask your guide if another value should be used.`, x, (n, e) => `${n} values are below what the test can measure. They were stored as the limit itself (${e}); ask your guide if another value should be used.`);
      case "above_limit":
        return review("above_limit", `"${v}" only says the value is above a limit. It was stored as ${x}, the limit itself; ask your guide if another value should be used.`, x, (n, e) => `${n} values only say they are above a limit. They were stored as the limit itself (${e}).`);
      case "doubtful":
        return review("doubtful_value", `"${v}" was typed with a question mark. It was stored as ${x}; please confirm it.`, x);
      case "typing_slip":
        return review("typing_slip", `"${v}" looks like a typing slip for ${x}. Please confirm it.`, x);
      case "approximate":
        return go("approximate_value", `"${v}" was stored as ${x}.`);
      case "word":
        return go("number_in_words", `"${v}" was written as the number ${x}.`);
      case "thousands":
        return go("comma_removed", `The comma in "${v}" only separates thousands, so it was stored as ${x}.`, (n, e) => `Commas that only separate thousands were removed from ${n} numbers (${e}).`);
      case "decimal_comma":
        return go("decimal_comma", `The comma in "${v}" is a decimal point, so it was stored as ${x}.`, (n, e) => `Commas used as decimal points were changed to points in ${n} numbers (${e}).`);
      case "text":
        return go("number_from_text", `"${v}" was stored as text; it is now the number ${x}.`, (n) => `${n} numbers were stored as text; they are now real numbers.`);
      default:
        if (changedUnit || p.note === "compound_time" || p.note === "feet_inches") return go("unit_converted", `"${v}" was changed to ${x} ${unit ?? ""} so that every value is in the same unit.`.replace("  ", " "), (n, e) => `${n} values were changed to ${unit} so that every value is in the same unit (${e}).`);
        return go("unit_removed", `The unit in "${v}" was moved to the heading, leaving ${x}.`, (n, e) => `The unit was moved to the heading, leaving only the number, in ${n} cells (${e}).`);
    }
  });
  if (fresh && plainNumbers.length > 0 && typedUnits.size > 1) {
    rec.change({ rule: "unit_assumed", at: null, columnId: id, before: null, after: unit ?? null, reason: `Some values in "${input.label}" have a unit and some do not. Those without one were taken to be in ${unit}.`, needsReview: true });
  }
  const out: ColumnInput = { ...input, unit };
  if (!forced) {
    const coded = codedColumn(out, values, ctx);
    if (coded) return coded;
  }
  dropSentinels(out, values, ctx, false);
  checkPlausible(id, input.label, unit, values, ctx);
  return base(out, "continuous", values, { decimals: decimalsOf(values) });
}

/** Decimals people typed; long tails left by formulas count as two. */
function decimalsOf(values: Value[]): number {
  const places = values.filter((v): v is number => typeof v === "number").map((x) => {
    const s = String(Math.abs(x));
    return s.includes("e-") ? 6 : (s.split(".")[1]?.length ?? 0);
  });
  if (places.length === 0) return 0;
  const p = quantile(places.sort((a, b) => a - b), 0.9);
  if (p > 4 && quantile(places, 0.5) > 4) return 2;
  const size = quantile(values.filter((v): v is number => typeof v === "number").map(Math.abs).sort((a, b) => a - b), 0.5);
  return Math.min(size >= 10 ? 2 : size >= 1 ? 3 : 4, Math.round(p));
}

/** 999, -99 and the like, when they stand far from every other value. */
function dropSentinels(input: ColumnInput, values: Value[], ctx: Context, coded: boolean): void {
  const numbers = values.filter((v): v is number => typeof v === "number");
  const suspects = [...new Set(numbers)].filter((x) => /^(-[19]|-?(99|88|77)|-?(999|888|777)|-?(9999|8888|7777)|-?99999|999999|99\.9|999\.9|9\.99|99\.99|999\.99)$/.test(String(x)) || (coded && (x === 9 || x === 8)));
  if (suspects.length === 0) return;
  const rest = numbers.filter((x) => !suspects.includes(x));
  if (rest.length < 5) return;
  const max = Math.max(...rest);
  const min = Math.min(...rest);
  for (const s of suspects) {
    const far = s < 0 ? min >= 0 : coded ? (s > 9 || !/\b(daily|weekly|monthly|times?|count|number|no|per|years?|months?|weeks?|days?|hours?|score|total)\b|daily|weekly/i.test(input.label)) && s >= 8 && max <= 6 && max < s - 1 : s >= 999 || !isInt(s) ? max < s * 0.6 || min > s * 5 : max <= 20 && s >= 77;
    if (!far) continue;
    const n = numbers.filter((x) => x === s).length;
    if (n > numbers.length * 0.6 && !coded) continue;
    values.forEach((v, i) => {
      if (v !== s) return;
      const ok = ctx.rec.change({ rule: "missing_number", at: i, columnId: input.id, before: s, after: null, reason: `${s} is far from every other value here and is often typed for "missing", so the cell was left blank. Please confirm.`, needsReview: true, many: (k) => `${s} is far from every other value here and is often typed for "missing", so ${k} cells were left blank. Please confirm.` });
      if (ok) values[i] = null;
    });
  }
}

export function checkPlausible(id: string, label: string, unit: string | undefined, values: Value[], ctx: Context): void {
  const numbers = values.filter((v): v is number => typeof v === "number").sort((a, b) => a - b);
  if (numbers.length === 0) return;
  const range = plausibleRange(label, unit, quantile(numbers, 0.5));
  const negative = !range && cannotBeNegative(label);
  const cannotBe = impossibleIn(label, unit, values);
  values.forEach((v, i) => {
    // What cannot be at all is put to the person by flagImpossible, once the corrections are in.
    if (typeof v !== "number" || cannotBe?.(v)) return;
    // Nobody else is a child, so an age of 0 is an empty cell in disguise.
    const zeroAge = v === 0 && range?.name === "age in years" && (numbers.find((x) => x > 0) ?? 0) >= 10;
    if (zeroAge) {
      ctx.rec.change({ rule: "implausible_value", at: i, columnId: id, before: v, after: v, needsReview: true, reason: `The age is 0, but nobody else here is under ${numbers.find((x) => x > 0)}. It was left as typed; please check the case sheet.`, many: (n) => `The age is 0 in ${n} cells, but nobody else here is under ${numbers.find((x) => x > 0)}. They were left as typed; please check them.` });
      return;
    }
    const outside = range ? v < range.low || v > range.high : negative && v < 0;
    if (!outside) return;
    ctx.rec.change({
      rule: "implausible_value", at: i, columnId: id, before: v, after: v, needsReview: true,
      reason: range ? `${v} is far outside what is seen as ${range.name} (${range.low} to ${range.high}). It was left as typed; please check the case sheet.` : `${v} is below zero, which is not possible for "${label}". It was left as typed; please check the case sheet.`,
      many: (n) => (range ? `${v} is far outside what is seen as ${range.name} (${range.low} to ${range.high}). ${n} cells were left as typed; please check them.` : `${n} cells are below zero. They were left as typed; please check them.`),
    });
  });
}

// ── Codes ──────────────────────────────────────────────────────────────────

/** The meaning of each code, from a key in the sheet or from SPSS/Stata. */
function keyLevels(input: ColumnInput, values: Value[]): Map<string, string> | null {
  const seen = new Set(present(values).map(String));
  if (seen.size === 0) return null;
  const sources: Map<string, string>[] = [];
  if (input.info?.values) sources.push(new Map(input.info.values.map((v) => [plain(String(v.value)), plain(v.label)])));
  if (input.key) sources.push(input.key);
  for (const key of sources) {
    const lower = new Map([...key].map(([k, v]) => [k.toLowerCase(), v]));
    const known = [...seen].filter((s) => key.has(s) || lower.has(s.toLowerCase()));
    // A key for a few values of a long scale names its ends; it is not a list of categories.
    if (known.length === 0 || seen.size - known.length > Math.max(1, known.length * 0.25)) continue;
    const labels = count([...key.values()].map((v) => v.toLowerCase()));
    return new Map([...key].map(([k, v]) => [k, !v ? k : (labels.get(v.toLowerCase()) ?? 0) > 1 && !isMissingText(v) ? `${v} (${k})` : v]));
  }
  return null;
}

const OPPOSITE: Record<string, string> = { male: "Female", female: "Male", yes: "No", no: "Yes", positive: "Negative", negative: "Positive", present: "Absent", absent: "Present" };

/** SPSS shows only the first code of a key ("{1.00, Male}..."). For two codes the other one is plain. */
function completeKey(input: ColumnInput, key: Map<string, string>, values: Value[], ctx: Context): Map<string, string> {
  const codes = [...new Set(present(values).map(String))].filter((v) => !key.has(v));
  const [known] = [...key];
  const other = key.size === 1 ? OPPOSITE[known[1].toLowerCase()] : undefined;
  if (!other || codes.length !== 1 || !/^\d$/.test(codes[0]) || /^[89]$/.test(codes[0])) return key;
  const code = Number(codes[0]);
  if (!ctx.rec.change({ rule: "other_code_assumed", at: null, columnId: input.id, before: code, after: other, needsReview: true, reason: `The key for "${input.label}" only says ${known[0]} = ${known[1]}, so ${code} was taken to mean ${other}.` })) return key;
  return new Map([...key, [codes[0], other]]);
}

/** Whole numbers that stand for categories. Null when they are amounts. */
function codedColumn(input: ColumnInput, values: Value[], ctx: Context): TypedColumn | null {
  const { rec, pending } = ctx;
  const key = keyLevels(input, values);
  if (key) return categoryColumn(input, values, ctx, undefined, completeKey(input, key, values, ctx));

  const test = [...values];
  const numbers = test.filter((v): v is number => typeof v === "number");
  if (numbers.length === 0 || !numbers.every(isInt)) return null;
  const distinct = [...new Set(numbers)].sort((a, b) => a - b);
  // Grades of a side effect that few patients had: 1, 2 and 3 in seven cells of a long column.
  const sparse = values.length >= 20 && numbers.length <= values.length * 0.25 && distinct[0] >= 1 && distinct[distinct.length - 1] <= 4 && !/year|month|week|day|hour|ago/i.test(input.label);
  if (numbers.length < 3 && !(sparse && distinct.length > 1)) return null;
  const usual = distinct.filter((x) => x >= 0 && x <= (isNominalHeading(input.label) ? 25 : 12));
  if (usual.length === 0) return null;
  const top = usual[usual.length - 1];
  const strays = distinct.length - usual.length;
  if (strays > 1 || (strays === 1 && !/^-?(9+|8+|7+|1)$/.test(String(distinct.find((x) => !usual.includes(x)))))) return null;
  // SPSS shows only the first answer of a key, but that is enough to know these are codes.
  const named = [...(input.key?.values() ?? [])].some((l) => !isMissingText(l) && !/missing|unknown|not applicable/i.test(l));
  // An Hb of 0, 1 or 2 is a grade, and "Number" alone does not say of what.
  const unlikely = numbers.length >= 20 && distinct.length <= 4 && top <= 4 && distinct[0] >= 0 && numbers.length >= distinct.length * 5 && isUnclearAmount(input.label);
  const words = headingWords(input.label);
  // "Month of outcome" runs to 24: the months are counted, not named.
  if (!named && usual.length > 12 && isMeasureHeading(input.label)) return null;
  if (!named && (input.scored || /^(total )?(number|no|nos|count) of |^how many /.test(words)) && !/\b(code|coded|category|cat|recode)\b/.test(words) && distinct.length > 2) return null;
  // "HR HRE 2-4 month" with nothing but 1 and 2 in a hundred rows holds codes, not months.
  const twoCodes = numbers.length >= 50 && distinct.length === 2 && distinct[0] === 1 && top === 2 && !/\b(number|no|nos|num|count|times|parity|gravida|children|child|births?|abortions?|family|household|size|episodes?|score|visits?|dose|doses)\b/.test(words);
  const measure = isMeasureHeading(input.label) && !named && !unlikely && !twoCodes;
  const nominal = isNominalHeading(input.label);
  const series = input.series && !nominal;
  const ordinal = isOrdinalHeading(input.label);
  // Ages of only 1 and 2 across many patients are age groups.
  // So are ages at menarche or first birth that never pass 9.
  const ageCodes = numbers.length >= 30 && ((isAgeHeading(input.label) && distinct.length === 2 && distinct[0] === 1 && distinct[1] === 2) || (/^menarche$|\bage\b.*\b(menarche|menopause|marriage|birth|delivery)\b/i.test(input.label) && distinct.length > 2 && top <= 9));
  const two = usual.filter((x) => x !== 9 && x !== 8).length <= 2 && top <= 9;
  if (input.unit) return null;
  if (two) {
    // "Number of children" that happens to be 1 or 2 is still a count.
    if (measure && !ageCodes && !nominal && !ordinal && !(distinct[0] === 0 && distinct[1] === 1 && distinct.length === 2)) return null;
    if (usual.some((x) => x > 6) && usual.length === 1) return null;
  } else {
    if (measure && !nominal && !ordinal && !ageCodes) return null;
    if (usual.length > 9 && !nominal) return null;
    if (usual.length > 6 && !nominal && !ordinal && !series && !ageCodes) return null;
    if (numbers.length < distinct.length * (sparse ? 2 : 3)) return null;
    if (isAgeHeading(input.label) && (top > 8 || numbers.length < 20)) return null;
    // Codes start at 0 or 1 and leave few gaps.
    if (distinct[0] > 2 || usual.length < (top - usual[0] + 1) * 0.5) return null;
  }
  dropSentinels(input, values, ctx, true);
  const codes = [...new Set(values.filter((v): v is number => typeof v === "number"))].sort((a, b) => a - b);
  const levels = (names?: string[]): Level[] => codes.map((c, k) => ({ value: c, label: names?.[k] ?? String(c) }));
  const plainUnit = { ...input, unit: undefined };
  if (codes.length === 0) return null;
  const group = isGroupHeading(input.label);

  if (codes.every((c) => c === 0 || c === 1)) {
    if (group || isSexHeading(input.label) || isNominalHeading(input.label) || /\b(side|laterality|right|left)\b/i.test(input.label)) {
      if (!input.named) pending.codes.push(input.label);
      return base(plainUnit, "binary", values, { levels: [0, 1].map((c) => ({ value: c, label: String(c) })) });
    }
    if (!input.named) pending.zeroOne.push({ id: input.id, label: input.label });
    const a = rec.answer(QUESTION.zeroOne);
    if (a !== ANSWER.oneIsYes && a !== ANSWER.oneIsNo) pending.assumed.add(input.id);
    const names = a === ANSWER.oneIsNo ? ["Yes", "No"] : a === ANSWER.other ? ["0", "1"] : ["No", "Yes"];
    const both: Level[] = [0, 1].map((c) => ({ value: c, label: names[c] }));
    return base(plainUnit, "binary", values, { levels: a === ANSWER.oneIsNo ? both.reverse() : both });
  }
  if (codes.length <= 2) {
    if (codes.every((c) => c === 1 || c === 2) && !group && !nominal && !ordinal && !ageCodes && !series) {
      if (!input.named) pending.oneTwo.push(input.label);
      const a = rec.answer(QUESTION.oneTwo);
      const names = a === ANSWER.oneYesTwoNo ? ["Yes", "No"] : a === ANSWER.oneNoTwoYes ? ["No", "Yes"] : ["1", "2"];
      const both: Level[] = [1, 2].map((c) => ({ value: c, label: names[c - 1] }));
      return base(plainUnit, "binary", values, { levels: a === ANSWER.oneYesTwoNo ? both.reverse() : both });
    }
    if (!input.named) pending.codes.push(input.label);
    return base(plainUnit, codes.length === 2 ? "binary" : "nominal", values, { levels: levels() });
  }
  if (!ordinal && !series && !input.named) pending.codes.push(input.label);
  if (rec.answer(QUESTION.codes) === ANSWER.amounts && !nominal && !ordinal && !input.named) return null;
  return base(plainUnit, ordinal || series || isAgeHeading(input.label) ? "ordinal" : "nominal", values, { levels: levels() });
}

// ── Categories ─────────────────────────────────────────────────────────────

/** Spellings with the same key are the same word. Signs and digits are kept apart. */
function wordKey(s: string): string {
  return plain(s)
    .toLowerCase()
    .replace(/(?<=\p{L})[-_/]+(?=\p{L})/gu, " ")
    .replace(/[.,;:]+$/g, "")
    .replace(/['"]/g, "")
    .replace(/(?<!\d)\s+|\s+(?!\d)/g, "")
    .replace(/(?<=\p{L})\.(?=\p{L})/gu, "");
}

const OPPOSITES: [string, string][] = [["hyper", "hypo"], ["pre", "post"], ["uni", "bi"], ["ab", "ad"], ["in", "ex"], ["inter", "intra"], ["ante", "anti"], ["macro", "micro"], ["supra", "infra"], ["super", "supra"]];
const KEEP_APART: [string, string][] = [["ileum", "ilium"], ["ileal", "iliac"], ["perineal", "peroneal"], ["prednisone", "prednisolone"], ["effective", "affective"], ["widow", "widower"], ["single", "singe"], ["graduate", "graduated"], ["cefotaxime", "ceftazidime"], ["medial", "median"], ["public", "pubic"], ["medicare", "medicaid"], ["hemiplegia", "hemiparesis"]];

/** Edits apart when one word is plausibly a slip for the other; null when it is not. */
function slip(a: string, b: string): number | null {
  const wa = plain(a).toLowerCase().split(/[\s-]+/);
  const wb = plain(b).toLowerCase().split(/[\s-]+/);
  let x = wa.join(" ");
  let y = wb.join(" ");
  if (wa.length === wb.length) {
    const differ = wa.map((w, i) => i).filter((i) => wa[i] !== wb[i]);
    if (differ.length !== 1) return null;
    x = wa[differ[0]];
    y = wb[differ[0]];
  }
  if (/\d/.test(x) || /\d/.test(y) || /[^\p{L} ]/u.test(x + y) || Math.min(x.length, y.length) < 5 || x[0] !== y[0]) return null;
  if (/^(i|v|x)+[abc]?$/.test(x) || /^(i|v|x)+[abc]?$/.test(y)) return null;
  for (const [p, q] of OPPOSITES) if ((x.startsWith(p) && y.startsWith(q)) || (x.startsWith(q) && y.startsWith(p))) return null;
  for (const [p, q] of KEEP_APART) if ((x === p && y === q) || (x === q && y === p)) return null;
  if (ordinalRanks([x, y, "none"]) !== null) return null;
  const d = editDistance(x, y, 2);
  return d <= 1 || (d === 2 && Math.min(x.length, y.length) >= 8) ? d : null;
}

function categoryColumn(input: ColumnInput, cells: Value[], ctx: Context, forced?: "binary" | "nominal" | "ordinal", given?: Map<string, string>): TypedColumn {
  const { rec, pending } = ctx;
  const { id } = input;
  const key = given ?? keyLevels(input, cells);

  if (key) {
    const lower = new Map([...key].map(([k, v]) => [k.toLowerCase(), v]));
    const names = new Map([...key].map(([k, v]) => [v.toLowerCase(), k]));
    const numeric = [...key.keys()].every((k) => /^-?\d+(\.\d+)?$/.test(k));
    const values = cells.map((v, i): Value => {
      if (v === null) return null;
      const s = String(v);
      const code = key.has(s) ? s : [...key.keys()].find((k) => k.toLowerCase() === s.toLowerCase()) ?? names.get(s.toLowerCase());
      if (code !== undefined) return numeric ? Number(code) : code;
      const n = numeric ? Number(s) : NaN;
      rec.change({ rule: "code_not_in_key", at: i, columnId: id, before: v, after: v, reason: `${s} is not in the key for "${input.label}" (${list([...key.keys()])}). It was left as typed; please check it.`, needsReview: true, many: (k) => `${s} is not in the key for "${input.label}" (${list([...key.keys()])}). ${k} cells were left as typed; please check them.` });
      return numeric && !Number.isNaN(n) ? n : s;
    });
    // A label that says "missing" makes its code missing.
    for (const [c, l] of key) {
      if (!isMissingText(l)) continue;
      values.forEach((v, i) => {
        if (String(v) === c && rec.change({ rule: "declared_missing", at: i, columnId: id, before: v, after: null, reason: `The key says ${c} means "${l}", so the cell was left blank.`, many: (n) => `The key says ${c} means "${l}", so ${n} cells were left blank.` })) values[i] = null;
      });
    }
    const seen = new Set(present(values).map(String));
    const inKey = [...key.keys()].filter((k) => !isMissingText(key.get(k) ?? ""));
    // Unused codes are kept only for a two-way column.
    const used = [...inKey.filter((k) => seen.has(k) || inKey.length === 2), ...[...seen].filter((s) => !key.has(s))];
    const levels = used.map((k): Level => ({ value: numeric && !Number.isNaN(Number(k)) ? Number(k) : k, label: tidyWord(lower.get(k.toLowerCase()) ?? k) }));
    return finish(input, values, levels, forced, true);
  }

  // Free words: gather spellings of the same thing.
  const texts = cells.map((v) => (v === null ? null : cellText(v)));
  const filled = texts.filter((t): t is string => t !== null);
  const spelling = count(filled);
  const groups = new Map<string, string[]>();
  for (const s of spelling.keys()) {
    const k = wordKey(s) || s;
    const g = groups.get(k);
    if (g) g.push(s);
    else groups.set(k, [s]);
  }
  const total = (g: string[]) => g.reduce((n, s) => n + (spelling.get(s) ?? 0), 0);
  const best = (g: string[]) =>
    [...g].sort((a, b) => (spelling.get(b) ?? 0) - (spelling.get(a) ?? 0) || Number(/^\p{Lu}/u.test(b)) - Number(/^\p{Lu}/u.test(a)) || (a < b ? -1 : 1))[0];
  const size = groups.size;
  const n = filled.length;
  const longest = quantile(filled.map((t) => t.length).sort((a, b) => a - b), 0.5);
  const few = size <= 2 || (size <= 12 && size <= n * 0.6) || (size <= 25 && size <= n * 0.34) || (size <= 60 && size <= n * 0.12);
  // A long tail of rare answers does not hide a few common ones ("Country of birth").
  const common = [...groups.values()].map(total).filter((k) => k >= 3);
  const headed = common.length >= 2 && common.reduce((a, b) => a + b, 0) >= n * 0.7 && size <= 60 && longest <= 40;
  if (!forced && ((!few && !headed) || (longest > 80 && size > 6))) return scrubbed(input, cells);

  const chosen = new Map<string, string>();
  const merged = new Map<string, { to: string; rule: string }>();
  for (const g of groups.values()) {
    const to = best(g);
    for (const s of g) {
      chosen.set(s, to);
      if (s !== to) merged.set(s, { to, rule: "same_category" });
    }
  }
  // A rare spelling one slip away from a common one.
  const ranked = [...groups.values()].sort((a, b) => total(b) - total(a) || (best(a) < best(b) ? -1 : 1));
  const wantMerge = rec.answer(QUESTION.similar) === ANSWER.merge;
  const taken = new Set<string[]>();
  for (let i = ranked.length - 1; i > 0; i--) {
    const rare = ranked[i];
    for (let j = 0; j < i; j++) {
      const main = ranked[j];
      if (taken.has(main) || total(rare) > Math.max(2, total(main) * 0.04) || total(main) < 2) continue;
      const d = slip(best(rare), best(main));
      if (d === null) continue;
      if (d === 2 && !wantMerge) {
        pending.similar.push(`"${best(rare)}" and "${best(main)}" in ${input.label}`);
        continue;
      }
      taken.add(rare);
      for (const s of rare) merged.set(s, { to: chosen.get(main[0]) ?? best(main), rule: "spelling_merged" });
      break;
    }
  }
  const wordy = filled.filter((t) => /\p{L}{2}/u.test(t)).length >= n * 0.6;
  const values = texts.map((t, i): Value => {
    if (t === null) return null;
    if (wordy && /^-?(99|999|9999|88|888)$/.test(t) && rec.change({ rule: "missing_number", at: i, columnId: id, before: t, after: null, reason: `${t} sits among words and is often typed for "missing", so the cell was left blank. Please confirm.`, needsReview: true, many: (k) => `${t} sits among words and is often typed for "missing", so ${k} cells were left blank. Please confirm.` })) return null;
    const m = merged.get(t);
    if (!m) return t;
    if (m.rule === "same_category") return same(rec, id, i, t, m.to);
    return rec.change({ rule: m.rule, at: i, columnId: id, before: t, after: m.to, reason: `"${t}" looks like a misspelling of "${m.to}", so they were joined. Please confirm.`, needsReview: true, many: (k) => `"${t}" looks like a misspelling of "${m.to}", so ${k} cells were joined to it. Please confirm.` }) ? m.to : t;
  });
  // All digits after all: keep them as numbers.
  const asNumbers = present(values).every((v) => /^-?(0|[1-9]\d*)(\.\d+)?$/.test(String(v)));
  const final = asNumbers ? values.map((v) => (v === null ? null : Number(v))) : values;
  const levels = [...count(present(final))]
    .sort((a, b) => (asNumbers ? Number(a[0]) - Number(b[0]) : b[1] - a[1] || (String(a[0]) < String(b[0]) ? -1 : 1)))
    .map(([v]): Level => ({ value: v, label: String(v) }));
  return finish(input, final, levels, forced, false);
}

/** "yes" in a key reads better as "Yes" in a table. */
const tidyWord = (l: string) => (/^(yes|no|male|female|present|absent|positive|negative|alive|dead)$/i.test(l) ? l[0].toUpperCase() + l.slice(1).toLowerCase() : l);

/** Orders the levels and settles on binary, ordinal or nominal. */
function finish(input: ColumnInput, values: Value[], levels: Level[], forced: "binary" | "nominal" | "ordinal" | undefined, keyed: boolean): TypedColumn {
  const out = { ...input, unit: undefined };
  const labels = levels.map((l) => l.label);
  if (levels.length === 2 && forced !== "ordinal" && forced !== "nominal") {
    const sexes = labels.map(sexWord);
    if (sexes.includes("Male") && sexes.includes("Female")) levels.sort((a, b) => (sexWord(a.label) === "Male" ? -1 : 1) - (sexWord(b.label) === "Male" ? -1 : 1));
    else {
      const pair = ordinalRanks(labels, 2);
      const by = (l: Level) => yesNo(l.label) || eventRank(l.label) - 1 || (pair ? pair[labels.indexOf(l.label)] : 0);
      if (by(levels[0]) !== by(levels[1])) levels.sort((a, b) => by(a) - by(b));
      else if (!keyed) levels.sort((a, b) => natural(a.label, b.label));
    }
    return base(out, "binary", values, { levels });
  }
  if (forced !== "nominal" && forced !== "binary") {
    const ranks = ordinalRanks(labels);
    if (ranks) {
      const rank = new Map(levels.map((l, i) => [l, ranks[i]]));
      levels.sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));
      return base(out, "ordinal", values, { levels });
    }
    if (forced === "ordinal" || (keyed && isOrdinalHeading(input.label) && levels.length > 2)) {
      if (!keyed) levels.sort((a, b) => natural(a.label, b.label));
      return base(out, "ordinal", values, { levels });
    }
    if (typeof levels[0]?.value === "number" && !keyed && isOrdinalHeading(input.label)) return base(out, "ordinal", values, { levels });
  }
  return base(out, forced ?? "nominal", values, { levels });
}

function natural(a: string, b: string): number {
  const pa = a.toLowerCase().split(/(\d+)/);
  const pb = b.toLowerCase().split(/(\d+)/);
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    if (pa[i] === pb[i]) continue;
    const [x, y] = [Number(pa[i]), Number(pb[i])];
    return i % 2 === 1 && !Number.isNaN(x) && !Number.isNaN(y) ? x - y : pa[i] < pb[i] ? -1 : 1;
  }
  return pa.length - pb.length;
}

function scrubbed(input: ColumnInput, cells: Value[]): TypedColumn {
  return textColumn({ ...input, unit: undefined }, cells, "text");
}
