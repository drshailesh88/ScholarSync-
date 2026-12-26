/** Runs paired, correlation and agreement analyses, choosing the test when the plan leaves it open. */
import { blandAltman, cohenKappa, cronbachAlpha, fleissKappa, icc } from "../stats/agreement";
import { crossTab } from "../stats/categorical";
import { kendall, pearson, spearman } from "../stats/correlation";
import { summarise } from "../stats/descriptive";
import { mixedModelWide } from "../stats/mixed";
import { cochranQ, friedman, mcnemar, pairedT, pairwisePaired, rmAnova, wilcoxonSignedRank } from "../stats/paired";
import { refuse } from "../stats/support";
import type { Column, Dataset, Level, Row, StatResult } from "../types";
import { inSentence, listText } from "../write/format";
import { withAlternatives, withExactness } from "./alternatives";
import { checkNormality, type NormalityCheck, RULES } from "./choose";
import { columnOf, isCategorical, isScore, levelOfRow, levelsOf, type KeyedResult, type SpecOf } from "./context";
import { isNumeric, runCompare } from "./groups";
import { unique } from "./models";
import { directions, higherLevel, inFirstOrder, matchByCode, sameNames, type CodeMatch } from "./order";
import { isBlank, matchLevel } from "./prepare";
import { allRows, categorySummary, numericSummary, splitRows, type GroupOfRows } from "./summaries";

const withFirst = (r: StatResult, why: string[], extra: StatResult["assumptions"] = []): StatResult => ({ ...r, choices: [...why, ...r.choices], assumptions: [...extra, ...r.assumptions] });

/** Numbers for a test: the value, or the position of an ordered category. Blank stays null. */
export function coded(data: Dataset, column: Column, rows: readonly Row[]): (number | null)[] {
  if (isNumeric(column)) return rows.map((r) => { const v = r[column.id]; return isBlank(v) || !Number.isFinite(Number(v)) ? null : Number(v); });
  const levels = levelsOf(data, column);
  return rows.map((r) => { const l = levelOfRow(levels, r, column.id); return l ? levels.indexOf(l) + 1 : null; });
}
const complete = (rows: (number | null)[][]): number[][] => rows.filter((r): r is number[] => r.every((v) => v !== null));
const transpose = <T,>(columns: T[][]): T[][] => (columns[0] ?? []).map((_, i) => columns.map((c) => c[i]));

// ── Paired ─────────────────────────────────────────────────────────────────
export const CHANGE = "change_score";
type PairedKind = "number" | "ranks" | "yes_no" | "categories";

const sameCategories = (data: Dataset, ids: readonly string[]): boolean => {
  const [first, ...others] = ids.map((id) => levelsOf(data, columnOf(data, id)));
  return others.every((l) => sameNames(first, l));
};
/** How two-category columns with other names for the same codes were matched; null when the names agree, or do not match by code either. */
export const codeMatch = (data: Dataset, ids: readonly string[]): CodeMatch | null =>
  (ids.some((id) => isNumeric(columnOf(data, id))) || sameCategories(data, ids) ? null : matchByCode(data, ids));

export function pairedKind(data: Dataset, ids: readonly string[]): PairedKind {
  const columns = ids.map((id) => columnOf(data, id));
  const odd = columns.find((c) => c.kind === "date" || c.kind === "id" || c.kind === "text");
  if (odd) throw new Error(`"${odd.label}" is not a measurement or a category, so it cannot be compared over time.`);
  if (columns.every(isNumeric)) return "number";
  if (columns.some(isNumeric)) throw new Error("Some of the repeated columns are numbers and others are categories, so they cannot be compared with each other.");
  if (codeMatch(data, ids) === null && !sameCategories(data, ids)) throw new Error("The repeated columns do not use the same categories. Recode them alike first.");
  if (levelsOf(data, columns[0]).length === 2) return "yes_no";
  return columns.every((c) => c.kind === "ordinal") ? "ranks" : "categories";
}

/** Rows with every measurement recorded, which is what all tests but the mixed model use. */
export function completeRowsOf(data: Dataset, ids: readonly string[], rows: readonly Row[]): Row[] {
  const values = ids.map((id) => coded(data, columnOf(data, id), rows));
  return rows.filter((_, i) => values.every((v) => v[i] !== null));
}

