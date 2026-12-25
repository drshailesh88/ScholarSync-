/** "Table 1" and its relatives: describing patients and comparing groups. */
import type { Column, Dataset, ResultTable, StatResult, TableCell } from "../types";
import { columnOf, eventLabel, groupHeading, isYesNo, labelWithUnit, levelsOf, numbersOf, okResult, resultOf, type Finished, type SpecOf } from "../run/context";
import { alternativesNote } from "../run/alternatives";
import { leftOutOf, type Replaced } from "../run/groups";
import { summaryDetails, type CategoryGroup, type NumericGroup, type NumericSummaryDetails } from "../run/summaries";
import { abbreviations, blank, cell, countCell, estimateCell, head, missingNote, pCell, rowLabel, statisticCell, table, testNote, theTest, type Abbreviation } from "./cells";
import { dataDecimals, formatNumber, inSentence, listText, rangeText, summaryDigits } from "./format";

/** Decimals used for every summary of one variable, so its row lines up. */
export function digitsFor(data: Dataset, column: Column, spread: number | null | undefined): number {
  return summaryDigits(dataDecimals(column, numbersOf(data.rows, column.id)), spread ?? 0);
}
export const STYLE_NAME = { mean_sd: "mean ± SD", median_iqr: "median (IQR)", mean_se: "mean ± SE" } as const;

export function summaryText(g: NumericGroup, style: NumericSummaryDetails["style"], digits: number): string {
  const s = g.summary;
  if (!s) return "–";
  if (s.n === 1) return formatNumber(s.median, "decimal", digits);
  if (style === "median_iqr") return `${formatNumber(s.median, "decimal", digits)} (${rangeText(s.q1, s.q3, digits)})`;
  const spread = style === "mean_se" ? s.se : s.sd;
  return `${formatNumber(s.mean, "decimal", digits)}${spread === null ? "" : ` ± ${formatNumber(spread, "decimal", digits)}`}`;
}
function summaryCell(g: NumericGroup, style: NumericSummaryDetails["style"], digits: number): TableCell {
  const s = g.summary;
  if (!s) return blank("–");
  return cell(summaryText(g, style, digits), style === "median_iqr" ? [s.median, s.q1, s.q3] : [s.mean, style === "mean_se" ? s.se : s.sd], { align: "center" });
}

interface VariableRows { rows: TableCell[][]; numeric: NumericSummaryDetails["style"] | null }
/** The rows of one variable; `tail` goes on its first line. */
function variableRows(data: Dataset, column: Column, summary: StatResult | undefined, withOverall: boolean, tail: TableCell[]): VariableRows {
  const d = summaryDetails(summary);
  if (!d) return { rows: [[rowLabel(column.label), blank("Not recorded")]], numeric: null };
  if (d.kind === "numeric") {
    const spread = d.style === "median_iqr" ? d.overall.summary?.iqr : d.overall.summary?.sd;
    const digits = digitsFor(data, column, spread);
    const groups = d.groups.length === 1 ? d.groups : [...(withOverall ? [d.overall] : []), ...d.groups];
    return { rows: [[rowLabel(`${labelWithUnit(column)}, ${STYLE_NAME[d.style]}`), ...groups.map((g) => summaryCell(g, d.style, digits)), ...tail]], numeric: d.style };
  }
  const groups: CategoryGroup[] = d.groups.length === 1 ? d.groups : [...(withOverall ? [d.overall] : []), ...d.groups];
  const levels = levelsOf(data, column);
  const line = (value: string | number) => groups.map((g) => countCell(g.counts.find((c) => c.value === value)?.count ?? 0, g.n));
  if (isYesNo(levels)) return { rows: [[rowLabel(`${eventLabel(column, levels[1])}, n (%)`), ...line(levels[1].value), ...tail]], numeric: null };
  return {
    rows: [
      [rowLabel(`${column.label}, n (%)`), ...groups.map(() => blank()), ...tail],
      ...levels.filter((l) => d.overall.counts.some((c) => c.value === l.value && (c.count > 0 || levels.length <= 6))).map((l) => [rowLabel(l.label, 1), ...line(l.value), ...tail.map(() => blank())]),
    ],
    numeric: null,
  };
}

const spreadNote = (styles: Set<string>): string | null => {
  const keys: Abbreviation[] = [];
  if (styles.has("mean_sd")) keys.push("SD");
  if (styles.has("mean_se")) keys.push("SE");
  if (styles.has("median_iqr")) keys.push("IQR");
  return keys.length ? abbreviations(...keys) : null;
};

export function describeTables({ spec, data, results }: Finished<SpecOf<"describe">>): ResultTable[] {
  const styles = new Set<string>();
  let categories = false;
  const rows = spec.variables.flatMap((id) => {
    const r = resultOf(results, id);
    if (!r || r.status === "refused") return [];
    const v = variableRows(data, columnOf(data, id), r, true, []);
    if (v.numeric) styles.add(v.numeric);
    else categories = true;
    return v.rows;
  });
  if (!rows.length) return [];
  return [
    table(`${spec.id}_table`, spec.title || "Characteristics of the patients",
      [[head("Characteristic", { align: "left" }), { ...head(`All patients (n = ${data.rows.length})`), values: [data.rows.length] }]], rows,
      [spreadNote(styles), categories ? "Percentages are of the patients with a recorded value." : null, missingNote(spec.variables.map((id) => columnOf(data, id)))]),
  ];
}

export interface PairRow { a: string; b: string; difference?: number; ci?: StatResult["estimates"][number]["ci"]; statistic?: number; p?: number; pAdjusted?: number }

