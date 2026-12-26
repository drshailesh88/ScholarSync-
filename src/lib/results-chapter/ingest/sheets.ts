/** Choosing the patient sheet, and putting together sheets that belong together. */
import type { Cell } from "../types";
import { collectKeys, parseKey, type Key, type NamedKey } from "./legend";
import { readTable, type KeepRow, type LeftRow, type RowWords, type Table, type TableColumn, type TableRow } from "./layout";
import { headingWords, yesNo, sexWord, isSexHeading, isGroupHeading } from "./lexicon";
import { IngestError, type ReadWorkbook } from "./meta";
import type { Recorder } from "./recorder";
import { cellText, count, list, ranges, squash } from "./text";
import { isMissingText } from "./values";

const PATIENT_SHEET = /master|chart|data|raw|patient|cases?|subject|participant|respon/i;
const OTHER_SHEET = /code ?book|\bkey\b|\bcodes?\b|coding|legend|dictionary|variables?|labels?|abbrev|read ?me|information|notes?\b|description/i;
const RESULT_SHEET = /summary|pivot|analysis|results?|graph|figure|fig\b|table|stat|output|anova|chart ?\d/i;

export const SHEET_QUESTION = { choice: "sheet_choice", stack: "stack_sheets", join: "join_sheets" } as const;

const filled = (t: Table) => t.rows.reduce((n, r) => n + r.cells.filter((v) => v !== null).length, 0);
const nameOf = (c: TableColumn) => squash(c.heading || c.label) || squash(c.label);