export function runPaired(spec: SpecOf<"paired">, raw: Dataset): KeyedResult[] {
  const ids = unique(spec.measures);
  if (ids.length < 2) throw new Error("A before-after comparison needs at least two measurements of the same patients.");
  const kind = pairedKind(raw, ids);
  const match = codeMatch(raw, ids);
  const data = match ? inFirstOrder(raw, ids) : raw;
  const matched = (r: StatResult): StatResult => (match ? { ...r, choices: [...r.choices, match.note], warnings: match.sure ? r.warnings : [...r.warnings, `${match.note} Check that each code means the same in ${ids.length === 2 ? "both" : "all of them"}.`] } : r);
  const columns = ids.map((id) => columnOf(data, id));
  const labels = columns.map((c) => c.label);
  const group = spec.group ? columnOf(data, spec.group) : null;
  if (group && !isCategorical(group)) throw new Error(`"${group.label}" is not a set of categories, so it cannot form the groups.`);
  const groups = group ? splitRows(data, group).groups : [allRows(data.rows)];
  if (group && groups.length < 2) throw new Error(`Only one category of "${group.label}" has patients, so there are no groups to compare.`);
  const named = spec.test && spec.test !== "auto" ? spec.test : undefined;
  const rows = groups.flatMap((g) => g.rows);
  const whole = completeRowsOf(data, ids, rows);
  const score = kind === "ranks" || columns.some(isScore);
  const lost = rows.length - whole.length;

  // Shape: the change for two occasions, the residuals for more.
  let shape: NormalityCheck | null = null;
  if (kind === "number" && whole.length > 0)
    shape = checkNormality(groups.map((g) => {
      const table = complete(transpose(ids.map((id) => coded(data, columnOf(data, id), g.rows))));
      const means = ids.map((_, j) => table.reduce((s, r) => s + r[j], 0) / Math.max(1, table.length));
      const values = ids.length === 2 ? table.map((r) => r[1] - r[0]) : table.flatMap((r) => { const own = r.reduce((s, v, j) => s + v - means[j], 0) / r.length; return r.map((v, j) => v - means[j] - own); });
      return { label: g.level ? g.label : ids.length === 2 ? "Change" : "Residuals", values };
    }), ids.length === 2 ? "Roughly normal changes" : "Roughly normal residuals");
  const normal = !score && (shape?.normal ?? false);
  const useMixed = kind === "number" && (named === "lmm" || (named === undefined && normal && ids.length > 2 && lost > RULES.MIXED_MISSING * rows.length && rows.length >= RULES.MIXED_PATIENTS));
  const used: GroupOfRows[] = useMixed ? groups : groups.map((g) => ({ ...g, rows: completeRowsOf(data, ids, g.rows) }));

  const out: KeyedResult[] = columns.map((c) => ({
    key: `${c.id}_summary`,
    result: kind === "number"
      ? numericSummary(c, used, spec.test === "wilcoxon_signed_rank" || spec.test === "friedman" || (!named && !normal) ? "median_iqr" : "mean_sd")
      : categorySummary(data, c, used),
  }));

  const testOne = (g: GroupOfRows): StatResult => {
    const values = ids.map((id) => coded(data, columnOf(data, id), g.rows));
    const [first, second] = values;
    if (kind === "yes_no" || kind === "categories") {
      if (ids.length > 2) {
        if (kind === "categories") return refuse("cochran_q", "Cochran's Q test", g.rows.length, "Unordered categories with more than two values cannot be compared over three or more occasions here. Combine them into yes and no.");
        return withFirst(matched(cochranQ(values.map((c) => c.map((v) => (v === null ? null : v - 1))), { labels })), [named === "cochran_q" ? "test named in the plan" : "chosen because the same yes/no measure was recorded on three or more occasions"]);
      }
      const levels = levelsOf(data, columns[0]);
      const table = levels.map((_, i) => levels.map((__, j) => first.filter((v, r) => v === i + 1 && second[r] === j + 1).length));
      if (kind === "categories") return withFirst(mcnemar(table), ["chosen because each patient was placed in one of several categories twice"]);
      const changed = table[0][1] + table[1][0];
      const exact = named === "mcnemar_exact" || (named !== "mcnemar" && changed < RULES.MCNEMAR_EXACT);
      const why = named === "mcnemar" || named === "mcnemar_exact" ? "test named in the plan" : exact ? `exact version chosen because only ${changed} patients changed` : `chosen because the same yes/no measure was recorded twice and ${changed} patients changed`;
      return withFirst(matched(mcnemar(table, { variant: exact ? "exact" : "corrected", levels: levels.map((l) => l.label) })), [why]);
    }
    const checks = shape && !score ? [shape.check] : [];
    if (ids.length === 2 && named !== "rm_anova" && named !== "friedman") {
      const ranks = named === "wilcoxon_signed_rank" || (named !== "paired_t" && !normal);
      const why = named === "paired_t" || named === "wilcoxon_signed_rank" ? "test named in the plan"
        : score ? "chosen because the measure is a score: ranks are compared, not means"
          : ranks ? "chosen because the changes were not normally distributed" : "chosen because the changes were roughly normally distributed";
      const pair: [string, string] = [labels[1], labels[0]];
      const byRanks = (): StatResult => withExactness(wilcoxonSignedRank(second, first, { labels: pair }));
      const byMeans = (): StatResult => pairedT(second, first, { labels: pair });
      const r = withAlternatives(withFirst(ranks ? byRanks() : byMeans(), [why], checks), () => (isNumeric(columns[0]) && (!ranks || first.filter((v, i) => v !== null && second[i] !== null).length >= RULES.LEAST_FOR_MEANS) ? [ranks ? byMeans() : byRanks()] : []));
      const moved = first.filter((v, i) => v !== null && second[i] !== null && v !== second[i]).length;
      return r.status === "ok" && ranks && 2 / 2 ** moved > 0.05 ? { ...r, warnings: [...r.warnings, `With only ${moved} patients who changed, this test cannot give P below 0.05, whatever the values.`] } : r;
    }
    const ranks = named === "friedman" || named === "wilcoxon_signed_rank" || (named === undefined && !normal);
    const why = named === "friedman" || named === "rm_anova" ? "test named in the plan"
      : named ? `the plan named a two-occasion test; with ${ids.length} occasions its equivalent for several occasions was used`
        : score ? "chosen because the measure is a score: ranks are compared, not means"
          : ranks ? "chosen because the values were not normally distributed" : "chosen because the values were roughly normally distributed";
    return withFirst(ranks ? friedman(values, { labels }) : rmAnova(values, { labels, correction: "greenhouse_geisser" }), ranks ? [why] : [why, ALWAYS_CORRECTED], checks);
  };
  const followUp = (g: GroupOfRows, main: StatResult): StatResult | null => {
    if (ids.length < 3 || main.status !== "ok" || !((main.p ?? 1) < 0.05) || kind === "categories") return null;
    const values = ids.map((id) => coded(data, columnOf(data, id), g.rows).map((v) => (kind === "yes_no" && v !== null ? v - 1 : v)));
    const test = kind === "yes_no" ? "mcnemar_exact" : main.method === "friedman" ? "wilcoxon_signed_rank" : "paired_t";
    const why = ["run because the overall test was significant"];
    if (kind === "yes_no") return withFirst(pairwisePaired(values, { test, labels, adjust: "holm" }), why);
    // Last occasion first, so that every difference is later minus earlier; then back to reading order.
    const r = pairwisePaired([...values].reverse(), { test, labels: [...labels].reverse(), adjust: "holm" });
    const pairs = r.details.comparisons;
    return withFirst({ ...r, estimates: [...r.estimates].reverse(), details: { ...r.details, ...(Array.isArray(pairs) ? { comparisons: [...pairs].reverse() } : {}) } }, why);
  };
  const mixed = (): StatResult => withFirst(
    mixedModelWide(data, { measures: ids, group: spec.group, timeLabels: labels }),
    [named === "lmm" ? "model named in the plan" : `chosen because ${lost} of ${rows.length} patients missed a measurement: this model keeps them`],
    shape ? [shape.check] : [],
  );

  if (!group) {
    const main = useMixed ? mixed() : testOne(used[0]);
    out.push({ key: "test", result: main });
    const post = useMixed ? null : followUp(used[0], main);
    if (post) out.push({ key: "posthoc", result: post });
    return out;
  }
  if (useMixed) return [...out, { key: "between", result: mixed() }];
  used.forEach((g, i) => {
    const main = testOne(g);
    out.push({ key: `g${i + 1}_test`, result: withFirst(main, [`within ${group.label}: ${g.label}`]) });
    const post = followUp(g, main);
    if (post) out.push({ key: `g${i + 1}_posthoc`, result: withFirst(post, [`within ${group.label}: ${g.label}`]) });
  });
  if (kind !== "number") return out;
  if (ids.length > 2 && (named === "rm_anova" || (named === undefined && normal))) {
    const members = used.flatMap((g, i) => g.rows.map(() => i + 1));
    const all = used.flatMap((g) => g.rows);
    out.push({ key: "between", result: withFirst(rmAnova(ids.map((id) => coded(data, columnOf(data, id), all)), { labels, group: members, correction: "greenhouse_geisser" }), ["tests whether the groups changed differently over time", ALWAYS_CORRECTED]) });
  }
  {
    const changed = changeData(data, ids, used.flatMap((g) => g.rows));
    out.push(...runCompare({ id: spec.id, title: spec.title, type: "compare_groups", group: group.id, variables: [CHANGE], posthoc: "none", test: named === "paired_t" ? "welch_t" : named === "wilcoxon_signed_rank" ? "mann_whitney" : "auto" }, changed));
  }
  return out;
}

