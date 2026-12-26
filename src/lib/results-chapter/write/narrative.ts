/**
 * The sentences of the results chapter, built from the engine's results. Every
 * number is printed by `formatNumber`, through the helpers below, and every claim of
 * significance comes from the P value beside it.
 */
import type { Column, Dataset, Estimate, Interval, Level, StatResult } from "../types";
import { backwardOf, columnOf, eventLabel, isPlainYesNo, isYesNo, levelsOf, NO_TREND, normKey, okResult, predictorsOf, resultOf, selectionOf, TOO_CERTAIN, trendKey, type Finished, type SpecOf } from "../run/context";
import { CHANGE, codeMatch, correlationPairs, isTwoWay, pairKey } from "../run/measures";
import { directions } from "../run/order";
import { wholeP } from "../run/models";
import { publishedOf } from "../run/norms";
import { rocModel } from "../run/rocModels";
import { describeFilters } from "../run/prepare";
import { trendOf } from "../run/trend";
import type { Sample } from "../run/runAnalysis";
import { carriedText, casesText, COUNTS_AS, tooLargeOf, type TooLarge } from "../stats/regression";
import { summaryDetails, type CategoryGroup, type NumericGroup, type NumericSummaryDetails } from "../run/summaries";
import { statisticText } from "./cells";
import { ciText, formatNumber, limitsText, inSentence, intervalDigits, isSignificant, listText, pText, wasOrWere, withUnit } from "./format";
import { backwardText } from "./backward";
import { digitsFor, givenDecimals, levelTitle, pairRows, publishedText } from "./groupTables";
import { changeOf, COEFFICIENT, groupParts, isMixed, mixedDetails, type MixedContrast, type RmEffectRow } from "./measureTables";
import { whyRefused } from "./incomplete";
import { cutText, digitsForEffect, effectName, effectOf, regressionDetails, rocDetails, rowFor } from "./modelTables";
import { hasGap, trendClause, trendP } from "./trend";
import { eventName, personTime, rateDigits, ratesOf, survivalGroups, timeUnitOf, type PairwiseLogRank } from "./survivalTables";

const count = (n: number): string => formatNumber(n, "count");
const patients = (n: number): string => `${count(n)} patient${n === 1 ? "" : "s"}`;
export const tableRef = (id: string): string => `{{table:${id}}}`;
export const figureRef = (id: string): string => `{{figure:${id}}}`;
export const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

function interval(ci: Interval | undefined, digits: number): string[] {
  return ci ? [`95% CI ${ciText(ci, digits)}`] : [];
}
const evidence = (r: StatResult): string[] => [...(r.statistic ? [statisticText(r).replace(/ \(df (.+)\)$/, ", df $1")] : []), ...(r.p === undefined ? [] : [pText(r.p)])];
const inBrackets = (parts: string[]): string => (parts.length ? ` (${parts.join("; ")})` : "");
function amount(e: { value: number; ci?: Interval }, digits: number, unit?: string): { value: string; ci: string[] } {
  const d = intervalDigits(e.value, e.ci, digits);
  return { value: withUnit(formatNumber(e.value, "decimal", d), unit), ci: interval(e.ci, d) };
}
/** "23.7 ± 5.6 years" or "124.0 lb (IQR 113.0 to 147.0)". */
function centre(g: NumericGroup, style: NumericSummaryDetails["style"], digits: number, unit?: string): string {
  const s = g.summary;
  if (!s) return "not recorded";
  const f = (v: number) => formatNumber(v, "decimal", digits);
  if (s.n === 1) return withUnit(f(s.median), unit);
  if (style === "median_iqr") return `${withUnit(f(s.median), unit)} (IQR ${f(s.q1)} to ${f(s.q3)})`;
  const spread = style === "mean_se" ? s.se : s.sd;
  return withUnit(`${f(s.mean)}${spread === null ? "" : ` ± ${f(spread)}`}`, unit);
}
const middle = (g: NumericGroup, style: NumericSummaryDetails["style"]): number => (style === "median_iqr" ? g.summary?.median : g.summary?.mean) ?? 0;
const middleName = (style: NumericSummaryDetails["style"]): string => (style === "median_iqr" ? "median" : style === "mean_se" ? "mean (± SE)" : "mean");
const share = (c: { count: number; percent: number | null }): string => `${count(c.count)} (${formatNumber(c.percent, "percent")}%)`;
const shareOf = (c: { count: number; percent: number | null }, n: number): string => `${count(c.count)} of ${patients(n)} (${formatNumber(c.percent, "percent")}%)`;
/** The same before a group's name: "43 of 127 (33.9%)" in the Drug group. */
const shareIn = (c: { count: number; percent: number | null }, n: number): string => `${count(c.count)} of ${count(n)} (${formatNumber(c.percent, "percent")}%)`;

/** "43 of 127 (33.9%) patients with asthma", but "4 of 12 (33.3%) in the Drug group". */
const among = (part: string, name: string): string => (/^patients | patients$/.test(name) ? `${part} ${name}` : `${part} in ${name}`);
/** Counts in each group. With yes/no groups the condition is named once: "… patients without asthma and … patients with it". */
function amongEach(parts: string[], names: string[], group: Column, levels: Level[]): string {
  if (names.length === 2 && isPlainYesNo(levels) && names[0].startsWith("patients without")) return `${among(parts[0], names[0])} and ${parts[1]} patients with ${wasOrWere(group.label) === "were" ? "them" : "it"}`;
  // "52 of 96 patients (54.2%) in the White group, 9 of 25 (36.0%) in the Black group": the first says what is counted.
  return listText(parts.map((s, i) => among(i === 0 && !/^patients | patients$/.test(names[0]) ? s.replace(" (", " patients (") : s, names[i])));
}

/** A level that means nothing alone: 2, 1.5, III, IVb. */
const CODE = /^(?:[\d.]+|[IVX]+[a-c]?)$/;

