/** Choosing the patient sheet, and putting together sheets that belong together. */
import type { Cell } from "../types";
import { collectKeys, parseKey, type Key } from "./legend";
import { readTable, type KeepRow, type Table, type TableColumn, type TableRow } from "./layout";
import { yesNo, sexWord, isSexHeading, isGroupHeading } from "./lexicon";
import { IngestError, type ReadWorkbook } from "./meta";
import type { Recorder } from "./recorder";
import { cellText, list, squash } from "./text";

const PATIENT_SHEET = /master|chart|data|raw|patient|cases?|subject|participant|respon/i;
const OTHER_SHEET = /code ?book|\bkey\b|\bcodes?\b|coding|legend|dictionary|variables?|labels?|abbrev|read ?me|information|notes?\b|description/i;
const RESULT_SHEET = /summary|pivot|analysis|results?|graph|figure|fig\b|table|stat|output|anova|chart ?\d/i;

export const SHEET_QUESTION = { choice: "sheet_choice", stack: "stack_sheets", join: "join_sheets" } as const;

const filled = (t: Table) => t.rows.reduce((n, r) => n + r.cells.filter((v) => v !== null).length, 0);
const nameOf = (c: TableColumn) => squash(c.heading || c.label) || squash(c.label);

/** How much a sheet looks like the list of patients. */
function weight(t: Table, others: Table[]): number {
  let w = filled(t);
  if (/master/i.test(t.sheet)) w *= 3;
  else if (OTHER_SHEET.test(t.sheet)) w *= 0.1;
  else if (RESULT_SHEET.test(t.sheet) && !/data/i.test(t.sheet)) w *= 0.3;
  else if (/data ?set|main|raw/i.test(t.sheet)) w *= 1.6;
  else if (PATIENT_SHEET.test(t.sheet)) w *= 1.3;
  if (t === others[0]) w *= 1.2;
  if (t.hidden) w *= 0.1;
  if (!t.headed) w *= 0.5;
  // A codebook lists the headings of another sheet down its first columns.
  for (const o of others) {
    if (o === t || o.columns.length < 5) continue;
    const names = new Set(o.columns.map(nameOf));
    const hits = new Set<string>();
    for (const r of t.rows) for (const v of r.cells.slice(0, 3)) if (typeof v === "string" && names.has(squash(v))) hits.add(squash(v));
    if (hits.size >= o.columns.length * 0.4) w *= 0.02;
  }
  return w;
}

function alike(a: Table, b: Table): number {
  const x = new Set(a.columns.map(nameOf));
  const y = new Set(b.columns.map(nameOf));
  const both = [...x].filter((n) => y.has(n)).length;
  const least = Math.min(x.size, y.size);
  // The case sheet often has a few more columns than the control sheet.
  if (both >= 5 && both >= least * 0.9 && both >= Math.max(x.size, y.size) * 0.5) return 0.8;
  return both / Math.max(x.size, y.size);
}

const ARM = /control|cases?\b|patients?\b|healthy|group|cohort|placebo|treat|intervention|\barm\b/i;

/** "Control group" and "Drug group": different people, though one sheet has more columns. */
function armSheets(a: Table, b: Table): boolean {
  if (!ARM.test(a.sheet) || !ARM.test(b.sheet) || b.rows.length < 5) return false;
  const y = new Set(b.columns.map(nameOf));
  return new Set(a.columns.map(nameOf).filter((n) => y.has(n))).size >= 5;
}

/** Same patients typed twice, perhaps with codes in one sheet and words in the other. */
function isCopy(a: Table, b: Table): boolean {
  if (Math.abs(a.rows.length - b.rows.length) > Math.max(2, a.rows.length * 0.1)) return false;
  const at = new Map(b.columns.map((c, i) => [nameOf(c), i]));
  let same = 0;
  let seen = 0;
  a.columns.forEach((c, i) => {
    const j = at.get(nameOf(c));
    if (j === undefined) return;
    const xs = a.rows.map((r) => r.cells[i]);
    if (new Set(xs).size < 5) return;
    const ys = new Set(b.rows.map((r) => String(r.cells[j])));
    // Row numbers agree between any two sheets.
    if (xs.every((x, k) => typeof x === "number" && (k === 0 || x === (xs[k - 1] as number) + 1))) return;
    let run = 0;
    a.rows.forEach((r, k) => {
      const other = b.rows[k]?.cells[j];
      if (r.cells[i] !== null && r.cells[i] === other) run++;
    });
    seen++;
    if (run >= a.rows.length * 0.7 && ys.size >= 5) same++;
  });
  return seen >= 2 && same >= seen * 0.6;
}

