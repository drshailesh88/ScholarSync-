/** Runs "describe" and "compare_groups": picks each test, runs it, and keeps the summaries beside it. */
import { chiSquare, fisherExact, riskMeasures } from "../stats/categorical";
import { anova, kruskalWallis, mannWhitney, postHoc, tTest, welchAnova, type AdjustMethod, type PostHocMethod } from "../stats/compare";
import { ADJUST_LABEL, finish, pAdjust, refuse } from "../stats/support";
import type { Column, Dataset, StatResult } from "../types";
import { listText } from "../write/format";
import { checkNormality, checkVariances, needsExact } from "./choose";
import { columnOf, isCategorical, isScore, levelOfRow, levelsOf, numbersOf, type KeyedResult, type SpecOf } from "./context";
import { unique } from "./models";
import { isBlank } from "./prepare";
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
    const r = numericSummary(column, [everyone], summaryStyle(spec.summary, shape.normal && !isScore(column)));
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
  return unique(spec.variables).flatMap((id): KeyedResult[] => {
    const column = columnOf(data, id);
    const bad = id === spec.group ? `"${column.label}" is the grouping itself.` : unusable(column);
    if (bad) return [{ key: id, result: refuse("compare_groups", column.label, 0, bad) }];
    if (groups.every((g) => g.rows.every((r) => isBlank(r[id])))) return [{ key: id, result: refuse("compare_groups", column.label, 0, `"${column.label}" has no recorded values.`) }];
    const named = spec.test && spec.test !== "auto" ? spec.test : undefined;
    const ranked = column.kind === "ordinal" && named !== undefined && RANKS.has(named);
    const out = isNumeric(column) || ranked ? numericVariable(spec, data, column, groups, named) : categoryVariable(spec, data, column, groups, named);
    return out.map((r) => (r.key === id ? { ...r, result: { ...r.result, choices: [...r.result.choices, ...aside] } } : r));
  });
}

const tooSmall = (method: string, column: Column, sizes: { label: string; n: number }[]): StatResult | null => {
  const small = sizes.filter((s) => s.n < 2);
  if (!small.length) return null;
  return refuse(method, column.label, sizes.reduce((a, s) => a + s.n, 0),
    `${listText(small.map((s) => `${s.label} has ${s.n === 0 ? "no patients" : "only one patient"}`))} with ${column.label} recorded. A group that small cannot be tested; combine it with another or leave it out.`);
};

/** The smallest two-sided P a rank test can give with these group sizes. */
function smallestRankP(n1: number, n2: number): number {
  let ways = 1;
  for (let i = 1; i <= Math.min(n1, n2); i++) ways = (ways * (n1 + n2 - Math.min(n1, n2) + i)) / i;
  return 2 / ways;
}

