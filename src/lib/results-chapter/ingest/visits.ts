/** Several rows for one patient: one row per visit, copies, and near copies. */
import type { Cell, CleaningChange, Column } from "../types";
import type { TypedColumn, Value } from "./columns";
import { headingWords, isAgeHeading, isGroupHeading, isSexHeading } from "./lexicon";
import { count, list, plain, slug } from "./text";

/** Which copy of a repeated patient to keep. */
export interface KeepOne {
  /** Rows with the same id, or rows that agree in every column but the id. */
  by: "id" | "identical";
  /** The column to go by when `by` is "id". Left out: the patient number. */
  columnId?: string;
  keep: "first" | "last";
}

export interface Copy {
  at: number;
  /** The row that stays. */
  of: number;
}

const isNumber = (v: Value): v is number => typeof v === "number";
const distinct = (vs: Value[]) => new Set(vs.filter((v) => v !== null));

/** Rows that agree in every column but the patient number, gathered in sheet order. */
export function identicalRows(typed: TypedColumn[], n: number): number[][] {
  const facts = typed.filter((t) => t.column.kind !== "id");
  const spread = facts.filter((t) => new Set(t.values).size >= 8).length;
  // With a few yes/no columns many patients are alike by chance.
  if (spread < 3 && facts.length < 12) return [];
  const seen = new Map<string, number[]>();
  for (let at = 0; at < n; at++) {
    const cells = facts.map((t) => t.values[at]);
    if (cells.filter((v) => v !== null).length < Math.max(4, facts.length * 0.3)) continue;
    const k = JSON.stringify(cells);
    seen.set(k, [...(seen.get(k) ?? []), at]);
  }
  return [...seen.values()].filter((g) => g.length > 1);
}

/** The rows to leave out when the user keeps one row of each repeated patient. */
export function copiesToDrop(typed: TypedColumn[], n: number, rule: KeepOne): Copy[] {
  let groups: number[][] = [];
  if (rule.by === "identical") groups = identicalRows(typed, n);
  else {
    const id = rule.columnId ? typed.find((t) => t.column.id === rule.columnId) : typed.find((t) => t.column.kind === "id");
    const by = new Map<string, number[]>();
    id?.values.forEach((v, at) => {
      if (v !== null) by.set(String(v).toLowerCase(), [...(by.get(String(v).toLowerCase()) ?? []), at]);
    });
    groups = [...by.values()].filter((g) => g.length > 1);
  }
  return groups
    .flatMap((g) => {
      const of = rule.keep === "first" ? g[0] : g[g.length - 1];
      return g.filter((at) => at !== of).map((at) => ({ at, of }));
    })
    .sort((a, b) => a.at - b.at);
}

/** Above this many rows only full copies are looked for. */
const PAIR_LIMIT = 3000;

export interface Alike {
  at: number;
  like: number;
  same: number;
  compared: number;
}

/** Rows with the same measurements under another patient number: too much agreement for chance. */
export function alikeRows(typed: TypedColumn[], n: number, copies: number[][]): Alike[] {
  if (n > PAIR_LIMIT || n < 8) return [];
  const measured = typed
    .filter((t) => t.column.kind === "continuous" && distinct(t.values).size >= 8)
    .slice(0, 60)
    .map((t) => {
      const by = count(t.values);
      const filled = t.values.filter((v) => v !== null).length;
      // A rare value in common says more than a common one; zeros and full marks say nothing.
      const numbers = t.values.filter(isNumber);
      const low = numbers.reduce((a, b) => Math.min(a, b), Infinity);
      const high = numbers.reduce((a, b) => Math.max(a, b), -Infinity);
      const rare = t.values.map((v) => isNumber(v) && v !== low && v !== high && (by.get(v) ?? 1) <= Math.max(2, filled / 20));
      return { values: t.values, rare, weight: t.values.map((v) => (v === null ? 0 : -Math.log((by.get(v) ?? 1) / filled))) };
    });
  if (measured.length < 5) return [];
  const gone = new Set(copies.flatMap((g) => g.slice(1)));
  const ids = typed.find((t) => t.column.kind === "id")?.values;
  const enough = 2 * Math.log(n) + Math.log(1000);
  const out: Alike[] = [];
  const taken = new Set<number>();
  for (let b = 1; b < n; b++) {
    if (gone.has(b)) continue;
    for (let a = 0; a < b; a++) {
      if (gone.has(a) || taken.has(a) || (ids && ids[a] !== null && ids[a] === ids[b])) continue;
      let same = 0;
      let rare = 0;
      let compared = 0;
      let weight = 0;
      for (const m of measured) {
        const v = m.values[b];
        const w = m.values[a];
        if (v === null || w === null) continue;
        compared++;
        if (v === w) {
          same++;
          if (m.rare[b]) rare++;
          weight += m.weight[b];
        } else if (compared - same > measured.length * 0.2) break;
      }
      if (rare < 5 || same < compared * 0.8 || compared < measured.length * 0.5 || weight < enough) continue;
      out.push({ at: b, like: a, same, compared });
      taken.add(b);
      break;
    }
  }
  // Half the chart alike means the values belong to a village or a ward, not to a patient.
  return out.length > n * 0.4 ? [] : out;
}

