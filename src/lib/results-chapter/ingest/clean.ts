/**
 * Turns a messy Master Chart into a typed dataset, with one plain sentence for
 * every change. Fixed rules only: the same file always gives the same result.
 */
import type { Cell, CleaningChange, CleanResult, Column, ColumnKind, Dataset, Level, RawWorkbook, Row } from "../types";
import { ANSWER, checkPlausible, newPending, QUESTION, typeColumn, type ColumnInput, type Context, type TypedColumn, type Value } from "./columns";
import { IDENTIFIER_WORDS, identifierKind, scrubText, type IdentifierKind } from "./identify";
import type { LayoutNote, Table, TableColumn } from "./layout";
import { splitHeadingKey } from "./legend";
import { headingWords, isAgeHeading, isBirthDateHeading, isMeasureHeading } from "./lexicon";
import { splitUnit, tidyHeading } from "./layout";
import type { ReadWorkbook } from "./meta";
import { Recorder, type ChangeRef } from "./recorder";
import { chooseTable, findKeys } from "./sheets";
import { cellText, columnLetter, IdMaker, list, plain, quantile, squash } from "./text";
import { asUnit, dateExists, fromExcelSerial, isoDate, ISO_DATE, parseDate, type DateOrder } from "./values";

/** What the user corrected. Plain JSON, so it can be saved and replayed. */
export interface Overrides {
  /** Use this sheet. */
  sheet?: string;
  /** Column id → new label. The id stays the same. */
  rename?: Record<string, string>;
  kinds?: Record<string, ColumnKind>;
  units?: Record<string, string>;
  /** Names and order of a column's levels. Levels given the same label are joined. */
  levels?: Record<string, Level[]>;
  /** Replaces a cell. `row` is the 1-based sheet row. */
  setValues?: { row: number; columnId: string; value: string | number | null }[];
  /** Patients the user left out. 1-based rows of the original sheet. */
  dropRows?: number[];
  undo?: ChangeRef[];
  /** Question id → chosen option. */
  answers?: Record<string, string>;
}

export interface CleanOptions {
  overrides?: Overrides;
  /** ISO date. Dates after it are flagged. */
  today?: string;
}

export interface IngestResult extends CleanResult {
  /** Sheets the patients came from. */
  sheets: string[];
  /** Where each dataset row was in the file (row is 1-based). */
  rowOrigins: { sheet: string; row: number }[];
}

export const STUDY_NUMBER = "study_no";


