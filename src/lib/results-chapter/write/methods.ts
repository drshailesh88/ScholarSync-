/**
 * The "Statistical analysis" paragraph: every test that was used, the rule that
 * chose it, and the settings another person would need to get the same numbers.
 * Only methods that gave a result are named.
 */
import type { AnalysisOutput, StatResult } from "../types";
import { alternativesOf } from "../run/alternatives";
import { RULES } from "../run/choose";
import { cutsOf, TOO_CERTAIN, type Backward, type Selection } from "../run/context";
import { backwardRule } from "./backward";
import { summaryDetails } from "../run/summaries";
import { trendOf } from "../run/trend";
import { rocModel } from "../run/rocModels";
import { packagesUsed } from "../r/generate";
import { listText } from "./format";

const auto = (r: StatResult): boolean => r.choices.some((c) => /chosen because/.test(c));

/** `cutOffs` is a sentence about cut-offs that these patients gave (see rocCuts.ts). */
export function methodsText(outputs: readonly AnalysisOutput[], cutOffs = ""): string {
  const used = outputs.flatMap((o) => o.results.filter((r) => r.result.status === "ok").map((r) => ({ spec: o.spec, key: r.key, r: r.result })));
  if (!used.length) return "";
  const of = (type: AnalysisOutput["spec"]["type"]) => used.filter((u) => u.spec.type === type);
  const names = (list: typeof used): Set<string> => new Set(list.map((u) => u.r.method));
  const out: string[] = [];

  // Describing.
  const summaries = used.flatMap((u) => summaryDetails(u.r) ?? []);
  const styles = new Set(summaries.map((d) => (d.kind === "numeric" ? (d.both ? "both" : d.style) : "count")));
  const described = [
    styles.has("mean_sd") ? "mean ± standard deviation (SD)" : "",
    styles.has("mean_se") ? "mean ± standard error (SE)" : "",
    styles.has("median_iqr") ? "median with interquartile range (IQR)" : "",
  ].filter(Boolean);
  const pair = "mean ± standard deviation (SD) and as median with interquartile range (IQR)";
  const measured = styles.has("both") ? `Continuous variables were summarised ${described.length ? "" : "both "}as ${pair}` : described.length ? `Continuous variables were summarised as ${described.length > 1 && styles.has("mean_sd") && styles.has("median_iqr") ? "mean ± standard deviation (SD) when roughly normally distributed and as median with interquartile range (IQR) otherwise" : listText(described, "or")}` : "";
  const counted = styles.has("count") ? "categorical variables as number and percentage" : "";
  if (measured || counted) out.push(`${measured ? `${measured}${counted ? ", and " : ""}${counted}` : "Categorical variables were summarised as number and percentage"}.`);

  // The rule, only when it was needed.
  const looked = (word: string): boolean => used.some((u) => u.r.assumptions.some((a) => a.detail.includes(word)));
  const chosen = used.some((u) => auto(u.r));
  if (looked("Shapiro-Wilk") && (chosen || styles.has("median_iqr")))
    out.push(`Normality was checked${of("compare_groups").length ? " in each group" : ""} with the Shapiro-Wilk test${looked("excess kurtosis") ? "; in groups of more than 50, a skewness within ±1 with an excess kurtosis within ±3 was also accepted" : ""}.`);

  // Comparing groups.
  const between = [...of("compare_groups"), ...used.filter((u) => u.spec.type === "paired" && u.key.startsWith("change_score"))];
  const groups = names(between);
  // A test that the plan named for every variable has no "when": it was simply the one used.
  const rule = (method: RegExp, text: string): string => (between.some((u) => method.test(u.r.method)) ? (between.some((u) => method.test(u.r.method) && auto(u.r)) ? text : text.replace(/ when .*/, "")) : "");
  const two = [
    rule(/^students?_t$/, "Student's t test"),
    rule(/^welch_t$/, "Welch's t test when equal variances could not be assumed"),
    rule(/^mann_whitney$/, "the Mann-Whitney U test when the values were not normally distributed or were scores"),
  ].filter(Boolean);
  const many = [
    rule(/^anova$/, "one-way analysis of variance (ANOVA)"),
    rule(/^welch_anova$/, "Welch's ANOVA when equal variances could not be assumed"),
    rule(/^kruskal/, "the Kruskal-Wallis test when the values were not normally distributed or were scores"),
  ].filter(Boolean);
  if (two.length) out.push(`Two groups were compared with ${listText(two, "or")}.`);
  if (many.length) out.push(`Three or more groups were compared with ${listText(many, "or")}.`);
  if (looked("Levene") && between.some((u) => auto(u.r) && /^(student_t|students_t|welch_t|anova|welch_anova)$/.test(u.r.method)))
    out.push(`Equal variances were not assumed when Levene's test gave P below ${RULES.LEVENE_P}, when the largest SD was more than ${RULES.SD_RATIO} times the smallest, or when the largest group was more than ${RULES.SIZE_RATIO} times the smallest and the smallest had fewer than ${RULES.SMALL_GROUP} patients.`);
  const ranks = [...between, ...of("paired").filter((u) => !between.includes(u))].filter((u) => /^(mann_whitney|wilcoxon_signed_rank)$/.test(u.r.method));
  if (ranks.length) {
    const [exactly, roughly] = [ranks.some((u) => u.r.details.exact === true), ranks.some((u) => u.r.details.exact === false)];
    const which = listText([...new Set(ranks.map((u) => (u.r.method === "mann_whitney" ? "the Mann-Whitney U test" : "the Wilcoxon signed-rank test")))]);
    out.push(exactly && roughly ? `P values of ${which} are exact in small groups without ties and otherwise come from the normal approximation; the table footnotes say which.` : `P values of ${which} are ${exactly ? "exact" : "from the normal approximation, corrected for ties and continuity"}.`);
  }
  if (used.some((u) => alternativesOf(u.r).length)) out.push("Where the usual alternative to a test fell on the other side of the significance level, the test chosen beforehand was kept and the other P values are given in the table footnotes.");
  const post = [
    groups.has("tukey") ? "Tukey's test" : "", groups.has("games_howell") ? "the Games-Howell test" : "", groups.has("dunn") ? dunnText(between.find((u) => u.r.method === "dunn")?.r) : "",
    groups.has("bonferroni") ? "t tests with Bonferroni correction" : "", groups.has("holm") ? "t tests with Holm correction" : "",
  ].filter(Boolean);
  const others = [...new Set(between.filter((u) => /^pairwise_/.test(u.r.method)).map((u) =>
    `${u.r.method === "pairwise_fisher" ? "Fisher's exact tests" : u.r.method === "pairwise_chi_square_yates" ? "chi-square tests with Yates' correction" : "chi-square tests"} (categorical variables) with ${u.r.details.adjust === "bonferroni" ? "Bonferroni" : "Holm"} correction`))];
  if (post.length + others.length) out.push(`When the overall test was significant, pairs of groups were compared with ${listText([...post, ...others], "or")}.`);
  const exact = groups.has("fisher");
  const chi = groups.has("chi_square") || groups.has("chi_square_yates");
  if (chi || exact) {
    const yates = groups.has("chi_square_yates") ? (groups.has("chi_square") ? ", with Yates' correction where stated" : " with Yates' correction") : chi ? " without continuity correction" : "";
    const small = between.some((u) => u.r.method === "fisher" && auto(u.r)) ? " when expected counts were too small (any below 5 in a 2 × 2 table; otherwise more than 20% below 5 or any below 1)" : "";
    out.push(`Categorical variables were compared with ${[chi ? `Pearson's chi-square test${yates}` : "", exact ? `Fisher's exact test${small}` : ""].filter(Boolean).join(", or ")}.`);
  }
  const simulated = between.find((u) => u.r.method === "fisher" && u.r.details.exact === false);
  if (simulated) out.push("For large tables the P value of Fisher's exact test was found by simulation.");
  const trends = between.filter((u) => trendOf(u.r));
  if (trends.length) {
    const has = names(trends);
    const how = [
      has.has("linear_contrast") || has.has("welch_linear_contrast") ? `a linear contrast between the means${has.has("welch_linear_contrast") ? (has.has("linear_contrast") ? " (Welch's version where equal variances could not be assumed)" : " (Welch's version)") : ""}` : "",
      has.has("jonckheere_terpstra") ? "the Jonckheere-Terpstra test (ranks)" : "",
      has.has("cochran_armitage") ? `the Cochran-Armitage test (proportions${trends.some((u) => u.r.method === "cochran_armitage" && u.r.details.exact === true) ? "; exact P value when expected counts were too small" : ""})` : "",
      has.has("linear_by_linear") ? "the linear-by-linear association test (ordered categories)" : "",
    ].filter(Boolean);
    out.push(`Where the groups had an order, the trend across them was tested beside the overall test with ${listText(how, "or")}; the kind of test followed the overall test and never its result, and both P values are given.${how.length > 1 || !has.has("jonckheere_terpstra") ? ` The groups were taken as equally spaced${has.has("jonckheere_terpstra") ? ", except in the test of ranks, which uses only their order" : ""}.` : ""}`);
  }
  if ([...groups].some((m) => m === "risk_measures")) out.push("Odds ratios for two-by-two tables are given with 95% confidence intervals.");

  // Repeated measurements.
  const paired = names(of("paired").filter((u) => !u.key.startsWith("change_score")));
  const twice = [
    paired.has("paired_t") ? "the paired t test" : "", paired.has("wilcoxon_signed_rank") ? "the Wilcoxon signed-rank test" : "",
    paired.has("mcnemar") ? "McNemar's test" : "", paired.has("mcnemar_exact") ? "the exact McNemar test" : "",
  ].filter(Boolean);
  if (twice.length) out.push(`Paired measurements were compared with ${listText(twice, "or")}.`);
  const often = [
paired.has("rm_anova") ? "repeated-measures analysis of variance" : "",
    paired.has("friedman") ? "the Friedman test" : "", paired.has("cochran_q") ? "Cochran's Q test" : "",
  ].filter(Boolean);
  if (often.length) out.push(`Measurements repeated on three or more occasions were compared with ${listText(often, "or")}.`);
  if (paired.has("rm_anova")) out.push("The Greenhouse-Geisser correction was always applied, because Mauchly's test of sphericity has little power in small samples.");
  const correction = of("paired").find((u) => /posthoc$/.test(u.key))?.r;
  if (correction) out.push(`Pairs of occasions were then compared with ${/holm/i.test(`${correction.label} ${correction.choices.join(" ")}`) ? "Holm" : "Bonferroni"} correction for the number of pairs.`);
  if (paired.has("linear_mixed_model")) out.push("A linear mixed model with a random intercept for each patient was fitted by restricted maximum likelihood, with Satterthwaite degrees of freedom, so that patients with a missing measurement were kept.");
  if (between.some((u) => u.spec.type === "paired")) out.push("The change from the first to the last measurement was compared between the groups.");

  // Published values.
  const norms = names(used.filter((u) => u.spec.type === "describe" && u.key.endsWith("__norm")));
  const against = [
    norms.has("one_sample_t") ? "the one-sample t test" : "", norms.has("one_sample_signed_rank") ? "the one-sample Wilcoxon signed-rank test, which takes the published value as a median" : "",
    norms.has("exact_binomial") ? "the exact binomial test" : "", norms.has("z_proportion") ? "the one-sample z test for a proportion" : "",
  ].filter(Boolean);
  if (against.length) out.push(`The patients were compared with published values by ${listText(against, "or")}. The published values were taken as exact.`);

  // Groups made from the sample.
  const cuts = [...new Set(outputs.flatMap((o) => (o.results.some((r) => r.result.status === "ok") ? cutsOf(o.results).map((c) => c.method) : [])))];
  if (cuts.length) out.push(`${cuts.join(" ")} Cut-offs taken from the sample itself describe these patients and may not suit others.`);

  if (cutOffs) out.push(cutOffs);

  // Relations.
  const relations = names(of("correlation"));
  if (relations.size) out.push(`Correlation was measured with ${listText([relations.has("pearson") ? "Pearson's coefficient" : "", relations.has("spearman") ? "Spearman's rank coefficient" : "", relations.has("kendall") ? "Kendall's tau-b" : ""].filter(Boolean), "or")}.${of("correlation").some((u) => /__in_g\d+$/.test(u.key)) ? " The same coefficient was also calculated inside each group." : ""}`);
  out.push(...regressionMethods(of("regression")));

  // Survival.
  const survival = names(of("survival"));
  if (survival.has("kaplan_meier")) out.push(`Survival was estimated by the Kaplan-Meier method. The confidence intervals of the median survival and of the survival percentages use the log-log method. Median follow-up was estimated by the reverse Kaplan-Meier method.${survival.has("logrank") ? " Survival curves were compared with the log-rank test." : ""}${survival.has("cox") && !names(of("regression")).has("cox") ? " Hazard ratios came from Cox regression with Efron's method for ties." : ""}`);

  if (survival.has("incidence_rate")) out.push("Event rates are events divided by person-time, with exact Poisson confidence intervals.");

  // Tests and raters.
  const roc = names(of("roc"));
  if (roc.has("roc")) {
    const cut = of("roc").some((u) => u.r.choices.some((c) => /Youden/.test(c)));
    out.push(`Receiver operating characteristic (ROC) curves were drawn and the area under the curve (AUC) is given with DeLong's confidence interval.${cut ? " The best cut-off was the value with the highest Youden index (sensitivity + specificity − 1)." : ""}${roc.has("delong_compare") ? " Areas were compared with DeLong's test." : ""}${of("roc").some((u) => rocModel(u.r)) ? " The risk predicted by a logistic regression model was also tested as a marker, on the patients the model was fitted to; this apparent performance was not cross-validated." : ""}`);
  }
  const diagnostic = names(of("diagnostic"));
  if (diagnostic.has("diagnostic_accuracy")) out.push("Sensitivity, specificity, predictive values and accuracy are given with Wilson confidence intervals.");
  if (diagnostic.has("mcnemar_diagnostic")) out.push("Two tests done on the same patients were compared with McNemar's test.");
  const agreement = names(of("agreement"));
  const rated = [
    agreement.has("kappa") ? "Cohen's kappa" : "", agreement.has("weighted_kappa") ? of("agreement").find((u) => u.r.method === "weighted_kappa")?.r.label.replace(/^W/, "w") ?? "" : "", agreement.has("fleiss_kappa") ? "Fleiss' kappa" : "",
    agreement.has("icc") ? `the intraclass correlation coefficient${/ICC\([^)]*\): (.*)$/.exec(of("agreement").find((u) => u.r.method === "icc")?.r.label ?? "")?.slice(1).map((s) => ` (${s})`).join("") ?? ""}` : "",
    agreement.has("bland_altman") ? "Bland-Altman limits of agreement (mean difference ± 1.96 SD)" : "",
  ].filter(Boolean);
  if (rated.length) out.push(`Agreement was measured with ${listText(rated)}.`);
  if (agreement.has("cronbach")) out.push("Internal consistency was measured with Cronbach's alpha.");

  // Common settings.
  out.push("Each analysis used the patients with complete data for the variables concerned; missing values were not filled in.");
  if (used.some((u) => u.r.p !== undefined)) out.push("All tests were two-sided and P < 0.05 was considered significant.");
  if (used.some((u) => u.r.estimates.some((e) => e.ci))) out.push("Confidence intervals (CI) are at the 95% level.");
  const packages = packagesUsed(outputs);
  out.push(`The analysis was done with ScholarSync, and the accompanying script repeats every calculation in R${packages.length ? ` with the ${listText(packages)} package${packages.length > 1 ? "s" : ""}` : ""}.`);
  return out.join(" ");
}

