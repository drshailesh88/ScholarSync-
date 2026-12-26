/** Tables for repeated measurements, correlation and agreement. */
import type { Estimate, Interval, ResultTable, StatResult, TableCell } from "../types";
import { columnOf, groupHeading, isYesNo, labelWithUnit, levelsOf, okResult, resultOf, type Finished, type SpecOf } from "../run/context";
import { CHANGE, codeMatch, commonLevels, correlationPairs, isTwoWay, pairKey } from "../run/measures";
import { alternativesNote } from "../run/alternatives";
import { directions } from "../run/order";
import { summaryDetails, type CategoryGroup } from "../run/summaries";
import { abbreviations, blank, cell, countCell, estimateCell, head, missingNote, numberCell, pCell, rowLabel, statisticCell, statisticText, table, testName, testNote } from "./cells";
import { formatNumber, limitsText, inSentence, listText, pText } from "./format";
import { digitsFor, pairRows, STYLE_NAME, summaryText } from "./groupTables";
import { digitsForEffect } from "./modelTables";

export interface RmEffectRow { term: "time" | "group" | "group_by_time"; label: string; F: number; dfUsed: number; dfErrorUsed: number; pUsed: number; partialEtaSquared: number }
export interface MixedContrast { group: { label: string } | null; versus?: { label: string }; from?: string; to?: string; measure?: string; estimate: number; se: number; p: number; ci: Interval }
export interface MixedTerm { id: string; label: string; f: number | null; numDf: number; denDf: number | null; p: number | null }
export interface MixedDetails { terms: MixedTerm[]; changesFromFirst: MixedContrast[]; groupDifferences: MixedContrast[]; patients: number; measurements: number }
export const mixedDetails = (r: StatResult): MixedDetails => r.details as unknown as MixedDetails;
export const isMixed = (r: StatResult | undefined): boolean => r?.method === "linear_mixed_model";

/** The change that a paired test estimates, when it has one. */
export function changeOf(r: StatResult | undefined): Estimate | undefined {
  return r?.status === "ok" ? r.estimates.find((e) => e.name === "mean_difference" || e.name === "hodges_lehmann" || e.name === "proportion_change") : undefined;
}
const refusals = (results: Finished["results"], name: (key: string) => string): string[] =>
  results.filter((r) => r.result.status === "refused").map((r) => `${name(r.key)}: ${r.result.refusal ?? "not tested"}`);

const pctCi = (e: Estimate): TableCell =>
  cell(`${formatNumber(e.value, "proportion")}${e.ci ? ` (${limitsText(e.ci, "proportion")})` : ""}`, [e.value * 100, ...(e.ci ? [e.ci.low * 100, e.ci.high * 100] : [])], { align: "center" });

/** Each pair is exact or approximate by itself. */
function pairExactness(list: StatResult[]): string {
  const each = list.flatMap((r) => ((r.details.comparisons ?? []) as { exact?: boolean }[]).flatMap((c) => (typeof c.exact === "boolean" ? [c.exact] : [])));
  if (!each.length || !/signed.rank/i.test(list[0].method)) return "";
  return each.every(Boolean) ? " (exact P)" : each.some(Boolean) ? " (exact P for pairs without ties or unchanged patients, approximate P for the others)" : " (approximate P)";
}