function stack(main: Table, more: Table[]): Table {
  const columns = [...main.columns];
  const rows: TableRow[] = main.rows.map((r) => ({ ...r }));
  for (const t of more) {
    const used = new Set<number>();
    const place = t.columns.map((c) => {
      let at = columns.findIndex((k, i) => !used.has(i) && nameOf(k) === nameOf(c));
      if (at < 0) at = columns.push({ ...c, index: -1 }) - 1;
      used.add(at);
      return at;
    });
    for (const r of t.rows) {
      const cells: Cell[] = [];
      r.cells.forEach((v, i) => (cells[place[i]] = v));
      rows.push({ ...r, cells });
    }
  }
  const sheet: TableColumn = { index: -1, heading: "Sheet", label: "Sheet", key: null, info: null, unnamed: false };
  return {
    ...main,
    columns: [...columns, sheet],
    rows: rows.map((r) => ({ ...r, cells: [...columns.map((_, i) => r.cells[i] ?? null), r.sheet.trim()] })),
    outside: [...main.outside, ...more.flatMap((t) => t.outside)],
    log: [main, ...more].flatMap((t) => t.log.map((n) => ({ ...n, reason: `${n.reason.replace(/\.$/, "")} (sheet "${t.sheet}").` }))),
  };
}

const LINK = /(^| )(id|no|number|code|record|uhid|mrn|s ?no|sr ?no|sl ?no|serial|case|patients?|subject\w*|participants?)( |$)|id$|no$/;

interface Link {
  mine: number;
  theirs: number;
  /** Plain 1, 2, 3… says little about who is who. */
  serial: boolean;
}
function findLink(main: Table, other: Table): Link | null {
  let best: Link | null = null;
  main.columns.forEach((c, i) => {
    const name = nameOf(c);
    if (!name || !LINK.test(c.label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim())) return;
    const j = other.columns.findIndex((o) => nameOf(o) === name);
    if (j < 0) return;
    const a = main.rows.map((r) => cellText(r.cells[i])).filter(Boolean);
    const b = other.rows.map((r) => cellText(r.cells[j])).filter(Boolean);
    const sb = new Set(b);
    const sa = new Set(a);
    if (sa.size !== a.length || sb.size !== b.length || a.length < 5) return;
    const common = a.filter((x) => sb.has(x)).length;
    if (common < Math.min(a.length, b.length) * 0.8 || common < a.length * 0.5) return;
    const link = { mine: i, theirs: j, serial: a.every((x, k) => /^\d+$/.test(x) && (k === 0 || Number(x) - Number(a[k - 1]) === 1)) };
    if (!best || (best.serial && !link.serial)) best = link;
  });
  return best;
}

function join(main: Table, other: Table, link: Link): Table {
  const known = new Set(main.columns.map(nameOf));
  const extra = other.columns.map((_, i) => i).filter((i) => i !== link.theirs && !known.has(nameOf(other.columns[i])));
  const by = new Map(other.rows.map((r) => [cellText(r.cells[link.theirs]), r]));
  return {
    ...main,
    columns: [...main.columns, ...extra.map((i) => ({ ...other.columns[i], index: -1 }))],
    rows: main.rows.map((r) => {
      const o = by.get(cellText(r.cells[link.mine]));
      return { ...r, cells: [...r.cells, ...extra.map((i) => o?.cells[i] ?? null)] };
    }),
    outside: [...main.outside, ...other.outside],
  };
}

export interface Chosen {
  table: Table;
  /** Sheets whose patients are in the table. */
  used: string[];
}