export function cleanWorkbook(raw: RawWorkbook, options: CleanOptions = {}): IngestResult {
  const over = options.overrides ?? {};
  const undo = over.undo ?? [];
  const book: ReadWorkbook = raw;
  const origins: { sheet: string; row: number }[] = [];
  const rec = new Recorder((at) => origins[at]?.row ?? at + 1, undo, over.answers ?? {});
  const chosen = chooseTable(book, over.sheet, rec, (rule, row) => undo.some((u) => u.columnId === null && u.rule === rule && (u.row === null || u.row === row + 1)));
  const extra: CleaningChange[] = [];
  chosen.table = dropRows(chosen.table, over.dropRows ?? [], extra);
  const { table } = chosen;
  for (const r of table.rows) origins.push({ sheet: r.sheet, row: r.row + 1 });
  const keys = findKeys(book, chosen);

  // ── Names ────────────────────────────────────────────────────────────────
  const ids = new IdMaker();
  const series = seriesColumns(table.columns);
  const seenLabels = new Map<string, number>();
  const inputs: ColumnInput[] = table.columns.map((c, i) => {
    const id = ids.make(tidyHeading(splitHeadingKey(withoutContacts(c.heading).replace(/_+/g, " ")).label) || c.label, `column_${columnLetter(Math.max(0, c.index))}`);
    let label = c.label;
    let unit = c.unit;
    let key = keys[i].key;
    const said = plain(c.info?.label ?? "");
    const told = said || (/^[a-z]{1,8}[\d_.]*[a-z]?$/i.test(c.label) && !isMeasureHeading(c.label) && !isAgeHeading(c.label) ? plain(keys[i].description ?? "") : "");
    if (told) {
      const split = splitHeadingKey(told);
      const u = splitUnit(tidyHeading(split.label));
      key ??= split.key;
      unit ??= u.unit;
      const alone = asUnit(told);
      if (/^\(?(numeric|string|text|integer|scale|nominal|ordinal|categorical|continuous|date|variable|byte|float|double|char)\b/i.test(told)) label = c.label;
      else if (alone) unit ??= alone;
      else if (u.label.length >= 2 && u.label.length <= 60 && /\p{L}/u.test(u.label)) label = u.label;
    }
    const n = (seenLabels.get(label.toLowerCase()) ?? 0) + 1;
    seenLabels.set(label.toLowerCase(), n);
    if (n > 1) {
      extra.push(wide("repeated_name", id, `Another column is also called "${label}", so this one was named "${label} (${n})". Please give it a clearer name.`, true, label, `${label} (${n})`));
      label = `${label} (${n})`;
    }
    return { id, label, unit, key, info: c.info, sourceIndex: c.index, cells: table.rows.map((r) => r.cells[i] ?? null), first: i === 0, unnamed: c.unnamed, series: series.has(i), forcedKind: over.kinds?.[id] };
  });

  for (const s of over.setValues ?? []) {
    const col = inputs.find((c) => c.id === s.columnId);
    if (col && origins.filter((o) => o.row === s.row).length > 1) {
      extra.push({ row: s.row, columnId: s.columnId, before: null, after: null, rule: "value_not_changed", reason: `Row ${s.row} was not changed, because more than one sheet has a patient on that row. Correct it in Excel and upload the file again.`, needsReview: true });
      continue;
    }
    origins.forEach((o, at) => {
      if (!col || o.row !== s.row) return;
      extra.push({ row: s.row, columnId: s.columnId, before: col.cells[at], after: s.value, rule: "user_value", reason: "You typed a new value for this cell.", needsReview: false });
      col.cells[at] = s.value;
    });
  }

  // ── Who is who ───────────────────────────────────────────────────────────
  const removed: { input: ColumnInput; kind: IdentifierKind }[] = [];
  const stay: ColumnInput[] = [];
  inputs.forEach((input, i) => {
    const kind = identifierKind({ ...table.columns[i], label: input.label }, input.cells);
    if (kind && !rec.undone("identifier_removed", input.id, null, null)) removed.push({ input, kind });
    else stay.push(input);
  });
  for (const { input, kind } of removed) {
    rec.change({ rule: "identifier_removed", at: null, columnId: input.id, before: null, after: null, reason: `"${input.label}" holds ${IDENTIFIER_WORDS[kind]}, which can identify a patient, so the whole column was removed.` });
  }

  const ctx: Context = { rec, pending: newPending(), dateOrder: "dmy" };
  const dates = dateOrderOf(stay.map((c) => c.cells));
  ctx.dateOrder = rec.answer(QUESTION.dates) === ANSWER.monthFirst ? "mdy" : rec.answer(QUESTION.dates) === ANSWER.dayFirst ? "dmy" : dates.order;

  // ── Column by column ─────────────────────────────────────────────────────
  let typed: TypedColumn[] = stay.flatMap((input) => typeColumn(input, ctx));

  // Nothing but "NA" or "XX" from top to bottom.
  typed = typed.filter((t) => t.values.some((v) => v !== null) || !rec.change({ rule: "empty_column", at: null, columnId: t.column.id, before: null, after: null, reason: `"${t.column.label}" has no usable value in any row, so it was left out.` }));

  const births = removed.filter((r) => r.kind === "birth_date");
  if (births.length > 0 && !typed.some((t) => isAgeHeading(t.column.label) && t.column.kind !== "text")) {
    typed.splice(Math.min(1, typed.length), 0, ageFromBirth(births[0].input, typed, ctx, ids));
  }

  for (const t of typed) {
    if (t.column.kind !== "text" && t.column.kind !== "nominal") continue;
    t.values.forEach((v, at) => {
      const clean = typeof v === "string" ? scrubText(v) : null;
      if (clean !== null && rec.change({ rule: "contact_removed", at, columnId: t.column.id, before: null, after: null, reason: "A phone number or email inside this comment was removed because it can identify a patient.", many: (n) => `Phone numbers or emails inside ${n} comments were removed because they can identify a patient.` })) t.values[at] = clean;
    });
  }

  // ── A study number in place of the hospital number ───────────────────────
  const person = removed.find((r) => r.kind === "hospital_number") ?? removed.find((r) => r.kind === "national_id");
  const personKeys = person?.input.cells.map((v) => cellText(v).toLowerCase()) ?? null;
  const repeats = personKeys ? new Set(personKeys.filter(Boolean)).size < personKeys.filter(Boolean).length : false;
  const named = removed.some((r) => r.kind === "name" || r.kind === "hospital_number" || r.kind === "national_id");
  if (named && (repeats || !typed.some((t) => t.column.kind === "id"))) {
    const numbers = new Map<string, number>();
    let next = 1;
    const values = table.rows.map((_, at): number => {
      const k = personKeys?.[at];
      if (!k) return next++;
      const known = numbers.get(k);
      if (known !== undefined) return known;
      numbers.set(k, next);
      return next++;
    });
    typed = [{ column: { id: ids.make("study no", STUDY_NUMBER), label: "Study No", kind: "id", missing: 0, sourceIndex: -1 }, values }, ...typed];
    rec.change({ rule: "study_number_added", at: null, columnId: STUDY_NUMBER, before: null, after: null, reason: `A study number was added in place of the removed ${list(removed.filter((r) => r.kind !== "birth_date").map((r) => `"${r.input.label}"`), 4)}${repeats ? ". Rows with the same hospital number share one study number" : ""}.` });
  }

  // ── Checks across columns and rows ───────────────────────────────────────
  checkPairs(typed, ctx);
  checkDates(typed, ctx, options.today);
  checkRepeats(typed, ctx, origins);

  // ── The user's own settings win ──────────────────────────────────────────
  for (const t of typed) settle(t, over);

  askPending(ctx, dates.certain);
  const columns: Column[] = typed.map((t) => ({ ...t.column, missing: t.values.reduce<number>((n, v) => n + (v === null ? 1 : 0), 0) }));
  const rows = table.rows.map((_, at): Row => {
    const row: Row = {};
    for (const t of typed) row[t.column.id] = t.values[at];
    return row;
  });
  const dataset: Dataset = { name: raw.fileName.replace(/\.[a-z0-9]+$/i, ""), columns, rows };
  return {
    dataset,
    changes: [...foldNotes(table.log), ...extra, ...rec.changes()],
    removedIdentifiers: removed.map((r) => r.input.label),
    questions: rec.questions,
    sheets: chosen.used,
    rowOrigins: origins,
  };
}

const wide = (rule: string, columnId: string | null, reason: string, needsReview = false, before: Cell = null, after: Cell = null): CleaningChange => ({ row: null, columnId, before, after, rule, reason, needsReview });

/** Leaves out the rows the user asked to leave out, before anything is worked out from them. */
function dropRows(table: Table, drop: number[], log: CleaningChange[]): Table {
  const gone = new Set<number>();
  for (const row of [...new Set(drop)].sort((a, b) => a - b)) {
    const hits = table.rows.filter((r) => r.row + 1 === row);
    if (hits.length === 0) continue;
    if (hits.length > 1) {
      // Two sheets were put together and both have this row: guessing could drop the wrong patient.
      log.push({ row, columnId: null, before: null, after: null, rule: "row_not_removed", reason: `Row ${row} was not removed, because the sheets ${list(hits.map((r) => `"${r.sheet}"`))} both have a patient on that row. Delete the row in Excel and upload the file again.`, needsReview: true });
      continue;
    }
    gone.add(row);
    log.push({ row, columnId: null, before: null, after: null, rule: "user_row_removed", reason: `Row ${row} was left out because you asked for it.`, needsReview: false });
  }
  return gone.size === 0 ? table : { ...table, rows: table.rows.filter((r) => !gone.has(r.row + 1)) };
}

/** Ids travel further than labels, so a phone number or email in a heading must not get into one. */
const withoutContacts = (s: string) => s.replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, " ").replace(/\d(?:[\s-]?\d){7,}/g, " ");

