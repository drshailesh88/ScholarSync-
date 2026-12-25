/** Compares the sample with a published value that the resident supplies. */
import { summarise } from "../stats/descriptive";
import { meanAgainstNorm, medianAgainstNorm, proportionAgainstNorm, type ProportionTest } from "../stats/oneSample";
import { refuse } from "../stats/support";
import type { Column, Dataset, Norm, StatResult } from "../types";
import { withAlternatives, withExactness } from "./alternatives";
import { checkNormality, RULES } from "./choose";
import { certainYes, isCategorical, isScore, levelOfRow, levelsOf, numbersOf } from "./context";
import { matchLevel } from "./prepare";
import { listText } from "../write/format";
import type { Summary } from "../stats/descriptive";

/** In `details.published` of a test against a norm. */
export type Published =
  | { kind: "number"; value: number; source: string | null; style: "mean_sd" | "median_iqr"; summary: Summary }
  | { kind: "category"; value: number; source: string | null; level: string; count: number; n: number };
export const publishedOf = (r: StatResult | undefined): Published | undefined => r?.details.published as Published | undefined;

export function againstNorm(data: Dataset, column: Column, norm: Norm): StatResult {
  const source = norm.source?.trim() || null;
  const done = (r: StatResult, published: Published, why: string, checks: StatResult["assumptions"] = []): StatResult => (r.status !== "ok" ? r : {
    ...r, details: { ...r.details, published }, choices: [why, ...r.choices], assumptions: [...checks, ...r.assumptions],
    warnings: [...r.warnings, ...(source ? [] : [`Say where the published value for ${column.label} comes from. A comparison without its source cannot be checked.`])],
  });
  if (isCategorical(column) && !isScore(column)) {
    const label = `Comparison of ${column.label} with a published proportion`;
    const levels = levelsOf(data, column);
    const level = norm.level === undefined ? certainYes(levels) : matchLevel(levels, norm.level);
    if (!level) return refuse("exact_binomial", label, 0, norm.level === undefined ? `The plan does not say which category of "${column.label}" the published proportion is for (${listText(levels.map((l) => l.label), "or")}).` : `"${column.label}" has no category "${norm.level}".`);
    const seen = data.rows.map((r) => levelOfRow(levels, r, column.id)).filter((l) => l !== undefined);
    const count = seen.filter((l) => l === level).length;
    const named = norm.test === "exact_binomial" || norm.test === "z_proportion" ? norm.test : undefined;
    const test: ProportionTest = named ?? "exact_binomial";
    const why = named ? "test named in the plan" : `chosen because the exact test holds for any number of patients${norm.test && norm.test !== "auto" ? "; the test named in the plan is for measurements" : ""}`;
    return done(proportionAgainstNorm(count, seen.length, norm.value, test), { kind: "category", value: norm.value, source, level: level.label, count, n: seen.length }, why);
  }
  const label = `Comparison of ${column.label} with a published value`;
  if (column.kind !== "continuous" && !isScore(column)) return refuse("one_sample_t", label, 0, `"${column.label}" is not a measurement or a category, so it cannot be compared with a published value.`);
  const values = numbersOf(data.rows, column.id);
  const summary = summarise(values);
  if (!summary) return refuse("one_sample_t", label, 0, `"${column.label}" has no recorded values.`);
  const shape = checkNormality([{ label: "All patients", values }], "Roughly normal values");
  const large = values.length > RULES.LARGE_GROUP;
  const named = norm.test === "one_sample_t" || norm.test === "signed_rank" ? norm.test : undefined;
  // Published values are nearly always means, and in a large sample the t test copes with skewed values.
  const ranks = named ? named === "signed_rank" : !large && (!shape.normal || isScore(column));
  const why = named ? "test named in the plan"
    : ranks ? `chosen because ${isScore(column) ? "the variable is a score" : "the values were not normally distributed"} and there were ${RULES.LARGE_GROUP} patients or fewer`
      : shape.normal ? "chosen because the values were roughly normally distributed"
        : `chosen because a published mean must be compared with a mean, and with more than ${RULES.LARGE_GROUP} patients the t test copes with values that are not normal`;
  const byRanks = (): StatResult => withExactness(medianAgainstNorm(values, norm.value));
  const byMeans = (): StatResult => meanAgainstNorm(values, norm.value);
  const r = ranks ? byRanks() : byMeans();
  // In a large skewed sample the two tests ask different questions, so the other is no check on this one.
  const comparable = values.length >= RULES.LEAST_FOR_MEANS && (ranks || shape.normal);
  const full = withAlternatives(done(r, { kind: "number", value: norm.value, source, style: ranks ? "median_iqr" : "mean_sd", summary }, why, [shape.check]), () => (comparable ? [ranks ? byMeans() : byRanks()] : []));
  if (full.status !== "ok" || !ranks) return full;
  return { ...full, warnings: [...full.warnings, `The signed-rank test takes the published value for ${column.label} as a median. If it is a mean and the values are skewed, the two differ even when the patients are alike.`] };
}
