/**
 * A summary of the dataset that can leave the user's machine: no patient rows,
 * no comments, no names, and nothing that points at one or two patients.
 */
import type { ColumnKind, Dataset } from "../types";
import { count, quantile } from "./text";

/** Fewer patients than this are never described. */
export const SMALL_CELL = 3;

export interface LevelProfile {
  value: string | number;
  label: string;
  /** Null when fewer than SMALL_CELL patients have it. */
  count: number | null;
}

export interface ColumnProfile {
  id: string;
  label: string;
  kind: ColumnKind;
  unit?: string;
  missing: number;
  /** Different values seen. Left out for text. */
  distinct?: number;
  levels?: LevelProfile[];
  /** Rare levels that were left out, and how many patients they cover. */
  hiddenLevels?: { levels: number; patients: number };
  min?: number;
  median?: number;
  max?: number;
  /** First and last year, for dates. */
  years?: [number, number];
}

export interface DatasetProfile {
  rows: number;
  columns: ColumnProfile[];
}

const MAX_LEVELS = 30;

/** "II", "Grade 3b", "T2N0", "B+", "0": says nothing about who the patient is. */
function isClinicalCode(label: string): boolean {
  return /^(grade|stage|class|type|group|arm|nyha|asa|killip|child|who|figo|score|level|category)?[\s-]*([ivx]{1,4}[abc]?|\d{1,2}[abc]?|[a-z][+-]?|(a|b|ab|o)[+-]?( ?(pos|neg)\w*)?|t\d[a-c]?n\d[a-c]?(m\d)?|\d?\+{1,4})$/i.test(label.trim()) || /^(yes|no|male|female|other|others|positive|negative|present|absent|normal|abnormal|mild|moderate|severe|none|dead|alive|died|expired|survived|low|high|medium|unknown|code [01])$/i.test(label.trim());
}

/** A heading can hold a phone number or an email too. */
function safeText(s: string): string {
  return s.replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[email]").replace(/\d(?:[\s-]?\d){7,}/g, "[number]").slice(0, 80);
}

export function profileDataset(dataset: Dataset): DatasetProfile {
  const n = dataset.rows.length;
  return {
    rows: n,
    columns: dataset.columns.map((c): ColumnProfile => {
      const values = dataset.rows.map((r) => r[c.id]).filter((v): v is string | number => v !== null && v !== undefined);
      const out: ColumnProfile = { id: c.id, label: safeText(c.label), kind: c.kind, missing: n - values.length };
      if (c.unit) out.unit = safeText(c.unit);
      if (c.kind === "text") return out;
      out.distinct = new Set(values).size;
      if (c.kind === "id") return out;
      if (c.kind === "date") {
        const years = values.map((v) => Number(String(v).slice(0, 4))).filter((y) => y > 0).sort((a, b) => a - b);
        // The outermost years are shown only when several patients share them.
        const common = [...count(years)].filter(([, k]) => k >= SMALL_CELL).map(([y]) => y);
        if (common.length > 0) out.years = [common[0], common[common.length - 1]];
        return out;
      }
      if (c.kind === "continuous") {
        const xs = values.filter((v): v is number => typeof v === "number").sort((a, b) => a - b);
        if (xs.length >= SMALL_CELL) {
          out.median = tidy(quantile(xs, 0.5));
          out.min = tidy(xs[0]);
          out.max = tidy(xs[xs.length - 1]);
        }
        return out;
      }
      const seen = count(values);
      let hidden = 0;
      let covered = 0;
      const levels: LevelProfile[] = [];
      for (const l of c.levels ?? []) {
        const patients = seen.get(l.value) ?? 0;
        const label = safeText(l.label);
        const rare = patients < SMALL_CELL;
        if ((rare && !isClinicalCode(l.label)) || levels.length >= MAX_LEVELS) {
          hidden++;
          covered += patients;
        } else levels.push({ value: typeof l.value === "string" ? safeText(l.value) : l.value, label, count: rare ? null : patients });
      }
      out.levels = levels;
      if (hidden > 0) out.hiddenLevels = { levels: hidden, patients: covered };
      return out;
    }),
  };
}

const tidy = (x: number) => Number(x.toPrecision(5));