const NOTE_WORDS: Record<string, string> = {
  title_row: "are titles or notes above the table",
  repeated_heading: "repeat the headings",
  summary_row: "hold averages or totals, not patients",
  note_row: "are notes, not patients",
  empty_column: "have no values in any row",
  stray_cells: "have no heading and only a few filled cells",
};

/** Six or more notes of one sort become a single line. */
function foldNotes(log: LayoutNote[]): CleaningChange[] {
  const by = new Map<string, LayoutNote[]>();
  for (const n of log) by.set(n.rule, [...(by.get(n.rule) ?? []), n]);
  const out: CleaningChange[] = [];
  for (const [rule, notes] of by) {
    if (notes.length <= 5 || !NOTE_WORDS[rule]) {
      for (const n of notes) out.push({ row: n.row === null ? null : n.row + 1, columnId: null, before: typeof n.before === "string" ? (scrubText(n.before) ?? n.before) : n.before, after: null, rule, reason: n.reason, needsReview: n.needsReview });
      continue;
    }
    const rows = notes.flatMap((n) => (n.row === null ? [] : [String(n.row + 1)]));
    const what = rows.length === notes.length ? `Rows ${list(rows, 12)} ${NOTE_WORDS[rule]}, so they were left out.` : `${notes.length} columns ${NOTE_WORDS[rule]}, so they were left out: ${list(notes.map((n) => cellText(n.before)).filter(Boolean), 12)}.`;
    out.push(wide(rule, null, what, notes.some((n) => n.needsReview)));
  }
  return out;
}