export function pairedTables({ spec, data, results }: Finished<SpecOf<"paired">>): ResultTable[] {
  const ids = [...new Set(spec.measures)];
  const columns = ids.map((id) => columnOf(data, id));
  const first = summaryDetails(okResult(results, `${ids[0]}_summary`));
  if (!first) return [];
  const group = spec.group ? columnOf(data, spec.group) : null;
  const groups = group ? first.groups : [first.overall];
  const tests = group ? groups.map((_, i) => okResult(results, `g${i + 1}_test`)) : [okResult(results, "test")];
  const between = okResult(results, "between");
  const changeTest = okResult(results, CHANGE);
  const changeSummary = summaryDetails(okResult(results, `${CHANGE}_summary`));
  const mixed = [between, tests[0]].find(isMixed);
  const lastColumn = group !== null && (changeTest !== undefined || between !== undefined);
  const digits = first.kind === "numeric" ? digitsFor(data, columns[0], first.overall.summary?.sd) : 1;
  const named = new Map<string, string[]>();
  const add = (r: StatResult | undefined, what: string): void => { if (r) named.set(r.label, [...new Set([...(named.get(r.label) ?? []), what])]); };
  tests.forEach((t) => add(t, group ? "change within each group" : "change over time"));
  add(changeTest, "change between groups");
  add(between, "groups over time");

  const gap = (): TableCell[] => (lastColumn ? [blank()] : []);
  const rows: TableCell[][] = [];
  columns.forEach((c, j) => {
    const d = summaryDetails(okResult(results, `${ids[j]}_summary`));
    if (!d) return;
    if (d.kind === "numeric") {
      const shown = group ? d.groups : [d.overall];
      rows.push([rowLabel(`${labelWithUnit(c)}, ${STYLE_NAME[d.style]}`), ...shown.map((g) => cell(summaryText(g, d.style, digits), g.summary ? (d.style === "median_iqr" ? [g.summary.median, g.summary.q1, g.summary.q3] : [g.summary.mean, g.summary.sd]) : [], { align: "center" })), ...gap()]);
      return;
    }
    const shown: CategoryGroup[] = group ? d.groups : [d.overall];
    const levels = levelsOf(data, c);
    const line = (v: string | number) => shown.map((g) => countCell(g.counts.find((x) => x.value === v)?.count ?? 0, g.n));
    if (isYesNo(levels)) rows.push([rowLabel(`${c.label}, n (%)`), ...line(levels[1].value), ...gap()]);
    else rows.push([rowLabel(`${c.label}, n (%)`), ...shown.map(() => blank()), ...gap()], ...levels.map((l) => [rowLabel(l.label, 1), ...line(l.value), ...gap()]));
  });
  if (changeSummary?.kind === "numeric")
    rows.push([rowLabel(`Change, ${STYLE_NAME[changeSummary.style]}`), ...changeSummary.groups.map((g) => cell(summaryText(g, changeSummary.style, digits), g.summary ? (changeSummary.style === "median_iqr" ? [g.summary.median, g.summary.q1, g.summary.q3] : [g.summary.mean, g.summary.sd]) : [], { align: "center" })), changeTest ? pCell(changeTest.p) : blank("–")]);
  const changes = tests.map(changeOf);
  if (changes.some(Boolean)) {
    const name = changes.find(Boolean)?.name;
    rows.push([
      rowLabel(name === "proportion_change" ? "Change, percentage points (95% CI)" : name === "hodges_lehmann" ? "Median change (95% CI)" : "Mean change (95% CI)"),
      ...changes.map((e) => (e ? (e.name === "proportion_change" ? pctCi(e) : estimateCell(e.value, e.ci, digits)) : blank("–"))), ...gap(),
    ]);
  }
  if (tests.some((t) => t && !isMixed(t))) {
    rows.push([rowLabel("Test statistic"), ...tests.map(statisticCell), ...gap()]);
    rows.push([rowLabel(group ? "P value within the group" : "P value"), ...tests.map((t) => (t ? pCell(t.p) : blank("–"))), ...gap()]);
  }
  const sizes = groups.map((g) => ("summary" in g ? (g.summary?.n ?? 0) : g.n));
  const out = [
    table(
      `${spec.id}_table`, spec.title || `${listText(columns.map((c) => c.label))} in the same patients`,
      [[head("", { align: "left" }), ...groups.map((g, i) => ({ ...head(`${group ? groupHeading(group, g.label) : "All patients"} (n = ${mixed ? g.size : sizes[i]})`), values: [mixed ? g.size : sizes[i]] })), ...(lastColumn ? [head("P value between groups")] : [])]],
      rows,
      [
        [...(first.kind === "numeric" ? [first.style === "median_iqr" ? "IQR" as const : "SD" as const] : []), ...(changes.some(Boolean) ? ["CI" as const] : [])].map((k) => abbreviations(k).slice(0, -1)).join("; ").replace(/.$/, "$&."),
        testNote(named, true),
        codeMatch(data, ids)?.note ?? null,
        ...tests.map((t, i) => alternativesNote(group ? `the change in ${groupHeading(group, groups[i].label)}` : "the change", t)),
        alternativesNote("the change between groups", changeTest),
        mixed ? "Means and SDs are of the values recorded at each time; the mixed model also uses patients with some measurements missing." : "Only patients with every measurement are included.",
        missingNote([...columns, ...(group ? [group] : [])]),
        ...refusals(results, (k) => (k.startsWith("g") && group ? groups[Number(/\d+/.exec(k)?.[0] ?? 1) - 1]?.label ?? k : "Comparison")),
      ],
    ),
  ];
  const posts = (group ? groups.map((g, i) => ({ label: g.label, r: okResult(results, `g${i + 1}_posthoc`) })) : [{ label: "", r: okResult(results, "posthoc") }]).filter((p): p is { label: string; r: StatResult } => p.r !== undefined);
  if (posts.length) {
    const share = posts[0].r.estimates[0]?.name === "proportion_change";
    out.push(table(
      `${spec.id}_posthoc`, "Pairwise comparisons between the occasions",
      [[head("Comparison", { align: "left" }), head(share ? "Difference, percentage points (95% CI)" : "Difference (95% CI)"), head("Adjusted P value")]],
      posts.flatMap(({ label, r }) => [
        ...(label ? [[rowLabel(label), blank(), blank()]] : []),
        // McNemar's change is second minus first; the label from the engine is turned to match.
        ...r.estimates.map((e) => [rowLabel(share ? e.label.split(" − ").reverse().join(" − ") : e.label, label ? 1 : 0), share ? pctCi(e) : estimateCell(e.value, e.ci, digits), pCell(e.p)]),
      ]),
      [abbreviations("CI"), `${posts[0].r.label}${pairExactness(posts.map((p) => p.r))}; P values corrected by ${/holm/i.test(`${posts[0].r.label} ${posts[0].r.choices.join(" ")}`) ? "Holm" : "Bonferroni"}'s method, intervals not corrected.`],
    ));
  }
  if (between?.method === "rm_anova") {
    const effects = between.details.effects as RmEffectRow[];
    out.push(table(
      `${spec.id}_effects`, "Effects of time and group",
      [[head("Effect", { align: "left" }), head("F"), head("Degrees of freedom"), head("Partial η²"), head("P value")]],
      effects.map((e) => [
        rowLabel(e.label), numberCell(e.F, "decimal"), cell([e.dfUsed, e.dfErrorUsed].map((v) => formatNumber(v, "decimal", Number.isInteger(v) ? 0 : 1)).join(", "), [e.dfUsed, e.dfErrorUsed], { align: "center" }),
        numberCell(e.partialEtaSquared, "decimal", 3), pCell(e.pUsed),
      ]),
      ["The group × time row tests whether the groups changed differently over time.", `${between.label}; ${between.choices.find((c) => /correction applied/i.test(c)) ?? ""}, whatever Mauchly's test showed.`],
    ));
  }
  if (mixed) {
    const d = mixedDetails(mixed);
    const name = (id: string | undefined) => columnOf(data, id ?? "").label;
    const line = (label: string, c: MixedContrast): TableCell[] => [rowLabel(label, 1), estimateCell(c.estimate, c.ci, digitsForEffect({ value: c.estimate, ci: c.ci, ratio: false })), pCell(c.p)];
    out.push(table(
      `${spec.id}_model`, "Linear mixed model of the repeated measurements",
      [[head("Effect", { align: "left" }), head("Estimate (95% CI)"), head("P value")]],
      [
        [rowLabel("Tests of each effect"), blank(), blank()],
        ...d.terms.map((t) => [rowLabel(t.label, 1), t.f === null ? blank("–") : cell(`F = ${formatNumber(t.f, "decimal")} (df ${t.numDf}, ${formatNumber(t.denDf, "decimal", 1)})`, [t.f, t.numDf, t.denDf], { align: "center" }), t.p === null ? blank("–") : pCell(t.p)]),
        [rowLabel(`Change from ${inSentence(columns[0].label)}`), blank(), blank()],
        ...d.changesFromFirst.map((c) => line(`${c.group ? `${c.group.label}: ` : ""}${name(c.to)}`, c)),
        ...(d.groupDifferences.length ? [[rowLabel("Difference between groups"), blank(), blank()], ...d.groupDifferences.map((c) => line(`${name(c.measure)}: ${c.group?.label ?? ""} − ${c.versus?.label ?? ""}`, c))] : []),
      ],
      [abbreviations("CI"), `Random intercept for each patient; ${d.measurements} measurements in ${d.patients} patients. Estimated by restricted maximum likelihood, with Satterthwaite degrees of freedom. Differences are not corrected for multiple comparisons.`],
    ));
  }
  return out;
}