const ALWAYS_CORRECTED = "corrected whatever Mauchly's test shows, because with few patients that test misses unequal spread";

/** The change from the first to the last occasion as a column of its own. */
export function changeData(data: Dataset, ids: readonly string[], rows: Row[]): Dataset {
  const [a, b] = [ids[0], ids[ids.length - 1]];
  const [first, last] = [columnOf(data, a), columnOf(data, b)];
  const column: Column = { id: CHANGE, label: `Change (${last.label} − ${first.label})`, kind: isScore(first) ? "ordinal" : "continuous", unit: first.unit, decimals: first.decimals, missing: 0, sourceIndex: -1 };
  return {
    ...data, columns: [...data.columns, column],
    // Rounded so that 0.3 − 0.1 ties with 0.2 − 0.
    rows: rows.map((r) => ({ ...r, [CHANGE]: Number((Number(r[b]) - Number(r[a])).toFixed(10)) })),
  };
}

// ── Correlation ────────────────────────────────────────────────────────────
export function correlationPairs(spec: SpecOf<"correlation">): [string, string][] {
  const xs = unique(spec.variables);
  if (spec.with?.length) return xs.flatMap((x) => unique(spec.with ?? []).filter((y) => y !== x).map((y): [string, string] => [x, y]));
  return xs.flatMap((x, i) => xs.slice(i + 1).map((y): [string, string] => [x, y]));
}
export const pairKey = (x: string, y: string): string => `${x}__${y}`;