// ── One row per visit ──────────────────────────────────────────────────────

const VISIT_HEADING = /\b(visits?|weeks?|wks?|days?|months?|mths?|time ?points?|time|timing|phase|session|follow ?ups?|fu|round|wave|assessment|occasion|trimester|cycle|hours?|hrs?|pre post|period)\b/;
const NOT_VISIT = /\b(duration|stay|since|survival|age|interval|total|number|no of|onset|delay|dose|per|to|from|until|between)\b/;
const VISIT_WORD = /^(baseline|base ?line|pre|post|before|after|pre[- ]?\w+|post[- ]?\w+|(at )?(admission|discharge|enrol\w*|start|end)|initial|final|first|second|third|(visit|v|week|wk|w|day|d|month|mo|m|t|time|follow[- ]?up|fu|session|hour|h|cycle|trimester)[ _-]?\d+( .*)?|\d+(st|nd|rd|th)? ?(visit|weeks?|wks?|days?|months?|hours?|hrs?|h)( .*)?)$/i;

export interface Visits {
  id: TypedColumn;
  visit: TypedColumn;
  /** In time order. */
  points: { value: string | number; label: string }[];
}

/** The column that tells the rows of one patient apart by time, if there is one. */
export function findVisits(typed: TypedColumn[], id: TypedColumn): Visits | null {
  const rows = id.values.length;
  const fits = (t: TypedColumn): boolean => {
    if (t === id || t.column.kind === "id") return false;
    const values = distinct(t.values);
    if (values.size < 2 || values.size > 20) return false;
    const pairs = new Set<string>();
    const seen = new Map<Value, Set<Value>>();
    let filled = 0;
    id.values.forEach((who, at) => {
      const v = t.values[at];
      if (who === null || v === null) return;
      filled++;
      pairs.add(JSON.stringify([who, v]));
      const s = seen.get(v);
      if (s) s.add(who);
      else seen.set(v, new Set([who]));
    });
    if (filled < rows * 0.9 || pairs.size < filled * 0.95) return false;
    return [...seen.values()].filter((s) => s.size >= 2).length >= Math.max(2, values.size * 0.6);
  };
  const names = (t: TypedColumn) => [...distinct(t.values)].map((v) => t.column.levels?.find((l) => l.value === v)?.label ?? String(v));
  const spoken = (t: TypedColumn) => names(t).filter((v) => VISIT_WORD.test(v)).length >= names(t).length * 0.8;
  const headed = (t: TypedColumn) => {
    const h = headingWords(t.column.label);
    return VISIT_HEADING.test(h) && !NOT_VISIT.test(h);
  };
  const visit = typed.find((t) => headed(t) && fits(t)) ?? typed.find((t) => t.column.kind !== "continuous" && spoken(t) && fits(t));
  if (!visit) return null;
  const values = [...distinct(visit.values)] as (string | number)[];
  const points = values.map((value) => ({ value, label: pointLabel(visit.column, value) }));
  const rank = (p: { value: string | number; label: string }): number => {
    if (isNumber(p.value)) return p.value;
    if (/base ?line|^pre|before|admission|initial|start|enrol/i.test(p.label)) return -1;
    const k = /\d+(\.\d+)?/.exec(p.label);
    if (k) return Number(k[0]);
    return /discharge|final|end/i.test(p.label) ? 1e9 : /^(first|second|third)$/i.test(p.label) ? ["first", "second", "third"].indexOf(p.label.toLowerCase()) + 1 : 1e8;
  };
  return { id, visit, points: points.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).map((x) => x.p) };
}