/** Columns that belong to a run such as Q1, Q2, Q3, Q4. */
function seriesColumns(columns: TableColumn[]): Set<number> {
  const stem = (c: TableColumn) => squash(c.heading || c.label).replace(/\d+/g, "#");
  const out = new Set<number>();
  for (let i = 0; i < columns.length; ) {
    let j = i + 1;
    while (j < columns.length && stem(columns[j]) === stem(columns[i])) j++;
    if (j - i >= 4 && stem(columns[i]).includes("#")) for (let k = i; k < j; k++) out.add(k);
    i = j;
  }
  return out;
}

/** Day or month first, judged from every text date in the sheet. */
function dateOrderOf(columns: Cell[][]): { order: DateOrder; certain: boolean } {
  let day = 0;
  let month = 0;
  for (const cells of columns) {
    for (const v of cells) {
      if (typeof v !== "string" || v.length > 24 || !/^\s*\d{1,2}\D/.test(v) || ISO_DATE.test(v)) continue;
      const p = parseDate(v, "dmy");
      if (!p?.numeric) continue;
      if (p.d > 12 && p.m <= 12) day++;
      if (p.m > 12 && p.d <= 12) month++;
    }
  }
  return { order: month > day * 3 ? "mdy" : "dmy", certain: day + month > 0 };
}

