/**
 * Turns a messy Master Chart into a typed dataset, with one plain sentence for
 * every change. Fixed rules only: the same file always gives the same result.
 */
import type { Cell, CleaningChange, CleanResult, Column, ColumnKind, Dataset, Level, RawWorkbook, Row } from "../types";
import { impossibleIn, systolicOf } from "./impossible";
import { ANSWER, checkPlausible, newPending, QUESTION, typeColumn, type ColumnInput, type Context, type TypedColumn, type Value } from "./columns";
import { IDENTIFIER_WORDS, identifierKind, scrubText, type IdentifierKind } from "./identify";
import type { LayoutNote, LeftRow, RowWords, SheetRow, Table, TableColumn, TableRow } from "./layout";
import { splitHeadingKey } from "./legend";
import { headingWords, isAgeHeading, isBirthDateHeading, isMeasureHeading } from "./lexicon";
import { splitUnit, tidyHeading } from "./layout";
import type { ReadWorkbook } from "./meta";
import { Recorder, type ChangeRef } from "./recorder";
import { chooseTable, findKeys } from "./sheets";
import { cellText, columnLetter, IdMaker, list, plain, quantile, ranges, squash } from "./text";
import { copiesToDrop, alikeRows, findVisits, identicalRows, toWide, type Copy, type KeepOne, type Visits } from "./visits";
import { conflictOf } from "./conflicts";
import { asUnit, dateExists, fromExcelSerial, isoDate, ISO_DATE, parseDate, parseNumber, type DateOrder } from "./values";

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
  /** Rows the user called patients, though the program took them for headings, notes or sums. 1-based. */
  patientRows?: { sheet: string; row: number }[];
  /** Headings or rows left out that the user looked at and confirmed to be no patients. 1-based. */
  notPatientRows?: { sheet: string; row: number }[];
  /** Keep the first or last row of each repeated patient. Never done unasked. */
  keepOne?: KeepOne;
  undo?: ChangeRef[];
  /** Question id → chosen option. */
  answers?: Record<string, string>;
}

export interface CleanOptions {
  overrides?: Overrides;
  /** ISO date. Dates after it are flagged. */
  today?: string;
}

/** A row of the file as the user typed it. It may name a patient, so it is for the user's own screen only. */
export interface SourceRow {
  sheet: string;
  /** 1-based. */
  row: number;
  /** Its first filled cells, as text. */
  cells: string[];
  /** The row holds what the patients' rows hold, and the user has not yet said what it is. Show these first. */
  likePatient: boolean;
}

export interface IngestResult extends CleanResult {
  /** Sheets the patients came from. */
  sheets: string[];
  /**
   * Where each dataset row was in the file (row is 1-based). When visits were joined
   * into one row per patient, `row` is the first of them and `rows` lists them all.
   */
  rowOrigins: { sheet: string; row: number; rows?: number[] }[];
  /** The rows the column names were read from. More than one: show them, so the user can say "these are patients". */
  headingRows: SourceRow[];
  /** Every filled row of the sheets used that is neither a heading nor a patient, with the reason. */
  rowsLeftOut: (SourceRow & { rule: string; reason: string })[];
  /** Ids of columns whose categories are bare numbers and nobody has said what they mean. */
  unexplainedCodes: string[];
}

export const STUDY_NUMBER = "study_no";

export function cleanWorkbook(raw: RawWorkbook, options: CleanOptions = {}): IngestResult {
  const rule = options.overrides?.keepOne;
  if (!rule) return run(raw, options, null).result;
  // Copies can be told only after the cells are read, so the sheet is read twice.
  const copies = run(raw, options, null, rule).copies;
  return run(raw, options, copies).result;
}