/** Headings that only a table of results has. */
const RESULT_HEADING = /^(auc|fpr|tpr|threshold|cut ?off|sensitivity|specificity|ppv|npv|ppv|p|p[ -]?(value|delong|mannwhitney).*|pr\(.*|q|fdr.*|bonferroni.*|ci|ci ?95|95 ?% ?ci|ci[ -](low|high|lower|upper).*|lower|upper|ll|ul|hr|or|rr|odds ratio|hazard ratio|coef(ficient)?|estimate|beta|se|std error|standard error|mean.*|median.*|sd|std.*|iqr|n|count|freq(uency)?|percent(age)?|%|chi.*|t|z|f|df|statistic|model|comparison|variable|marker|protein|gene|fold ?change.*|net ?benefit.*|predicted.*|observed.*|.*[_ ](p|auc|sd|mean|nr|r|n))$/i;
const CLINICAL = /\b(age|sex|gender|bmi|height|weight|diagnosis|stage|grade|treatment|group|outcome|smoking|smoker|diabetes|dm|htn|hypertension|hb|hemoglobin|haemoglobin|sbp|dbp|admission|discharge|surgery|parity|occupation|religion|education|residence|comorbidit\w*|symptoms?|duration|response|survival)\b/;

const isResults = (t: Table) => {
  const names = t.columns.filter((c) => !c.unnamed);
  return names.length >= 3 && names.filter((c) => RESULT_HEADING.test(c.label.trim())).length >= names.length * 0.4 && !t.columns.some((c, i) => LINK.test(headingWords(c.label)) && isUnique(t, i));
};
const isUnique = (t: Table, i: number) => {
  const vs = t.rows.map((r) => cellText(r.cells[i])).filter(Boolean);
  return vs.length >= t.rows.length * 0.9 && new Set(vs).size === vs.length;
};
/** One column per patient (S001, S002, S003…): its headings are patients, not variables. */
const isTurned = (t: Table) => {
  const stems = t.columns.map((c) => squash(c.heading || c.label)).filter((n) => /\d/.test(n)).map((n) => n.replace(/\d+/g, "#"));
  const usual = Math.max(0, ...[...count(stems).values()]);
  return t.columns.length >= 8 && t.rows.length < t.columns.length && usual >= t.columns.length * 0.7;
};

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
  if (isResults(t)) w *= 0.2;
  if (t.columns.length === 1) w *= 0.1;
  if (isTurned(t)) w *= 0.3;
  // One row per patient, with a number for each and the usual clinical facts.
  if (t.rows.length >= 5 && t.columns.some((c, i) => i < 4 && LINK.test(headingWords(c.label)) && isUnique(t, i))) w *= 1.3;
  if (t.columns.filter((c) => CLINICAL.test(headingWords(c.label))).length >= 2) w *= 1.5;
  // A codebook lists the headings of another sheet down its first columns.
  for (const o of others) {
    if (o === t || o.columns.length < 5 || isTurned(o)) continue;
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
    headingRows: [main, ...more].flatMap((t) => t.headingRows),
    left: [main, ...more].flatMap((t) => t.left),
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

function join(main: Table, other: Table, link: Link, notPatients?: ReadonlySet<number>): Table {
  const known = new Set(main.columns.map(nameOf));
  const extra = other.columns.map((_, i) => i).filter((i) => i !== link.theirs && !known.has(nameOf(other.columns[i])));
  const by = new Map(other.rows.map((r) => [cellText(r.cells[link.theirs]), r]));
  const mine = new Set(main.rows.map((r) => cellText(r.cells[link.mine])));
  // Patients whom the main sheet does not have.
  const extraRows = other.rows.filter((r) => !mine.has(cellText(r.cells[link.theirs])));
  const reason = extraRows.length === 0 ? "" : `${extraRows.length > 1 ? "Rows" : "Row"} ${ranges(extraRows.map((r) => r.row + 1))} of sheet "${other.sheet}" ${extraRows.length > 1 ? "were" : "was"} left out, because "${main.sheet}" has no patient with ${extraRows.length > 1 ? "those numbers" : "that number"} (${list(extraRows.map((r) => cellText(r.cells[link.theirs]) || "blank"), 6)}).`;
  const missing = extraRows.map((r): LeftRow => ({ sheet: other.sheet, row: r.row, cells: r.cells, likePatient: !notPatients?.has(r.row), rule: "not_in_main_sheet", reason }));
  return {
    ...main,
    headingRows: [...main.headingRows, ...other.headingRows],
    left: [...main.left, ...other.left, ...missing],
    log: [...main.log, ...(missing.length > 0 ? [{ row: null, rule: "not_in_main_sheet", before: null, needsReview: missing.some((m) => m.likePatient), reason }] : [])],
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

export function chooseTable(book: ReadWorkbook, wanted: string | undefined, rec: Recorder, keep: KeepRow, said: (sheet: string) => RowWords): Chosen {
  const tables = book.sheets.map((s) => readTable(s, keep, said(s.name))).filter((t): t is Table => t !== null);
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
      table = join(table, r.t, link, said(r.t.sheet).notPatients);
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
  /** The key was written under this other name, so the match is a guess. */
  guessedFrom?: string;
}

/** Words that many headings share. */
const WEAK = /^(type|types|status|group|grade|score|category|level|total|value|number|date|time|duration|cells?|patients?|cases?|with|from|name)$/;

/** Keys whose name is no heading: "Observer #1 & #2" for Observer #1A to #2B, "Fluid type" for Specimen type. */
function matchLoose(table: Table, out: FoundKeys[], loose: NamedKey[]): void {
  const words = (s: string) => headingWords(s).split(" ").filter((w) => w.length >= 4 && !/\d/.test(w)).map((w) => w.replace(/s$/, ""));
  const fits = (i: number, key: Key) => {
    if (out[i].key || table.columns[i].info?.values) return false;
    const seen = [...new Set(table.rows.map((r) => cellText(r.cells[i])).filter((t) => t !== "" && !isMissingText(t)))];
    // With only two codes many keys would fit.
    return key.size >= 3 && seen.length >= 3 && seen.length >= key.size * 0.6 && seen.every((s) => key.has(s));
  };
  const left = loose.filter((k) => k.key.size >= 3);
  const put = (pick: (i: number, k: NamedKey) => boolean, guess: boolean) => {
    table.columns.forEach((_, i) => {
      const hits = left.filter((k) => fits(i, k.key) && pick(i, k));
      if (hits.length === 1) out[i] = { ...out[i], key: hits[0].key, ...(guess ? { guessedFrom: hits[0].name } : {}) };
    });
  };
  const shared = (i: number, k: NamedKey) => words(table.columns[i].label).filter((w) => words(k.name).includes(w));
  put((i, k) => shared(i, k).some((w) => !WEAK.test(w)), false);
  put((i, k) => shared(i, k).length > 0, true);
  // The same unusual run of codes (0 to 5) as a key that already serves other columns.
  put((i, k) => k.key.size >= 5 && new Set(table.rows.map((r) => cellText(r.cells[i])).filter(Boolean)).size === k.key.size, true);
}

/** A sheet that explains the columns, as against one that holds results under the same names. */
function isCodebook(sheet: { name: string; rows: Cell[][] }, headings: Map<string, number>): boolean {
  if (OTHER_SHEET.test(sheet.name)) return true;
  const named = new Set<string>();
  let explained = 0;
  for (const row of sheet.rows) {
    const cells = row.map((v) => ({ v, t: cellText(v) })).filter((c) => c.t !== "");
    const at = cells.findIndex((c, i) => i < 3 && typeof c.v === "string" && headings.has(squash(c.t)));
    if (at < 0) continue;
    named.add(squash(cells[at].t));
    if (cells.slice(at + 1).some((c) => typeof c.v === "string" && /\p{L}{3}/u.test(c.t) && !headings.has(squash(c.t)))) explained++;
  }
  return named.size >= Math.max(3, headings.size * 0.25) && explained >= named.size * 0.5;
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
  const others = book.sheets.filter((s) => !used.includes(s.name) && s.rows.length <= 3000 && !isData(s.rows));
  const books = others.filter((s) => isCodebook(s, names));
  // Any other sheet may hold a key, but a table of results explains nothing.
  const plainSheets = others.filter((s) => !books.includes(s)).filter((s) => {
    const t = readTable(s);
    return !t || !(isResults(t) || isTurned(t) || (t.headed && t.rows.length >= 5 && t.columns.length >= 5));
  });
  const flat = (sheets: { rows: Cell[][] }[]) => sheets.flatMap((s) => [...s.rows, [] as Cell[]]);
  const isHeading = (t: string) => names.has(squash(t)) || names.has(squash(t.replace(/\([^)]*\)/g, "")));
  const loose: NamedKey[] = [];
  const found = [...collectKeys([...table.outside, [], ...flat(books)], isHeading), ...collectKeys(flat(plainSheets), isHeading).map((k): NamedKey => ({ name: k.name, key: k.key }))];
  for (const k of found) {
    if (!isHeading(k.name)) loose.push(k);
    const at = names.get(squash(k.name)) ?? names.get(squash(k.name.replace(/\([^)]*\)/g, "")));
    if (at === undefined) continue;
    if (k.key.size > 0 && !out[at].key) out[at].key = k.key;
    if (k.description && !out[at].description) out[at].description = k.description;
  }
  matchLoose(table, out, loose);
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
