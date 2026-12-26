/** Runs "describe" and "compare_groups": picks each test, runs it, and keeps the summaries beside it. */
import { chiSquare, fisherExact, riskMeasures } from "../stats/categorical";
import { anova, kruskalWallis, mannWhitney, postHoc, tTest, welchAnova, type AdjustMethod, type PostHocMethod } from "../stats/compare";
import { ADJUST_LABEL, finish, pAdjust, refuse } from "../stats/support";
import type { Column, Dataset, StatResult } from "../types";
import { listText } from "../write/format";
import { RULES, checkNormality, checkVariances, needsExact } from "./choose";
import { withAlternatives, withExactness } from "./alternatives";
import { columnOf, isCategorical, isCodedOrder, isScore, levelOfRow, levelsOf, normKey, numbersOf, type KeyedResult, type SpecOf } from "./context";
import { unique } from "./models";
import { againstNorm } from "./norms";
import { isBlank } from "./prepare";
import { runTrends } from "./trend";
import { allRows, categorySummary, numericSummary, splitRows, type GroupOfRows, type NumericSummaryDetails } from "./summaries";

type Style = NumericSummaryDetails["style"];
type Named = NonNullable<SpecOf<"compare_groups">["test"]>;
type NumericTest = "student_t" | "welch_t" | "mann_whitney" | "anova" | "welch_anova" | "kruskal";

const MANY: Record<string, NumericTest> = { student_t: "anova", welch_t: "welch_anova", mann_whitney: "kruskal" };
const isNumericTest = (t: Named): t is NumericTest => ["student_t", "welch_t", "mann_whitney", "anova", "welch_anova", "kruskal"].includes(t);
const RANKS: ReadonlySet<string> = new Set(["mann_whitney", "kruskal"]);

export const isNumeric = (c: Column): boolean => c.kind === "continuous" || isScore(c);
const unusable = (c: Column): string | null =>
  c.kind === "date" ? `"${c.label}" is a date. Make a duration or an age from it first.`
    : c.kind === "id" || c.kind === "text" ? `"${c.label}" is free text or an identifier, so it cannot be summarised.` : null;

function summaryStyle(asked: string | undefined, normal: boolean): Style {
  return asked === "mean_sd" || asked === "median_iqr" || asked === "mean_se" ? asked : normal ? "mean_sd" : "median_iqr";
}

export function runDescribe(spec: SpecOf<"describe">, data: Dataset): KeyedResult[] {
  const norms = Object.entries(spec.norms ?? {}).map(([id, norm]) => ({ key: normKey(id), result: againstNorm(data, columnOf(data, id), norm) }));
  return [...summaries(spec, data), ...norms];
}
function summaries(spec: SpecOf<"describe">, data: Dataset): KeyedResult[] {
  return unique(spec.variables).map((id) => {
    const column = columnOf(data, id);
    const bad = unusable(column);
    if (bad) return { key: id, result: refuse("describe", `Summary of ${column.label}`, 0, bad) };
    const everyone = allRows(data.rows);
    if (!isNumeric(column)) {
      const r = categorySummary(data, column, [everyone]);
      return { key: id, result: r.n === 0 ? refuse("describe", r.label, 0, `"${column.label}" has no recorded values.`) : r };
    }
    const values = numbersOf(data.rows, id);
    if (!values.length) return { key: id, result: refuse("describe", `Summary of ${column.label}`, 0, `"${column.label}" has no recorded values.`) };
    const shape = checkNormality([{ label: "All patients", values }], "Roughly normal values");
    const r = numericSummary(column, [everyone], summaryStyle(spec.summary, shape.normal && !isScore(column)), spec.summary === "both");
    return { key: id, result: { ...r, assumptions: [shape.check] } };
  });
}

/** Position of an ordered category, so that rank tests can use it. */
function valuesFor(data: Dataset, column: Column, groups: GroupOfRows[]): number[][] {
  if (isNumeric(column)) return groups.map((g) => numbersOf(g.rows, column.id));
  const levels = levelsOf(data, column);
  return groups.map((g) => g.rows.flatMap((r) => { const l = levelOfRow(levels, r, column.id); return l ? [levels.indexOf(l) + 1] : []; }));
}

