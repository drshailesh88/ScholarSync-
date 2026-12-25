/** One sample against a published value: a mean, a median or a proportion. */
import type { StatResult } from "../types";
import { oneSampleT } from "./compare";
import { lchoose, pbeta, pnorm } from "./distributions";
import { wilcoxonSignedRank } from "./paired";
import { proportionCi } from "./roc";
import { clean, finish, interval, refuse, type Nums } from "./support";

const FIXED = "the published value is taken as exact: the uncertainty of the study it came from is not included";

/** One-sample t test: is the mean different from `norm`? */
export function meanAgainstNorm(x: Nums, norm: number): StatResult {
  if (!Number.isFinite(norm)) return refuse("one_sample_t", "One-sample t test", clean(x).values.length, "The published value must be a number.");
  const r = oneSampleT(x, norm);
  if (r.status !== "ok") return r;
  const mean = r.estimates[0];
  const ci = mean.ci && interval(mean.ci.low - norm, mean.ci.high - norm, mean.ci.level);
  return {
    ...r,
    estimates: [{ name: "mean_difference", label: "Difference (mean − published value)", value: mean.value - norm, se: mean.se, ci }, ...r.estimates],
    details: { ...r.details, norm },
    choices: [...r.choices, "Cohen's d divides by the SD of this sample", FIXED],
  };
}

/** Wilcoxon signed-rank test of the differences from `norm`, which is taken as a median. */
export function medianAgainstNorm(x: Nums, norm: number): StatResult {
  const method = "one_sample_signed_rank";
  const label = "One-sample Wilcoxon signed-rank test";
  const { values, missing } = clean(x);
  const n = values.length;
  if (!Number.isFinite(norm)) return refuse(method, label, n, "The published value must be a number.");
  if (n === 0) return refuse(method, label, n, "There are no values.");
  if (values.every((v) => v === norm)) return refuse(method, label, n, "Every patient has exactly the published value, so there are no differences to rank.");
  const r = wilcoxonSignedRank(values, values.map(() => norm), { labels: ["this sample", "published value"] });
  if (r.status !== "ok") return { ...r, method, label };
  const { groups: _pair, zeroDifferences, missing: _none, ...details } = r.details;
  const same = Number(zeroDifferences);
  return {
    ...r, method, label,
    estimates: r.estimates.map((e) => (e.name === "hodges_lehmann" ? { ...e, label: "Hodges-Lehmann estimate (middle difference from the published value)" }
      : e.name === "rank_biserial" ? { ...e, label: "Rank-biserial correlation" } : e)),
    details: { ...details, zeroDifferences: same, missing, norm },
    choices: [
      ...r.choices.filter((c) => !/^difference/.test(c)), "difference is this sample minus the published value",
      "the published value is taken as a median, and the differences are assumed to be spread evenly on both sides", FIXED,
    ],
    warnings: r.warnings.map((w) => w.replace(/^(\d+) pairs with no change were/, (_, k: string) => (k === "1" ? "1 patient with exactly the published value was" : `${k} patients with exactly the published value were`)).replace("this few pairs", "this few patients")),
  };
}

export type ProportionTest = "exact_binomial" | "z_proportion";

/** `count` of `n` patients against a published proportion between 0 and 1. */
export function proportionAgainstNorm(count: number, n: number, norm: number, test: ProportionTest = "exact_binomial"): StatResult {
  const label = test === "exact_binomial" ? "Exact binomial test" : "One-sample z test for a proportion";
  if (n < 1) return refuse(test, label, 0, "There are no patients with a recorded value.");
  if (!Number.isInteger(count) || !Number.isInteger(n) || count < 0 || count > n) return refuse(test, label, 0, "The number of patients is not possible.");
  if (!(norm > 0 && norm < 1))
    return refuse(test, label, n, `The published proportion must be between 0 and 1, not ${norm}.${norm > 1 && norm < 100 ? ` For ${norm}%, give ${Number((norm / 100).toPrecision(12))}.` : ""}`);
  const exact = test === "exact_binomial";
  const ci = proportionCi(count, n, exact ? "clopper_pearson" : "wilson");
  if (!ci) return refuse(test, label, n, "There are no patients with a recorded value.");
  const share = count / n;
  const z = (share - norm) / Math.sqrt((norm * (1 - norm)) / n);
  const least = Math.min(n * norm, n * (1 - norm));
  return finish({
    method: test, label, n,
    ...(exact ? {} : { statistic: { name: "z", value: z } }),
    p: exact ? binomialP(count, n, norm) : Math.min(1, 2 * pnorm(-Math.abs(z))),
    estimates: [
      { name: "proportion_difference", label: "Difference (proportion − published value)", value: share - norm, ci: interval(ci.low - norm, ci.high - norm, 0.95) },
      { name: "proportion", label: "Proportion", value: share, ci: interval(ci.low, ci.high, 0.95) },
    ],
    details: { count, norm, expected: n * norm },
    choices: exact
      ? ["two-sided P adds every count that is no more likely than the one seen (as R's binom.test); doubling the smaller tail gives another value", "exact Clopper-Pearson confidence interval", FIXED]
      : ["normal approximation without continuity correction; R's prop.test corrects unless told otherwise", "Wilson confidence interval", FIXED],
    assumptions: exact ? [] : [{ name: "Enough patients for the normal approximation", passed: least >= 5, detail: `The published value would give ${least.toFixed(1)} patients in the smaller category; at least 5 are needed.` }],
    warnings: !exact && least < 5 ? ["Too few patients are expected in one category for the z test. Use the exact binomial test."] : [],
  });
}

function binomialP(x: number, n: number, p: number): number {
  const density = (k: number): number => Math.exp(lchoose(n, k) + k * Math.log(p) + (n - k) * Math.log1p(-p));
  const atMost = (k: number): number => (k < 0 ? 0 : k >= n ? 1 : pbeta(p, k + 1, n - k, false));
  const atLeast = (k: number): number => (k <= 0 ? 1 : k > n ? 0 : pbeta(p, k, n - k + 1));
  // Counts as likely as the one seen must be included in spite of rounding.
  const limit = density(x) * (1 + 1e-7);
  const middle = n * p;
  if (Math.abs(x - middle) < 1e-12 * n) return 1;
  let others = 0;
  if (x < middle) {
    for (let k = Math.ceil(middle); k <= n; k++) if (density(k) <= limit) others++;
    return Math.min(1, atMost(x) + atLeast(n - others + 1));
  }
  for (let k = 0; k <= Math.floor(middle); k++) if (density(k) <= limit) others++;
  return Math.min(1, atMost(others - 1) + atLeast(x));
}