/** "patients with hypertension" for yes/no groups, "the Drug group" for the rest. */
export function groupPhrase(data: Dataset, group: Column, label: string): string {
  const levels = levelsOf(data, group);
  if (isPlainYesNo(levels)) return `patients ${label === levels[1].label ? "with" : "without"} ${inSentence(group.label)}`;
  if (/^(fe)?male$/i.test(label.trim())) return `${label.trim().toLowerCase()} patients`;
  if (CODE.test(label.trim())) return `patients with ${levelName(group, label)}`;
  return /group$/i.test(label) ? `the ${label}` : `the ${label} group`;
}
/** "grade 2", not a bare "2", when groups are named alone. */
function levelName(group: Column, label: string): string {
  if (!CODE.test(label.trim())) return label;
  // "3 gears", but "grade 3".
  return wasOrWere(group.label) === "were" ? `${label} ${inSentence(group.label)}` : `${inSentence(group.label)} ${label}`;
}
const firstSentence = (s: string): string => /^.*?[.!?](?=\s+[A-Z"]|$)/.exec(s)?.[0] ?? s;

/** What each result is called when it has to be named alone, as in a warning. */
export function nameOf(f: Finished, key: string): string {
  const id = key.replace(/^uni_/, "").replace(/_(summary|posthoc|risk)$/, "");
  const column = f.data.columns.find((c) => c.id === id);
  if (key === "full") return "The full model";
  if (key === "multi") return okResult(f.results, "full") ? "The model after backward selection" : "The multivariable model";
  if (key.endsWith("__norm")) { const c = f.data.columns.find((x) => normKey(x.id) === key); if (c) return `The comparison of ${inSentence(c.label)} with a published value`; }
  if (key.startsWith("uni_") && column) return `The univariable model for ${inSentence(column.label)}`;
  if (key === NO_TREND) return "The test for trend";
  const rising = f.data.columns.find((c) => trendKey(c.id) === key);
  if (rising) return `The test for trend in ${inSentence(rising.label)}`;
  if (key === "logrank" || key === "km") return "The survival analysis";
  if (key === "rates") return "The event rate";
  const part = /^(.+?)__(.+?)__in_g\d+$/.exec(key);
  if (part) {
    const [x, y] = [part[1], part[2]].map((k) => inSentence(columnOf(f.data, k).label));
    return `The correlation between ${x} and ${y} in ${groupParts(f.results, `${part[1]}__${part[2]}`).find((g) => g.r === resultOf(f.results, key))?.label ?? "one group"}`;
  }
  if (column) return column.label;
  return f.spec.title ? `"${f.spec.title}"` : "This analysis";
}
/** "The multivariable model is not reported." */
export const notReported = (name: string): string => `${capital(name)} ${!name.startsWith("The ") && wasOrWere(name) === "were" ? "are" : "is"} not reported.`;
/** Sentences about results the engine declined to give. */
export function refusalSentences(f: Finished): string[] {
  return f.results.filter((r) => r.result.status === "refused").map((r) => {
    const large = f.spec.type === "regression" ? tooLargeOf(r.result) : undefined;
    return `${notReported(nameOf(f, r.key))} ${large ? tooLargeSentences(f, r.key, large, /^(?:Backward selection starts[^.]*\. )?The model is too big/.test(r.result.refusal ?? "") ? "" : firstSentence((r.result.refusal ?? "").replace(/^Backward selection starts[^.]*\. /, ""))) : whyRefused(r.result)}`;
  });
}
/** What a refused model asked for, what the events can carry, and what the results shown instead mean. */
function tooLargeSentences(f: Finished, key: string, t: TooLarge, other: string): string {
  const had = `only ${casesText(t)}`;
  const asked = t.factors > 1 ? `It was to hold ${t.factors} factors${t.terms > t.factors ? `, which count as ${t.terms} (${COUNTS_AS}),` : ""} but had ${had}.`
    : `${t.terms > 1 ? `Its categories count as ${t.terms} factors, but there` : "There"} ${t.cases === 1 ? "was" : "were"} ${had}.`;
  if (key !== "multi") return `${asked} ${carriedText(t)}`;
  const alone = f.results.some((r) => r.key.startsWith("uni_") && r.result.status === "ok");
  return [
    other, asked, carriedText(t),
    f.spec.type === "regression" && f.spec.backward ? "Backward selection starts from that model, so it was not done either." : "",
    alone ? "The results given are for each factor alone and are not adjusted for the others." : "",
    t.factors < 2 ? "" : t.limit.carry > 1 ? "An adjusted model needs fewer factors, chosen on medical grounds and not by their results here." : "There were too few for any adjusted model.",
  ].filter(Boolean).join(" ");
}
export function sampleOf(f: Pick<Finished, "results">): Sample | undefined {
  return f.results[0]?.result.details.sample as Sample | undefined;
}
/** Says who was analysed when a filter left some out. */
export function filterSentence(f: Finished, whole: Dataset): string | null {
  const s = sampleOf(f);
  if (!f.spec.filter?.length || !s) return null;
  return `This analysis was limited to ${count(s.included)} of the ${patients(s.records)} (${describeFilters(whole, f.spec.filter)}).`;
}

export function narrate(f: Finished): string[] {
  switch (f.spec.type) {
    case "describe": return describeText(f as Finished<SpecOf<"describe">>);
    case "compare_groups": return compareText(f as Finished<SpecOf<"compare_groups">>);
    case "paired": return pairedText(f as Finished<SpecOf<"paired">>);
    case "correlation": return correlationText(f as Finished<SpecOf<"correlation">>);
    case "regression": return regressionText(f as Finished<SpecOf<"regression">>);
    case "survival": return survivalText(f as Finished<SpecOf<"survival">>);
    case "roc": return rocText(f as Finished<SpecOf<"roc">>);
    case "diagnostic": return diagnosticText(f as Finished<SpecOf<"diagnostic">>);
    case "agreement": return agreementText(f as Finished<SpecOf<"agreement">>);
  }
}

// ── Describing ─────────────────────────────────────────────────────────────
const MANY = 15, TOLD = 12;
function describeText({ spec, data, results }: Finished<SpecOf<"describe">>): string[] {
  const sentences: string[] = [];
  const yes: string[] = [];
  const ids = [...new Set(spec.variables)];
  // A paragraph can carry about a dozen characteristics; the table has them all.
  const told = ids.length > MANY ? ids.slice(0, TOLD) : ids;
  for (const id of told) {
    const column = columnOf(data, id);
    const d = summaryDetails(okResult(results, id));
    if (!d) continue;
    if (d.kind === "numeric") {
      const s = d.overall.summary;
      if (!s) continue;
      const digits = digitsFor(data, column, d.style === "median_iqr" ? s.iqr : s.sd);
      const less = Math.max(0, digits - 1);
      const range = `range ${formatNumber(s.min, "decimal", less)} to ${formatNumber(s.max, "decimal", less)}`;
      const value = centre(d.overall, d.style, digits, column.unit);
      sentences.push(`The ${middleName(d.style)} ${inSentence(column.label)} ${wasOrWere(column.label)} ${value.endsWith(")") ? `${value.slice(0, -1)}; ${range})` : `${value} (${range})`}.`);
      continue;
    }
    const levels = levelsOf(data, column);
    if (isPlainYesNo(levels)) { yes.push(`${inSentence(eventLabel(column, levels[1]))} in ${shareOf(d.overall.counts[1], d.overall.n)}`); continue; }
    const seen = d.overall.counts.filter((c) => c.count > 0);
    const many = seen.length > 8;
    const shown = many ? [...seen].sort((a, b) => b.count - a.count).slice(0, 3) : seen;
    sentences.push(`${capital(column.label)} ${wasOrWere(column.label)} ${many ? "most often " : ""}${listText(shown.map((c, i) => `${c.label} in ${i ? share(c) : shareOf(c, d.overall.n)}`))}.`);
  }
  if (yes.length) sentences.push(`The records showed ${listText(yes)}.`);
  if (told.length < ids.length) sentences.push("The other characteristics are given in the table.");
  const norms = normText(spec, data, results);
  return [...(ids.length ? [[`The characteristics of the ${patients(data.rows.length)} are shown in ${tableRef(`${spec.id}_table`)}.`, ...sentences].join(" ")] : []), ...(norms ? [norms] : [])];
}

/** The comparisons with published values, one sentence each. */
function normText(spec: SpecOf<"describe">, data: Dataset, results: Finished["results"]): string {
  const sentences = Object.keys(spec.norms ?? {}).flatMap((id) => {
    const r = okResult(results, normKey(id));
    const p = publishedOf(r);
    if (!r || !p) return [];
    const column = columnOf(data, id);
    const yes = isSignificant(r.p);
    const e = r.estimates[0];
    const from = p.source ? ` (${p.source})` : "";
    const verdict = (more: string, less: string): string => (yes ? `significantly ${e.value >= 0 ? more : less} than` : "not significantly different from");
    if (p.kind === "category") {
      const gap = `difference ${formatNumber(e.value, "proportion")} percentage points${e.ci ? `, 95% CI ${limitsText(e.ci, "proportion")}` : ""}`;
      const what = levelTitle(data, column, p.level);
      return [`${capital(what)} ${wasOrWere(what)} recorded in ${shareOf({ count: p.count, percent: (100 * p.count) / p.n }, p.n)}, ${verdict("more", "less")} the published ${publishedText(p)}${from}${inBrackets([gap, ...evidence(r)])}.`];
    }
    const digits = digitsFor(data, column, p.style === "median_iqr" ? p.summary.iqr : p.summary.sd);
    const size = amount(e, digits, column.unit);
    const value = centre({ label: "", value: null, size: p.summary.n, summary: p.summary }, p.style, digits, column.unit);
    return [`The ${middleName(p.style)} ${inSentence(column.label)} ${wasOrWere(column.label)} ${value}, ${verdict("higher", "lower")} the published value of ${withUnit(formatNumber(p.value, "decimal", givenDecimals(p.value)), column.unit)}${from}${inBrackets([`${e.name === "mean_difference" ? "mean" : "median"} difference ${size.value}`, ...size.ci, ...evidence(r)])}.`];
  });
  return sentences.length ? [`${tableRef(`${spec.id}_norms`)} compares the patients with published values.`, ...sentences].join(" ") : "";
}

const DIFFERENCE = /^(mean_difference|hodges_lehmann)$/;

// ── Comparing groups ───────────────────────────────────────────────────────
function compareText({ spec, data, results, primary }: Finished<SpecOf<"compare_groups">>): string[] {
  const group = columnOf(data, spec.group);
  const ids = [...new Set(spec.variables)];
  const first = ids.map((id) => summaryDetails(resultOf(results, `${id}_summary`))).find((d) => d !== null);
  if (!first) return [];
  const names = first.groups.map((g) => groupPhrase(data, group, g.label));
  const direction = names.length === 2 && ids.some((id) => okResult(results, id)?.estimates.some((e) => DIFFERENCE.test(e.name)))
    ? ` Every difference is given as ${names[1]} minus ${names[0]}.` : "";
  const lead = `${tableRef(`${spec.id}_table`)} compares ${listText(first.groups.map((g, i) => `${names[i]} (n = ${count(g.size)})`))}.${direction}`;
  const tested = ids.flatMap((id) => { const r = okResult(results, id); return r ? [{ id, column: columnOf(data, id), r }] : []; });
  const trend = (id: string): StatResult | undefined => okResult(results, trendKey(id));
  const trends = ids.some((id) => trend(id));
  const found = (t: (typeof tested)[number]): boolean => isSignificant(t.r.p) || isSignificant(trend(t.id)?.p);
  const yes = tested.filter(found);
  const no = tested.filter((t) => !found(t));
  const inFull = tested.length <= 4;
  const withP = (list: typeof tested, word: "and" | "or"): string => listText(list.map((t) => `${inSentence(t.column.label)} (${[pText(t.r.p ?? 1), ...(trend(t.id) ? [trendP(trend(t.id)?.p ?? 1)] : [])].join("; ")})`), word);
  // The main outcome is never the one left to the list.
  const main = yes.filter((t) => t.id === primary);
  const full = inFull ? tested : yes.length > MANY ? [...main, ...yes.filter((t) => t.id !== primary)].slice(0, TOLD) : yes;
  const sentences = full.map((t) => variableSentence(t.id, t.column, t.r, data, names, results, group));
  const more = inFull ? [] : yes.filter((t) => !full.includes(t));
  // With a trend beside it, each verdict is said of its own test.
  if (more.length && trends) for (const t of more) sentences.push(`For ${inSentence(t.column.label)}, ${isSignificant(t.r.p) ? "the groups differed significantly" : "no significant difference between the groups was found"}${inBrackets(evidence(t.r))}${trendTail(t.id, t.column, t.r, data, names, results, group)}.`);
  else if (more.length) sentences.push(`Significant differences were also found in ${withP(more, "and")}.`);
  if (!inFull && no.length)
    sentences.push(no.length > MANY ? `No significant difference between the groups${trends ? " and no significant trend" : ""} was found in the other variables, whose P values are given in the table.` : `No significant difference between the groups${trends ? " and no significant trend" : ""} was found in ${withP(no, "or")}.`);
  const out = [[lead, ...sentences].join(" ")];
  const after = ids.flatMap((id) => {
    const r = okResult(results, `${id}_posthoc`);
    return r ? [pairSentence(columnOf(data, id), group, r, data)] : [];
  });
  if (after.length) out.push([`Pairwise comparisons between the groups are shown in ${tableRef(`${spec.id}_posthoc`)}.`, ...after].join(" "));
  return out;
}

/** ", and there was a significant rising trend from … to … (…)", for groups with an order. */
function trendTail(id: string, column: Column, overall: StatResult, data: Dataset, names: string[], results: Finished["results"], group: Column): string {
  const r = okResult(results, trendKey(id));
  const t = trendOf(r);
  const d = summaryDetails(okResult(results, `${id}_summary`));
  if (!r || !t || !d) return "";
  const step = r.estimates.find((e) => e.name === "change_per_step");
  const size = step ? amount(step, digitsFor(data, column, d.kind === "numeric" ? d.overall.summary?.sd : 0), column.unit) : null;
  return trendClause(r, t, isSignificant(overall.p), (label) => names[d.groups.findIndex((g) => g.label === label)] ?? groupPhrase(data, group, label), (label) => levelName(column, label), size ? [`average change ${hasGap(t) ? "for each step in the order" : "from one group to the next"} ${size.value}`, ...size.ci] : []);
}

function variableSentence(id: string, column: Column, r: StatResult, data: Dataset, names: string[], results: Finished["results"], group: Column): string {
  const d = summaryDetails(okResult(results, `${id}_summary`));
  const label = inSentence(column.label);
  const yes = isSignificant(r.p);
  if (!d) return "";
  const trend = trendTail(id, column, r, data, names, results, group);
  if (d.kind === "numeric") {
    const digits = digitsFor(data, column, d.style === "median_iqr" ? d.overall.summary?.iqr : d.overall.summary?.sd);
    const none = names.filter((_, i) => !d.groups[i].summary);
    const nobody = none.length ? ` (nobody in ${listText(none, "or")} had a recorded value)` : "";
    const opening = `The ${middleName(d.style)} ${label} ${wasOrWere(label)} ${listText(d.groups.flatMap((g, i) => (g.summary ? [`${centre(g, d.style, digits, column.unit)} in ${names[i]}`] : [])))}${nobody}`;
    if (d.groups.length > 2)
      return `${opening}; ${yes ? "the groups differed significantly" : "no significant difference between the groups was found"}${inBrackets(evidence(r))}${trend}.`;
    const e = r.estimates.find((x) => DIFFERENCE.test(x.name));
    const size = e ? amount(e, digits, column.unit) : null;
    const bracket = inBrackets([...(size ? [`${e?.name === "mean_difference" ? "mean difference" : "median difference"} ${size.value}`, ...size.ci] : []), ...evidence(r)]);
    if (!yes) return `${opening}; the difference was not statistically significant${bracket}.`;
    // Ranks can differ while the medians are equal, so the direction comes from the test's own estimate.
    const sign = e && Math.abs(e.value) > 1e-9 ? e.value : middle(d.groups[1], d.style) - middle(d.groups[0], d.style);
    if (sign === 0) return `${opening}; the distributions differed significantly${bracket}.`;
    return `${opening}; values were significantly ${sign > 0 ? "higher" : "lower"} in ${names[1]}${bracket}.`;
  }
  const levels = levelsOf(data, column);
  if (levels.length === 2) {
    const shown = isPlainYesNo(levels) ? `${capital(eventLabel(column, levels[1]))} ${wasOrWere(eventLabel(column, levels[1]))} recorded in` : `${capital(column.label)} ${wasOrWere(label)} ${levels[1].label} in`;
    const values = amongEach(d.groups.map((g) => shareIn(g.counts[1], g.n)), names, group, levelsOf(data, group));
    // With an empty cell the ratio rests on an added half patient: the counts say it better.
    const empty = d.groups.some((g) => g.counts.some((c) => c.count === 0));
    const or = d.groups.length === 2 && !empty ? okResult(results, `${id}_risk`)?.estimates.find((e) => e.name === "odds_ratio") : undefined;
    const size = or ? amount(or, 2) : null;
    // The ratio compares the second group with the first.
    const bracket = inBrackets([...evidence(r), ...(size ? [`odds ratio for ${names[1]} ${size.value}`, ...size.ci] : [])]);
    return `${shown} ${values}; ${yes ? (d.groups.length > 2 ? "the proportions differed significantly" : "the difference was statistically significant") : "no significant difference was found"}${bracket}${trend}.`;
  }
  return yes
    ? `The distribution of ${label} differed significantly between the groups${inBrackets(evidence(r))}${trend}${largestGap(label, d.groups, names)}.`
    : `No significant difference in the distribution of ${label} was found between the groups${inBrackets(evidence(r))}${trend}.`;
}
/** The category whose share differs most, as the example worth quoting. */
function largestGap(label: string, groups: CategoryGroup[], names: string[]): string {
  let best = { gap: 0, at: 0 };
  groups[0]?.counts.forEach((_, i) => {
    const p = groups.flatMap((g) => g.counts[i]?.percent ?? []);
    const gap = Math.max(...p) - Math.min(...p);
    if (gap > best.gap) best = { gap, at: i };
  });
  if (best.gap === 0) return "";
  return `: ${label} ${wasOrWere(label)} ${groups[0].counts[best.at].label} in ${listText(groups.flatMap((g, i) => (g.counts[best.at].percent === null ? [] : [`${formatNumber(g.counts[best.at].percent, "percent")}% of ${names[i]}`])))}`;
}
const differences = (n: number): string => (n === 1 ? "only significant difference" : "significant differences");
function pairSentence(column: Column, group: Column, r: StatResult, data: Dataset): string {
  const pairs = pairRows(r);
  const found = pairs.filter((p) => isSignificant(p.pAdjusted ?? p.p));
  const label = inSentence(column.label);
  if (!found.length) return `For ${label}, none of the pairwise comparisons was significant after correction.`;
  const each = found.map((p) => {
    const e = p.difference !== undefined ? amount({ value: p.difference, ci: p.ci }, digitsFor(data, column, p.ci ? (p.ci.high - p.ci.low) / 2 : 0), column.unit) : null;
    // The pair is stored later group first, which is also the direction of its difference.
    return `${levelName(group, p.b)} and ${levelName(group, p.a)}${inBrackets([...(e ? [`${levelName(group, p.a)} minus ${levelName(group, p.b)}: ${e.value}`, ...e.ci] : []), `adjusted ${pText(p.pAdjusted ?? p.p ?? 1)}`])}`;
  });
  return `For ${label}, the ${differences(each.length)} after correction ${each.length === 1 ? "was" : "were"} between ${listText(each)}.`;
}

// ── Paired ─────────────────────────────────────────────────────────────────
function pairedText({ spec, data, results }: Finished<SpecOf<"paired">>): string[] {
  const ids = [...new Set(spec.measures)];
  const columns = ids.map((id) => columnOf(data, id));
  const details = ids.map((id) => summaryDetails(okResult(results, `${id}_summary`)));
  const first = details[0];
  if (!first) return [];
  const group = spec.group ? columnOf(data, spec.group) : null;
  const between = okResult(results, "between");
  const main = okResult(results, "test");
  const mixed = [between, main].find(isMixed);
  const names = group ? first.groups.map((g) => groupPhrase(data, group, g.label)) : ["all patients"];
  const unit = columns[0].unit;
  const digits = first.kind === "numeric" ? digitsFor(data, columns[0], first.overall.summary?.sd) : 1;
  const n = first.kind === "numeric" ? first.overall.summary?.n ?? first.overall.size : first.overall.n;
  const levels = levelsOf(data, columns[0]);
  // Matched by code, the same category can have another name in each column.
  const second = codeMatch(data, ids) ? listText([...new Set(columns.map((c) => levelsOf(data, c).find((l) => String(l.value) === String(levels[1].value))?.label ?? ""))], "or") : levels[1]?.label;
  const out: string[] = [];

  const values = (gi: number | null): string => listText(details.flatMap((d, j) => {
    if (!d) return [];
    const at = inSentence(columns[j].label);
    if (d.kind === "numeric") return [`${centre(gi === null ? d.overall : d.groups[gi], d.style, digits, unit)} for ${at}`];
    const g = gi === null ? d.overall : d.groups[gi];
    return g.counts.length === 2 ? [`${share(g.counts[1])} for ${at}`] : [];
  }));
  const kind = first.kind === "numeric" ? `${first.style === "median_iqr" ? "median" : "mean"} values were`
    : levels.length === 2 ? (isYesNo(levels) ? "numbers of patients affected were" : `numbers of patients recorded as ${second} were`) : null;
  const changeWords = (r: StatResult): string => {
    const e = changeOf(r);
    const yes = isSignificant(r.p);
    if (!e) return `${yes ? "the change over time was statistically significant" : "no significant change over time was found"}${inBrackets(evidence(r))}`;
    const size = e.name === "proportion_change"
      ? { value: `${formatNumber(e.value, "proportion")} percentage points`, ci: e.ci ? [`95% CI ${limitsText(e.ci, "proportion")}`] : [] }
      : amount(e, digits, unit);
    const word = e.name === "mean_difference" ? "mean change" : e.name === "hodges_lehmann" ? "median change" : "change";
    return `the ${word} was ${size.value}${inBrackets([...size.ci, ...evidence(r)])}, which was ${yes ? "" : "not "}statistically significant`;
  };
  const opening = mixed
    ? `${tableRef(`${spec.id}_table`)} shows the measurements of ${patients(mixedDetails(mixed).patients)}, including those with some values missing.`
    : `${tableRef(`${spec.id}_table`)} shows the ${patients(n)} with every measurement recorded.`;
  if (!group) {
    out.push([opening, kind ? `The ${kind} ${values(null)}.` : "", main && !isMixed(main) ? `${capital(changeWords(main))}.` : ""].filter(Boolean).join(" "));
  } else {
    out.push([opening, ...names.map((name, i) => {
      const r = okResult(results, `g${i + 1}_test`);
      return `In ${name}, ${[kind ? `the ${kind} ${values(i)}` : "", r ? changeWords(r) : ""].filter(Boolean).join("; ")}.`;
    })].join(" "));
  }
  const posts = (group ? names.map((name, i) => ({ name, r: okResult(results, `g${i + 1}_posthoc`) })) : [{ name: "", r: okResult(results, "posthoc") }])
    .flatMap(({ name, r }) => (r ? [{ name, r }] : []));
  if (posts.length)
    out.push([`Pairwise comparisons between the occasions are shown in ${tableRef(`${spec.id}_posthoc`)}.`, ...posts.map(({ name, r }) => {
      const found = r.estimates.filter((e) => isSignificant(e.p));
      const where = name ? `In ${name}, ` : "";
      if (!found.length) return capital(`${where}none of them was significant after correction.`);
      const at = (name: string): number => columns.findIndex((c) => c.label === name);
      const label = (e: Estimate): string => listText(e.label.split(" − ").sort((a, b) => at(a) - at(b)).map(inSentence));
      return capital(`${where}the ${differences(found.length)} after correction ${found.length === 1 ? "was" : "were"} between ${listText(found.map((e) => `${label(e)} (adjusted ${pText(e.p ?? 1)})`))}.`);
    })].join(" "));
  if (between?.method === "rm_anova") {
    const effect = (between.details.effects as RmEffectRow[]).find((e) => e.term === "group_by_time");
    out.push(`The effects of time and group are shown in ${tableRef(`${spec.id}_effects`)}. ${isSignificant(effect?.pUsed ?? between.p) ? "The change over time differed significantly between the groups" : "No significant difference between the groups in the change over time was found"} (group × time: ${evidence(between).join("; ")}).`);
  }
  if (mixed) out.push(mixedText(spec, data, mixed, names, digits, unit));
  const change = okResult(results, CHANGE);
  const changed = summaryDetails(okResult(results, `${CHANGE}_summary`));
  if (change && changed?.kind === "numeric")
    out.push(`The ${changed.style === "median_iqr" ? "median" : "mean"} change from ${inSentence(columns[0].label)} to ${inSentence(columns[columns.length - 1].label)} was ${listText(changed.groups.map((g, i) => `${centre(g, changed.style, digits, unit)} in ${names[i]}`))}; ${isSignificant(change.p) ? "the change differed significantly between the groups" : "no significant difference in the change was found between the groups"}${inBrackets(evidence(change))}.${bothRight(between, change)}`);
  return out;
}

/** Why the course over time and the change from first to last may seem to disagree. */
function bothRight(between: StatResult | undefined, change: StatResult): string {
  if (between?.method !== "rm_anova") return "";
  const [course, ends] = [isSignificant(between.p), isSignificant(change.p)];
  if (course === ends) return "";
  return course
    ? " Both results can be right: the group × time test follows the whole course, whereas the change uses only the first and last measurements and does not see a difference that came and went between them."
    : " Both results can be right: the change uses only the first and last measurements, whereas the group × time test spreads the same difference over every occasion.";
}

function mixedText(spec: SpecOf<"paired">, data: Dataset, r: StatResult, names: string[], digits: number, unit?: string): string {
  const d = mixedDetails(r);
  const at = (id: string | undefined): string => inSentence(columnOf(data, id ?? "").label);
  const size = (c: MixedContrast): string => {
    const a = amount({ value: c.estimate, ci: c.ci }, digits, unit);
    return `${a.value}${inBrackets([...a.ci, pText(c.p)])}`;
  };
  const yes = isSignificant(r.p);
  const last = spec.measures[spec.measures.length - 1];
  const out = [`The linear mixed model is shown in ${tableRef(`${spec.id}_model`)}.`];
  const changes = d.changesFromFirst.filter((c) => c.to === last);
  if (spec.group) {
    out.push(`${yes ? "The change over time differed significantly between the groups" : "No significant difference between the groups in the change over time was found"} (group × time: ${evidence(r).join("; ")}).`);
    if (changes.length === names.length) out.push(`The estimated change from ${at(spec.measures[0])} to ${at(last)} was ${listText(changes.map((c, i) => `${size(c)} in ${names[i]}`))}.`);
  } else {
    out.push(`${yes ? "The values changed significantly over time" : "No significant change over time was found"}${inBrackets(evidence(r))}.`);
    if (changes[0]) out.push(`The estimated change from ${at(spec.measures[0])} to ${at(last)} was ${size(changes[0])}.`);
  }
  return out.join(" ");
}

// ── Correlation ────────────────────────────────────────────────────────────
function correlationText({ spec, data, results }: Finished<SpecOf<"correlation">>): string[] {
  const all = correlationPairs(spec).flatMap(([x, y]) => { const r = okResult(results, pairKey(x, y)); return r ? [{ key: pairKey(x, y), x: inSentence(columnOf(data, x).label), y: inSentence(columnOf(data, y).label), r, e: r.estimates[0] }] : []; });
  if (!all.length) return [];
  const bracket = (r: StatResult, e: Estimate): string => {
    const a = amount(e, 2);
    return inBrackets([`${COEFFICIENT[r.method].symbol} = ${a.value}`, ...a.ci, pText(r.p ?? 1), `n = ${count(r.n)}`]);
  };
  const strength = (v: number): string => (Math.abs(v) < 0.3 ? "weak" : Math.abs(v) < 0.7 ? "moderate" : "strong");
  const by = spec.by ? columnOf(data, spec.by) : null;
  const inside = (key: string): string => {
    const parts = groupParts(results, key).filter((g) => g.r.status === "ok");
    if (!by || !parts.length) return "";
    const yes = parts.filter((g) => isSignificant(g.r.p)), no = parts.filter((g) => !isSignificant(g.r.p));
    const say = (g: (typeof parts)[number]): string => `${groupPhrase(data, by, g.label)}${bracket(g.r, g.r.estimates[0])}`;
    return [
      yes.length ? ` Within groups, the correlation was significant in ${listText(yes.map(say))}.` : "",
      no.length ? ` ${yes.length ? "It was not significant" : "Within groups, no significant correlation was found"} in ${listText(no.map(say), "or")}.` : "",
    ].join("");
  };
  const sentences = all.map((p) => (isSignificant(p.r.p)
    ? `There was a significant ${strength(p.e.value)} ${p.e.value > 0 ? "positive" : "negative"} correlation between ${p.x} and ${p.y}${bracket(p.r, p.e)}.`
    : `No significant correlation was found between ${p.x} and ${p.y}${bracket(p.r, p.e)}.`) + inside(p.key));
  const ordered = directions(data, [...new Set(correlationPairs(spec).filter(([x, y]) => okResult(results, pairKey(x, y))).flat())].map((id) => columnOf(data, id)).filter((c) => isTwoWay(data, c)), (list) => listText(list.map((c) => inSentence(c.label)))).map((s) => `${s}.`);
  return [[`The ${all.length === 1 ? "correlation is" : "correlations are"} shown in ${tableRef(`${spec.id}_table`)}.`, ...ordered, ...sentences].join(" ")];
}

// ── Regression ─────────────────────────────────────────────────────────────
const singular = (unit: string): string => (/^(year|month|week|day|hour|minute)s$/i.test(unit) ? unit.slice(0, -1) : unit);

function regressionText({ spec, data, results }: Finished<SpecOf<"regression">>): string[] {
  const predictors = predictorsOf(spec);
  const selection = selectionOf(results);
  const outcome = columnOf(data, spec.outcome);
  const full = okResult(results, "full");
  const back = backwardOf(results);
  // When nothing was left to select, the full model is the one to describe.
  const multi = okResult(results, "multi") ?? full;
  const unis = predictors.flatMap((id) => { const r = okResult(results, `uni_${id}`); return r ? [{ id, r }] : []; });
  const any = multi ?? unis[0]?.r;
  if (!any) return [];
  const effect = effectName(any, spec.family);
  const levels = levelsOf(data, outcome);
  const about = outcome.levels?.length ? inSentence(eventLabel(outcome, levels[levels.length - 1])) : inSentence(outcome.label);
  const noun = { OR: "the odds of ", HR: "the hazard of ", RR: "the risk of ", IRR: "the rate of " }[effect.short as "OR"] ?? "";
  const term = (r: StatResult, id: string) => regressionDetails(r).terms.find((t) => t.id === id);

  const effects = (r: StatResult, id: string, adjusted: boolean): string => {
    const column = columnOf(data, id);
    const t = term(r, id);
    const one = (level?: string | number): string => {
      const e = effectOf(rowFor(r, id, level));
      if (!e) return "";
      const digits = digitsForEffect(e);
      const name = level === undefined ? "" : `${t?.levels?.find((l) => l.value === level)?.label ?? ""} compared with ${t?.reference?.label ?? ""}: `;
      return `${name}${adjusted ? "adjusted " : ""}${effect.short} ${formatNumber(e.value, "decimal", digits)}, 95% CI ${ciText(e.ci, digits)}, ${pText(e.p)}`;
    };
    if (wholeP(r, id) === null) return `${inSentence(column.label)} (not estimable)`;
    if (!t?.reference) return `${inSentence(column.label)} (${one()}${column.unit ? `, for each ${singular(column.unit)}` : ""})`;
    return `${inSentence(column.label)} (${(t.levels ?? []).filter((l) => l.value !== t.reference?.value).map((l) => one(l.value)).filter(Boolean).join("; ")})`;
  };
  // A variable with several categories is judged as a whole; the others by the P value printed beside them.
  const pOf = (r: StatResult, id: string): number => wholeP(r, id) ?? 1;
  const none = (r: (id: string) => StatResult, ids: string[]): string => listText(ids.map((id) => `${inSentence(columnOf(data, id).label)} (${pText(pOf(r(id), id))})`), "or");
  const out: string[] = [];
  const lead = `Factors related to ${inSentence(outcome.label)} are shown in ${tableRef(`${spec.id}_table`)}.`;
  if (unis.length) {
    const of = (id: string): StatResult => unis.find((u) => u.id === id)?.r ?? any;
    const yes = unis.filter((u) => isSignificant(pOf(u.r, u.id)));
    const no = unis.filter((u) => !isSignificant(pOf(u.r, u.id)));
    out.push([
      lead,
      yes.length ? `On univariable analysis, ${yes.length === 1 ? "a significant association was" : "significant associations were"} found with ${listText(yes.map((u) => effects(u.r, u.id, false)))}.` : "",
      no.length ? `${yes.length ? "No" : "On univariable analysis, no"} significant association was found with ${none(of, no.map((u) => u.id))}.` : "",
    ].filter(Boolean).join(" "));
  }
  const named = (ids: { id: string }[]): string => listText(ids.map((e) => inSentence(columnOf(data, e.id).label)));
  if (multi) {
    const by = selection?.entered.filter((e) => !e.kept) ?? [], kept = selection?.entered.filter((e) => e.kept) ?? [];
    const screen = selection ? [
      by.length ? `The ${by.length === 1 ? "factor" : "factors"} with a univariable P value below ${selection.below} (${named(by)}) ${by.length === 1 ? "was" : "were"} entered in the ${full ? "full" : "multivariable"} model.` : `No factor had a univariable P value below ${selection.below}.`,
      kept.length ? `${capital(named(kept))} ${kept.length === 1 ? "was" : "were"} entered whatever ${kept.length === 1 ? "its P value" : "their P values"}.` : "",
    ].filter(Boolean) : [];
    const heldBy = (r: StatResult): string[] => predictors.filter((id) => regressionDetails(r).terms.some((t) => t.id === id));
    const size = (r: StatResult): string => { const { events } = regressionDetails(r); return `${patients(r.n)}${events !== undefined ? ` and ${count(events)} event${events === 1 ? "" : "s"}` : ""}`; };
    // Beside a selected model, the findings are told from the full one, whose variables these patients did not choose.
    const told = full ?? multi;
    const inModel = heldBy(told);
    const single = inModel.length === 1;
    const unknown = inModel.filter((id) => wholeP(told, id) === null);
    const no = inModel.filter((id) => !unknown.includes(id) && !isSignificant(pOf(told, id)));
    const yes = inModel.filter((id) => isSignificant(pOf(told, id))).map((id) => {
      const t = term(told, id);
      const e = !t?.reference ? effectOf(rowFor(told, id)) : t.levels?.length === 2 ? effectOf(rowFor(told, id, t.levels.find((l) => l.value !== t.reference?.value)?.value)) : null;
      const text = effects(told, id, !single);
      if (!e) return `Taken as a whole, ${text} ${wasOrWere(columnOf(data, id).label)} significantly associated with ${noun}${about} (${pText(pOf(told, id))}).`;
      const up = e.ratio ? e.value > 1 : e.value > 0;
      return `${capital(t?.reference ? text : `${/^age\b/i.test(text) ? "older" : "higher"} ${text}`)} ${wasOrWere(columnOf(data, id).label)} significantly associated with ${noun ? `${up ? "an increase" : "a decrease"} in ${noun}` : up ? "higher " : "lower "}${about}.`;
    });
    out.push([
      ...(unis.length ? [] : [lead]),
      ...screen,
      `${full ? "The full model" : single ? "The model" : "The multivariable model"} included ${size(told)}.`,
      ...yes,
      no.length ? `${single ? "No" : "After adjustment, no"} significant association was found with ${none(() => told, no)}.` : "",
      unknown.length ? `${capital(named(unknown.map((id) => ({ id }))))} could not be estimated in this model${(told.details.aliased as unknown[] | undefined)?.length ? ", because the other variables already say the same" : ""}.` : "",
      fitSentence(told),
      ...(back && !full ? backwardText(back, null) : []),
    ].filter(Boolean).join(" "));
    if (back && full) {
      const held = heldBy(multi);
      out.push([
        ...backwardText(back, tableRef(`${spec.id}_steps`)),
        ...(multi === full ? [] : [
          `The selected model used the same ${size(multi)} as the full model. ${held.length === 1 ? "The one variable" : "The variables"} left in it ${held.length === 1 ? "was" : "were"} ${listText(held.map((id) => effects(multi, id, held.length > 1)))}.`,
          TOO_CERTAIN,
          fitSentence(multi),
        ]),
      ].filter(Boolean).join(" "));
    }
  }
  return out;
}

function fitSentence(r: StatResult): string {
  const d = r.details as {
    r2?: number; adjustedR2?: number; auc?: number; hosmerLemeshow?: { p: number } | null;
    proportionalHazards?: { term: string; p: number }[]; concordance?: { c: number } | null;
  };
  if (d.r2 !== undefined) return `The model explained ${formatNumber(d.r2, "proportion")}% of the variation (R² = ${formatNumber(d.r2, "decimal", 3)}, adjusted R² = ${formatNumber(d.adjustedR2, "decimal", 3)}).`;
  const parts: string[] = [];
  if (d.auc !== undefined) parts.push(`The model separated patients with and without the outcome with an area under the ROC curve of ${formatNumber(d.auc, "decimal", 3)}.`);
  if (d.hosmerLemeshow) parts.push(`The Hosmer-Lemeshow test ${d.hosmerLemeshow.p < 0.05 ? "suggested a poor fit" : "gave no sign of poor fit"} (${pText(d.hosmerLemeshow.p)}).`);
  const ph = d.proportionalHazards?.find((t) => t.term === "GLOBAL");
  if (ph) parts.push(ph.p < 0.05 ? `The test of proportional hazards suggested that the hazard ratios changed over time (${pText(ph.p)}), so they should be read as averages.` : `The test of proportional hazards gave no sign that the hazard ratios changed over time (${pText(ph.p)}).`);
  if (d.concordance) parts.push(`The concordance of the model was ${formatNumber(d.concordance.c, "decimal", 3)}.`);
  return parts.join(" ");
}

// ── Survival ───────────────────────────────────────────────────────────────
function survivalText({ spec, data, results }: Finished<SpecOf<"survival">>): string[] {
  const km = okResult(results, "km");
  if (!km) return [];
  const groups = survivalGroups(km);
  const unit = timeUnitOf(km);
  const group = spec.group ? columnOf(data, spec.group) : null;
  const names = groups.map((g) => (group && g.level ? groupPhrase(data, group, g.level.label) : "all patients"));
  const event = columnOf(data, spec.event);
  const label = eventName(data, spec.event, km);
  const happened = /^(yes|y|1|true|present|event)$/i.test(label) ? inSentence(event.label) : `${inSentence(event.label)} (${label})`;
  const death = /death|dead|died|mortality/i.test(happened);
  const where = (i: number): string => (groups.length === 1 ? "" : ` in ${names[i]}`);
  const plain = (v: number): string => formatNumber(v, "decimal", Number.isInteger(v) ? 0 : 1);
  const time = (v: number): string => withUnit(plain(v), unit);
  const medians = groups.map((g, i) => {
    if (g.median.value === null) return `not reached${where(i)}`;
    const { low, high } = g.median;
    const limits = low !== null && high !== null ? ` (95% CI ${plain(low)} to ${plain(high)})` : low !== null ? ` (95% CI from ${plain(low)}; upper limit not reached)` : "";
    return `${time(g.median.value)}${limits}${where(i)}`;
  });
  const share100 = (g: { events: number; n: number }) => ({ count: g.events, percent: (100 * g.events) / g.n });
  const out = [[
    `The event studied was ${happened}. It occurred in ${groups.length === 1 ? shareOf(share100(groups[0]), groups[0].n) : group ? amongEach(groups.map((g) => shareIn(share100(g), g.n)), names, group, levelsOf(data, group)) : ""} (${tableRef(`${spec.id}_table`)}).`,
    ...(groups.every((g) => g.medianFollowUp.value !== null) ? [`Median follow-up was ${listText(groups.map((g, i) => `${time(g.medianFollowUp.value ?? 0)}${where(i)}`))}.`] : []),
    `${death ? "Median survival" : "The median time to the event"} was ${groups.length > 1 && groups.every((g) => g.median.value === null) ? "not reached in any group" : listText(medians)}.`,
    ...groups[0].at.map((a, k) => `At ${unit ? "" : "time "}${time(a.time)}, ${death ? "estimated survival" : "the estimated proportion free of the event"} was ${listText(groups.map((g, i) => `${g.at[k].survival === null ? "not estimable" : `${formatNumber(g.at[k].survival, "proportion")}%`}${where(i)}`))}.`),
  ].join(" ")];
  const rates = okResult(results, "rates");
  if (rates) {
    const { per, groups: lines } = ratesOf(rates);
    const each = lines.map((g, i) => {
      const e = rates.estimates[i];
      const d = rateDigits(e.value);
      const everyone = lines.length > 1 && i === lines.length - 1;
      return `${formatNumber(e.value, "decimal", d)}${inBrackets(e.ci ? [`95% CI ${ciText(e.ci, d)}`] : [])}${lines.length === 1 ? "" : everyone ? " overall" : ` in ${names[i]}`}`;
    });
    const total = lines[lines.length - 1];
    out.push(`There ${total.events === 1 ? "was 1 event" : `were ${count(total.events)} events`} in ${plain(total.time)} ${personTime(unit)} of follow-up (${tableRef(`${spec.id}_rates`)}). The event rate per ${count(per)} ${personTime(unit)} was ${listText(each)}.`);
  }
  const test = okResult(results, "logrank");
  if (!test) return out;
  const parts = [`${isSignificant(test.p) ? "The survival curves differed significantly between the groups" : "No significant difference in survival was found between the groups"} (log-rank test: ${evidence(test).join("; ")}).`];
  const hr = okResult(results, "hr");
  const row = hr ? effectOf(regressionDetails(hr).coefficients[0]) : null;
  if (row && groups.length === 2) {
    const digits = digitsForEffect(row);
    parts.push(`The hazard ratio for ${names[1]} compared with ${names[0]} was ${formatNumber(row.value, "decimal", digits)} (95% CI ${ciText(row.ci, digits)}; ${pText(row.p)}).`);
  }
  const pairs = (test.details.pairwise ?? []) as PairwiseLogRank[];
  if (pairs.length > 1) {
    const found = pairs.filter((p) => isSignificant(p.pBonferroni));
    parts.push(`Comparing the groups two at a time (${tableRef(`${spec.id}_pairs`)}), ${found.length ? `survival differed significantly between ${listText(found.map((p) => `${group ? levelName(group, p.a) : p.a} and ${group ? levelName(group, p.b) : p.b} (corrected ${pText(p.pBonferroni)})`))}` : "none of the comparisons was significant after correction"}.`);
  }
  return [...out, parts.join(" ")];
}

// ── ROC and diagnostic accuracy ────────────────────────────────────────────
const pct = (e: Estimate | undefined): string =>
  e ? `${formatNumber(e.value, "proportion")}%${e.ci ? ` (95% CI ${limitsText(e.ci, "proportion")})` : ""}` : "not estimable";
const pick = (r: StatResult, name: string): Estimate | undefined => r.estimates.find((e) => e.name === name);

function rocText({ spec, data, results }: Finished<SpecOf<"roc">>): string[] {
  const shown = [...new Set(spec.markers)].flatMap((id) => { const r = okResult(results, id); return r ? [{ column: columnOf(data, id), r, d: rocDetails(r) }] : []; });
  if (!shown.length) return [];
  const outcome = columnOf(data, spec.outcome);
  const target = isYesNo(levelsOf(data, outcome)) ? inSentence(outcome.label) : `${inSentence(outcome.label)} (${shown[0].d.event.label})`;
  const one = shown.length === 1;
  /** "the clinical model" for a model, "age" for a marker. */
  const called = (id: string): string => { const { label } = columnOf(data, id); return rocModel(okResult(results, id)) && /model$/i.test(label) ? `the ${inSentence(label)}` : inSentence(label); };
  const first = shown.map(({ column, r }) => {
    const auc = pick(r, "auc") ?? r.estimates[0];
    const model = rocModel(r);
    return `${model ? `For ${called(column.id)}, a logistic regression model of ${listText(model.predictors.map((id) => inSentence(columnOf(data, id).label)))}` : `For ${inSentence(column.label)}`}, the AUC for ${target} was ${formatNumber(auc.value, "decimal", 3)}${inBrackets([...interval(auc.ci, 3), pText(auc.p ?? 1)])}, which was ${isSignificant(auc.p) ? "" : "not "}significantly ${auc.value < 0.5 ? "different from" : "better than"} chance.`;
  });
  const out = [[`The ${one ? "area" : "areas"} under the ROC curve${one ? "" : "s"} (AUC) ${one ? "is" : "are"} shown in ${tableRef(`${spec.id}_table`)}.`, ...first].join(" ")];
  const models = shown.filter((x) => rocModel(x.r));
  if (models.length) out[0] += ` ${models.length === 1 ? "The model was" : "The models were"} tested on the patients ${models.length === 1 ? "it was" : "they were"} fitted to, without cross-validation, so this is apparent performance and is likely to be lower in new patients.`;
  const cuts = shown.flatMap(({ column, r, d }) => {
    if (!d.cutoff) return [];
    const [ppv, npv] = [pick(r, "ppv"), pick(r, "npv")];
    return [`For ${called(column.id)}, ${rocModel(r) ? "a predicted risk" : "a value"} of ${withUnit(cutText(d, d.cutoff), column.unit)} had a sensitivity of ${pct(pick(r, "sensitivity"))} and a specificity of ${pct(pick(r, "specificity"))}${ppv && npv ? `, with positive and negative predictive values of ${formatNumber(ppv.value, "proportion")}% and ${formatNumber(npv.value, "proportion")}%` : ""}.`];
  });
  if (cuts.length) out.push([`The performance at the ${typeof spec.cutoff === "number" ? "stated cut-off" : "best cut-off, chosen by the Youden index,"} is shown in ${tableRef(`${spec.id}_cutoffs`)}.`, ...cuts].join(" "));
  const compared = okResult(results, "compare");
  if (compared) {
    const pairs = (compared.details.pairs ?? []) as { a: string; b: string }[];
    const gaps = compared.estimates.slice(shown.length);
    const list = pairs.flatMap((p, i) => { const e = gaps[i]; return e ? [{ names: `${called(p.a)} and ${called(p.b)}`, e, p: e.p ?? 1 }] : []; });
    const say = (x: (typeof list)[number]): string => `${x.names}${inBrackets([`first minus second: ${formatNumber(x.e.value, "decimal", 3)}`, ...interval(x.e.ci, 3), pText(x.p)])}`;
    const [yes, no] = [list.filter((x) => isSignificant(x.p)), list.filter((x) => !isSignificant(x.p))];
    out.push([
      `The AUCs were compared by DeLong's test (${tableRef(`${spec.id}_compare`)}).`,
      yes.length ? `They differed significantly between ${listText(yes.map(say))}.` : "",
      no.length ? `No significant difference was found between ${listText(no.map(say), "or")}.` : "",
    ].filter(Boolean).join(" "));
  }
  return out;
}

function diagnosticText({ spec, data, results }: Finished<SpecOf<"diagnostic">>): string[] {
  const shown = [...new Set(spec.tests)].flatMap((id) => { const r = okResult(results, id); return r ? [{ column: columnOf(data, id), r }] : []; });
  if (!shown.length) return [];
  const each = shown.map(({ column, r }) => {
    const [plus, minus] = [pick(r, "lr_positive"), pick(r, "lr_negative")];
    const ratios = plus && minus && Number.isFinite(plus.value) ? ` The positive and negative likelihood ratios were ${formatNumber(plus.value, "decimal")} and ${formatNumber(minus.value, "decimal")}.` : "";
    return `In ${patients(r.n)}, ${inSentence(column.label)} had a sensitivity of ${pct(pick(r, "sensitivity"))} and a specificity of ${pct(pick(r, "specificity"))}. The positive predictive value was ${pct(pick(r, "ppv"))}, the negative predictive value was ${pct(pick(r, "npv"))} and the overall accuracy was ${pct(pick(r, "accuracy"))}.${ratios}`;
  });
  const out = [[`The test results against the reference standard (${inSentence(columnOf(data, spec.reference).label)}) are shown in ${tableRef(`${spec.id}_counts`)}, and the measures of accuracy in ${tableRef(`${spec.id}_table`)}.`, ...each].join(" ")];
  const compared = results.filter((r) => r.key.startsWith("compare_") && r.result.status === "ok");
  if (compared.length)
    out.push([`The tests are compared in ${tableRef(`${spec.id}_compare`)}.`, ...compared.flatMap(({ result: r }) => {
      const [one, two] = (r.details.tests as [string, string]).map((id) => inSentence(columnOf(data, id).label));
      return ["sensitivity", "specificity"].flatMap((m) => {
        const e = pick(r, `${m}_difference`);
        if (!e) return [];
        const size = inBrackets([`first minus second: ${formatNumber(e.value, "proportion")} percentage points`, ...(e.ci ? [`95% CI ${limitsText(e.ci, "proportion")}`] : []), pText(e.p ?? 1)]);
        return [isSignificant(e.p) ? `The ${m} of ${one} and ${two} differed significantly${size}.` : `No significant difference in ${m} was found between ${one} and ${two}${size}.`];
      });
    })].join(" "));
  return out;
}

// ── Agreement ──────────────────────────────────────────────────────────────
const kappaWord = (k: number): string => (k <= 0 ? "no better than chance" : k <= 0.2 ? "slight" : k <= 0.4 ? "fair" : k <= 0.6 ? "moderate" : k <= 0.8 ? "substantial" : "almost perfect");
const iccWord = (v: number): string => (v < 0.5 ? "poor" : v < 0.75 ? "moderate" : v < 0.9 ? "good" : "excellent");
const alphaWord = (v: number): string => (v < 0.6 ? "poor" : v < 0.7 ? "questionable" : v < 0.8 ? "acceptable" : v < 0.9 ? "good" : "excellent");

function agreementText({ spec, data, results }: Finished<SpecOf<"agreement">>): string[] {
  const columns = [...new Set(spec.raters)].map((id) => columnOf(data, id));
  const names = listText(columns.map((c) => inSentence(c.label)));
  const out: string[] = [];
  const at = tableRef(`${spec.id}_table`);
  const kappa = okResult(results, "kappa");
  if (kappa) {
    const e = kappa.estimates[0];
    const a = amount(e, 2);
    const agreed = kappa.details.agreement;
    const two = columns.length === 2;
    out.push([
      two ? `The ratings of ${patients(kappa.n)} by ${names} are shown in ${tableRef(`${spec.id}_counts`)}.` : `${capital(names)} each rated ${patients(kappa.n)}.`,
      two && typeof agreed === "number" ? `They gave the same rating to ${formatNumber(agreed, "proportion")}% of patients.` : "",
      `Agreement beyond chance was ${kappaWord(e.value)}: ${kappa.label.replace(/^Weighted/, "weighted")} was ${a.value}${inBrackets([...a.ci, pText(kappa.p ?? 1)])}, as shown in ${at}.`,
    ].filter(Boolean).join(" "));
  }
  const icc = okResult(results, "icc");
  if (icc) {
    const e = icc.estimates[0];
    out.push(`The agreement between ${names} in ${patients(icc.n)} is shown in ${at}. It was ${iccWord(e.value)}, with an intraclass correlation of ${formatNumber(e.value, "decimal", 3)}${inBrackets([...interval(e.ci, 3), pText(icc.p ?? 1)])}.`);
  }
  const alpha = okResult(results, "cronbach");
  if (alpha) {
    const e = alpha.estimates[0];
    out.push(`The internal consistency of the scale in ${patients(alpha.n)} is shown in ${at}. It was ${alphaWord(e.value)}, with a Cronbach's alpha of ${formatNumber(e.value, "decimal", 3)}${inBrackets(interval(e.ci, 3))}. The items are described in ${tableRef(`${spec.id}_items`)}.`);
  }
  results.filter((x) => x.key.startsWith("bland_altman") && x.result.status === "ok").forEach(({ key, result: r }, i) => {
    const pair = key === "bland_altman" ? columns.slice(0, 2) : key.slice("bland_altman_".length).split("__").map((id) => columnOf(data, id));
    const digits = digitsFor(data, pair[0], Number(r.details.sdDifference));
    const [bias, low, high] = r.estimates;
    const b = amount(bias, digits, pair[0].unit);
    const lead = i === 0 && !icc && !kappa ? `The Bland-Altman analysis is shown in ${at}. ` : "";
    out.push(`${lead}The mean difference between ${inSentence(pair[0].label)} and ${inSentence(pair[1].label)} was ${b.value}${inBrackets([...b.ci, pText(r.p ?? 1)])}, ${isSignificant(r.p) ? "which was a significant bias" : "so no significant bias was found"}. The limits of agreement were ${formatNumber(low.value, "decimal", digits)} to ${withUnit(formatNumber(high.value, "decimal", digits), pair[0].unit)}.`);
  });
  return out;
}