export function runCompare(spec: SpecOf<"compare_groups">, data: Dataset): KeyedResult[] {
  const group = columnOf(data, spec.group);
  if (!isCategorical(group)) throw new Error(`"${group.label}" is not a set of categories, so it cannot form the groups. Divide it into ranges first.`);
  const { groups, ungrouped, empty } = splitRows(data, group);
  if (groups.length < 2) throw new Error(`Only ${groups.length === 1 ? `one category of "${group.label}" (${groups[0].label})` : `no category of "${group.label}"`} has patients, so there are no groups to compare.`);
  if (groups.length > 12) throw new Error(`"${group.label}" has ${groups.length} categories. Combine them into a few groups first.`);
  const aside = [
    ...(ungrouped ? [`${ungrouped} patient${ungrouped === 1 ? "" : "s"} without a recorded ${group.label} left out`] : []),
    ...(empty.length ? [`no patients in: ${empty.map((l) => l.label).join(", ")}`] : []),
  ];
  const compared = unique(spec.variables).flatMap((id): KeyedResult[] => {
    const column = columnOf(data, id);
    const bad = id === spec.group ? `"${column.label}" is the grouping itself.` : unusable(column);
    if (bad) return [{ key: id, result: refuse("compare_groups", column.label, 0, bad) }];
    if (groups.every((g) => g.rows.every((r) => isBlank(r[id])))) return [{ key: id, result: refuse("compare_groups", column.label, 0, `"${column.label}" has no recorded values.`) }];
    const own = spec.tests?.[id];
    const asked = own ?? spec.test;
    const named = asked && asked !== "auto" ? asked : undefined;
    const codes = isCodedOrder(data, column);
    const ranked = named === undefined ? codes : (column.kind === "ordinal" || codes) && RANKS.has(named);
    const out = isNumeric(column) || ranked ? numericVariable(spec, data, column, groups, named) : categoryVariable(spec, data, column, groups, named);
    const main = out.find((r) => r.key === id)?.result;
    // Said beside the table when the plan asked for this variable by name, or asked for a chi-square test that would not be safe.
    const changed = named && main?.status === "ok" ? replacement(named, main.method) : null;
    const replaced = changed && (own !== undefined || changed.counts) ? { named: TEST_NAMES[named ?? "auto"], reason: changed.reason } : undefined;
    if (group.cut?.from.includes(id) && main?.status === "ok")
      main.warnings.push(`${group.label} was made from ${column.label}, so the groups must differ in it. Its P value means nothing.`);
    return out.map((r) => (r.key === id ? { ...r, result: { ...r.result, choices: [...r.result.choices, ...aside], ...(replaced ? { details: { ...r.result.details, replaced } } : {}) } } : r));
  });
  return spec.ordered ? [...compared, ...runTrends(spec, data, group, groups, compared, valuesFor)] : compared;
}

const TEST_NAMES: Record<Named, string> = {
  auto: "", student_t: "Student's t test", welch_t: "Welch's t test", mann_whitney: "the Mann-Whitney U test", anova: "analysis of variance", welch_anova: "Welch's analysis of variance",
  kruskal: "the Kruskal-Wallis test", chi_square: "the chi-square test", chi_square_yates: "the chi-square test with Yates' correction", fisher: "Fisher's exact test",
};
/** In `details.replaced` of a result whose test is not the one the plan named. */
export interface Replaced { named: string; reason: string }
/** Why the test used is not the one the plan named; null when it is. */
function replacement(named: Named, used: string): { reason: string; counts: boolean } | null {
  const method = used === "kruskal_wallis" ? "kruskal" : used;
  if (method === named) return null;
  if (isNumericTest(named)) {
    if (/^(mann_whitney|kruskal)$/.test(method) && !RANKS.has(named)) return { reason: "it needs at least two patients in each group", counts: false };
    if (/^(chi_square|fisher)/.test(method)) return { reason: "that test is for measurements, not for categories", counts: false };
    return { reason: "there are more than two groups", counts: false };
  }
  if (!/^(chi_square|fisher)/.test(method)) return { reason: "that test is for categories, not for measurements", counts: false };
  return { reason: "the expected counts were too small for it", counts: true };
}