export const COEFFICIENT: Record<string, { symbol: string; name: string }> = {
  pearson: { symbol: "r", name: "Pearson's correlation" }, spearman: { symbol: "ρ", name: "Spearman's rank correlation" }, kendall: { symbol: "τ", name: "Kendall's tau-b" },
};
/** The correlations of one pair inside each group of `by`. */
export function groupParts(results: Finished["results"], key: string): { label: string; r: StatResult }[] {
  return results.filter((r) => r.key.startsWith(`${key}__in_g`)).map((r) => ({ label: /^within .*?: (.*)$/.exec(r.result.choices[0] ?? "")?.[1] ?? String(r.result.details.group ?? ""), r: r.result }));
}

export function correlationTables({ spec, data, results }: Finished<SpecOf<"correlation">>): ResultTable[] {
  const shown = correlationPairs(spec).map(([x, y]) => ({ x: columnOf(data, x), y: columnOf(data, y), r: resultOf(results, pairKey(x, y)) }));
  const ok = shown.filter((s) => s.r?.status === "ok");
  if (!ok.length) return [];
  const used = new Map<string, string[]>();
  for (const s of ok) if (s.r) used.set(COEFFICIENT[s.r.method].name, [...(used.get(COEFFICIENT[s.r.method].name) ?? []), `${s.x.label} and ${s.y.label}`]);
  const mixedMethods = used.size > 1;
  const by = spec.by ? columnOf(data, spec.by) : null;
  return [table(
    `${spec.id}_table`, spec.title || `Correlation between ${listText([...new Set(shown.flatMap((s) => [s.x.label, s.y.label]))].slice(0, 6).map(inSentence))}`,
    [[head("Variables", { align: "left" }), head("n"), head("Coefficient (95% CI)"), head("P value")]],
    ok.flatMap(({ x, y, r }) => {
      const e = r?.estimates[0];
      if (!r || !e) return [];
      const symbol = COEFFICIENT[r.method].symbol;
      const line = (label: TableCell, one: StatResult): TableCell[] => {
        const v = one.estimates[0];
        const c = estimateCell(v?.value, v?.ci, 2);
        return [label, numberCell(one.n, "count"), one.status === "ok" && v ? { ...c, text: `${symbol} = ${c.text}` } : blank("–"), one.status === "ok" ? pCell(one.p) : blank("–")];
      };
      const name = rowLabel(`${x.label} and ${y.label}`);
      const inside = groupParts(results, pairKey(x.id, y.id));
      return [line(name, r), ...inside.map((g) => line(rowLabel(by ? groupHeading(by, g.label) : g.label, 1), g.r))];
    }),
    [
      abbreviations("CI"),
      mixedMethods ? `${[...used].map(([m]) => `${COEFFICIENT[m.startsWith("Pearson") ? "pearson" : m.startsWith("Spearman") ? "spearman" : "kendall"].symbol}, ${m}`).join("; ")}.` : `${[...used.keys()][0]}.`,
      `Coefficients run from −1 to 1; 0 means no ${used.has(COEFFICIENT.pearson.name) && !mixedMethods ? "straight-line" : "steady"} relationship.`,
      ...directions(data, [...new Map(ok.flatMap((s) => [s.x, s.y]).map((c) => [c.id, c])).values()].filter((c) => isTwoWay(data, c)), (list) => listText(list.map((c) => inSentence(c.label)))).map((s) => `${s}.`),
      missingNote([...new Set([...spec.variables, ...(spec.with ?? [])])].map((id) => columnOf(data, id))),
      by ? `The indented lines give the same correlation inside each category of ${inSentence(by.label)}. A difference between them was not tested.` : null,
      ...ok.flatMap((s) => groupParts(results, pairKey(s.x.id, s.y.id)).filter((g) => g.r.status === "refused").map((g) => `${s.x.label} and ${s.y.label}, ${by ? groupHeading(by, g.label) : g.label}: ${g.r.refusal ?? ""}`)),
      ...shown.filter((s) => s.r?.status === "refused").map((s) => `${s.x.label} and ${s.y.label}: ${s.r?.refusal ?? ""}`),
    ],
  )];
}

