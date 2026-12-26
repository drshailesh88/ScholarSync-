/** Table building blocks. Every cell that prints a number carries the exact number too. */
import type { Interval, ResultTable, StatResult, TableCell } from "../types";
import { ciText, formatNumber, intervalDigits, listText, type NumberStyle } from "./format";

type CellOptions = Omit<TableCell, "text" | "values">;
export function cell(text: string, values?: readonly (number | null | undefined)[], o: CellOptions = {}): TableCell {
  const exact = values?.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  return { text, ...(exact?.length ? { values: exact } : {}), ...o };
}
export const rowLabel = (text: string, indent = 0, bold = false): TableCell => cell(text, undefined, { align: "left", ...(indent ? { indent } : {}), ...(bold ? { bold } : {}) });
export const head = (text: string, o: CellOptions = {}): TableCell => cell(text, undefined, { bold: true, align: "center", ...o });
export const numberCell = (v: number | null | undefined, style: NumberStyle, digits?: number): TableCell =>
  cell(formatNumber(v, style, digits), [v], { align: "center" });
export const pCell = (p: number | null | undefined, mark = true): TableCell => ({
  ...numberCell(p, "p"),
  ...(mark && typeof p === "number" && p < 0.05 ? { bold: true } : {}),
});
export const blank = (text = ""): TableCell => cell(text, undefined, { align: "center" });

export const estimateText = (value: number, ci: Interval | undefined, digits: number): string =>
  effectText(value, ci, intervalDigits(value, ci, digits));
const effectText = (value: number, ci: Interval | undefined, digits: number): string =>
  formatNumber(value, "decimal", digits) + (ci ? ` (${ciText(ci, digits)})` : "");
export function estimateCell(value: number | undefined, ci: Interval | undefined, digits: number): TableCell {
  if (value === undefined) return blank("–");
  return cell(estimateText(value, ci, digits), [value, ci?.low, ci?.high], { align: "center" });
}

/** "12 (34.3)" for a header that says n (%). */
export function countCell(count: number, total: number): TableCell {
  if (total === 0) return blank("–");
  const pct = (100 * count) / total;
  return cell(`${formatNumber(count, "count")} (${formatNumber(pct, "percent")})`, [count, pct], { align: "center" });
}

const SYMBOLS: Record<string, string> = {
  "chi-square": "χ²", "wald chi-square": "Wald χ²", "chi-squared": "χ²", "x-squared": "χ²", "friedman chi-squared": "χ²", "mcnemar's chi-squared": "χ²", "likelihood ratio chi-square": "Likelihood ratio χ²", chi2: "χ²", x2: "χ²", rho: "ρ", tau: "τ",
};
export const statisticSymbol = (name: string): string => SYMBOLS[name.toLowerCase()] ?? name;

const df = (v: number): string => (Number.isInteger(v) ? String(v) : formatNumber(v, "decimal", 1));
/** "t = 2.31 (df 45.2)". */
export function statisticText(r: StatResult): string {
  const s = r.statistic;
  if (!s) return "–";
  const d = s.df === undefined ? "" : ` (df ${Array.isArray(s.df) ? s.df.map(df).join(", ") : df(s.df)})`;
  // Rank sums are whole or half numbers.
  const digits = /^(u|w|v|s)$/i.test(s.name) && Number.isInteger(2 * s.value) ? (Number.isInteger(s.value) ? 0 : 1) : Math.abs(s.value) >= 1000 ? 1 : 2;
  return `${statisticSymbol(s.name)} = ${formatNumber(s.value, "decimal", digits)}${d}`;
}
export function statisticCell(r: StatResult | undefined): TableCell {
  if (!r?.statistic) return blank("–");
  const d = r.statistic.df;
  return cell(statisticText(r), [r.statistic.value, ...(Array.isArray(d) ? d : [d])], { align: "center" });
}

export const ABBREVIATIONS = {
  CI: "confidence interval", SD: "standard deviation", SE: "standard error", IQR: "interquartile range", OR: "odds ratio",
  HR: "hazard ratio", RR: "risk ratio", IRR: "incidence rate ratio", B: "regression coefficient", AUC: "area under the ROC curve",
  ROC: "receiver operating characteristic", PPV: "positive predictive value", NPV: "negative predictive value",
  "LR+": "positive likelihood ratio", "LR−": "negative likelihood ratio", ICC: "intraclass correlation coefficient", df: "degrees of freedom",
} as const;
export type Abbreviation = keyof typeof ABBREVIATIONS;
export function abbreviations(...keys: Abbreviation[]): string {
  return `${[...new Set(keys)].map((k) => `${k}, ${ABBREVIATIONS[k]}`).join("; ")}.`;
}

/** "Missing values: BMI 4, HbA1c 2." or null when none. */
export function missingNote(items: { label: string; missing: number }[]): string | null {
  const some = items.filter((i) => i.missing > 0);
  return some.length ? `Missing values: ${some.map((i) => `${i.label} ${i.missing}`).join(", ")}.` : null;
}
export function testNote(tests: Map<string, string[]>, always = false): string | null {
  const entries = [...tests];
  if (entries.length === 0) return null;
  if (entries.length === 1 && !always) return `P values are from ${theTest(entries[0][0])}.`;
  return `Tests: ${entries.map(([t, vars]) => `${testName(t)} (${vars.join(", ")})`).join("; ")}.`;
}
/** Labels read as names mid-sentence: "chi-square test", "Welch's t test". */
export function testName(label: string): string {
  return /^(Welch|Student|Fisher|Mann|Kruskal|Wilcoxon|McNemar|Cochran|Friedman|Pearson|Spearman|Kendall|Kaplan|Cox|Poisson|Cohen|Bland|Cronbach|Tukey|Dunn|Games|Bonferroni|Holm|DeLong|Firth|ROC|AUC|Levene|Shapiro|Jonckheere)/.test(label)
    ? label
    : label.charAt(0).toLowerCase() + label.slice(1);
}

/** "Welch's ANOVA", but "the one-way ANOVA". */
export const theTest = (label: string): string => (/^\S+'s /.test(label) || !/(tests?(?: for trend)?|ANOVA|contrast between the means)( \(.*\))?$/.test(label) ? testName(label) : `the ${testName(label)}`);

export function table(id: string, title: string, header: TableCell[][], rows: TableCell[][], footnotes: (string | null | undefined)[]): ResultTable {
  return { id, title, header, rows, footnotes: footnotes.filter((f): f is string => !!f) };
}
export const joinLabels = (labels: string[]): string => listText(labels);
