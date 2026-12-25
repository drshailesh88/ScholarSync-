/** The dataset profile as the planner reads it: one line per column. */
import { z } from "zod";
import { SMALL_CELL, type ColumnProfile, type DatasetProfile } from "../ingest/profile";

const columnSchema = z.object({
  id: z.string().max(200),
  label: z.string().max(500),
  kind: z.enum(["continuous", "ordinal", "binary", "nominal", "date", "id", "text"]),
  unit: z.string().max(200).optional(),
  missing: z.number(),
  distinct: z.number().optional(),
  levels: z
    .array(z.object({ value: z.union([z.string().max(200), z.number()]), label: z.string().max(200), count: z.number().nullable() }))
    .max(200)
    .optional(),
  hiddenLevels: z.object({ levels: z.number(), patients: z.number() }).optional(),
  min: z.number().optional(),
  median: z.number().optional(),
  max: z.number().optional(),
  years: z.tuple([z.number(), z.number()]).optional(),
});

/** What the browser may send: the ingest profile. Anything else in it is dropped. */
export const plannerProfileSchema: z.ZodType<DatasetProfile> = z.object({
  rows: z.number().int().positive(),
  columns: z.array(columnSchema).min(1).max(1_500),
});

const MOST_LEVELS = 25;

export function profileToText(profile: DatasetProfile): string {
  return [
    `${profile.rows} rows, ${profile.columns.length} columns. One line per column: id | heading | kind | rows with a value | values.`,
    `Categories are listed as stored value (label if different): number of rows. "<${SMALL_CELL}" means one or two rows or none.`,
    ...profile.columns.map((column) => columnLine(column, profile.rows)),
  ].join("\n");
}

function columnLine(column: ColumnProfile, rows: number): string {
  const heading = `${oneLine(column.label)}${column.unit && !column.label.includes(column.unit) ? ` [${oneLine(column.unit)}]` : ""}`;
  const present = column.missing === 0 ? "all" : `${rows - column.missing} of ${rows}`;
  return [column.id, heading, column.kind, present, values(column)].join(" | ");
}

function values(column: ColumnProfile): string {
  const { levels, hiddenLevels, min, median, max, years, distinct } = column;
  if (levels) {
    const shown = levels.slice(0, MOST_LEVELS).map((level) => {
      const stored = typeof level.value === "string" ? JSON.stringify(oneLine(level.value)) : String(level.value);
      const label = level.label && level.label !== String(level.value) ? ` (${oneLine(level.label)})` : "";
      return `${stored}${label}: ${level.count ?? `<${SMALL_CELL}`}`;
    });
    if (levels.length > shown.length) shown.push(`and ${levels.length - shown.length} more`);
    if (hiddenLevels) shown.push(`and ${hiddenLevels.levels} rare ones not named here (${hiddenLevels.patients} rows)`);
    return shown.join(", ");
  }
  if (years) return `years ${years[0]} to ${years[1]}`;
  if (min === undefined || max === undefined) return distinct === undefined ? "" : `${distinct} different values`;
  return [
    `${short(min)} to ${short(max)}`,
    median === undefined ? "" : `median ${short(median)}`,
    distinct === undefined ? "" : `${distinct} different values`,
  ].filter(Boolean).join("; ");
}

function short(value: number): string {
  return Number.isInteger(value) && Math.abs(value) < 1e7 ? String(value) : String(Number(value.toPrecision(4)));
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").replaceAll("|", "/").trim();
}