/** "For Hypertension, Fisher's exact test was used instead of the chi-square test, because …" */
function replacedNotes(spec: SpecOf<"compare_groups">, data: Dataset, results: Finished["results"]): string[] {
  const same = new Map<string, string[]>();
  for (const id of new Set(spec.variables)) {
    const r = okResult(results, id);
    const d = r?.details.replaced as Replaced | undefined;
    if (!r || !d) continue;
    const label = columnOf(data, id).label;
    // The reason may name the variable; then each has its own note.
    const text = `${theTest(r.label)} was used instead of ${d.named}, because ${d.reason}`;
    same.set(text, [...(same.get(text) ?? []), label]);
  }
  return [...same].map(([text, labels]) => `For ${listText(labels)}, ${text}.`);
}

/** One line for all variables that left out the same groups. */
function leftOutNotes(spec: SpecOf<"compare_groups">, data: Dataset, results: Finished["results"]): string[] {
  const same = new Map<string, string[]>();
  for (const id of new Set(spec.variables)) {
    const l = leftOutOf(okResult(results, id));
    if (l) same.set(l.who, [...(same.get(l.who) ?? []), columnOf(data, id).label]);
  }
  return [...same].map(([who, labels]) => `For ${listText(labels)}, ${who.charAt(0).toLowerCase()}${who.slice(1)}, so the test leaves out ${/ and the group /.test(who) ? "those groups" : "that group"}.`);
}

export function compareTables({ spec, data, results }: Finished<SpecOf<"compare_groups">>): ResultTable[] {
  const group = columnOf(data, spec.group);
  const first = spec.variables.map((id) => summaryDetails(resultOf(results, `${id}_summary`))).find((d) => d !== null);
  if (!first) return [];
  const withOverall = first.groups.length <= 3;
  const styles = new Set<string>();
  const tests = new Map<string, string[]>();
  const refusals: string[] = [];
  let categories = false;
  const rows = spec.variables.flatMap((id) => {
    const column = columnOf(data, id);
    const r = resultOf(results, id);
    if (r?.status === "ok") tests.set(r.label, [...(tests.get(r.label) ?? []), column.label]);
    if (r?.status === "refused") refusals.push(`${column.label} was not tested: ${r.refusal ?? "the test could not be done"}`);
    const tail = [statisticCell(okResult(results, id)), r?.status === "ok" ? pCell(r.p) : blank("–")];
    const v = variableRows(data, column, resultOf(results, `${id}_summary`), withOverall, tail);
    if (v.numeric) styles.add(v.numeric);
    else categories = true;
    return v.rows;
  });
  const count = (label: string, n: number): TableCell => ({ ...head(`${label} (n = ${n})`), values: [n] });
  const out = [
    table(
      `${spec.id}_table`, spec.title || `Characteristics of the patients by ${inSentence(group.label)}`,
      [[head("Characteristic", { align: "left" }), ...(withOverall ? [count("All patients", first.overall.size)] : []), ...first.groups.map((g) => count(groupHeading(group, g.label), g.size)), head("Test statistic"), head("P value")]],
      rows,
      [
        spreadNote(styles),
        testNote(tests),
        ...replacedNotes(spec, data, results),
        ...spec.variables.map((id) => alternativesNote(columnOf(data, id).label, okResult(results, id))),
        ...leftOutNotes(spec, data, results),
        categories ? "Percentages are of the patients in each column with a recorded value." : null,
        missingNote([group, ...spec.variables.map((id) => columnOf(data, id))]),
        ...refusals,
      ],
    ),
  ];
  const posthoc = spec.variables.flatMap((id) => {
    const r = okResult(results, `${id}_posthoc`);
    return r ? [{ column: columnOf(data, id), r, pairs: pairRows(r) }] : [];
  });
  if (posthoc.length) {
    const differences = posthoc.some((p) => p.pairs.some((x) => x.difference !== undefined));
    const methods = new Map<string, string[]>();
    for (const p of posthoc) methods.set(p.r.label, [...(methods.get(p.r.label) ?? []), p.column.label]);
    out.push(
      table(
        `${spec.id}_posthoc`, `Pairwise comparisons between the groups of ${inSentence(group.label)}`,
        [[head("Variable and comparison", { align: "left" }), ...(differences ? [head("Difference (95% CI)")] : []), head("Adjusted P value")]],
        posthoc.flatMap(({ column, pairs }) => {
          const digits = digitsFor(data, column, Math.max(...pairs.map((p) => (p.ci ? (p.ci.high - p.ci.low) / 2 : 0))));
          return [
            [rowLabel(labelWithUnit(column)), ...(differences ? [blank()] : []), blank()],
            ...pairs.map((p) => [rowLabel(p.difference === undefined ? `${p.a} and ${p.b}` : `${p.a} − ${p.b}`, 1), ...(differences ? [estimateCell(p.difference, p.ci, digits)] : []), pCell(p.pAdjusted ?? p.p)]),
          ];
        }),
        [differences ? abbreviations("CI") : null, testNote(methods, true)],
      ),
    );
  }
  return out;
}

/** Post hoc comparisons in one shape. Dunn's differences are in mean ranks, which no reader can use, so they are left out. */
export function pairRows(r: StatResult): PairRow[] {
  const list = r.details.comparisons;
  if (!Array.isArray(list)) return [];
  return (list as { a: string; b: string; difference: number; ci: PairRow["ci"] | null; statistic: number; pAdjusted: number }[]).map((c) => ({
    a: c.a, b: c.b, statistic: c.statistic, pAdjusted: c.pAdjusted,
    ...(c.ci ? { difference: c.difference, ci: c.ci } : {}),
  }));
}
