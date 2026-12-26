/** Group summaries stored beside each test, so a refused test still leaves its descriptive numbers. */
import { summarise, type Summary } from "../stats/descriptive";
import { proportionCi } from "../stats/roc";
import type { Column, Dataset, Interval, Level, Row, StatResult } from "../types";
import { isBlank } from "./prepare";
import { levelOfRow, levelsOf, numbersOf } from "./context";

export interface GroupOfRows {
  /** Null for everyone together. */
  level: Level | null;
  label: string;
  rows: Row[];
}
export interface NumericGroup { label: string; value: string | number | null; size: number; summary: Summary | null }
export interface CategoryCount { value: string | number; label: string; count: number; percent: number | null; ci: Interval | null }
export interface CategoryGroup { label: string; value: string | number | null; size: number; n: number; missing: number; counts: CategoryCount[] }

export interface NumericSummaryDetails { kind: "numeric"; style: "mean_sd" | "median_iqr" | "mean_se"; groups: NumericGroup[]; overall: NumericGroup;
  /** Mean ± SD and median (IQR) are both shown. `style` is then the one the rule chose, which the text quotes. */
  both?: true;
}
export interface CategorySummaryDetails { kind: "category"; groups: CategoryGroup[]; overall: CategoryGroup }
export type SummaryDetails = NumericSummaryDetails | CategorySummaryDetails;
export const summaryDetails = (r: StatResult | undefined): SummaryDetails | null =>
  r && (r.details.kind === "numeric" || r.details.kind === "category") ? (r.details as unknown as SummaryDetails) : null;

/** Rows split by a categorical column; empty categories are left out. */
export function splitRows(data: Dataset, column: Column): { groups: GroupOfRows[]; ungrouped: number; empty: Level[] } {
  const levels = levelsOf(data, column);
  const groups: GroupOfRows[] = levels.map((level) => ({ level, label: level.label, rows: [] }));
  let ungrouped = 0;
  for (const row of data.rows) {
    const level = levelOfRow(levels, row, column.id);
    const g = groups.find((x) => x.level === level);
    if (level && g) g.rows.push(row);
    else ungrouped++;
  }
  return { groups: groups.filter((g) => g.rows.length > 0), ungrouped, empty: groups.filter((g) => g.rows.length === 0).map((g) => g.level).filter((l): l is Level => l !== null) };
}

const everyone = (rows: Row[]): GroupOfRows => ({ level: null, label: "All patients", rows });

function result(label: string, n: number, details: SummaryDetails, choices: string[]): StatResult {
  return { method: "describe", label, n, estimates: [], details: details as unknown as Record<string, unknown>, choices, assumptions: [], warnings: [], status: "ok" };
}

export function numericSummary(column: Column, groups: GroupOfRows[], style: NumericSummaryDetails["style"], both = false): StatResult {
  const one = (g: GroupOfRows): NumericGroup => ({
    label: g.label, value: g.level?.value ?? null, size: g.rows.length, summary: summarise(numbersOf(g.rows, column.id)),
  });
  const overall = one(everyone(groups.flatMap((g) => g.rows)));
  return result(`Summary of ${column.label}`, overall.summary?.n ?? 0, { kind: "numeric", style, groups: groups.map(one), overall, ...(both ? { both } : {}) }, [
    both ? "mean with the standard deviation (n − 1), and median with the 25th and 75th percentiles (R type 7)" : style === "median_iqr" ? "median with the 25th and 75th percentiles (R type 7)" : style === "mean_se" ? "mean with its standard error" : "mean with the standard deviation (n − 1)",
  ]);
}

export function categorySummary(data: Dataset, column: Column, groups: GroupOfRows[]): StatResult {
  const levels = levelsOf(data, column);
  const one = (g: GroupOfRows): CategoryGroup => {
    const seen = g.rows.map((r) => levelOfRow(levels, r, column.id));
    const n = seen.filter((l) => l !== undefined).length;
    return {
      label: g.label, value: g.level?.value ?? null, size: g.rows.length, n, missing: g.rows.length - n,
      counts: levels.map((l) => {
        const count = seen.filter((s) => s === l).length;
        const ci = n > 0 ? proportionCi(count, n, "wilson") : null;
        return { value: l.value, label: l.label, count, percent: n ? (100 * count) / n : null, ci: ci ? { low: ci.low, high: ci.high, level: 0.95 } : null };
      }),
    };
  };
  const overall = one(everyone(groups.flatMap((g) => g.rows)));
  return result(`Summary of ${column.label}`, overall.n, { kind: "category", groups: groups.map(one), overall }, ["percentages are of the patients with a recorded value"]);
}

export const allRows = everyone;
export const missingIn = (rows: readonly Row[], id: string): number => rows.filter((r) => isBlank(r[id])).length;
