/**
 * What the planner and its checks know about each column: never patient rows,
 * only counts and ranges, so it can be built from a Dataset or from a profile.
 */
import { SMALL_CELL, type DatasetProfile } from "../ingest/profile";
import type { ColumnKind, Dataset, Level } from "../types";
import { oneLine } from "./oneLine";

export interface PlanLevel extends Level {
  count?: number;
}

export interface PlanColumn {
  id: string;
  label: string;
  kind: ColumnKind;
  unit?: string;
  levels?: PlanLevel[];
  /** Some rare categories are not listed. */
  hidden?: boolean;
  /** Rows with a value. */
  present: number;
  /** Different values seen. */
  distinct?: number;
  min?: number;
  median?: number;
  max?: number;
}

export interface PlanContext {
  n: number;
  columns: PlanColumn[];
  /** The rows themselves, in the browser only: what they alone can show is checked there. */
  dataset?: Dataset;
}

/** Anything that describes the data: the cleaned dataset, its profile, or a context made earlier. */
export type PlanData = Dataset | DatasetProfile | PlanContext;

export function toContext(data: PlanData): PlanContext {
  if ("n" in data) return data;
  return isDataset(data) ? contextFromDataset(data) : contextFromProfile(data);
}

function isDataset(data: Dataset | DatasetProfile): data is Dataset {
  return Array.isArray(data.rows);
}

function contextFromProfile(profile: DatasetProfile): PlanContext {
  return {
    n: profile.rows,
    columns: profile.columns.map(({ id, label, kind, unit, levels, hiddenLevels, missing, distinct, min, median, max }) => ({
      id, label, kind, unit, distinct, min, median, max,
      present: profile.rows - missing,
      ...(hiddenLevels ? { hidden: true } : {}),
      // Names as the planner reads them. A hidden count is below SMALL_CELL; the largest it can be is used, so checks do not refuse wrongly.
      levels: levels?.map((level) => ({ value: typeof level.value === "string" ? oneLine(level.value) : level.value, label: oneLine(level.label), count: level.count ?? SMALL_CELL - 1 })),
    })),
  };
}

function contextFromDataset(dataset: Dataset): PlanContext {
  return {
    n: dataset.rows.length,
    dataset,
    columns: dataset.columns.map((column) => {
      const counts = new Map<string, number>();
      let min = Infinity;
      let max = -Infinity;
      let present = 0;
      for (const row of dataset.rows) {
        const value = row[column.id] ?? null;
        if (value === null) continue;
        present += 1;
        counts.set(String(value), (counts.get(String(value)) ?? 0) + 1);
        if (typeof value === "number") {
          if (value < min) min = value;
          if (value > max) max = value;
        }
      }
      return {
        id: column.id,
        label: column.label,
        kind: column.kind,
        unit: column.unit,
        levels: column.levels?.map((level) => ({
          ...level,
          count: counts.get(String(level.value)) ?? 0,
        })),
        present,
        distinct: counts.size,
        ...(min <= max ? { min, max } : {}),
      };
    }),
  };
}

export function isCategorical(column: { kind: ColumnKind }): boolean {
  return column.kind === "binary" || column.kind === "nominal" || column.kind === "ordinal";
}

/** Usable as a number: measured, or ordered categories stored as numbers. */
export function isNumeric(column: PlanColumn): boolean {
  if (column.kind === "continuous") return true;
  return column.kind === "ordinal" && (column.levels ?? []).every((l) => typeof l.value === "number");
}

/** An ordered score with many numeric steps goes into a model as one number. */
export function enteredAsNumber(column: PlanColumn): boolean {
  return column.kind === "ordinal" && (column.levels?.length ?? 0) > 6 && (column.levels ?? []).every((level) => typeof level.value === "number");
}