/** The key of a correlation inside the i-th group (from 0) of `by`. */
export const groupKey = (key: string, i: number): string => `${key}__in_g${i + 1}`;

/** Two categories without a stated order, of which one is clearly the higher ("Yes", "High"). */
export const isTwoWay = (data: Dataset, c: Column): boolean => isCategorical(c) && c.kind !== "ordinal" && !isNumeric(c) && higherLevel(data, c) !== undefined;
/** True when the higher of the two categories stands first in the column's list. */
export const highFirst = (data: Dataset, c: Column): boolean => isTwoWay(data, c) && levelsOf(data, c).indexOf(higherLevel(data, c) as Level) === 0;
/** As `coded`, with the higher of two categories always the larger number. */
export const scored = (data: Dataset, c: Column, rows: readonly Row[]): (number | null)[] => coded(data, c, rows).map((v) => (v !== null && highFirst(data, c) ? 3 - v : v));

export function runCorrelation(spec: SpecOf<"correlation">, data: Dataset): KeyedResult[] {
  const pairs = correlationPairs(spec);
  if (!pairs.length) throw new Error("A correlation needs two different variables.");
  if (pairs.length > 200) throw new Error(`${pairs.length} correlations is too many to interpret. Choose the pairs that answer the question.`);
  const by = spec.by ? columnOf(data, spec.by) : null;
  if (by && !isCategorical(by)) throw new Error(`"${by.label}" is not a set of categories, so it cannot form the groups. Divide it into ranges first.`);
  const groups = by ? splitRows(data, by).groups : [];
  if (groups.length > 12) throw new Error(`"${by?.label}" has ${groups.length} categories. Combine them into a few groups first.`);
  return pairs.flatMap(([x, y]): KeyedResult[] => {
    const columns = [columnOf(data, x), columnOf(data, y)];
    const bad = columns.find((c) => !isNumeric(c) && c.kind !== "ordinal" && !isTwoWay(data, c));
    const key = pairKey(x, y);
    const label = `${columns[0].label} and ${columns[1].label}`;
    if (bad) return [{ key, result: refuse("correlation", label, 0, `"${bad.label}" is not a measurement or an ordered scale, so it cannot be correlated. Compare groups instead.`) }];
    const table = complete(transpose(columns.map((c) => scored(data, c, data.rows))));
    const [a, b] = [0, 1].map((j) => table.map((r) => r[j]));
    const measured = columns.every((c) => c.kind === "continuous");
    const twoWay = columns.filter((c) => isTwoWay(data, c));
    const shape = checkNormality(columns.map((c, j) => ({ label: c.label, values: j === 0 ? a : b })), "Roughly normal values of both variables");
    const auto = !spec.method || spec.method === "auto";
    const method = !auto && spec.method ? spec.method : measured && shape.normal ? "pearson" : "spearman";
    const why = !auto ? "method named in the plan"
      : twoWay.length ? "chosen because at least one variable has only two categories"
      : !measured ? "chosen because at least one variable is an ordered scale"
        : shape.normal ? "chosen because both variables were roughly normally distributed" : "chosen because at least one variable was not normally distributed";
    const said = [...directions(data, twoWay, (list) => listText(list.map((c) => inSentence(c.label)))), ...(twoWay.length === 2 && method === "spearman" ? ["between two variables with two categories, Spearman's rho is the phi coefficient"] : [])];
    const run = (p: number[], q: number[]): StatResult => (method === "pearson" ? pearson(p, q) : method === "kendall" ? kendall(p, q) : spearman(p, q));
    const r = run(a, b);
    const missing = data.rows.length - table.length;
    const whole: KeyedResult = { key, result: withFirst({ ...r, details: { ...r.details, missing } }, [why, ...said, ...(missing ? [`${missing} patients without both values left out`] : [])], measured ? [shape.check] : []) };
    // Inside each group the same coefficient is used, so that the groups can be read side by side.
    return [whole, ...groups.map((g, i): KeyedResult => {
      const inside = complete(transpose(columns.map((c) => scored(data, c, g.rows))));
      const part = run(inside.map((row) => row[0]), inside.map((row) => row[1]));
      return { key: groupKey(key, i), result: withFirst({ ...part, details: { ...part.details, group: g.label, missing: g.rows.length - inside.length } }, [`within ${by?.label}: ${g.label}`, "same coefficient as for all patients together"]) };
    })];
  });
}