/** Age on the day of admission (or another visit date); failing that, the year of birth. */
function ageFromBirth(birth: ColumnInput, typed: TypedColumn[], ctx: Context, ids: IdMaker): TypedColumn {
  const born = birth.cells.map((v): string | null => {
    if (typeof v === "number") return v > 3000 && v < 60_000 ? fromExcelSerial(v) : null;
    const p = typeof v === "string" ? parseDate(v, ctx.dateOrder) : null;
    return p && dateExists(p) ? isoDate(p).slice(0, 10) : null;
  });
  const visits = typed.filter((t) => t.column.kind === "date");
  const words = (t: TypedColumn) => headingWords(t.column.label);
  const visit = visits.find((t) => /admission|admit|doa|enrol|recruit|visit|presentation|registration/.test(words(t))) ?? visits.find((t) => /surgery|operation|procedure|dos|interview|examination|diagnosis/.test(words(t))) ?? visits.find((t) => t.values.filter((v) => v !== null).length > birth.cells.length * 0.8);
  const age = visit
    ? born.map((b, at): Value => {
        const on = visit.values[at];
        if (!b || typeof on !== "string") return null;
        const years = Number(on.slice(0, 4)) - Number(b.slice(0, 4)) - (on.slice(5, 10) < b.slice(5, 10) ? 1 : 0);
        return years >= 0 ? years : null;
      })
    : null;
  if (visit && age && age.filter((v) => v !== null).length >= born.filter((v) => v !== null).length * 0.5) {
    const id = ids.make("age", "age");
    ctx.rec.change({ rule: "age_computed", at: null, columnId: id, before: null, after: null, reason: `Age in completed years was worked out from "${birth.label}" and "${visit.column.label}", because the full date of birth was removed.` });
    checkPlausible(id, "Age", "years", age, ctx);
    return { column: { id, label: "Age", kind: "continuous", unit: "years", decimals: 0, missing: 0, sourceIndex: birth.sourceIndex }, values: age };
  }
  const id = ids.make("birth year", "birth_year");
  ctx.rec.change({ rule: "birth_year_kept", at: null, columnId: id, before: null, after: null, reason: `Only the year was kept from "${birth.label}". No visit date was found to work out the age.` });
  return { column: { id, label: "Year of birth", kind: "continuous", decimals: 0, missing: 0, sourceIndex: birth.sourceIndex }, values: born.map((b) => (b ? Number(b.slice(0, 4)) : null)) };
}

/** Diastolic above systolic. */
function checkPairs(typed: TypedColumn[], ctx: Context): void {
  const stem = (id: string) => id.replace(/systolic|diastolic|sbp|dbp|sys|dia/g, "#");
  for (const s of typed) {
    if (s.column.kind !== "continuous" || !/systolic|sbp|(^|_)sys(_|$)/.test(s.column.id)) continue;
    const d = typed.find((t) => t !== s && t.column.kind === "continuous" && /diastolic|dbp|(^|_)dia(_|$)/.test(t.column.id) && stem(t.column.id) === stem(s.column.id));
    if (!d) continue;
    d.values.forEach((v, at) => {
      const top = s.values[at];
      if (typeof v !== "number" || typeof top !== "number" || v < top) return;
      ctx.rec.change({ rule: "diastolic_above_systolic", at, columnId: d.column.id, before: v, after: v, needsReview: true, reason: `The diastolic pressure (${v}) is not below the systolic (${top}). Both were left as typed; please check the case sheet.` });
    });
  }
}

const START = / (admission|admitted|doa|enrol\w*|birth) /;
const END = / (discharge\w*|death|died|expiry|dod) /;

function checkDates(typed: TypedColumn[], ctx: Context, today?: string): void {
  const dates = typed.filter((t) => t.column.kind === "date");
  const has = (t: TypedColumn, re: RegExp) => re.test(` ${headingWords(t.column.label)} `);
  const start = dates.find((t) => has(t, START) && !has(t, END));
  if (start) {
    for (const end of dates.filter((t) => has(t, END) && t !== start)) {
      end.values.forEach((v, at) => {
        const a = start.values[at];
        if (typeof v !== "string" || typeof a !== "string" || v.slice(0, 10) >= a.slice(0, 10)) return;
        ctx.rec.change({ rule: "dates_out_of_order", at, columnId: end.column.id, before: v, after: v, needsReview: true, reason: `"${end.column.label}" (${v}) is before "${start.column.label}" (${a}). Both were left as typed; please check them.` });
      });
    }
  }
  for (const t of dates) {
    if (isBirthDateHeading(t.column.label)) continue;
    const years = t.values.filter((v): v is string => typeof v === "string").map((v) => Number(v.slice(0, 4))).sort((a, b) => a - b);
    const middle = quantile(years, 0.5);
    t.values.forEach((v, at) => {
      if (typeof v !== "string") return;
      const far = years.length >= 5 && Math.abs(Number(v.slice(0, 4)) - middle) >= 20;
      const late = today !== undefined && v.slice(0, 10) > today;
      if (!far && !late) return;
      ctx.rec.change({ rule: "unlikely_date", at, columnId: t.column.id, before: v, after: v, needsReview: true, reason: late ? `${v} is in the future. It was left as typed; please check it.` : `The year in ${v} is far from the other dates in this column. It was left as typed; please check it.` });
    });
  }
}