export function chooseTable(book: ReadWorkbook, wanted: string | undefined, rec: Recorder, keep: KeepRow): Chosen {
  const tables = book.sheets.map((s) => readTable(s, keep)).filter((t): t is Table => t !== null);
  if (tables.length === 0) throw new IngestError("empty", "No table of patients was found in this file. Each patient should be one row, with headings in the row above.");
  const ranked = tables.map((t) => ({ t, w: weight(t, tables) })).sort((a, b) => b.w - a.w);
  const names = ranked.map((r) => r.t.sheet);
  const pick = wanted ?? rec.answer(SHEET_QUESTION.choice) ?? undefined;
  const main = ranked.find((r) => r.t.sheet === pick) ?? ranked[0];
  const forced = main.t.sheet === pick;
  let table = main.t;
  const used = [table.sheet];
  const rest = ranked.filter((r) => r !== main && !r.t.hidden && r.t.rows.length >= 2);

  // Cases in one sheet, controls in the next.
  const twins = rest.filter((r) => !/re-?test|pilot/i.test(r.t.sheet) && main.t.columns.length >= 3 && main.t.headed && r.t.headed && (alike(main.t, r.t) >= 0.8 || armSheets(main.t, r.t)) && !isCopy(main.t, r.t));
  if (twins.length > 0 && !(forced && wanted !== undefined)) {
    const together = "Put them together";
    const all = [main, ...twins].map((r) => r.t).sort((a, b) => tables.indexOf(a) - tables.indexOf(b));
    const reply = rec.ask({
      id: SHEET_QUESTION.stack,
      columnId: "sheet",
      question: `The sheets ${list(all.map((t) => `"${t.sheet}"`))} share their headings. Should their patients go into one table?`,
      options: [together, `Use only "${main.t.sheet}"`],
      assumed: `${together}. A column called Sheet says where each patient came from.`,
    });
    if (reply === null || reply === together) {
      table = stack(all[0], all.slice(1));
      used.splice(0, 1, ...all.map((t) => t.sheet));
    }
  }

  // The same patients spread over several sheets.
  if (used.length === 1) {
    const serial: string[] = [];
    for (const r of rest) {
      if (isCopy(main.t, r.t) || alike(main.t, r.t) >= 0.8 || RESULT_SHEET.test(r.t.sheet)) continue;
      const link = findLink(table, r.t);
      if (!link || r.t.columns.length < 2) continue;
      if (link.serial && rec.answer(SHEET_QUESTION.join) !== "Match them by number") {
        serial.push(r.t.sheet);
        continue;
      }
      table = join(table, r.t, link);
      used.push(r.t.sheet);
      table.log.push({ row: null, rule: "sheets_joined", before: null, needsReview: true, reason: `The columns of sheet "${r.t.sheet}" were added by matching "${table.columns[link.mine].label}" in both sheets.` });
    }
    if (serial.length > 0) {
      rec.ask({
        id: SHEET_QUESTION.join,
        columnId: null,
        question: `The ${serial.length > 1 ? "sheets" : "sheet"} ${list(serial.map((s) => `"${s}"`))} may describe the same patients as "${main.t.sheet}". Is number 1 the same patient in each sheet?`,
        options: ["Match them by number", `Use only "${main.t.sheet}"`],
        assumed: `Use only "${main.t.sheet}".`,
      });
    }
  }

  const rivals = rest.filter((r) => !used.includes(r.t.sheet) && (r.w >= main.w * 0.25 || (r.t.rows.length >= 5 && r.t.columns.length >= 5 && alike(main.t, r.t) >= 0.25)) && !isCopy(main.t, r.t));
  if (rivals.length > 0 && !forced) {
    rec.ask({
      id: SHEET_QUESTION.choice,
      columnId: null,
      question: `This file has more than one sheet that could be the Master Chart. Which one lists your patients?`,
      options: names.filter((n) => n === main.t.sheet || rivals.some((r) => r.t.sheet === n)).slice(0, 8),
      assumed: main.t.sheet,
    });
  }
  return { table, used };
}

export interface FoundKeys {
  key: Key | null;
  description?: string;
}

/** Finds the key of each column in the notes around the table and on other sheets. */
export function findKeys(book: ReadWorkbook, chosen: Chosen): FoundKeys[] {
  const { table, used } = chosen;
  const names = new Map<string, number>();
  table.columns.forEach((c, i) => {
    for (const n of [squash(c.label), squash(c.heading)]) if (n && !names.has(n)) names.set(n, i);
  });
  const out: FoundKeys[] = table.columns.map((c) => ({ key: c.key }));
  // Another sheet of patients under the same headings is not a key.
  const isData = (rows: Cell[][]) => rows.slice(0, 8).some((r, i) => rows.length - i > 12 && r.filter((v) => typeof v === "string" && names.has(squash(v))).length >= Math.max(3, table.columns.length * 0.4));
  const outside = [...table.outside, ...book.sheets.filter((s) => !used.includes(s.name) && s.rows.length <= 3000 && !isData(s.rows)).flatMap((s) => [...s.rows, [] as Cell[]])];
  for (const k of collectKeys(outside, (t) => names.has(squash(t)) || names.has(squash(t.replace(/\([^)]*\)/g, ""))))) {
    const at = names.get(squash(k.name)) ?? names.get(squash(k.name.replace(/\([^)]*\)/g, "")));
    if (at === undefined) continue;
    if (k.key.size > 0 && !out[at].key) out[at].key = k.key;
    if (k.description && !out[at].description) out[at].description = k.description;
  }
  // A key that names no column: "1=Male, 2=Female" or "0=No, 1=Yes" says enough.
  for (const row of table.outside) {
    for (const v of row) {
      if (typeof v !== "string") continue;
      const key = parseKey(v);
      if (!key || key.size !== 2) continue;
      const labels = [...key.values()];
      const sex = labels.every((l) => sexWord(l) !== null);
      const yn = labels.every((l) => yesNo(l) !== 0);
      if (!sex && !yn) continue;
      table.columns.forEach((c, i) => {
        if (out[i].key || isSexHeading(c.label) !== sex || (yn && isGroupHeading(c.label))) return;
        const seen = new Set(table.rows.map((r) => r.cells[i]).filter((x) => x !== null).map(String));
        if (seen.size > 0 && [...seen].every((s) => key.has(s))) out[i].key = key;
      });
    }
  }
  return out;
}