/** `leave`: rows to leave out as copies, by their place in the table. `find`: only look for them. */
function run(raw: RawWorkbook, options: CleanOptions, leave: Copy[] | null, find?: KeepOne): { result: IngestResult; copies: Copy[] } {
  const over = options.overrides ?? {};
  const undo = over.undo ?? [];
  const book: ReadWorkbook = raw;
  const origins: { sheet: string; row: number }[] = [];
  const rec = new Recorder((at) => origins[at]?.row ?? at + 1, undo, over.answers ?? {});
  const chosen = chooseTable(book, over.sheet, rec, (rule, row) => undo.some((u) => u.columnId === null && u.rule === rule && (u.row === null || u.row === row + 1)), rowWords(over));
  const extra: CleaningChange[] = [];
  for (const p of over.patientRows ?? []) if (chosen.table.rows.some((r) => r.sheet === p.sheet && r.row + 1 === p.row)) extra.push({ row: p.row, columnId: null, before: null, after: null, rule: "user_row_kept", reason: `Row ${p.row} is counted as a patient because you said so.`, needsReview: false });
  const aside = new Set([...chosen.table.headingRows, ...chosen.table.left].map((r) => JSON.stringify([r.sheet, r.row + 1])));
  for (const p of over.notPatientRows ?? []) if (aside.has(JSON.stringify([p.sheet, p.row]))) {
    const elsewhere = p.sheet !== chosen.table.sheet;
    extra.push({ row: p.row, columnId: null, before: elsewhere ? p.sheet : null, after: null, rule: "user_row_not_patient", reason: `You confirmed that row ${p.row}${elsewhere ? ` of sheet "${p.sheet}"` : ""} is not a patient.`, needsReview: false });
  }
  chosen.table = dropRows(chosen.table, over.dropRows ?? [], extra);
  if (leave && over.keepOne) chosen.table = dropCopies(chosen.table, leave, over.keepOne, undo, extra);
  const { table } = chosen;
  for (const r of table.rows) origins.push({ sheet: r.sheet, row: r.row + 1 });
  const keys = findKeys(book, chosen);

  // ── Names ────────────────────────────────────────────────────────────────
  const ids = new IdMaker();
  const series = seriesColumns(table.columns);
  const scored = scoredColumns(table, series);
  const short = shortLabels(table.columns);
  const seenLabels = new Map<string, number>();
  const guessed: string[] = [];
  const inputs: ColumnInput[] = table.columns.map((c, i) => {
    const id = ids.make(tidyHeading(splitHeadingKey(withoutContacts(c.heading).replace(/_+/g, " ")).label) || c.label, `column_${columnLetter(Math.max(0, c.index))}`);
    let label = short[i];
    let unit = c.unit;
    const guess = keys[i].guessedFrom;
    let key = keys[i].key;
    if (guess && key && !over.levels?.[id]?.length) {
      const ok = rec.change({ rule: "key_guessed", at: null, columnId: id, before: null, after: guess, needsReview: true, reason: `No key names "${c.label}", but its codes fit the key "${guess}" (${list([...key].map(([k, v]) => `${k} = ${v}`), 6)}), so that was used. Please confirm.` });
      if (ok) guessed.push(id);
      else key = null;
    }
    const said = plain(c.info?.label ?? "");
    const told = said || (/^[a-z]{1,8}[\d_.]*[a-z]?$/i.test(c.label) && !isMeasureHeading(c.label) && !isAgeHeading(c.label) ? plain(keys[i].description ?? "") : "");
    if (told) {
      const split = splitHeadingKey(told);
      const u = splitUnit(tidyHeading(split.label));
      key ??= split.key;
      unit ??= u.unit;
      const alone = asUnit(told);
      if (/^\(?(numeric|string|text|integer|scale|nominal|ordinal|categorical|continuous|date|variable|byte|float|double|char)\b/i.test(told)) label = short[i];
      else if (alone) unit ??= alone;
      // "carbs0weeks" described as "0 weeks" says when, but no longer what.
      else if (/^((week|day|month|year|visit)s? ?\d+|\d+ ?(weeks?|days?|months?|years?|hrs?|hours?))$/i.test(u.label)) label = c.label;
      else if (u.label.length >= 2 && u.label.length <= 60 && /\p{L}/u.test(u.label)) label = u.label;
    }
    const n = (seenLabels.get(label.toLowerCase()) ?? 0) + 1;
    seenLabels.set(label.toLowerCase(), n);
    if (n > 1) {
      extra.push(wide("repeated_name", id, `Another column is also called "${label}", so this one was named "${label} (${n})". Please give it a clearer name.`, true, label, `${label} (${n})`));
      label = `${label} (${n})`;
    }
    return { id, label, unit, key, info: c.info, sourceIndex: c.index, cells: table.rows.map((r) => r.cells[i] ?? null), first: i === 0, unnamed: c.unnamed, series: series.has(i), scored: scored.has(i), forcedKind: over.kinds?.[id], named: (over.levels?.[id]?.length ?? 0) > 0 };
  });

  // "BMI, week 6" is the kind that "BMI" is.
  const joined = over.answers?.[QUESTION.visits] === ANSWER.wide;
  const later: NonNullable<Overrides["setValues"]> = [];
  if (joined) {
    for (const [k, kind] of Object.entries(over.kinds ?? {})) {
      if (inputs.some((c) => c.id === k)) continue;
      const whole = inputs.filter((c) => k.startsWith(`${c.id}_`) && !/_(systolic|diastolic)_/.test(k.slice(c.id.length))).sort((a, b) => b.id.length - a.id.length)[0];
      if (whole && !whole.forcedKind) whole.forcedKind = kind;
    }
  }

  for (const s of over.setValues ?? []) {
    const col = inputs.find((c) => c.id === s.columnId);
    if (!col) later.push(s);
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
  for (const id of guessed) ctx.pending.assumed.add(id);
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

  // A column made here (the two halves of 120/80, an age) has no cells in the sheet to correct.
  for (const s of [...later]) {
    const t = typed.find((x) => x.column.id === s.columnId);
    const ats = t ? origins.flatMap((o, at) => (o.row === s.row ? [at] : [])) : [];
    if (!t || ats.length !== 1) continue;
    const value = t.column.kind === "continuous" && typeof s.value === "string" ? (parseNumber(s.value)?.value ?? null) : s.value;
    extra.push({ row: s.row, columnId: s.columnId, before: t.values[ats[0]], after: value, rule: "user_value", reason: "You typed a new value for this cell.", needsReview: false });
    t.values[ats[0]] = value;
    later.splice(later.indexOf(s), 1);
  }

  // ── Checks across columns and rows ───────────────────────────────────────
  flagImpossible(typed, ctx);
  checkPairs(typed, ctx);
  checkDates(typed, ctx, options.today);
  const copies = find ? copiesToDrop(typed, table.rows.length, find) : [];
  const visits = checkRepeats(typed, ctx, origins);
  checkOpposites(typed, ctx);

  // ── The user's own settings win ──────────────────────────────────────────
  for (const t of typed) settle(t, over);

  askPending(ctx, dates.certain);
  // Row numbers in the log are those of the sheet, so it is written before rows are joined.
  const log = rec.changes();
  let rowOrigins: IngestResult["rowOrigins"] = origins;
  if (visits && !rec.undone("one_row_per_patient", null, null, null)) {
    const flat = joinVisits(typed, visits, origins, over, later, ctx);
    typed = flat.typed;
    rowOrigins = flat.origins;
    log.push(...flat.changes);
  }
  const columns: Column[] = typed.map((t) => ({ ...t.column, missing: t.values.reduce<number>((n, v) => n + (v === null ? 1 : 0), 0) }));
  const rows = rowOrigins.map((_, at): Row => {
    const row: Row = {};
    for (const t of typed) row[t.column.id] = t.values[at];
    return row;
  });
  const dataset: Dataset = { name: raw.fileName.replace(/\.[a-z0-9]+$/i, ""), columns, rows };
  const result: IngestResult = {
    dataset,
    changes: [...foldNotes(table.log), ...extra, ...log],
    removedIdentifiers: removed.map((r) => r.input.label),
    questions: rec.questions,
    sheets: chosen.used,
    rowOrigins,
    headingRows: table.headingRows.map(sourceRow),
    rowsLeftOut: [...table.left.map((l) => ({ ...sourceRow(l), rule: l.rule, reason: l.reason })), ...unused(rowOrigins, origins, table, log)],
    unexplainedCodes: columns.filter((c) => !over.levels?.[c.id]?.length && isUnexplained(c, ctx.pending.assumed)).map((c) => c.id),
  };
  return { result, copies };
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
  return gone.size === 0 ? table : without(table, (r) => gone.has(r.row + 1), "user_row_removed", (row) => `Row ${row} was left out because you asked for it.`);
}

function without(table: Table, isOut: (r: TableRow, at: number) => boolean, rule: string, reason: (row: number, at: number) => string): Table {
  const left = table.rows.flatMap((r, at): LeftRow[] => (isOut(r, at) ? [{ ...r, likePatient: false, rule, reason: reason(r.row + 1, at) }] : []));
  return { ...table, rows: table.rows.filter((r, at) => !isOut(r, at)), left: [...table.left, ...left] };
}

const sourceRow = (r: SheetRow): SourceRow => ({ sheet: r.sheet, row: r.row + 1, cells: r.cells.map(cellText).filter((t) => t !== "").slice(0, 8), likePatient: r.likePatient });

function rowWords(over: Overrides): (sheet: string) => RowWords {
  const of = (rows: { sheet: string; row: number }[] | undefined, sheet: string) => new Set((rows ?? []).flatMap((r) => (r.sheet === sheet ? [r.row - 1] : [])));
  return (sheet) => ({ patients: of(over.patientRows, sheet), notPatients: of(over.notPatientRows, sheet) });
}

/** Rows that were read but went into no patient when visits were joined. */
function unused(used: IngestResult["rowOrigins"], read: { sheet: string; row: number }[], table: Table, log: CleaningChange[]): IngestResult["rowsLeftOut"] {
  if (used === read) return [];
  const seen = new Set(used.flatMap((o) => (o.rows ?? [o.row]).map((row) => JSON.stringify([o.sheet, row]))));
  return table.rows.flatMap((r, at) => {
    if (seen.has(JSON.stringify([read[at].sheet, read[at].row]))) return [];
    const why = log.find((c) => c.row === r.row + 1 && (c.rule === "visit_twice" || c.rule === "visit_unknown"));
    return [{ ...sourceRow({ ...r, likePatient: true }), rule: why?.rule ?? "visit_unknown", reason: why?.reason ?? `Row ${r.row + 1} was not used when the visits of each patient were joined.` }];
  });
}

/** Leaves out the copies of repeated patients, one line in the log for each. */
function dropCopies(table: Table, copies: Copy[], rule: KeepOne, undo: ChangeRef[], log: CleaningChange[]): Table {
  const what = rule.by === "id" ? "has the same patient number as" : "is the same in every column but the number as";
  const gone = new Set<number>();
  for (const c of copies) {
    const row = table.rows[c.at].row + 1;
    if (undo.some((u) => u.rule === "copy_removed" && (u.row === null || u.row === row))) continue;
    gone.add(c.at);
    log.push({ row, columnId: null, before: null, after: null, rule: "copy_removed", reason: `Row ${row} ${what} row ${table.rows[c.of].row + 1}, and you asked to keep only the ${rule.keep} row of each repeated patient, so it was left out.`, needsReview: false });
  }
  if (copies.length === 0) log.push(wide("no_copies", null, `No row was left out: ${rule.by === "id" ? "no patient number appears" : "no patient's values appear"} on more than one row.`));
  return gone.size === 0 ? table : without(table, (_, at) => gone.has(at), "copy_removed", (row) => log.find((c) => c.rule === "copy_removed" && c.row === row)?.reason ?? "");
}

/** One row per patient, with the user's names and values for the new columns. */
function joinVisits(typed: TypedColumn[], visits: Visits, origins: { sheet: string; row: number }[], over: Overrides, later: NonNullable<Overrides["setValues"]>, ctx: Context): { typed: TypedColumn[]; origins: IngestResult["rowOrigins"]; changes: CleaningChange[] } {
  const w = toWide(typed, visits);
  const changes: CleaningChange[] = w.changes.map((c) => ({ row: null, ...c }));
  for (const c of w.clashes) changes.push({ row: origins[c.at].row, columnId: visits.visit.column.id, before: visits.visit.values[c.at], after: null, rule: "visit_twice", reason: `Row ${origins[c.at].row} is the same visit of the same patient as row ${origins[c.of].row}, so only row ${origins[c.of].row} was used. Please check which is right.`, needsReview: true });
  for (const at of w.undated) changes.push({ row: origins[at].row, columnId: visits.visit.column.id, before: null, after: null, rule: "visit_unknown", reason: `Row ${origins[at].row} does not say which visit it is, so its measurements were left out. Please fill in "${visits.visit.column.label}".`, needsReview: true });
  const joined = w.rows.map((ats) => ({ sheet: origins[ats[0]].sheet, row: origins[ats[0]].row, rows: ats.map((at) => origins[at].row) }));
  for (const t of w.typed) {
    const source = w.from.get(t.column.id);
    if (!source) continue;
    if (ctx.pending.assumed.has(source)) ctx.pending.assumed.add(t.column.id);
    for (const s of later.filter((x) => x.columnId === t.column.id)) {
      const at = joined.findIndex((o) => o.rows.includes(s.row));
      if (at < 0) continue;
      const read = t.column.kind === "continuous" && typeof s.value === "string" ? (parseNumber(s.value)?.value ?? null) : s.value;
      changes.push({ row: s.row, columnId: s.columnId, before: t.values[at], after: read, rule: "user_value", reason: "You typed a new value for this cell.", needsReview: false });
      t.values[at] = read;
    }
    settle(t, over);
  }
  // A question about a column that is now several points at the first of them.
  for (const q of ctx.rec.questions) {
    if (q.columnId === null || w.typed.some((t) => t.column.id === q.columnId)) continue;
    q.columnId = [...w.from].find(([, source]) => source === q.columnId)?.[0] ?? null;
  }
  return { typed: w.typed, origins: joined, changes };
}

/** A 0/1 column that is 1 where its own count is 0 does not mean 1 = Yes. */
function checkOpposites(typed: TypedColumn[], ctx: Context): void {
  const { rec, pending } = ctx;
  const unnamed = new Set(pending.zeroOne.map((p) => p.id));
  const found = pending.zeroOne.flatMap(({ id }) => {
    const t = typed.find((x) => x.column.id === id);
    const c = t && conflictOf(t, typed, unnamed);
    return t && c ? [{ t, c }] : [];
  });
  if (found.length === 0) return;
  pending.zeroOne = pending.zeroOne.filter((p) => !found.some((f) => f.t.column.id === p.id));
  const { t, c } = found[0];
  const said = `"${t.column.label}" is 1 in ${c.noneIsOne} of the ${c.none} rows where "${c.with.column.label}" is ${c.counts ? "0" : "No"}, and 0 in ${c.opposite - c.noneIsOne} of the ${c.rows - c.none} rows where it is ${c.counts ? "above 0" : "Yes"}.`;
  const id = found.length === 1 ? `${QUESTION.opposite}:${t.column.id}` : QUESTION.opposite;
  const others = list(found.slice(1).map((f) => `"${f.t.column.label}"`), 6);
  const all = rec.ask({
    id,
    columnId: found.length === 1 ? t.column.id : null,
    question: found.length === 1 ? `${said} So 1 may mean No here. What does it mean?` : `${said} The same is true of ${others}, each against its own column. So 1 may mean No in them. What does it mean?`,
    options: [ANSWER.oneIsNo, ANSWER.oneIsYes, ANSWER.other],
    assumed: 'Nothing was assumed. The tables will say "code 0" and "code 1" until you answer.',
  });
  for (const { t: x } of found) {
    const reply = all ?? rec.answer(`${QUESTION.opposite}:${x.column.id}`) ?? rec.answer(QUESTION.opposite);
    if (reply === ANSWER.oneIsNo || reply === ANSWER.oneIsYes) pending.assumed.delete(x.column.id);
    else pending.assumed.add(x.column.id);
    x.column.levels = reply === ANSWER.oneIsNo ? [{ value: 1, label: "No" }, { value: 0, label: "Yes" }] : [0, 1].map((v) => ({ value: v, label: reply === ANSWER.oneIsYes ? (v ? "Yes" : "No") : `code ${v}` }));
  }
}

/** Ids travel further than labels, so a phone number or email in a heading must not get into one. */
const withoutContacts = (s: string) => s.replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, " ").replace(/\d(?:[\s-]?\d){7,}/g, " ");

const NOTE_WORDS: Record<string, string> = {
  title_row: "are titles or notes above the table",
  row_above_table: "sit above the patient table with empty rows between",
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
    const rows = notes.flatMap((n) => (n.row === null ? [] : [n.row + 1]));
    const what = rows.length === notes.length ? `Rows ${ranges(rows)} ${NOTE_WORDS[rule]}, so they were left out.` : `${notes.length} columns ${NOTE_WORDS[rule]}, so they were left out: ${list(notes.map((n) => cellText(n.before)).filter(Boolean), 12)}.`;
    out.push(wide(rule, null, what, notes.some((n) => n.needsReview)));
  }
  return out;
}