function checkRepeats(typed: TypedColumn[], ctx: Context, origins: { row: number }[]): void {
  const { rec } = ctx;
  const n = origins.length;
  const id = typed.find((t) => t.column.kind === "id");
  // Rows with every answer the same.
  const facts = typed.filter((t) => t.column.kind !== "id");
  const spread = facts.filter((t) => new Set(t.values).size >= 8).length;
  if (spread >= 3 || facts.length >= 12) {
    const seen = new Map<string, number>();
    for (let at = 0; at < n; at++) {
      const cells = facts.map((t) => t.values[at]);
      if (cells.filter((v) => v !== null).length < Math.max(4, facts.length * 0.3)) continue;
      const k = JSON.stringify(cells);
      const first = seen.get(k);
      if (first === undefined) seen.set(k, at);
      else rec.change({ rule: "duplicate_row", at, columnId: null, before: null, after: null, needsReview: true, reason: `Row ${origins[at].row} is the same as row ${origins[first].row} in every column. Both were kept; if it is the same patient, delete one.`, many: (k2) => `${k2} rows are the same as an earlier row in every column. All were kept; if they are the same patients, delete the copies.` });
    }
  }
  if (!id) return;
  const by = new Map<string | number, number[]>();
  id.values.forEach((v, at) => {
    if (v !== null) by.set(v, [...(by.get(v) ?? []), at]);
  });
  const twice = [...by].filter(([, at]) => at.length > 1);
  if (twice.length === 0) return;
  // Cases 1 to 50, then controls 1 to 50: the numbering starts again.
  const part = typed.find((t) => t.column.sourceIndex === -1 && /^(section|sheet)$/.test(t.column.id));
  const pairs = part ? new Set(id.values.map((v, at) => JSON.stringify([v, part.values[at]]))) : null;
  const restarts = part !== undefined && pairs?.size === n && id.values.every((v) => typeof v === "number" && v <= n);
  if (restarts || twice.length >= by.size * 0.3) {
    const visits = "They are repeat visits or repeat measurements";
    const others = "Each row is a different patient";
    const reply = rec.ask({
      id: "repeat_rows",
      columnId: id.column.id,
      question: `The same "${id.column.label}" appears on more than one row for ${twice.length} of ${by.size} numbers. Why?`,
      options: [visits, others],
      assumed: restarts ? `${others}, because the numbering starts again in each ${part.column.label.toLowerCase()}.` : `${visits} of the same patient.`,
    });
    if ((reply ?? (restarts ? others : visits)) !== others) return;
    const ok = rec.change({ rule: "id_made_unique", at: null, columnId: id.column.id, before: null, after: null, reason: `Different patients share the same "${id.column.label}", so ${restarts ? `the ${part.column.label.toLowerCase()} name` : "the row number"} was added to it.`, needsReview: true });
    if (ok) id.values = id.values.map((v, at) => (v === null ? null : `${restarts ? part.values[at] : `row ${origins[at].row}`}: ${v}`));
    return;
  }
  for (const [v, at] of twice) {
    for (const k of at.slice(1)) rec.change({ rule: "duplicate_id", at: k, columnId: id.column.id, before: v, after: v, needsReview: true, reason: `"${id.column.label}" ${v} is also on row ${origins[at[0]].row}. Both rows were kept; please check whether it is the same patient.` });
  }
}

