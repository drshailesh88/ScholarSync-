/**
 * Finding the patient table inside a sheet: which rows are titles, headings,
 * units and keys, where the patients start and stop, and what to leave out.
 */
import type { Cell } from "../types";
import type { ColumnInfo, MergedRange, ReadSheet } from "./meta";
import { parseKey, splitHeadingKey, type Key, keyOfLines, parseEntry, sideKey } from "./legend";
import { cellText, columnLetter, count, plain, quantile, squash } from "./text";
import { asUnit, isMissingText, isTimeUnit, ISO_DATE, parseDate, parseNumber, parsePair } from "./values";

export interface TableColumn {
  /** Zero-based column in the sheet; -1 for a column this module added. */
  index: number;
  /** Everything written above the column, joined. */
  heading: string;
  label: string;
  unit?: string;
  key: Key | null;
  info: ColumnInfo | null;
  /** True when the sheet gave the column no name. */
  unnamed: boolean;
}

export interface TableRow {
  sheet: string;
  /** Zero-based row in the sheet. */
  row: number;
  /** One cell per entry of `columns`. */
  cells: Cell[];
}

/** Something done to the sheet as a whole; becomes a CleaningChange. */
export interface LayoutNote {
  row: number | null;
  rule: string;
  reason: string;
  before: Cell;
  needsReview: boolean;
}

export interface Table {
  sheet: string;
  hidden: boolean;
  columns: TableColumn[];
  rows: TableRow[];
  /** Text around the table, where keys are often written. */
  outside: Cell[][];
  log: LayoutNote[];
  headed: boolean;
}

/** Whether the user asked to undo this row-level decision. */
export type KeepRow = (rule: string, row: number) => boolean;

const SUMMARY = /^(?!mode of|count of|range of|mean of)(grand total|sub ?total|total|sum|mean|average|avg|median|mode|s\.? ?d\.?|std\.?( ?dev\w*\.?)?|stdev\w*|standard dev\w*|s\.? ?e\.? ?m?\.?|standard error|variance|min(imum)?|max(imum)?|range|count|percent(age)?s?|iqr|quartile ?\d?|p[ -]?values?|coefficient of variation|cv|confidence interval|95% ?ci|mean ?(±|\+\/-|\+-|and) ?s\.?d\.?)\s*([:=].*|\(.*\)|[±%].*|of .{1,20}|age|score|value)?$/i;

const isNumberish = (v: Cell): boolean => {
  if (typeof v === "number" || typeof v === "boolean") return true;
  if (typeof v !== "string") return false;
  return ISO_DATE.test(v) || parseNumber(v) !== null || parsePair(v) !== null || parseDate(v, "dmy") !== null;
};
const isBlank = (v: Cell | undefined): boolean => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

interface ColumnShape {
  filled: number;
  /** Mostly numbers or dates. */
  numeric: boolean;
  /** Words that recur, so an unfamiliar word stands out. */
  words: Map<string, number> | null;
}

function shapes(rows: Cell[][], width: number): ColumnShape[] {
  return Array.from({ length: width }, (_, c) => {
    const texts: string[] = [];
    let numbers = 0;
    let filled = 0;
    for (const row of rows) {
      const v = row[c];
      if (isBlank(v)) continue;
      filled++;
      if (typeof v === "string" && isMissingText(v)) continue;
      if (isNumberish(v)) numbers++;
      else texts.push(squash(cellText(v)));
    }
    if (numbers >= texts.length * 1.5 && numbers > 0) return { filled, numeric: true, words: null };
    const words = count(texts);
    const repeated = texts.filter((t) => (words.get(t) ?? 0) > 1).length;
    return { filled, numeric: false, words: texts.length > 0 && repeated >= texts.length * 0.6 ? words : null };
  });
}

/** Above zero for a patient row, below zero for a heading. */
function patientScore(row: Cell[], shape: ColumnShape[]): number {
  let score = 0;
  row.forEach((v, c) => {
    if (isBlank(v) || (typeof v === "string" && isMissingText(v))) return;
    const s = shape[c];
    if (s.numeric) score += isNumberish(v) ? 1 : -1;
    else if (s.words) {
      if (typeof v !== "string") score += 0.2;
      else if ((s.words.get(squash(v)) ?? 0) > 1) score += 1;
      // ">60" in a column of bands such as "20-40".
      else score += isNumberish(v) ? 0.2 : -1;
    }
  });
  return score;
}