type Size = { label: string; n: number };
const smallGroups = (small: Size[]): string =>
  `${listText(small.map((s, i) => `${i ? "the" : "The"} group "${s.label}" has ${s.n === 0 ? "no patients" : "only one patient"}`))} with a recorded value`;
/** Refuses only when fewer than two groups are left to compare. */
const tooSmall = (method: string, column: Column, sizes: Size[], needed: number): StatResult | null => {
  if (sizes.filter((s) => s.n >= needed).length >= 2) return null;
  return refuse(method, column.label, sizes.reduce((a, s) => a + s.n, 0), `${smallGroups(sizes.filter((s) => s.n < needed))}, so there are not two groups to compare.`);
};
/** In `details.leftOut` of a comparison: groups that are in the table but not in the test. */
export interface LeftOut { labels: string[]; who: string }
export const leftOutOf = (r: StatResult | undefined): LeftOut | null => (r?.details.leftOut as LeftOut | undefined) ?? null;
/** Marks the groups a test did not use, and warns about a group of one that it did use. */
function withSmall(r: StatResult, sizes: Size[], needed: number): StatResult {
  if (r.status !== "ok") return r;
  const out = sizes.filter((s) => s.n < needed);
  const single = sizes.filter((s) => s.n === 1 && s.n >= needed);
  const note = out.length ? `${smallGroups(out)}, so ${out.length === 1 ? "it was" : "they were"} left out of the test` : "";
  return {
    ...r,
    details: { ...r.details, ...(out.length ? { leftOut: { labels: out.map((s) => s.label), who: smallGroups(out) } satisfies LeftOut } : {}) },
    choices: [...r.choices, ...(note ? [note] : [])],
    warnings: [...r.warnings, ...(note ? [`${note}.`] : []), ...(single.length ? [`${smallGroups(single)}. The test is valid, but it says almost nothing about a group of one.`] : [])],
  };
}

/** Post hoc differences as later group minus earlier, the direction of every other estimate here. */
function laterMinusEarlier(r: StatResult): StatResult {
  type Pair = { a: string; b: string; difference: number; statistic: number; ci: { low: number; high: number; level: number } | null };
  const list = r.details.comparisons as Pair[] | undefined;
  if (r.status !== "ok" || !list) return r;
  const turn = <T extends { low: number; high: number }>(ci: T): T => ({ ...ci, low: -ci.high, high: -ci.low });
  return {
    ...r,
    estimates: r.estimates.map((e, i) => ({ ...e, label: `${list[i].b} − ${list[i].a}`, value: -e.value, ...(e.ci ? { ci: turn(e.ci) } : {}) })),
    details: { ...r.details, comparisons: list.map((c) => ({ ...c, a: c.b, b: c.a, difference: -c.difference, statistic: -c.statistic, ci: c.ci ? turn(c.ci) : c.ci })) },
  };
}

/** The smallest two-sided P a rank test can give with these group sizes. */
function smallestRankP(n1: number, n2: number): number {
  let ways = 1;
  for (let i = 1; i <= Math.min(n1, n2); i++) ways = (ways * (n1 + n2 - Math.min(n1, n2) + i)) / i;
  return 2 / ways;
}