export function agreementTables({ spec, data, results }: Finished<SpecOf<"agreement">>): ResultTable[] {
  const ids = [...new Set(spec.raters)];
  const columns = ids.map((id) => columnOf(data, id));
  const out: ResultTable[] = [];
  const kappa = okResult(results, "kappa");
  const names = listText(columns.map((c) => inSentence(c.label)));
  if (kappa && ids.length === 2) {
    const observed = kappa.details.observed as number[][];
    const levels = commonLevels(data, ids).map((l) => l.label);
    const totals = levels.map((_, j) => observed.reduce((s, r) => s + r[j], 0));
    out.push(table(
      `${spec.id}_counts`, `Ratings by ${names}`,
      [[head(columns[0].label, { align: "left" }), ...levels.map((l) => head(`${columns[1].label}: ${l}`)), head("Total")]],
      [...levels.map((l, i) => [rowLabel(l), ...observed[i].map((v, j) => ({ ...numberCell(v, "count"), ...(i === j ? { bold: true } : {}) })), numberCell(observed[i].reduce((a, b) => a + b, 0), "count")]), [rowLabel("Total"), ...totals.map((v) => numberCell(v, "count")), numberCell(kappa.n, "count")]],
      ["Values are numbers of patients. Bold cells are patients on whom both agreed."],
    ));
  }
  const rows: TableCell[][] = [];
  const line = (label: string, n: number, e: Estimate | undefined, digits: number, p?: number): void => { if (e) rows.push([rowLabel(label), numberCell(n, "count"), estimateCell(e.value, e.ci, digits), p === undefined ? blank("–") : pCell(p)]); };
  const notes: (string | null)[] = [];
  if (kappa) {
    line(kappa.label, kappa.n, kappa.estimates[0], 2, kappa.p);
    const share = kappa.details.agreement;
    if (typeof share === "number") notes.push(`The two agreed on ${formatNumber(share, "proportion")}% of patients.`);
    notes.push("Kappa is agreement beyond chance: 0 is chance alone and 1 is complete agreement.");
  }
  const icc = okResult(results, "icc");
  if (icc) {
    line(`Intraclass correlation (${icc.details.form === "ICC2" ? "two-way, absolute agreement, single measurement" : String(icc.details.form)})`, icc.n, icc.estimates[0], 3, icc.p);
    notes.push("The intraclass correlation runs from 0 (no agreement) to 1 (identical readings).");
  }
  for (const { key, result: r } of results.filter((x) => x.key.startsWith("bland_altman") && x.result.status === "ok")) {
    const digits = digitsFor(data, columns[0], Number(r.details.sdDifference));
    const suffix = key === "bland_altman" ? "" : `, ${key.slice(13).split("__").map((id) => columnOf(data, id).label).join(" and ")}`;
    line(`Mean difference${suffix}${columns[0].unit ? ` (${columns[0].unit})` : ""}`, r.n, r.estimates[0], digits, r.p);
    line(`Lower limit of agreement${suffix}`, r.n, r.estimates[1], digits);
    line(`Upper limit of agreement${suffix}`, r.n, r.estimates[2], digits);
    if (key === "bland_altman") notes.push(`The difference is ${columns[0].label} − ${columns[1].label}.`);
  }
  if (rows.some((r) => r[0].text.startsWith("Lower limit"))) notes.push("Limits of agreement are the mean difference ± 1.96 SD: about 95% of differences between two readings lie between them.");
  const alpha = okResult(results, "cronbach");
  if (alpha) {
    line("Cronbach's alpha", alpha.n, alpha.estimates[0], 3);
    line("Standardised alpha", alpha.n, alpha.estimates[1], 3);
  }
  if (rows.length)
    out.push(table(`${spec.id}_table`, spec.title || (alpha ? `Internal consistency of ${names}` : `Agreement between ${names}`),
      [[head("Measure", { align: "left" }), head("n"), head("Value (95% CI)"), head("P value")]], rows,
      [abbreviations("CI", ...(rows.some((r) => r[0].text.includes("limit")) ? (["SD"] as const) : [])), ...notes, missingNote(columns), ...refusals(results, () => "Not calculated")]));
  if (alpha) {
    const items = alpha.details.items as { item: string; mean: number; sd: number; correctedItemTotal: number | null; alphaIfDeleted: number | null }[];
    out.push(table(`${spec.id}_items`, "Items of the scale",
      [[head("Item", { align: "left" }), head("Mean ± SD"), head("Correlation with the other items"), head("Alpha without this item")]],
      items.map((i) => [rowLabel(i.item), cell(`${formatNumber(i.mean, "decimal")} ± ${formatNumber(i.sd, "decimal")}`, [i.mean, i.sd], { align: "center" }), numberCell(i.correctedItemTotal, "decimal"), numberCell(i.alphaIfDeleted, "decimal", 3)]),
      [abbreviations("SD")]));
  }
  return out;
}
export { pairRows, pText, statisticText, testName };
