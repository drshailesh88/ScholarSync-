/** "Table 1" and its relatives: describing patients and comparing groups. */
import type { Column, Dataset, ResultTable, StatResult, TableCell } from "../types";
import { columnOf, eventLabel, groupHeading, isYesNo, labelWithUnit, levelsOf, normKey, numbersOf, okResult, resultOf, type Finished, type SpecOf } from "../run/context";
import { alternativesNote } from "../run/alternatives";
import { publishedOf, type Published } from "../run/norms";
import { leftOutOf, type Replaced } from "../run/groups";
import { summaryDetails, type CategoryGroup, type NumericGroup, type NumericSummaryDetails } from "../run/summaries";
import { abbreviations, blank, cell, countCell, estimateCell, head, missingNote, numberCell, pCell, rowLabel, statisticCell, table, testNote, theTest, type Abbreviation } from "./cells";
import { hasTrends, trendCells, trendHead, trendNotes } from "./trend";
import { dataDecimals, formatNumber, inSentence, limitsText, listText, rangeText, summaryDigits } from "./format";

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

type Style = NumericSummaryDetails["style"];
interface VariableRows { rows: TableCell[][]; numeric: Style[] | null }
/** The rows of one variable; `tail` goes on its first line. */
function variableRows(data: Dataset, column: Column, summary: StatResult | undefined, withOverall: boolean, tail: TableCell[]): VariableRows {
  const d = summaryDetails(summary);
  if (!d) return { rows: [[rowLabel(column.label), blank("Not recorded")]], numeric: null };
  if (d.kind === "numeric") {
    const spread = d.style === "median_iqr" ? d.overall.summary?.iqr : d.overall.summary?.sd;
    const digits = digitsFor(data, column, spread);
    const groups = d.groups.length === 1 ? d.groups : [...(withOverall ? [d.overall] : []), ...d.groups];
    if (d.both) {
      const styles: Style[] = ["mean_sd", "median_iqr"];
      return {
        rows: [
          [rowLabel(labelWithUnit(column)), ...groups.map(() => blank()), ...tail],
          ...styles.map((s) => [rowLabel(STYLE_NAME[s], 1), ...groups.map((g) => summaryCell(g, s, digits)), ...tail.map(() => blank())]),
        ],
        numeric: styles,
      };
    }
    return { rows: [[rowLabel(`${labelWithUnit(column)}, ${STYLE_NAME[d.style]}`), ...groups.map((g) => summaryCell(g, d.style, digits)), ...tail]], numeric: [d.style] };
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
    if (v.numeric) v.numeric.forEach((s) => styles.add(s));
    else categories = true;
    return v.rows;
  });
  const norms = normTable(spec, data, results);
  if (!rows.length) return norms;
  return [
    table(`${spec.id}_table`, spec.title || "Characteristics of the patients",
      [[head("Characteristic", { align: "left" }), { ...head(`All patients (n = ${data.rows.length})`), values: [data.rows.length] }]], rows,
      [spreadNote(styles), categories ? "Percentages are of the patients with a recorded value." : null, missingNote(spec.variables.map((id) => columnOf(data, id)))]),
    ...norms,
  ];
}

/** The decimals a number was written with. */
export const givenDecimals = (v: number): number => (String(v).split(".")[1] ?? "").length;
/** "120", or "12%" for a proportion. */
export const publishedText = (p: Published): string => (p.kind === "number" ? formatNumber(p.value, "decimal", givenDecimals(p.value)) : `${formatNumber(p.value, "proportion", Math.max(0, givenDecimals(Number((100 * p.value).toPrecision(12)))))}%`);
export const levelTitle = (data: Dataset, column: Column, label: string): string => {
  const levels = levelsOf(data, column);
  const level = levels.find((l) => l.label === label);
  const title = level ? eventLabel(column, level) : column.label;
  // The category is always named, "yes" too: a published proportion is about one of them.
  return title === column.label ? `${column.label}: ${label}` : title;
};