function numericVariable(spec: SpecOf<"compare_groups">, data: Dataset, column: Column, groups: GroupOfRows[], named: Named | undefined): KeyedResult[] {
  const everyone = valuesFor(data, column, groups).map((v, i) => ({ label: groups[i].label, values: v }));
  const sizes = everyone.map((p) => ({ label: p.label, n: p.values.length }));
  // Tests of means need two values in a group to know its spread; tests of ranks take a group of one.
  const paired = sizes.filter((s) => s.n >= 2).length >= 2;
  const singles = sizes.some((s) => s.n === 1);
  const byMeans = named !== undefined && isNumericTest(named) && !RANKS.has(named) && paired;
  const needed = byMeans ? 2 : 1;
  const pairs = everyone.filter((p) => p.values.length >= needed);
  const values = pairs.map((p) => p.values);
  const labels = pairs.map((p) => p.label);
  const score = isScore(column) || !isNumeric(column);
  const codes = isCodedOrder(data, column) ? listText(levelsOf(data, column).map((l) => l.label)) : "";
  const shape = checkNormality(pairs);
  const spread = checkVariances(pairs);
  const two = pairs.length === 2;
  const why: string[] = [];
  let test: NumericTest;
  if (named && isNumericTest(named) && !RANKS.has(named) && !paired) {
    test = two ? "mann_whitney" : "kruskal";
    why.push(`${TEST_NAMES[named]}, named in the plan, needs at least two patients in each group, so ranks were compared`);
  } else if (named && isNumericTest(named)) {
    test = !two && MANY[named] ? MANY[named] : named;
    why.push(test === named ? "test named in the plan" : `the plan named a two-group test; with ${pairs.length} groups its equivalent for several groups was used`);
  } else {
    const normal = shape.normal && !score;
    test = !normal ? (two ? "mann_whitney" : "kruskal") : spread.equal ? (two ? "student_t" : "anova") : two ? "welch_t" : "welch_anova";
    if (named) why.push(`${TEST_NAMES[named]}, named in the plan, does not suit a measurement`);
    why.push(codes ? `chosen because the codes ${codes} were taken as an order: ranks are compared, not proportions`
      : score ? "chosen because the variable is a score: ranks are compared, not means"
      : singles ? "chosen because a group of one patient has no spread, so means cannot be compared"
      : !normal ? "chosen because the values were not normally distributed in every group"
        : spread.equal ? "chosen because the values were roughly normal in each group and the spreads were similar"
          : `chosen because the values were roughly normal in each group but ${spread.reason}`);
  }
  const style = summaryStyle(spec.summary, named && isNumericTest(named) ? !RANKS.has(test) : !RANKS.has(test) && shape.normal);
  const summary: KeyedResult = {
    key: `${column.id}_summary`,
    result: isNumeric(column) ? numericSummary(column, groups, style, spec.summary === "both") : categorySummary(data, column, groups),
  };
  const small = tooSmall(test, column, sizes, needed);
  if (small) return [{ key: column.id, result: small }, summary];
  const turned: [string, string] = [labels[1], labels[0]];
  const run = (test: NumericTest): StatResult => {
    switch (test) {
      // Second group first: every difference is the second group minus the first, as an odds ratio is second against first.
      case "student_t": return two ? tTest(values[1], values[0], { labels: turned, variant: "student" }) : anova(values, { labels });
      case "welch_t": return two ? tTest(values[1], values[0], { labels: turned, variant: "welch" }) : welchAnova(values, { labels });
      case "mann_whitney": return mannWhitney(values[1], values[0], { labels: turned });
      case "anova": return anova(values, { labels });
      case "welch_anova": return welchAnova(values, { labels });
      case "kruskal": return kruskalWallis(values, { labels });
    }
  };
  const raw = run(test);
  const warnings = [...raw.warnings];
  if (test === "mann_whitney" && smallestRankP(values[0].length, values[1].length) > 0.05)
    warnings.push(`With groups of ${values[0].length} and ${values[1].length} this test cannot give P below 0.05, whatever the values.`);
  if (named && !RANKS.has(test) && !shape.normal) warnings.push(`${column.label} was not normally distributed in every group; a rank test would be safer than the test named in the plan.`);
  if ((test === "student_t" || test === "anova") && spread.check.passed === false) warnings.push(`For ${column.label}, ${spread.reason}; Welch's version would be safer.`);
  if (codes && !named) warnings.push(`${column.label} is recorded only as the codes ${codes}. They were taken as an order, lowest to highest. If the numbers are only names, tell us what they stand for, and the proportions will be compared instead.`);
  const others = (): StatResult[] => {
    // An order that is not a measurement has no mean; its usual alternative compares the proportions.
    if (!isNumeric(column)) return codes ? [categoryVariable({ ...spec, posthoc: "none" }, data, column, groups, undefined, true)[0].result] : [];
    const family: NumericTest[] = two ? ["student_t", "welch_t", "mann_whitney"] : ["anova", "welch_anova", "kruskal"];
    return family.filter((t) => t !== test && (RANKS.has(t) || values.every((v) => v.length >= RULES.LEAST_FOR_MEANS))).map((t) => withExactness(run(t)));
  };
  const result = withAlternatives(withExactness({ ...raw, warnings, choices: [...why, ...raw.choices], assumptions: [...(score ? [] : [shape.check, spread.check]), ...raw.assumptions] }), others);
  const out: KeyedResult[] = [{ key: column.id, result: withSmall(result, sizes, needed) }, summary];
  const after = two || result.status !== "ok" ? null : posthocFor(spec.posthoc, test, result.p);
  if (after) {
    const r = laterMinusEarlier(postHoc(values, { method: after.method, labels, adjust: after.adjust }));
    out.push({ key: `${column.id}_posthoc`, result: { ...r, choices: [after.why, ...r.choices] } });
  }
  return out;
}