/** Applies the user's names, units, kinds and levels. */
function settle(t: TypedColumn, over: Overrides): void {
  const { column } = t;
  const label = over.rename?.[column.id];
  if (label && plain(label)) column.label = plain(label);
  const unit = over.units?.[column.id];
  if (unit !== undefined) {
    if (plain(unit)) column.unit = plain(unit);
    else delete column.unit;
  }
  const levels = over.levels?.[column.id];
  if (!levels || levels.length === 0) return;
  const to = new Map<string, Level>();
  const kept: Level[] = [];
  for (const l of levels) {
    const twin = kept.find((k) => k.label === l.label);
    if (!twin) kept.push({ value: l.value, label: l.label });
    to.set(String(l.value), twin ?? l);
  }
  t.values.forEach((v, at) => {
    if (v === null) return;
    const l = to.get(String(v));
    if (l) t.values[at] = l.value;
    else {
      kept.push({ value: v, label: column.levels?.find((k) => k.value === v)?.label ?? String(v) });
      to.set(String(v), { value: v, label: String(v) });
    }
  });
  column.levels = kept;
  const forced = over.kinds?.[column.id];
  if (forced !== "ordinal" && forced !== "nominal" && kept.length === 2) column.kind = "binary";
  else if (column.kind !== "ordinal" && column.kind !== "nominal") column.kind = "nominal";
  delete column.unit;
  delete column.decimals;
}

/** One question for all the columns that share a doubt. */
function askPending(ctx: Context, datesCertain: boolean): void {
  const { rec, pending } = ctx;
  const quoted = (labels: string[]) => list(labels.map((l) => `"${l}"`), 6);
  const s = (labels: string[], one: string, more: string) => (labels.length === 1 ? one : more);
  if (pending.zeroOne.length > 0) {
    rec.ask({ id: QUESTION.zeroOne, columnId: null, question: `${quoted(pending.zeroOne)} ${s(pending.zeroOne, "uses", "use")} 0 and 1 with no key. What do they mean?`, options: [ANSWER.oneIsYes, ANSWER.oneIsNo, ANSWER.other], assumed: ANSWER.oneIsYes });
  }
  if (pending.oneTwo.length > 0) {
    rec.ask({ id: QUESTION.oneTwo, columnId: null, question: `${quoted(pending.oneTwo)} ${s(pending.oneTwo, "uses", "use")} 1 and 2 with no key. What do they mean?`, options: [ANSWER.oneYesTwoNo, ANSWER.oneNoTwoYes, ANSWER.other], assumed: "Nothing was assumed. The tables will show 1 and 2 until you answer." });
  }
  if (pending.codes.length > 0) {
    rec.ask({ id: QUESTION.codes, columnId: null, question: `${quoted(pending.codes)} ${s(pending.codes, "holds", "hold")} a few whole numbers with no key. Are they codes for categories, or amounts?`, options: [ANSWER.categories, ANSWER.amounts], assumed: `${ANSWER.categories}. Please name each code.` });
  }
  if (pending.blankNo.length > 0) {
    rec.ask({ id: QUESTION.blankNo, columnId: null, question: `In ${quoted(pending.blankNo)} only one answer is ever typed and the other cells are empty. What does an empty cell mean?`, options: [ANSWER.blankNo, ANSWER.blankMissing], assumed: ANSWER.blankNo });
  }
  if (pending.similar.length > 0) {
    rec.ask({ id: QUESTION.similar, columnId: null, question: `Are these the same thing spelt two ways: ${list(pending.similar, 5)}?`, options: [ANSWER.merge, ANSWER.separate], assumed: ANSWER.separate });
  }
  if (pending.dates.length > 0 && !datesCertain) {
    rec.ask({ id: QUESTION.dates, columnId: null, question: `Is 03/04 in ${quoted(pending.dates)} the 3rd of April or the 4th of March?`, options: [ANSWER.dayFirst, ANSWER.monthFirst], assumed: ANSWER.dayFirst });
  }
}