function normTable(spec: SpecOf<"describe">, data: Dataset, results: Finished["results"]): ResultTable[] {
  const ids = Object.keys(spec.norms ?? {});
  const tests = new Map<string, string[]>();
  const styles = new Set<string>();
  const sources: string[] = [];
  let shares = false;
  const rows = ids.flatMap((id) => {
    const r = okResult(results, normKey(id));
    const p = publishedOf(r);
    if (!r || !p) return [];
    const column = columnOf(data, id);
    tests.set(r.label, [...(tests.get(r.label) ?? []), column.label]);
    if (p.source) sources.push(`${column.label}, ${p.source}`);
    const e = r.estimates[0];
    const end = [statisticCell(r), pCell(r.p)];
    if (p.kind === "category") {
      shares = true;
      const gap = cell(`${formatNumber(e.value, "proportion")}${e.ci ? ` (${limitsText(e.ci, "proportion")})` : ""}`, [100 * e.value, 100 * (e.ci?.low ?? NaN), 100 * (e.ci?.high ?? NaN)], { align: "center" });
      return [[rowLabel(`${levelTitle(data, column, p.level)}, n (%)`), numberCell(p.n, "count"), countCell(p.count, p.n), cell(publishedText(p), [100 * p.value], { align: "center" }), gap, ...end]];
    }
    styles.add(p.style);
    const s = p.summary;
    const digits = digitsFor(data, column, p.style === "median_iqr" ? s.iqr : s.sd);
    return [[rowLabel(`${labelWithUnit(column)}, ${STYLE_NAME[p.style]}`), numberCell(s.n, "count"), summaryCell({ label: "", value: null, size: s.n, summary: s }, p.style, digits), cell(publishedText(p), [p.value], { align: "center" }), estimateCell(e.value, e.ci, digits), ...end]];
  });
  if (!rows.length) return [];
  const refused = ids.flatMap((id) => { const r = resultOf(results, normKey(id)); return r?.status === "refused" ? [`${columnOf(data, id).label} was not compared: ${r.refusal ?? ""}`] : []; });
  return [table(
    `${spec.id}_norms`, "Comparison of the patients with published values",
    [[head("Characteristic", { align: "left" }), head("n"), head("These patients"), head("Published value"), head("Difference (95% CI)"), head("Test statistic"), head("P value")]], rows,
    [
      [spreadNote(styles)?.replace(/\.$/, ""), abbreviations("CI")].filter(Boolean).join("; "),
      `Every difference is these patients minus the published value${shares ? "; for categories it is in percentage points" : ""}.`,
      testNote(tests),
      ...ids.map((id) => alternativesNote(columnOf(data, id).label, okResult(results, normKey(id)))),
      sources.length ? `${sources.length > 1 ? "Sources" : "Source"} of the published ${sources.length > 1 ? "values" : "value"}: ${sources.join("; ")}.` : null,
      "Published values are taken as exact, without the uncertainty of the study they came from.",
      ...refused,
    ],
  )];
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
  const trends = hasTrends(spec, results);
  let categories = false;
  const rows = spec.variables.flatMap((id) => {
    const column = columnOf(data, id);
    const r = resultOf(results, id);
    if (r?.status === "ok") tests.set(r.label, [...(tests.get(r.label) ?? []), column.label]);
    if (r?.status === "refused") refusals.push(`${column.label} was not tested: ${r.refusal ?? "the test could not be done"}`);
    const tail = [statisticCell(okResult(results, id)), r?.status === "ok" ? pCell(r.p) : blank("–"), ...(trends ? trendCells(data, results, id) : [])];
    const v = variableRows(data, column, resultOf(results, `${id}_summary`), withOverall, tail);
    if (v.numeric) v.numeric.forEach((s) => styles.add(s));
    else categories = true;
    return v.rows;
  });
  const count = (label: string, n: number): TableCell => ({ ...head(`${label} (n = ${n})`), values: [n] });
  const out = [
    table(
      `${spec.id}_table`, spec.title || `Characteristics of the patients by ${inSentence(group.label)}`,
      [[head("Characteristic", { align: "left" }), ...(withOverall ? [count("All patients", first.overall.size)] : []), ...first.groups.map((g) => count(groupHeading(group, g.label), g.size)), head("Test statistic"), head("P value"), ...(trends ? trendHead() : [])]],
      rows,
      [
        spreadNote(styles),
        testNote(tests),
        ...trendNotes(spec, data, results),
        ...replacedNotes(spec, data, results),
        ...spec.variables.map((id) => alternativesNote(columnOf(data, id).label, okResult(results, id))),
        ...leftOutNotes(spec, data, results),
        ...spec.variables.filter((id) => group.cut?.from.includes(id) && okResult(results, id)).map((id) => `${group.label} was made from ${columnOf(data, id).label}, so the groups must differ in it and that P value means nothing.`),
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