function posthocFor(asked: SpecOf<"compare_groups">["posthoc"], test: NumericTest, p: number | undefined): { method: PostHocMethod; adjust?: AdjustMethod; why: string } | null {
  if (asked === "none") return null;
  if (asked === undefined && !(p !== undefined && p < 0.05)) return null;
  const why = asked === undefined ? "run because the overall test was significant" : "pairwise comparisons asked for in the plan";
  if (test === "kruskal" || asked === "dunn") return { method: "dunn", adjust: asked === "holm" ? "holm" : "bonferroni", why };
  if (asked === undefined) return { method: test === "anova" ? "tukey" : "games_howell", why };
  return { method: asked, why };
}

function categoryVariable(spec: SpecOf<"compare_groups">, data: Dataset, column: Column, groups: GroupOfRows[], named: Named | undefined, alone = false): KeyedResult[] {
  const summary = categorySummary(data, column, groups);
  const levels = levelsOf(data, column);
  const everyone = groups.map((g) => levels.map((l) => g.rows.filter((r) => levelOfRow(levels, r, column.id) === l).length));
  const sizes = groups.map((g, i) => ({ label: g.label, n: everyone[i].reduce((a, b) => a + b, 0) }));
  // A group without any recorded value cannot be in the test; a group of one can.
  const tested = groups.filter((_, i) => sizes[i].n > 0);
  const seen = everyone.filter((_, i) => sizes[i].n > 0);
  const used = levels.map((_, j) => j).filter((j) => seen.some((r) => r[j] > 0));
  // Rows are the categories, columns the groups, as in the printed table.
  const table = used.map((j) => seen.map((r) => r[j]));
  const options = { rowLabels: used.map((j) => levels[j].label), colLabels: tested.map((g) => g.label) };
  const kept = { key: `${column.id}_summary`, result: summary };
  const small = tooSmall("chi_square", column, sizes, 1);
  if (small) return [{ key: column.id, result: small }, kept];
  if (used.length < 2)
    return [{ key: column.id, result: refuse("chi_square", column.label, summary.n, `Every patient has the same value of ${column.label} (${levels[used[0]]?.label ?? ""}), so there is nothing to compare.`) }, kept];
  if (used.length > 20)
    return [{ key: column.id, result: refuse("chi_square", column.label, summary.n, `${column.label} has ${used.length} different values, too many to compare as categories. Group them first.`) }, kept];
  const need = needsExact(table);
  const own = named === "chi_square" || named === "chi_square_yates" || named === "fisher" ? named : undefined;
  // Chi-square is not safe with small expected counts, even when the plan names it.
  const test = own && !(need.exact && own !== "fisher") ? own : need.exact ? "fisher" : "chi_square";
  const why = [
    ...(named && named !== test && !own ? [`${TEST_NAMES[named]}, named in the plan, does not suit categories`] : []),
    ...(named && named !== test && own ? [`the plan named ${TEST_NAMES[named]}`] : []),
    named === test ? "test named in the plan" : `chosen because ${need.reason}`,
  ];
  const raw = test === "fisher" ? fisherExact(table, options) : chiSquare(table, { ...options, yates: test === "chi_square_yates" });
  const others = (): StatResult[] => {
    if (test === "fisher") return [chiSquare(table, options)];
    // Counting every large table takes long, and only a P value near the line could change sides.
    if (table.length * table[0].length > 4 && !(raw.p !== undefined && raw.p > 0.001 && raw.p < 0.5)) return [];
    const r = fisherExact(table, options);
    return r.details.exact === false ? [] : [r];
  };
  const out: KeyedResult[] = [{ key: column.id, result: withSmall(alone ? raw : withAlternatives({ ...raw, choices: [...why, ...raw.choices] }, others), sizes, 1) }, kept];
  if (raw.status === "ok" && groups.length === 2 && used.length === 2) {
    // Second level of each is the event and the exposure, as in the rest of the engine.
    const [no, yes] = used;
    const risk = riskMeasures([[seen[1][yes], seen[1][no]], [seen[0][yes], seen[0][no]]]);
    out.push({ key: `${column.id}_risk`, result: { ...risk, details: { ...risk.details, event: levels[yes].label, exposed: groups[1].label, unexposed: groups[0].label } } });
  }
  const after = pairsAsked(spec.posthoc, raw);
  if (tested.length > 2 && after) out.push({ key: `${column.id}_posthoc`, result: categoryPairs(table, tested.map((g) => g.label), test, named === test, after) });
  return out;
}

