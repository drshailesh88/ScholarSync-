/** What every builder (tables, figures, prose, teaching, R) needs about one finished analysis. */
import type { AnalysisSpec, Column, Dataset, Level, Row, StatResult } from "../types";
import type { Selected } from "../stats/selection";
import { isBlank, matchLevel } from "./prepare";
import type { Sample, SampleCutOff } from "./runAnalysis";

export interface KeyedResult {
  key: string;
  result: StatResult;
}
export interface Finished<S extends AnalysisSpec = AnalysisSpec> {
  spec: S;
  /** Derived columns added, filter applied. */
  data: Dataset;
  results: KeyedResult[];
  /** The study's main outcome, when the plan names one. */
  primary?: string;
}
/** The plan's own order with the main outcome first: what to show is never picked by its result. */
export function mainFirst(ids: readonly string[], primary: string | undefined): string[] {
  return [...ids.filter((id) => id === primary), ...ids.filter((id) => id !== primary)];
}
export type SpecOf<T extends AnalysisSpec["type"]> = Extract<AnalysisSpec, { type: T }>;

/** Every predictor studied: the plan's list and those it always keeps in the model. */
export const predictorsOf = (spec: SpecOf<"regression">): string[] => [...new Set([...spec.predictors, ...(spec.keep ?? [])])];
/** Which predictors the P value screen let into the multivariable model. In `details.selection`. */
export interface Selection { below: number; entered: { id: string; p: number | null; kept: boolean }[]; left: { id: string; p: number | null }[] }
export const selectionOf = (results: readonly KeyedResult[]): Selection | undefined => results.find((r) => r.key === "multi")?.result.details.selection as Selection | undefined;

/** What backward selection did, on the full model when a variable was removed and on the only model when none was. */
export interface Backward extends Omit<Selected, "rowIndex"> { labels: Record<string, string> }
export const backwardOf = (results: readonly KeyedResult[]): Backward | undefined => results.find((r) => r.result.details.backward !== undefined)?.result.details.backward as Backward | undefined;
/** Said wherever a selected model is shown. */
export const TOO_CERTAIN = "A model chosen this way looks more certain than it is: the same patients chose the variables and tested them, so its P values are too small and its confidence intervals too narrow.";

/** Groups made from the sample itself that these results use. */
export const cutsOf = (results: readonly KeyedResult[]): SampleCutOff[] => (results[0]?.result.details.sample as Sample | undefined)?.cuts ?? [];
/** In the results of "describe": the test against a published value. */
export const normKey = (id: string): string => `${id}__norm`;
/** In the results of "compare_groups" with ordered groups: the test for trend of one variable ... */
export const trendKey = (id: string): string => `${id}__trend`;
/** ... or, refused, the reason why no variable has one. */
export const NO_TREND = "__trend";

export function columnOf(data: Dataset, id: string): Column {
  return data.columns.find((c) => c.id === id) ?? { id, label: id, kind: "text", missing: 0, sourceIndex: -1 };
}
export const resultOf = (results: readonly KeyedResult[], key: string): StatResult | undefined => results.find((r) => r.key === key)?.result;
export const okResult = (results: readonly KeyedResult[], key: string): StatResult | undefined => {
  const r = resultOf(results, key);
  return r?.status === "ok" ? r : undefined;
};

export const isCategorical = (c: Column): boolean => c.kind === "binary" || c.kind === "nominal" || c.kind === "ordinal";

/** Levels in stored order; the distinct values when the column has none. */
export function levelsOf(data: Dataset, column: Column): Level[] {
  if (column.levels?.length) return column.levels;
  const seen = [...new Set(data.rows.map((r) => r[column.id]).filter((v): v is string | number => !isBlank(v)))];
  const numeric = seen.every((v) => Number.isFinite(Number(v)));
  return seen
    .sort((a, b) => (numeric ? Number(a) - Number(b) : String(a) < String(b) ? -1 : 1))
    .map((value) => ({ value, label: String(value) }));
}
export function levelOfRow(levels: readonly Level[], row: Row, id: string): Level | undefined {
  const v = row[id];
  return isBlank(v) ? undefined : matchLevel(levels, v);
}
/** Finite numbers of a column, optionally only for some rows. */
export function numbersOf(rows: readonly Row[], id: string): number[] {
  return rows.flatMap((r) => {
    const v = r[id];
    if (isBlank(v)) return [];
    const x = Number(v);
    return Number.isFinite(x) ? [x] : [];
  });
}

