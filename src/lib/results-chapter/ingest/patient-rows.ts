/** Telling a patient's row from a heading, a note or a sum by what the rest of the sheet holds. */
import type { Cell } from "../types";
import { cellText, count, squash } from "./text";
import { isMissingText, ISO_DATE, parseDate, parseNumber, parsePair } from "./values";

/** A line of sums or averages. */
export const SUMMARY = /^(?!mode of|count of|range of|mean of)(grand total|sub ?total|total|sum|mean|average|avg|median|mode|s\.? ?d\.?|std\.?( ?dev\w*\.?)?|stdev\w*|standard dev\w*|s\.? ?e\.? ?m?\.?|standard error|variance|min(imum)?|max(imum)?|range|count|percent(age)?s?|iqr|quartile ?\d?|p[ -]?values?|coefficient of variation|cv|confidence interval|95% ?ci|mean ?(±|\+\/-|\+-|and) ?s\.?d\.?)\s*([:=].*|\(.*\)|[±%].*|of .{1,20}|age|score|value)?$/i;

export const isNumberish = (v: Cell): boolean => {
  if (typeof v === "number" || typeof v === "boolean") return true;
  if (typeof v !== "string") return false;
  return ISO_DATE.test(v) || parseNumber(v) !== null || parsePair(v) !== null || parseDate(v, "dmy") !== null;
};
export const isBlank = (v: Cell | undefined): boolean => v === null || v === undefined || (typeof v === "string" && v.trim() === "");
export const filledIn = (row: Cell[]) => row.reduce<number>((n, v) => n + (isBlank(v) ? 0 : 1), 0);

export interface ColumnShape {
  filled: number;
  /** Mostly numbers or dates. */
  numeric: boolean;
  /** Words that recur, so an unfamiliar word stands out. */
  words: Map<string, number> | null;
}

export function shapes(rows: Cell[][], width: number): ColumnShape[] {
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
export function patientScore(row: Cell[], shape: ColumnShape[]): number {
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

/** "P007" → ["p#", 7]. */
function numbered(v: Cell | undefined): [string, number] | null {
  if (typeof v === "number") return Number.isInteger(v) ? ["#", v] : null;
  if (typeof v !== "string") return null;
  const m = /^(.{0,20}?)(\d{1,9})(\D{0,3})$/.exec(v.trim());
  return m ? [squash(m[1]) + "#" + squash(m[3]), Number(m[2])] : null;
}

/** True when `b` is the number after `a`: 6 and 7, "P006" and "P007". */
export function follows(a: Cell | undefined, b: Cell | undefined): boolean {
  const x = numbered(a);
  const y = numbered(b);
  return x !== null && y !== null && x[0] === y[0] && y[1] === x[1] + 1;
}

/** "Ram Lal" and "Sita Devi" are typed alike; "IM-0012.jpeg" and "file name" are not. */
const pattern = (v: Cell) => cellText(v).replace(/\p{Lu}+/gu, "A").replace(/\p{L}+/gu, "a").replace(/\d+/g, "9").slice(0, 40);

/** What the bulk of the sheet looks like, to hold a doubtful row against. */
export class PatientLook {
  private readonly lead: number;
  private readonly core: number[];
  private readonly serial: number[];
  private readonly patterns = new Map<number, Map<string, number>>();
  private readonly typical: number;

  /** `body`: the rows taken for patients so far. */
  constructor(
    private readonly body: Cell[][],
    private readonly shape: ColumnShape[],
    typical: number,
  ) {
    this.typical = typical;
    const share = shape.map((_, c) => (body.length === 0 ? 0 : body.reduce((n, r) => n + (isBlank(r[c]) ? 0 : 1), 0) / body.length));
    // The facts that open the sheet and that nearly everyone has. Tests further on are often missing.
    this.core = share.flatMap((s, c) => (s >= 0.9 ? [c] : [])).slice(0, 6);
    this.lead = this.core[0] ?? -1;
    const first = share.flatMap((s, c) => (s >= 0.5 ? [c] : [])).slice(0, 3);
    this.serial = body.length < 4 ? [] : first.filter((c) => body.filter((r, i) => i > 0 && follows(body[i - 1][c], r[c])).length >= (body.length - 1) * 0.7);
  }

  /** The row carries the next number after the row before it, or the number before that of the row below. */
  inSeries(row: Cell[], before: Cell[] | undefined, after: Cell[] | undefined): boolean {
    return this.serial.some((c) => (before !== undefined && follows(before[c], row[c])) || (after !== undefined && follows(row[c], after[c])));
  }

  /** The cells are of the sort their columns hold. `words`: how many are words that several patients share; `numbers`: how many are numbers among numbers. */
  fits(row: Cell[]): { yes: boolean; words: number; numbers: number } {
    let n = 0;
    let match = 0;
    let words = 0;
    let numbers = 0;
    let miss = 0;
    let leadFits = false;
    row.forEach((v, c) => {
      if (isBlank(v)) return;
      const s = this.shape[c];
      let good = true;
      if (typeof v !== "string" || !isMissingText(v)) {
        n++;
        if (s.numeric) {
          good = isNumberish(v);
          if (good) numbers++;
        } else if (s.words) {
          good = typeof v !== "string" || isNumberish(v) || (s.words.get(squash(v)) ?? 0) > 1;
          if (good && typeof v === "string" && !isNumberish(v) && !SUMMARY.test(cellText(v))) words++;
        }
        if (!good) miss++;
        else if (s.numeric || s.words || this.isUsual(c, v)) match++;
      }
      if (c === this.lead) leadFits = good;
    });
    // A row may stop early, but up to there it must hold most of what everyone has.
    const end = row.reduce<number>((at, v, c) => (isBlank(v) ? at : c), -1);
    const core = this.core.filter((c) => c <= end);
    const yes = leadFits && match >= 2 && miss <= n * 0.25 && match >= miss * 2 && core.filter((c) => !isBlank(row[c])).length >= core.length * 0.5 && !this.countsColumns(row);
    return { yes, words, numbers };
  }

  /** In a table of free text, the row is written the way the others are. */
  writtenAlike(row: Cell[]): boolean {
    let free = 0;
    let alike = 0;
    for (let c = 0; c < row.length; c++) {
      const v = row[c];
      if (isBlank(v)) continue;
      const s = this.shape[c];
      if (s.numeric) {
        if (!isNumberish(v)) return false;
        continue;
      }
      free++;
      // Plain words say nothing: a heading is written like that too.
      if (this.isUsual(c, v)) alike++;
    }
    return free >= 1 && alike >= free * 0.5 && filledIn(row) >= this.typical * 0.8;
  }

  /** Written with digits in the way of others in its column. */
  private isUsual(c: number, v: Cell): boolean {
    const p = pattern(v);
    return /9/.test(p) && (this.patternsOf(c).get(p) ?? 0) >= Math.min(5, Math.max(2, this.body.length * 0.2));
  }

  private patternsOf(c: number): Map<string, number> {
    const known = this.patterns.get(c);
    if (known) return known;
    const made = count(this.body.filter((r) => !isBlank(r[c])).map((r) => pattern(r[c])));
    this.patterns.set(c, made);
    return made;
  }

  /** 1, 2, 3, 4… across the row numbers the columns. */
  private countsColumns(row: Cell[]): boolean {
    const xs = row.filter((v) => !isBlank(v));
    return xs.length >= Math.min(5, Math.max(3, this.typical * 0.9)) && xs.every((x, k) => typeof x === "number" && x === (xs[0] as number) + k);
  }
}