// ── Agreement ──────────────────────────────────────────────────────────────
/** One list of categories shared by every rater, in the first rater's order. */
export function commonLevels(data: Dataset, ids: readonly string[]): Level[] {
  const all: Level[] = [];
  for (const id of ids) for (const l of levelsOf(data, columnOf(data, id))) if (!all.some((x) => sameLevel(x, l))) all.push(l);
  return all;
}
const sameLevel = (a: Level, b: Level): boolean => a.label.trim().toLowerCase() === b.label.trim().toLowerCase();
export function ratings(data: Dataset, id: string, common: readonly Level[]): (number | null)[] {
  const own = levelsOf(data, columnOf(data, id));
  return data.rows.map((r) => {
    const v = r[id];
    const l = isBlank(v) ? undefined : matchLevel(own, v);
    const at = l ? common.findIndex((c) => sameLevel(c, l)) : -1;
    return at < 0 ? null : at + 1;
  });
}

/** Why items, some read as numbers and some as categories, are not answers on one scale; null when they are. */
function notOneScale(data: Dataset, columns: readonly Column[]): string | null {
  const [numbers, categories] = [columns.filter(isNumeric), columns.filter((c) => !isNumeric(c))];
  const bare = (l: Level): boolean => /^(code\s*)?-?[\d.]+$/i.test(l.label.trim());
  for (const c of categories) {
    const levels = levelsOf(data, c);
    if (levels.some((l) => typeof l.value !== "number")) return `"${c.label}" is recorded in words (${listText(levels.slice(0, 4).map((l) => l.label))}${levels.length > 4 ? ", ..." : ""}). Give its answers numbers first.`;
    if (c.kind === "nominal" && !levels.every(bare)) return `The codes of "${c.label}" stand for names (${listText(levels.slice(0, 4).map((l) => l.label))}${levels.length > 4 ? ", ..." : ""}), not for steps on a scale.`;
  }
  const codes = categories.flatMap((c) => levelsOf(data, c).map((l) => Number(l.value)));
  const [low, high] = [Math.min(...codes), Math.max(...codes)];
  const single = categories.find((c) => higherLevel(data, c) && !levelsOf(data, c).every(bare) && high - low > 1);
  if (single) return `"${single.label}" is a yes/no answer, while the other items run from ${low} to ${high}.`;
  for (const c of numbers) {
    const own = coded(data, c, data.rows).filter((v): v is number => v !== null);
    if (!own.length) continue;
    if (own.some((v) => !Number.isInteger(v))) return `"${c.label}" is not in whole steps, as the other items are.`;
    const [from, to] = [Math.min(...own), Math.max(...own)];
    // An end of the scale that nobody chose in the other items may be missing from their lists.
    if (from < low - 1 || to > high + 1) return `"${c.label}" runs from ${from} to ${to}, while the items read as categories run from ${low} to ${high}.`;
  }
  return null;
}