const filledIn = (row: Cell[]) => row.reduce<number>((n, v) => n + (isBlank(v) ? 0 : 1), 0);

/** Pulls "(mg/dl)" or "in cm" off a heading. */
export function splitUnit(label: string): { label: string; unit?: string } {
  const parts = [...label.matchAll(/[([]([^()[\]]*)[)\]]?/g)].reverse();
  for (const m of parts) {
    const inner = m[1].trim();
    const unit = /^[a-z]$/i.test(inner) ? (/^(g|m|l)$/i.test(inner) ? (asUnit(inner.toLowerCase()) ?? undefined) : undefined) : asUnit(inner);
    if (!unit) continue;
    const rest = plain(`${label.slice(0, m.index)} ${label.slice(m.index + m[0].length)}`).replace(/[\s,:_-]+$/, "");
    if (rest) return { label: rest, unit };
  }
  const tail = /^(.+?)(\s+in\s+|\s*,\s*|[\s_-]+)([^\s,()]+(?:\s*\/\s*[^\s()]+)*|mm hg)$/i.exec(label);
  if (tail) {
    const unit = tail[3].length > 1 ? asUnit(tail[3]) : null;
    const rest = tail[1].trim();
    if (unit && !/\b(of|per|no|number|total|the|last|first|in|and|at|after|each|or|than|to|by)\.?$|\d$/i.test(rest)) {
      const said = /in|,/i.test(tail[2]);
      const clear = /\/|^(cm|kg|kgs|mmhg|mm hg|kg\/m|bpm)/i.test(tail[3]);
      if (said || clear || (isTimeUnit(unit) && /^(pt |patient'?s? )?(age|duration|los|follow[ -]?up)$/i.test(rest))) return { label: rest, unit };
    }
  }
  return { label };
}

export function tidyHeading(raw: string): string {
  return plain(raw.replace(/_+/g, " ").replace(/^\s*[\u2460-\u2473]\s*/, "").replace(/\s*[=+]\s*[A-Z]{1,2}\d+[A-Z\d/*^:+()-]*[a-z]?\s*$/, "")).replace(/^[\s:;,.*-]+|[\s:;,*-]+$/g, "");
}

interface Heading {
  heading: string;
  unit?: string;
  key: Key | null;
}

/** "Female:1". "1. Treatment" is a section, not a key. */
const isKeyEntry = (t: string) => /[:=]/.test(t) && parseEntry(t) !== null;

/** Joins stacked headings; a wide heading covers the columns beneath it. */
function readHeadings(sheet: ReadSheet, headingRows: number[], main: number, from: number, to: number): Heading[] {
  const merges = sheet.meta?.merges ?? [];
  const mergeAt = (r: number, c: number): MergedRange | undefined => merges.find((m) => m.top <= r && m.bottom >= r && m.left <= c && m.right >= c);
  // "Female:1" over "Male:2" under a heading is its key.
  const listed = Array.from({ length: to }, (_, c) => (isBlank(sheet.rows[main]?.[c]) ? null : keyOfLines(headingRows.filter((r) => r > main).map((r) => cellText(sheet.rows[r][c])).filter((t) => t !== ""))));
  const at = (r: number, c: number): Cell => (r > main && listed[c] ? null : (sheet.rows[r][c] ?? null));
  const kinds = headingRows.map((r): "label" | "unit" | "key" | "range" => {
    const cells = sheet.rows[r].map((_, c) => cellText(at(r, c))).slice(from, to).filter((t) => t !== "");
    if (r === headingRows[0] || cells.length === 0) return "label";
    if (cells.filter((t) => asUnit(t)).length >= cells.length * 0.6) return "unit";
    if (cells.filter((t) => parseKey(t)).length >= cells.length * 0.5) return "key";
    if (cells.length > 1 && cells.filter((t) => /^[<>]?\s*\d+(\.\d+)?\s*-\s*\d+(\.\d+)?$/.test(t)).length >= cells.length * 0.7) return "range";
    return "label";
  });
  const parts: { text: string; top: number; left: number }[][] = Array.from({ length: to }, () => []);
  const out: Heading[] = Array.from({ length: to }, (_, c) => ({ heading: "", key: listed[c] }));
  headingRows.forEach((r, i) => {
    const row = sheet.rows[r].map((_, c) => at(r, c));
    if (kinds[i] !== "label") {
      for (let c = from; c < to; c++) {
        const t = cellText(row[c]);
        if (t === "") continue;
        if (kinds[i] === "unit") {
          const u = asUnit(t);
          if (u) out[c].unit = u;
        } else if (kinds[i] === "key") {
          // "A = drug 1" in one heading row and "B = drug 2" in the next are one key.
          const above = parts[c][parts[c].length - 1];
          if (above && parseKey(above.text)) parts[c].push({ text: t, top: r, left: c });
          else out[c].key = parseKey(t);
        }
      }
      return;
    }
    const anyMerge = merges.some((m) => m.top <= r && m.bottom >= r && m.right > m.left);
    const lower = headingRows.slice(i + 1).filter((_, k) => kinds[i + 1 + k] === "label");
    let first = true;
    for (let c = from; c < to; c++) {
      const t = cellText(row[c]);
      if (t === "") continue;
      const merge = mergeAt(r, c);
      let end = c;
      if (merge && merge.right > merge.left) end = Math.min(merge.right, to - 1);
      else if (!merge && !(first && i === 0 && !anyMerge) && lower.some((l) => !isBlank(sheet.rows[l][c]))) {
        // No merge to go by: cover blank cells that have a heading of their own below.
        while (end + 1 < to && isBlank(row[end + 1]) && !mergeAt(r, end + 1) && lower.some((l) => !isBlank(sheet.rows[l][end + 1]))) end++;
      }
      first = false;
      for (let j = c; j <= end; j++) parts[j].push({ text: t, top: r, left: c });
    }
  });
  for (let c = from; c < to; c++) {
    const seen: string[] = [];
    for (const p of parts[c]) {
      const before = seen.join(" ").toLowerCase();
      if (squash(p.text) === "" && !/[%#+]/.test(p.text)) continue;
      if (squash(p.text) !== "" && squash(before).endsWith(squash(p.text))) continue;
      seen.push(p.text);
    }
    out[c].heading = seen.join(" ");
  }
  return out;
}

/** Runs of columns separated by columns with nothing in them. */
function blocks(used: boolean[]): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  used.forEach((u, c) => {
    if (u && start < 0) start = c;
    if (!u && start >= 0) {
      out.push([start, c]);
      start = -1;
    }
  });
  if (start >= 0) out.push([start, used.length]);
  return out;
}

const closeTo = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * 0.006);

/** True when a row's numbers are the means, totals or spreads of the rows above. */
function isUnnamedSummary(row: Cell[], above: Cell[][]): boolean {
  let tested = 0;
  let matched = 0;
  row.forEach((v, c) => {
    if (typeof v !== "number") return;
    const xs = above.map((r) => r[c]).filter((x): x is number => typeof x === "number");
    if (xs.length < 5 || new Set(xs).size < 3) return;
    tested++;
    const sum = xs.reduce((a, b) => a + b, 0);
    const mean = sum / xs.length;
    const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1));
    if ([sum, mean, sd, sd / Math.sqrt(xs.length)].some((s) => closeTo(v, s))) matched++;
  });
  return matched >= 2 && matched >= tested * 0.8;
}

export function readTable(sheet: ReadSheet, keep: KeepRow = () => false): Table | null {
  const all = sheet.rows;
  const width = all.reduce((n, r) => Math.max(n, r.length), 0);
  const fills = all.map(filledIn);
  const lines = all.map((_, i) => i).filter((i) => fills[i] > 0);
  if (lines.length < 2 || width === 0) return null;

  const log: LayoutNote[] = [];
  const outside: Cell[][] = [];
  const note = (row: number | null, rule: string, reason: string, before: Cell = null, needsReview = false) => log.push({ row, rule, reason, before, needsReview });

  // ── Where do the patients start? ─────────────────────────────────────────
  const shape = shapes(all, width);
  const typical = quantile(lines.map((i) => fills[i]).sort((a, b) => a - b), 0.5);
  const looksFull = (i: number) => fills[i] >= Math.max(Math.min(2, width), typical * 0.25);
  let start = lines.slice(0, 40).find((i) => looksFull(i) && patientScore(all[i], shape) > 0);
  if (start === undefined) start = lines[lines.findIndex((i) => looksFull(i)) + 1] ?? lines[1];
  // A line of words that comes back further down is a heading printed twice.
  for (const i of lines.slice(0, 40)) {
    const words = all[i].map((v) => (typeof v === "string" ? squash(v) : ""));
    const n = words.filter(Boolean).length;
    if (i < start || n < 5 || n < fills[i] * 0.8 || new Set(words.filter(Boolean)).size < n * 0.7) continue;
    const same = (k: number) => words.filter((w, c) => w !== "" && squash(cellText(all[k][c])) === w).length >= n * 0.9;
    // The first printing is the heading; a later one is only a repeat.
    if (lines.some((k) => k < i && same(k))) continue;
    const again = lines.some((k) => k > i + 1 && same(k));
    const data = lines.slice(lines.indexOf(i) + 1, lines.indexOf(i) + 4).some((k) => words.filter((w, c) => w !== "" && squash(cellText(all[k][c])) === w).length >= n * 0.3);
    if (again && !data) start = lines[lines.indexOf(i) + 1];
  }
  // A sub-heading made of numbers ("Day 0, 7, 14") sits only under blank cells.
  const above = lines.filter((i) => i < (start as number));
  if (above.length > 0) {
    const head = all[above[above.length - 1]];
    const row = all[start];
    const next = lines[lines.indexOf(start) + 1];
    const numbers = row.filter((v): v is number => typeof v === "number");
    const underNamed = row.some((v, c) => !isBlank(v) && !isBlank(head[c]) && isBlank(head[c + 1]) === false && c + 1 < width);
    const gaps = head.some((v, c) => !isBlank(v) && isBlank(row[c]) && next !== undefined && !isBlank(all[next][c]));
    if (next !== undefined && gaps && !underNamed && numbers.length >= 2 && numbers.length === fills[start] && fills[start] < typical && numbers.every((n) => Number.isInteger(n))) start = next;
  } else {
    // First line of the sheet: headings that are years or day numbers.
    const row = all[start];
    const numbers = row.filter((v): v is number => typeof v === "number");
    const words = fills[start] - numbers.length;
    if (words <= 2 && numbers.length >= 2 && numbers.every((n, i) => Number.isInteger(n) && (i === 0 || n > numbers[i - 1])) && numbers.every((n) => n >= 1950 && n <= 2100)) start = lines[lines.indexOf(start) + 1];
  }

  // A heading cell merged downwards shows how deep the headings go.
  for (const m of sheet.meta?.merges ?? []) {
    const word = all[m.top]?.[m.left];
    if (m.top < start && m.bottom >= start && m.bottom - m.top <= 6 && typeof word === "string" && !isNumberish(word)) {
      start = lines.find((i) => i > m.bottom) ?? start;
    }
  }

  // ── Headings, titles, units ──────────────────────────────────────────────
  const top = lines.filter((i) => i < (start as number));
  // Two empty rows part a side table or a note from the headings.
  const cutOff = (i: number, to: number) => fills.slice(i, to).some((n, k, f) => n === 0 && f[k + 1] === 0);
  const near = top.filter((i) => !cutOff(i, start as number));
  const block = near.some((i) => fills[i] >= 3) ? near : top;
  // Lines of a key are not the headings, however full they are.
  const isKeyLine = (i: number) => fills[i] >= 2 && all[i].filter((v) => !isBlank(v) && isKeyEntry(cellText(v))).length >= fills[i] * 0.6;
  const heads = block.some((i) => !isKeyLine(i)) ? block.filter((i) => !isKeyLine(i)) : block;
  const main = heads.reduce<number>((best, i) => (best < 0 || fills[i] >= fills[best] ? i : best), -1);
  const headed = main >= 0;
  const merges = sheet.meta?.merges ?? [];
  const headingRows: number[] = [];
  const sections: { row: number; text: string }[] = [];
  const sectionText = (i: number) => cellText(all[i].find((v) => !isBlank(v)));
  for (const i of top) {
    const at = all[i].findIndex((v) => !isBlank(v));
    const merge = merges.find((m) => m.top <= i && m.bottom >= i && m.left <= at && m.right >= at);
    const span = merge ? merge.right - merge.left + 1 : 1;
    if (i === main) headingRows.push(i);
    else if (i < main && cutOff(i, main)) {
      note(i, "row_above_table", `Row ${i + 1} sits above the patient table with empty rows between, so it was left out.`, sectionText(i));
      outside.push(all[i]);
    }
    else if (i < main) {
      // "Group" with "A = drug 1" below it is the name of that column.
      const overKey = fills[i] === 1 && i === top[top.indexOf(main) - 1] && /^[^=]{1,12}=\s*\S/.test(cellText(all[main][at])) && sectionText(i).split(/\s+/).length <= 3;
      const isTitle = overKey ? false : fills[i] === 1 ? sectionText(i).split(/\s+/).length >= 6 || !(span >= 2 && span < width * 0.8 && fills[main] > 2 && at > 0) : fills[i] === 2 && width >= 8 && !merges.some((m) => m.top === i && m.right > m.left);
      if (isTitle) {
        note(i, "title_row", `Row ${i + 1} is a title above the table, not a patient, so it was left out.`, sectionText(i));
        outside.push(all[i]);
      } else headingRows.push(i);
    } else if (fills[i] === 1 && fills[main] > 2 && !parseKey(sectionText(i)) && !isKeyEntry(sectionText(i)) && isBlank(all[main][at + 1]) === false) sections.push({ row: i, text: sectionText(i) });
    else headingRows.push(i);
  }
  if (headingRows.length > 1) note(null, "stacked_headings", `The headings take up ${headingRows.length} rows (${headingRows.map((r) => r + 1).join(", ")}); they were joined into one heading per column.`);
  if (!headed) note(null, "no_headings", "The first row already holds data, so the columns have no names. They were called Column A, Column B and so on.", null, true);

  // ── Which columns belong to the table? ───────────────────────────────────
  const body = lines.filter((i) => i >= (start as number));
  const bodyFill = new Array<number>(width).fill(0);
  const lastAt = new Array<number>(width).fill(-1);
  for (const i of body) {
    for (let c = 0; c < width; c++) {
      if (!isBlank(all[i][c])) {
        bodyFill[c]++;
        lastAt[c] = i;
      }
    }
  }
  const named = Array.from({ length: width }, (_, c) => headingRows.some((r) => !isBlank(all[r][c])));
  const runs = blocks(named.map((n, c) => n || bodyFill[c] > 0));
  const weight = ([a, b]: [number, number]) => bodyFill.slice(a, b).reduce((x, y) => x + y, 0);
  const biggest = runs.reduce((best, r) => (weight(r) > weight(best) ? r : best), runs[0]);
  const depth = (r: [number, number]) => Math.max(...bodyFill.slice(r[0], r[1]));
  const kept = runs.filter((r) => {
    if (r === biggest) return true;
    const share = depth(r) / Math.max(1, depth(biggest));
    const names = headingRows.length ? Array.from({ length: r[1] - r[0] }, (_, k) => squash(cellText(all[main]?.[r[0] + k]))) : [];
    const mainNames = new Set(Array.from({ length: biggest[1] - biggest[0] }, (_, k) => squash(cellText(all[main]?.[biggest[0] + k]))));
    const twin = names.filter((n) => n && mainNames.has(n)).length >= Math.max(1, names.filter(Boolean).length * 0.6);
    const anyName = named.slice(r[0], r[1]).some(Boolean);
    const isSide = (share < 0.5 && !(r[1] - r[0] === 1 && anyName && share > 0.02) && (depth(biggest) >= 8 || twin)) || (twin && share < 0.8 && r[1] - r[0] > 1 && biggest[1] - biggest[0] > 1) || (!anyName && headed && share < 0.5);
    if (!isSide) return true;
    for (const i of lines) outside.push(all[i].slice(r[0], r[1]));
    note(null, "side_table", `Columns ${columnLetter(r[0])} to ${columnLetter(r[1] - 1)} hold a separate small table or notes beside the patient rows, so they were left out.`, null, weight(r) > 20);
    return false;
  });
  const inTable = (c: number) => kept.some(([a, b]) => c >= a && c < b);
  const headings = headingRows.length ? readHeadings(sheet, headingRows, main, 0, width) : [];
  const indexes = Array.from({ length: width }, (_, c) => c).filter((c) => inTable(c));

  // ── Patient rows ─────────────────────────────────────────────────────────
  const cellsOf = (i: number) => indexes.map((c) => all[i][c] ?? null);
  const headText = headingRows.length ? indexes.map((c) => squash(cellText(all[main][c]))) : [];
  const kinds = indexes.map((c) => shape[c]);
  let rows: TableRow[] = [];
  let gap = 0;
  let previous = (start as number) - 1;
  let ended = false;
  let formRows = 0;
  // Cases and controls are often two tables, one below the other, each with its own headings.
  const nameAt = new Map<string, number>();
  for (const r of headingRows) all[r].forEach((v, c) => { const w = squash(cellText(v)); if (w !== "" && inTable(c)) nameAt.set(w, c); });
  let remap: Map<number, number> | null = null;
  let blockFrom = 0;
  /** Unlabelled averages or totals in the last few rows of a block. */
  const popSummaries = () => {
    for (let tries = 0; tries < 6 && rows.length - blockFrom > 6; tries++) {
      const last = rows[rows.length - 1];
      if (keep("summary_row", last.row) || !isUnnamedSummary(last.cells, rows.slice(blockFrom, -1).map((r) => r.cells))) break;
      note(last.row, "summary_row", `Row ${last.row + 1} holds the averages or totals of the rows above, not a patient, so it was left out.`);
      rows.pop();
    }
  };
  const bodyTypical = quantile(body.map((i) => filledIn(cellsOf(i))).sort((a, b) => a - b), 0.5);
  const lastFull = body.reduce((last, i) => (filledIn(cellsOf(i)) >= Math.max(2, bodyTypical * 0.5) ? i : last), body[0] ?? 0);
  for (const i of body) {
    gap = i - previous - 1;
    previous = i;
    const cells = remap ? indexes.map((c) => { const from = (remap as Map<number, number>).get(c); return from === undefined ? null : (all[i][from] ?? null); }) : cellsOf(i);
    const n = filledIn(cells);
    if (n === 0) continue;
    if (ended) {
      outside.push(all[i]);
      continue;
    }
    const texts = cells.map(cellText);
    const firstAt = texts.findIndex((t) => t !== "");
    const first = texts[firstAt];
    if (headed && n >= 2 && texts.filter((t, k) => t !== "" && headText[k] !== "" && squash(t) === headText[k]).length >= Math.min(n * 0.7, Math.max(6, n * 0.3)) && !keep("repeated_heading", i)) {
      note(i, "repeated_heading", `Row ${i + 1} repeats the headings, so it was left out.`);
      continue;
    }
    const names = all[i].map((v) => (typeof v === "string" ? squash(v) : ""));
    const known = names.filter((w) => nameAt.has(w)).length;
    if (headed && rows.length >= 3 && known >= 4 && known >= fills[i] * 0.7 && new Set(names.filter(Boolean)).size >= fills[i] * 0.9 && !keep("repeated_heading", i)) {
      const next = new Map<number, number>();
      const lost: string[] = [];
      names.forEach((w, c) => {
        const to = nameAt.get(w);
        if (to !== undefined) next.set(to, c);
        else if (w !== "") lost.push(cellText(all[i][c]));
      });
      remap = next;
      const title = rows[rows.length - 1];
      const words = title.cells.filter((v) => !isBlank(v));
      if (words.length === 1 && typeof words[0] === "string" && !isNumberish(words[0])) {
        sections.push({ row: title.row, text: cellText(words[0]) });
        rows.pop();
      }
      popSummaries();
      blockFrom = rows.length;
      const before = top.filter((t) => t < main && fills[t] === 1).map((t) => ({ row: t, text: sectionText(t) }));
      if (sections.length > 0 && sections[0].row > rows[0].row && before.length > 0) sections.unshift(before[before.length - 1]);
      note(i, "second_headings", `A second table with its own headings starts at row ${i + 1}. Its columns were matched to the first table by name.${lost.length ? ` These had no match and were left out: ${lost.slice(0, 6).join(", ")}.` : ""}`, null, true);
      continue;
    }
    const numbers = cells.filter((v): v is number => typeof v === "number");
    if (rows.length === 0 && numbers.length === n && n >= 5 && numbers.every((x, k) => x === numbers[0] + k) && (numbers[0] === 1 || numbers[0] === 0) && kinds.some((k) => !k.numeric) && !keep("column_numbers", i)) {
      note(i, "column_numbers", `Row ${i + 1} only numbers the columns, so it was left out.`);
      continue;
    }
    if (cells.every((v) => isBlank(v) || v === 0 || (typeof v === "string" && isMissingText(v))) && isBlank(cells[0]) && isBlank(cells[1]) && n < bodyTypical * 1.01 + 0.01 && indexes.length >= 6 && !keep("empty_form_row", i)) {
      formRows++;
      continue;
    }
    const labelAt = texts.findIndex((t, k) => k <= firstAt + 2 && SUMMARY.test(t));
    if (labelAt >= 0 && (kinds[labelAt].numeric || !kinds[labelAt].words || (kinds[labelAt].words?.get(squash(texts[labelAt])) ?? 0) <= 2) && (labelAt === firstAt || i > lastFull * 0.8) && n < Math.max(3, bodyTypical * 1.2) && !keep("summary_row", i)) {
      note(i, "summary_row", `Row ${i + 1} is a "${texts[labelAt]}" line, not a patient, so it was left out.`, texts[labelAt]);
      continue;
    }
    if (n === 1 && typeof cells[firstAt] === "string" && indexes.length >= 3) {
      const key = parseKey(first);
      if (!key && i < lastFull && first.length <= 60 && (firstAt === 0 || rows.length === 0 || gap > 0)) {
        sections.push({ row: i, text: first });
        continue;
      }
      if ((i > lastFull || key) && !keep("note_row", i)) {
        note(i, "note_row", `Row ${i + 1} is a note, not a patient, so it was left out.`, first.slice(0, 120));
        outside.push(all[i]);
        continue;
      }
    }
    // Below the last full row: notes, keys, or the start of another table.
    if (i > lastFull && n <= Math.max(2, bodyTypical * 0.34) && indexes.length >= 4 && !cells.some((v) => typeof v === "number" && kinds[0]?.numeric && v === cells[0]) && !keep("note_row", i)) {
      const mostlyText = cells.filter((v) => typeof v === "string" && !isNumberish(v)).length;
      if (mostlyText >= n / 2 || gap > 0 || isBlank(cells[0])) {
        note(i, "note_row", `Row ${i + 1} lies below the last patient and holds only ${n} filled ${n === 1 ? "cell" : "cells"}, so it was left out as a note.`, first.slice(0, 120), n > 1);
        outside.push(all[i]);
        continue;
      }
    }
    if (!remap && gap > 0 && rows.length >= 3 && n >= 2 && patientScore(all[i], shape) < -n * 0.4 && !keep("second_table", i)) {
      note(i, "second_table", `A different table seems to start at row ${i + 1}, below the patient rows. It was left out.`, null, true);
      outside.push(all[i]);
      ended = true;
      continue;
    }
    rows.push({ sheet: sheet.name, row: i, cells });
  }
  if (formRows > 0) note(null, "empty_form_row", `${formRows} rows hold nothing but formula zeros, so they were left out.`);

  popSummaries();

  // ── Merged cells inside the table ────────────────────────────────────────
  const byRow = new Map(rows.map((r) => [r.row, r]));
  let spread = 0;
  for (const m of merges) {
    if (m.bottom <= m.top || m.top < (start as number)) continue;
    const at = indexes.indexOf(m.left);
    const source = byRow.get(m.top)?.cells[at];
    if (at < 0 || isBlank(source)) continue;
    for (let r = m.top + 1; r <= m.bottom; r++) {
      const target = byRow.get(r);
      if (target && isBlank(target.cells[at])) {
        target.cells[at] = source ?? null;
        spread++;
      }
    }
  }
  if (spread > 0) note(null, "merged_cells", `Some cells were merged down several rows. Their value was copied to each of those rows (${spread} cells).`);

  // ── Columns ──────────────────────────────────────────────────────────────
  let columns = indexes.map((c): TableColumn => {
    const h = headings[c] ?? { heading: "", key: null };
    const info = sheet.meta?.columnInfo?.[c] ?? null;
    const { label: bare, key } = splitHeadingKey(h.heading.replace(/_+/g, " "));
    const { label, unit } = splitUnit(tidyHeading(bare));
    const unnamed = squash(label) === "" && !/[%#]/.test(label);
    return { index: c, heading: h.heading, label: unnamed ? `Column ${columnLetter(c)}` : label, unit: unit ?? h.unit, key: key ?? h.key, info, unnamed };
  });

  // Lines such as "CASES" and "CONTROLS" between the patients name a group.
  if (new Set(sections.map((s) => squash(s.text))).size >= 2 && rows.length > 0 && sections[0].row < rows[0].row) {
    // "Data of cases" and "Data of controls" differ only in their last word.
    const split = sections.map((s) => s.text.split(" "));
    let same = 0;
    while (split.every((w) => w.length > same + 1 && w[same] === split[0][same])) same++;
    if (same >= 2) for (const s of sections) s.text = s.text.split(" ").slice(same).join(" ");
    columns = [...columns, { index: -1, heading: "Section", label: "Section", key: null, info: null, unnamed: false }];
    rows = rows.map((r) => ({ ...r, cells: [...r.cells, [...sections].reverse().find((s) => s.row < r.row)?.text ?? null] }));
    note(null, "section_rows", `Lines such as "${sections[0].text}" and "${sections[1].text}" separate groups of patients. They were turned into a column called Section.`, null, true);
  } else {
    for (const s of sections) {
      note(s.row, "note_row", `Row ${s.row + 1} holds only the words "${s.text.slice(0, 60)}", so it was left out.`, s.text.slice(0, 120));
      outside.push(all[s.row]);
    }
  }

  // Drop columns with nothing in them, and stray notes with no heading.
  const drop = new Set<number>();
  const side = headed && !keep("side_key", -1) ? sideKey(columns.map((c) => ({ unnamed: c.unnamed, keyed: c.key !== null || Boolean(c.info?.values) })), rows.map((r) => r.cells)) : null;
  if (side) {
    const { key, of, at } = side;
    columns = columns.map((c, k) => (k === of ? { ...c, key } : c));
    at.forEach((k) => drop.add(k));
    note(null, "side_key", `The small key typed beside the patients (${[...key].map(([k, v]) => `${k} = ${v}`).join(", ")}) was used for "${columns[of].label}", the only column with those codes. Please confirm.`, null, true);
  }
  columns.forEach((col, k) => {
    if (drop.has(k)) return;
    const filled = rows.reduce((n, r) => n + (isBlank(r.cells[k]) ? 0 : 1), 0);
    if (filled === 0) {
      drop.add(k);
      if (!col.unnamed) note(null, "empty_column", `"${col.label}" has no values in any row, so it was left out.`, col.label);
    } else if (col.unnamed && headed && filled <= Math.max(3, rows.length * 0.05)) {
      drop.add(k);
      for (const r of rows) if (!isBlank(r.cells[k])) outside.push([r.cells[k]]);
      note(null, "stray_cells", `Column ${columnLetter(col.index)} has no heading and only ${filled} filled ${filled === 1 ? "cell" : "cells"}, so it was treated as a note and left out.`, null, true);
    }
  });
  const stay = columns.map((_, k) => k).filter((k) => !drop.has(k));
  columns = stay.map((k) => columns[k]);
  rows = rows.map((r) => ({ ...r, cells: stay.map((k) => r.cells[k]) })).filter((r) => r.cells.some((v) => !isBlank(v)));

  const hidRows = new Set(sheet.meta?.hiddenRows ?? []);
  const hiddenPatients = rows.filter((r) => hidRows.has(r.row)).length;
  if (hiddenPatients > 0) note(null, "hidden_rows", `${hiddenPatients} rows are hidden in Excel (often by a filter). They are included; delete them from the sheet if these patients were excluded.`, null, true);
  const hidCols = new Set(sheet.meta?.hiddenColumns ?? []);
  const hiddenNames = columns.filter((c) => hidCols.has(c.index)).map((c) => c.label);
  if (hiddenNames.length > 0) note(null, "hidden_columns", `${hiddenNames.length === 1 ? "A column is" : `${hiddenNames.length} columns are`} hidden in Excel but included: ${hiddenNames.slice(0, 8).join(", ")}${hiddenNames.length > 8 ? " and others" : ""}.`, null, true);
  if (sheet.meta?.formulasWithoutValue) note(null, "unsaved_formulas", `${sheet.meta.formulasWithoutValue} formula cells had no saved result and are blank here. Open the file in Excel, save it and upload it again.`, null, true);

  if (columns.length === 0 || rows.length === 0) return null;
  return { sheet: sheet.name, hidden: Boolean(sheet.meta?.hidden), columns, rows, outside, log, headed };
}