/** "Demographic data Age" is "Age": a banner that only names a part of the form says nothing about the column. */
const PART = "(socio ?-?demographic|demographic|laboratory|lab|clinical|personal|patient|general|basic|baseline)\\s*(data|details?|profile|information|parameters|variables|investigations?|features?|examination|characteristics)";
const BANNER = new RegExp(`^${PART}(\\s*(and|&|/)\\s*${PART})?\\s*[:-]?\\s+(?!(and|or|of|&)\\b)(?=\\S)`, "i");
function shortLabels(columns: TableColumn[]): string[] {
  const cut = columns.map((c) => c.label.replace(BANNER, ""));
  const times = new Map<string, number>();
  for (const l of cut) times.set(l.toLowerCase(), (times.get(l.toLowerCase()) ?? 0) + 1);
  // One word such as "No" or "Type" needs its banner.
  return columns.map((c, i) => (times.get(cut[i].toLowerCase()) === 1 && /\p{L}{2}/u.test(cut[i]) && !/^(no|number|type|other|others|score|grade|total|date|duration|yes|status|normal|abnormal|present|absent)\.?$/i.test(cut[i]) ? cut[i] : c.label));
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

/** Runs rated from 0 to 10, where a column that happens to miss a mark is still a score. */
function scoredColumns(table: Table, series: Set<number>): Set<number> {
  const stem = (c: TableColumn) => squash(c.heading || c.label).replace(/\d+/g, "#");
  const groups = new Map<string, number[]>();
  for (const i of series) groups.set(stem(table.columns[i]), [...(groups.get(stem(table.columns[i])) ?? []), i]);
  const out = new Set<number>();
  for (const at of groups.values()) {
    const seen = at.map((i) => new Set(table.rows.map((r) => r.cells[i] ?? null).filter((v) => v !== null)));
    const long = seen.every((s) => s.size >= 5 && [...s].every((v) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 10));
    if (long && new Set(seen.flatMap((s) => [...s])).size > 9) at.forEach((i) => out.add(i));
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

/** Ages, shares and lengths of time that nobody can have. The value stays; the person decides. */
function flagImpossible(typed: TypedColumn[], ctx: Context): void {
  for (const { column, values } of typed) {
    if (column.kind !== "continuous" && column.kind !== "ordinal") continue;
    const cannotBe = impossibleIn(column.label, column.unit, values);
    if (!cannotBe) continue;
    values.forEach((v, at) => {
      const reason = typeof v === "number" ? cannotBe(v) : null;
      if (reason) ctx.rec.change({ rule: "impossible_value", at, columnId: column.id, before: v, after: v, needsReview: true, reason });
    });
  }
}

/** Diastolic above systolic. */
function checkPairs(typed: TypedColumn[], ctx: Context): void {
  const ids = typed.filter((t) => t.column.kind === "continuous").map((t) => t.column.id);
  for (const d of typed) {
    if (d.column.kind !== "continuous" || !/diastolic|dbp|(^|_)dia(_|$)/.test(d.column.id)) continue;
    const s = typed.find((t) => t.column.id === systolicOf(ids, d.column.id));
    // Below zero they are changes in pressure, which need not keep an order.
    if (!s || [s, d].some((t) => t.values.filter((v) => typeof v === "number" && v < 0).length > 1)) continue;
    d.values.forEach((v, at) => {
      const top = s.values[at];
      if (typeof v !== "number" || typeof top !== "number" || v < top) return;
      if (v === top) ctx.rec.change({ rule: "diastolic_equals_systolic", at, columnId: d.column.id, before: v, after: v, needsReview: true, reason: `The diastolic and systolic pressures are both ${v}. They were left as typed; please check the case sheet.` });
      else ctx.rec.change({ rule: "diastolic_above_systolic", at, columnId: d.column.id, before: v, after: v, needsReview: true, reason: `The diastolic pressure (${v}) is above the systolic (${top}).` });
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

/** Copies, near copies and repeat visits. Returns the visits when the user wants them on one row. */
function checkRepeats(typed: TypedColumn[], ctx: Context, origins: { row: number }[]): Visits | null {
  const { rec } = ctx;
  const n = origins.length;
  const id = typed.find((t) => t.column.kind === "id");
  const groups = identicalRows(typed, n);
  const pairs = groups.flatMap((g) => g.slice(1).map((at) => ({ at, of: g[0] }))).sort((a, b) => a.at - b.at);
  const named = (rows: { at: number; of: number }[]) => list(rows.map((p) => `${origins[p.at].row} (as row ${origins[p.of].row})`), 40);
  for (const p of pairs) rec.change({ rule: "duplicate_row", at: p.at, columnId: null, before: null, after: null, needsReview: true, reason: `Row ${origins[p.at].row} is the same as row ${origins[p.of].row} in every column. Both were kept; if it is the same patient, delete one.`, many: (k) => `${k} rows are the same as an earlier row in every column: ${named(pairs)}. All were kept; if they are the same patients, delete the copies.` });
  const alike = alikeRows(typed, n, groups).map((a) => ({ ...a, of: a.like }));
  for (const p of alike) rec.change({ rule: "similar_row", at: p.at, columnId: null, before: null, after: null, needsReview: true, reason: `Row ${origins[p.at].row} has the same values as row ${origins[p.of].row} in ${p.same} of ${p.compared} measured columns${id ? `, though "${id.column.label}" is different` : ""}. Both were kept; please check whether it is the same patient.`, many: (k) => `${k} rows have nearly the same measurements as an earlier row: ${named(alike)}. All were kept; please check whether they are the same patients.` });
  if (!id) return null;
  const by = new Map<string | number, number[]>();
  id.values.forEach((v, at) => {
    if (v !== null) by.set(v, [...(by.get(v) ?? []), at]);
  });
  const twice = [...by].filter(([, at]) => at.length > 1);
  if (twice.length === 0) return null;
  // Cases 1 to 50, then controls 1 to 50: the numbering starts again.
  const part = typed.find((t) => t.column.sourceIndex === -1 && /^(section|sheet)$/.test(t.column.id));
  const numbered = part ? new Set(id.values.map((v, at) => JSON.stringify([v, part.values[at]]))) : null;
  const restarts = part !== undefined && numbered?.size === n && id.values.every((v) => typeof v === "number" && v <= n);
  if (restarts || twice.length >= by.size * 0.3) {
    const found = findVisits(typed, id);
    const visits = found ? ANSWER.long : "They are repeat visits or repeat measurements";
    const others = ANSWER.strangers;
    if (found) {
      const reply = rec.ask({
        id: QUESTION.visits,
        columnId: id.column.id,
        question: `The same "${id.column.label}" appears on more than one row for ${twice.length} of ${by.size} patients, once for each "${found.visit.column.label}" (${list(found.points.map((p) => p.label), 6)}). Most tables and tests need one row per patient. How should the rows be read?`,
        options: [ANSWER.wide, ANSWER.long, others],
        assumed: restarts ? `${others}, because the numbering starts again in each ${part.column.label.toLowerCase()}.` : `${ANSWER.long}. Nothing was moved, so comparisons would count each visit as a patient until you choose.`,
      });
      if (reply === ANSWER.wide) return found;
      return separate(reply ?? (restarts ? others : visits));
    }
    const reply = rec.ask({
      id: "repeat_rows",
      columnId: id.column.id,
      question: `The same "${id.column.label}" appears on more than one row for ${twice.length} of ${by.size} numbers. Why?`,
      options: [visits, others],
      assumed: restarts ? `${others}, because the numbering starts again in each ${part.column.label.toLowerCase()}.` : `${visits} of the same patient.`,
    });
    return separate(reply ?? (restarts ? others : visits));
  }
  for (const [v, at] of twice) {
    for (const k of at.slice(1)) rec.change({ rule: "duplicate_id", at: k, columnId: id.column.id, before: v, after: v, needsReview: true, reason: `"${id.column.label}" ${v} is also on row ${origins[at[0]].row}. Both rows were kept; please check whether it is the same patient.` });
  }
  return null;

  function separate(answer: string): null {
    if (!id || answer !== ANSWER.strangers) return null;
    const ok = rec.change({ rule: "id_made_unique", at: null, columnId: id.column.id, before: null, after: null, reason: `Different patients share the same "${id.column.label}", so ${restarts && part ? `the ${part.column.label.toLowerCase()} name` : "the row number"} was added to it.`, needsReview: true });
    if (ok) id.values = id.values.map((v, at) => (v === null ? null : `${restarts && part ? part.values[at] : `row ${origins[at].row}`}: ${v}`));
    return null;
  }
}

/** Categories that are still numbers, or that were given names nobody confirmed. */
function isUnexplained(column: Column, assumed: Set<string>): boolean {
  if (column.kind !== "binary" && column.kind !== "nominal" && column.kind !== "ordinal") return false;
  if (assumed.has(column.id)) return true;
  const levels = column.levels ?? [];
  return levels.length > 0 && levels.every((l) => /^(code )?-?\d+(\.\d+)?$/.test(l.label) && l.label.replace("code ", "") === String(l.value));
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
    rec.ask({ id: QUESTION.zeroOne, columnId: null, question: `${quoted(pending.zeroOne.map((p) => p.label))} ${s(pending.zeroOne.map((p) => p.label), "uses", "use")} 0 and 1 with no key. What do they mean?`, options: [ANSWER.oneIsYes, ANSWER.oneIsNo, ANSWER.other], assumed: ANSWER.oneIsYes });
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