export function runAgreement(spec: SpecOf<"agreement">, data: Dataset): KeyedResult[] {
  const ids = unique(spec.raters);
  if (ids.length < 2) throw new Error("Agreement needs at least two raters or methods.");
  const columns = ids.map((id) => columnOf(data, id));
  const labels = columns.map((c) => c.label);
  const odd = columns.find((c) => c.kind === "date" || c.kind === "id" || c.kind === "text");
  if (odd) throw new Error(`"${odd.label}" is not a rating or a measurement.`);
  const numeric = columns.every(isNumeric);
  const named = spec.method && spec.method !== "auto" ? spec.method : undefined;
  if (!numeric && columns.some(isNumeric)) {
    if (named !== "cronbach") throw new Error("Some raters gave numbers and others categories, so they cannot be compared.");
    const why = notOneScale(data, columns);
    if (why) throw new Error(`Cronbach's alpha needs items on one scale of numbers. ${why}`);
  }
  const values = () => columns.map((c) => (isNumeric(c) || levelsOf(data, c).some((l) => typeof l.value !== "number") ? coded(data, c, data.rows) : data.rows.map((r) => { const l = levelOfRow(levelsOf(data, c), r, c.id); return l ? Number(l.value) : null; })));
  const asked = "method named in the plan";
  const out: KeyedResult[] = [];
  if (named === "cronbach") return [{ key: "cronbach", result: withFirst(cronbachAlpha(values(), { labels }), [asked]) }];
  if (!numeric || named === "kappa" || named === "weighted_kappa") {
    if (named === "icc" && columns.every((c) => c.kind === "ordinal")) return [{ key: "icc", result: withFirst(icc(values()), [asked]) }];
    const common = commonLevels(data, ids);
    if (common.length > 20) throw new Error(`The ratings take ${common.length} different values, too many for kappa. Use the intraclass correlation instead.`);
    const rated = ids.map((id) => ratings(data, id, common));
    if (ids.length > 2) return [{ key: "kappa", result: withFirst(fleissKappa(rated), [`chosen because ${ids.length} raters placed each patient in a category`]) }];
    const ordered = common.length > 2 && columns.every((c) => c.kind === "ordinal");
    const weighted = named === "weighted_kappa" || (named === undefined && ordered);
    const index = common.map((_, i) => i + 1);
    const t = crossTab(rated[0], rated[1], index, index);
    const r = cohenKappa(t.table, { weights: weighted ? "quadratic" : "none", levels: common.map((l) => l.label) });
    const why = named === "kappa" || named === "weighted_kappa" ? asked : named ? `${named === "icc" ? "the intraclass correlation" : "Bland-Altman analysis"} needs measurements; kappa was used because the ratings are categories`
      : weighted ? "chosen because the ratings are ordered categories: a near miss counts as partial agreement" : "chosen because two raters placed each patient in a category";
    return [{ key: "kappa", result: withFirst({ ...r, details: { ...r.details, missing: t.missing }, warnings: [...r.warnings, ...(t.missing ? [`${t.missing} patients without both ratings were left out.`] : [])] }, [why]) }];
  }
  if (named !== "bland_altman") out.push({ key: "icc", result: withFirst(icc(values()), [named ? asked : "chosen because the ratings are measurements"]) });
  if (named === "bland_altman" || (named === undefined && ids.length === 2)) {
    const v = values();
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++)
      out.push({
        key: ids.length === 2 ? "bland_altman" : `bland_altman_${ids[i]}__${ids[j]}`,
        result: withFirst(blandAltman(v[i], v[j], { labels: [labels[i], labels[j]] }), [named ? asked : "added to show how far apart two readings of one patient can be"], (() => {
          const d = complete(transpose([v[i], v[j]])).map(([a, b]) => a - b);
          return d.length > 2 ? [checkNormality([{ label: "Differences", values: d }], "Roughly normal differences").check] : [];
        })()),
      });
  }
  return out;
}
export { listText, summarise };