function pointLabel(column: Column, value: string | number): string {
  const label = column.levels?.find((l) => l.value === value)?.label ?? String(value);
  if (/\p{L}/u.test(label) && !/^code -?\d+$/.test(label)) return label;
  const h = plain(column.label);
  const word = /^(visit|week|wk|day|month|session|hour|cycle|trimester|round|wave|phase)s?\b/i.exec(h);
  if (word) return `${word[1].toLowerCase()} ${label}`;
  return column.unit ? `${label} ${column.unit}` : `${h.toLowerCase()} ${label}`;
}

export interface Wide {
  typed: TypedColumn[];
  /** For each patient, the positions of the rows that were joined. */
  rows: number[][];
  /** New column id → the column it came from. */
  from: Map<string, string>;
  changes: Omit<CleaningChange, "row">[];
  /** Rows left out because the patient already had a row for that visit. */
  clashes: Copy[];
  /** Rows of a patient that do not say which visit they are. */
  undated: number[];
}

/** One row per patient: "BMI" in weeks 0 and 6 becomes "BMI, week 0" and "BMI, week 6". */
export function toWide(typed: TypedColumn[], v: Visits): Wide {
  const patients = new Map<string, number[]>();
  v.id.values.forEach((who, at) => {
    const k = who === null ? `row ${at}` : JSON.stringify(who);
    patients.set(k, [...(patients.get(k) ?? []), at]);
  });
  const rows = [...patients.values()];
  const clashes: Copy[] = [];
  const undated: number[] = [];
  const grid = rows.map((ats) => {
    const at = new Map<Value, number>();
    for (const r of ats) {
      const point = v.visit.values[r];
      const known = at.get(point);
      if (point === null) undated.push(r);
      else if (known !== undefined) clashes.push({ at: r, of: known });
      else at.set(point, r);
    }
    return at;
  });
  const used = new Set(typed.map((t) => t.column.id));
  const from = new Map<string, string>();
  const changes: Omit<CleaningChange, "row">[] = [];
  const out: TypedColumn[] = [];
  const spread: string[] = [];
  const note = (rule: string, t: TypedColumn, reason: string) => changes.push({ columnId: t.column.id, before: null as Cell, after: null as Cell, rule, reason, needsReview: true });

  for (const t of typed) {
    if (t === v.visit) continue;
    const own = rows.map((ats) => [...distinct(ats.map((r) => t.values[r]))] as (string | number)[]);
    const vary = own.filter((o) => o.length > 1);
    const first = () => own.map((o): Value => o[0] ?? null);
    if (vary.length === 0) {
      out.push({ column: t.column, values: first() });
      continue;
    }
    if (isAgeHeading(t.column.label) && vary.every((o) => Math.max(...o.map(Number)) - Math.min(...o.map(Number)) <= 3)) {
      note("first_visit_kept", t, `"${t.column.label}" goes up between visits, so the age at the first visit was kept.`);
      out.push({ column: t.column, values: first() });
      continue;
    }
    if ((isSexHeading(t.column.label) || isGroupHeading(t.column.label)) && vary.length <= Math.max(1, rows.length * 0.1)) {
      note("first_visit_kept", t, `"${t.column.label}" differs between the visits of ${vary.length} ${vary.length === 1 ? "patient" : "patients"}; the value of the first visit was kept. Please check ${list(own.flatMap((o, i) => (o.length > 1 ? [`"${v.id.column.label}" ${v.id.values[rows[i][0]]}`] : [])), 6)}.`);
      out.push({ column: t.column, values: first() });
      continue;
    }
    spread.push(t.column.label);
    for (const p of v.points) {
      const values = grid.map((at): Value => {
        const r = at.get(p.value);
        return r === undefined ? null : t.values[r];
      });
      if (values.every((x) => x === null)) continue;
      const stem = `${t.column.id}_${slug(p.label).replace(/^x(?=\d)/, "") || slug(String(p.value)) || "visit"}`;
      let id = stem;
      for (let k = 2; used.has(id); k++) id = `${stem}_${k}`;
      used.add(id);
      from.set(id, t.column.id);
      out.push({ column: { ...t.column, id, label: `${t.column.label}, ${p.label}` }, values });
    }
  }
  changes.unshift({
    columnId: null,
    before: null,
    after: null,
    rule: "one_row_per_patient",
    needsReview: false,
    reason: `The ${v.id.values.length} rows were joined into ${rows.length} rows, one per patient, because you asked for it. ${list(spread.map((s) => `"${s}"`), 6)} now ${spread.length === 1 ? "has" : "have"} one column for each of ${list(v.points.map((p) => p.label), 8)}.`,
  });
  return { typed: out, rows, from, changes, clashes, undated };
}