/**
 * Long numeric scales (pain 0 to 10, Apgar, SOFA) arrive as ordinal columns
 * with a level per number. They are analysed as scores, not as eleven groups.
 */
export function isScore(c: Column): boolean {
  if (c.kind !== "ordinal") return false;
  return !c.levels?.length || (c.levels.length > 6 && c.levels.every((l) => typeof l.value === "number"));
}
/**
 * A category recorded only as the numbers 0, 1, 2 (number of sites, grade). The numbers
 * are taken as an order, so groups are compared by ranks, and the reader is told.
 */
export function isCodedOrder(data: Dataset, c: Column): boolean {
  if ((c.kind !== "nominal" && c.kind !== "ordinal") || isScore(c)) return false;
  const levels = levelsOf(data, c);
  return levels.length > 2 && levels.every((l) => /^(code\s*)?\d+$/i.test(l.label.trim()));
}
/** The dataset with scores marked as measurements, so the engine treats them as numbers. */
export function scoresAsNumbers(data: Dataset): Dataset {
  if (!data.columns.some(isScore)) return data;
  return { ...data, columns: data.columns.map((c) => (isScore(c) ? { ...c, kind: "continuous", levels: undefined } : c)) };
}

/** "Age (years)". */
export function labelWithUnit(c: Column): string {
  if (!c.unit || c.label.toLowerCase().includes(`(${c.unit.toLowerCase()})`)) return c.label;
  return `${c.label} (${c.unit})`;
}

export const YES = /^(yes|y|present|positive|\+|\+ve|true|done|abnormal|event|died|dead|death)$/i;
export const NO = /^(no|n|absent|negative|-|-ve|false|not done|normal|no event|none|nil|alive|survived)$/i;
const PLAIN_YES = /^(yes|y|present|positive|\+|\+ve|true|done)$/i;
const PLAIN_NO = /^(no|n|absent|negative|-|-ve|false|not done|nil)$/i;
/** The level that can only mean "yes", whichever of the two comes first; undefined when it would be a guess. */
export function certainYes(levels: readonly Level[]): Level | undefined {
  if (levels.length !== 2) return undefined;
  const yes = levels.filter((l) => PLAIN_YES.test(l.label.trim()));
  return yes.length === 1 && levels.some((l) => PLAIN_NO.test(l.label.trim())) ? yes[0] : undefined;
}
/** Yes/no variables take one table row (the event); Male/Female take two. */
export function isYesNo(levels: readonly Level[]): boolean {
  return levels.length === 2 && NO.test(levels[0].label.trim()) && YES.test(levels[1].label.trim());
}
/** Column heading for a group: "Diabetes: No" where "No" alone would say nothing. */
export function groupHeading(column: Column, label: string): string {
  return YES.test(label.trim()) || NO.test(label.trim()) || /^\d+$/.test(label.trim()) ? `${column.label}: ${label}` : label;
}
/** "Diabetes" for yes; "Outcome: died" when the word carries meaning. */
export function eventLabel(column: Column, level: Level): string {
  return /^(yes|y|true|present|done)$/i.test(level.label.trim()) ? column.label : `${column.label}${/^\d+$/.test(level.label.trim()) ? "" : ":"} ${level.label}`;
}
/** "with" and "without" the condition say it all: not so for alive/died or normal/abnormal. */
export function isPlainYesNo(levels: readonly Level[]): boolean {
  return isYesNo(levels) && /^(yes|y|present|true|done|\+|\+ve)$/i.test(levels[1].label.trim());
}