function numericVariable(spec: SpecOf<"compare_groups">, data: Dataset, column: Column, groups: GroupOfRows[], named: Named | undefined): KeyedResult[] {
  const values = valuesFor(data, column, groups);
  const labels = groups.map((g) => g.label);
  const first: [string, string] = [labels[0], labels[1]];
  const pairs = groups.map((g, i) => ({ label: g.label, values: values[i] }));
  const score = isScore(column) || !isNumeric(column);
  const shape = checkNormality(pairs);
  const spread = checkVariances(pairs);
  const two = groups.length === 2;
  const why: string[] = [];
  let test: NumericTest;
  if (named && isNumericTest(named)) {
    test = !two && MANY[named] ? MANY[named] : named;
    why.push(test === named ? "test named in the plan" : `the plan named a two-group test; with ${groups.length} groups its equivalent for several groups was used`);
  } else {
    const normal = shape.normal && !score;
    test = !normal ? (two ? "mann_whitney" : "kruskal") : spread.equal ? (two ? "student_t" : "anova") : two ? "welch_t" : "welch_anova";
    why.push(score ? "chosen because the variable is a score: ranks are compared, not means"
      : !normal ? "chosen because the values were not normally distributed in every group"
        : spread.equal ? "chosen because the values were roughly normal in each group and the spreads were similar"
          : "chosen because the values were roughly normal in each group but the spreads differed");
  }
  const style = summaryStyle(spec.summary, named && isNumericTest(named) ? !RANKS.has(test) : !RANKS.has(test) && shape.normal);
  const summary: KeyedResult = {
    key: `${column.id}_summary`,
    result: isNumeric(column) ? numericSummary(column, groups, style) : categorySummary(data, column, groups),
  };
  const small = tooSmall(test, column, pairs.map((p) => ({ label: p.label, n: p.values.length })));
  if (small) return [{ key: column.id, result: small }, summary];
  const run = (): StatResult => {
    switch (test) {
      case "student_t": return two ? tTest(values[0], values[1], { labels: first, variant: "student" }) : anova(values, { labels });
      case "welch_t": return two ? tTest(values[0], values[1], { labels: first, variant: "welch" }) : welchAnova(values, { labels });
      case "mann_whitney": return mannWhitney(values[0], values[1], { labels: first });
      case "anova": return anova(values, { labels });
      case "welch_anova": return welchAnova(values, { labels });
      case "kruskal": return kruskalWallis(values, { labels });
    }
  };
  const raw = run();
  const warnings = [...raw.warnings];
  if (test === "mann_whitney" && smallestRankP(values[0].length, values[1].length) > 0.05)
    warnings.push(`With groups of ${values[0].length} and ${values[1].length} this test cannot give P below 0.05, whatever the values.`);
  if (named && !RANKS.has(test) && !shape.normal) warnings.push(`${column.label} was not normally distributed in every group; a rank test would be safer than the test named in the plan.`);
  if ((test === "student_t" || test === "anova") && spread.check.passed === false) warnings.push(`The spread of ${column.label} differed between groups; Welch's version would be safer.`);
  const result: StatResult = { ...raw, warnings, choices: [...why, ...raw.choices], assumptions: [...(score ? [] : [shape.check, spread.check]), ...raw.assumptions] };
  const out: KeyedResult[] = [{ key: column.id, result }, summary];
  const after = two || result.status !== "ok" ? null : posthocFor(spec.posthoc, test, result.p);
  if (after) {
    const r = postHoc(values, { method: after.method, labels, adjust: after.adjust });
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

function categoryVariable(spec: SpecOf<"compare_groups">, data: Dataset, column: Column, groups: GroupOfRows[], named: Named | undefined): KeyedResult[] {
  const summary = categorySummary(data, column, groups);
  const levels = levelsOf(data, column);
  const seen = groups.map((g) => levels.map((l) => g.rows.filter((r) => levelOfRow(levels, r, column.id) === l).length));
  const used = levels.map((_, j) => j).filter((j) => seen.some((r) => r[j] > 0));
  // Rows are the categories, columns the groups, as in the printed table.
  const table = used.map((j) => seen.map((r) => r[j]));
  const options = { rowLabels: used.map((j) => levels[j].label), colLabels: groups.map((g) => g.label) };
  const sizes = groups.map((g, i) => ({ label: g.label, n: seen[i].reduce((a, b) => a + b, 0) }));
  const kept = { key: `${column.id}_summary`, result: summary };
  const small = tooSmall("chi_square", column, sizes);
  if (small) return [{ key: column.id, result: small }, kept];
  if (used.length < 2)
    return [{ key: column.id, result: refuse("chi_square", column.label, summary.n, `Every patient has the same value of ${column.label} (${levels[used[0]]?.label ?? ""}), so there is nothing to compare.`) }, kept];
  if (used.length > 20)
    return [{ key: column.id, result: refuse("chi_square", column.label, summary.n, `${column.label} has ${used.length} different values, too many to compare as categories. Group them first.`) }, kept];
  const need = needsExact(table);
  const test = named === "chi_square" || named === "chi_square_yates" || named === "fisher" ? named : need.exact ? "fisher" : "chi_square";
  const why = named === test ? "test named in the plan" : `chosen because ${need.reason}`;
  const raw = test === "fisher" ? fisherExact(table, options) : chiSquare(table, { ...options, yates: test === "chi_square_yates" });
  const out: KeyedResult[] = [{ key: column.id, result: { ...raw, choices: [why, ...raw.choices] } }, kept];
  if (raw.status === "ok" && groups.length === 2 && used.length === 2) {
    // Second level of each is the event and the exposure, as in the rest of the engine.
    const [no, yes] = used;
    const risk = riskMeasures([[seen[1][yes], seen[1][no]], [seen[0][yes], seen[0][no]]]);
    out.push({ key: `${column.id}_risk`, result: { ...risk, details: { ...risk.details, event: levels[yes].label, exposed: groups[1].label, unexposed: groups[0].label } } });
  }
  const after = pairsAsked(spec.posthoc, raw);
  if (groups.length > 2 && after) out.push({ key: `${column.id}_posthoc`, result: categoryPairs(table, groups.map((g) => g.label), test, named === test, after) });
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
    return { a: labels[i], b: labels[j], counts: table.map((r) => [r[i], r[j]]).filter((r) => r[0] + r[1] > 0) };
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