/** Whether pairs of groups are compared on a category, and with which correction. */
function pairsAsked(asked: SpecOf<"compare_groups">["posthoc"], overall: StatResult): { adjust: "holm" | "bonferroni"; why: string } | null {
  if (overall.status !== "ok" || asked === "none") return null;
  if (asked === undefined && !(overall.p !== undefined && overall.p < 0.05)) return null;
  return {
    adjust: asked === "bonferroni" ? "bonferroni" : "holm",
    why: asked === undefined ? "run because the overall test was significant" : "pairwise comparisons asked for in the plan",
  };
}

/** The overall test repeated on every pair of groups. `table` has the categories as rows and the groups as columns. */
function categoryPairs(table: number[][], labels: string[], overall: "chi_square" | "chi_square_yates" | "fisher", named: boolean, after: { adjust: "holm" | "bonferroni"; why: string }): StatResult {
  const pairs = labels.flatMap((_, i) => labels.slice(i + 1).map((_, k) => {
    const j = i + 1 + k;
    // A category that neither group has says nothing about the pair.
    // Later group first, as in every other list of pairs.
    return { a: labels[j], b: labels[i], counts: table.map((r) => [r[i], r[j]]).filter((r) => r[0] + r[1] > 0) };
  }));
  // One test for every pair, so that their P values can be read side by side.
  const exact = overall === "fisher" || (!named && pairs.some((p) => p.counts.length > 1 && needsExact(p.counts).exact));
  const test = exact ? "fisher" : overall;
  const each = pairs.map((p) => {
    if (p.counts.length < 2) return { ...p, statistic: null, p: 1, exact: true };
    const r = exact ? fisherExact(p.counts) : chiSquare(p.counts, { yates: test === "chi_square_yates" });
    return { ...p, statistic: r.statistic?.value ?? null, p: r.p ?? 1, exact: r.details.exact !== false };
  });
  const adjusted = pAdjust(each.map((p) => p.p), after.adjust);
  const name = exact ? "Fisher's exact tests" : `chi-square tests${test === "chi_square_yates" ? " with Yates' correction" : ""}`;
  return finish({
    method: `pairwise_${test}`,
    label: `Pairwise ${name} (${after.adjust === "holm" ? "Holm" : "Bonferroni"}-adjusted)`,
    n: table.reduce((s, r) => s + r.reduce((a, b) => a + b, 0), 0),
    estimates: [],
    details: {
      adjust: after.adjust, simulated: each.some((p) => !p.exact),
      comparisons: each.map((p, i) => ({ a: p.a, b: p.b, ci: null, statistic: p.statistic, p: p.p, pAdjusted: adjusted[i] })),
    },
    choices: [
      after.why,
      exact && overall !== "fisher" ? "Fisher's exact test for every pair, because at least one pair had expected counts that were too small for chi-square" : "the same test as for all groups together, on two groups at a time",
      ADJUST_LABEL[after.adjust],
    ],
  });
}