function dunnText(r: StatResult | undefined): string {
  const how = /holm/i.test(r?.choices.join(" ") ?? "") ? "Holm" : /bonferroni/i.test(r?.choices.join(" ") ?? "") ? "Bonferroni" : "";
  return `Dunn's test${how ? ` with ${how} correction` : ""}`;
}

function regressionMethods(used: { spec: AnalysisOutput["spec"]; key: string; r: StatResult }[]): string[] {
  const out: string[] = [];
  const methods = new Set(used.map((u) => u.r.method));
  const models: [string, string][] = [
    ["linear_regression", "linear regression (ordinary least squares)"],
    ["logistic_regression", "binary logistic regression (odds ratios, OR, with Wald confidence intervals)"],
    ["firth_logistic", "Firth's penalised logistic regression (odds ratios, OR, with profile likelihood confidence intervals), which copes with few events"],
    ["cox", "Cox proportional hazards regression (hazard ratios, HR) with Efron's method for ties"],
    ["poisson_regression", "Poisson regression (incidence rate ratios, IRR)"],
    ["negative_binomial", "negative binomial regression (incidence rate ratios, IRR)"],
    ["robust_poisson", "Poisson regression with robust standard errors (risk ratios, RR)"],
  ];
  const fitted = models.filter(([m]) => methods.has(m)).map(([, text]) => text);
  if (fitted.length) out.push(`Factors related to the outcome were studied with ${listText(fitted)}.`);
  const multi = used.filter((u) => u.key === "multi");
  const screened = multi.flatMap((u) => (u.r.details.selection as Selection | undefined) ?? []);
  if (screened.length) {
    const limits = listText([...new Set(screened.map((d) => String(d.below)))]);
    out.push(`Each factor was first tested alone, and those with a P value below ${limits} were entered together in the multivariable model${screened.some((d) => d.entered.some((e) => e.kept)) ? "; factors that the plan always keeps were entered whatever their P value" : ""}. Choosing factors by their P value is a weak practice: it can leave out a real confounder and makes the remaining P values look smaller than they should, so this model is best read as exploratory.`);
  }
  const selected = used.flatMap((u) => (u.r.details.backward as Backward | undefined) ?? []);
  if (selected.length) {
    const rules = [...new Set(selected.map(backwardRule))];
    out.push(`Backward selection was applied to the multivariable model: ${rules.join("; in another analysis, ")}. A variable with several categories was kept or removed as a whole, and every step used the same patients.${selected.some((b) => b.kept.length) ? " Variables that the plan always keeps were never removed." : ""} The full model is reported beside it, and the findings are told from the full model. ${TOO_CERTAIN}`);
  }
  if (multi.some((u) => !u.r.details.selection && !u.r.details.backward && !used.some((f) => f.spec === u.spec && f.key === "full")) && used.some((u) => u.key.startsWith("uni_"))) out.push("Each factor was tested alone and then all factors stated in the plan were entered together; none was dropped because of its P value.");
  const checks = [
    used.some((u) => u.r.details.hosmerLemeshow) ? "the Hosmer-Lemeshow test" : "",
    used.some((u) => u.r.assumptions.some((a) => /vif/i.test(`${a.name} ${a.detail}`))) ? "variance inflation factors" : "",
    used.some((u) => Array.isArray(u.r.details.proportionalHazards) && u.r.details.proportionalHazards.length) ? "Schoenfeld residuals (proportional hazards)" : "",
  ].filter(Boolean);
  if (checks.length) out.push(`The models were checked with ${listText(checks)}.`);
  return out;
}

/** Digits in the methods paragraph are settings of this file, never results. */
export const SETTINGS = new Set(["0.05", "95", "50", "1", "3", "5", "2", "20", "1.96", "4", "10"]);
