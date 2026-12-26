/** Datasets and plans that between them use every kind of analysis and every test. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AnalysisPlan, AnalysisSpec, Column, ColumnKind, Dataset, Derivation, Level } from "@/lib/results-chapter/types";

type Given = [kind: ColumnKind, label: string, extra?: Partial<Pick<Column, "unit" | "levels" | "decimals">>];
const yes: Level[] = [{ value: 0, label: "No" }, { value: 1, label: "Yes" }];
const words = (...labels: string[]): Level[] => labels.map((l) => ({ value: l, label: l }));
const codes = (from: number, ...labels: string[]): Level[] => labels.map((label, i) => ({ value: from + i, label }));

/** Reads one of our own simple CSV files: no quoted commas or line breaks. */
export function load(file: string, name: string, columns: Record<string, Given>): Dataset {
  const lines = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "data", `${file}.csv`), "utf8").trim().split("\n");
  const cells = (line: string) => line.split(",").map((c) => c.replace(/^"|"$/g, ""));
  const head = cells(lines[0]);
  const rows = lines.slice(1).map((line) => {
    const row = cells(line);
    return Object.fromEntries(Object.entries(columns).map(([id]) => {
      const v = row[head.indexOf(id)];
      return [id, v === undefined || v === "" || v === "NA" ? null : Number.isNaN(Number(v)) ? v : Number(v)];
    }));
  });
  return {
    name, rows,
    columns: Object.entries(columns).map(([id, [kind, label, extra]]) => ({ id, label, kind, ...extra, missing: rows.filter((r) => r[id] === null).length, sourceIndex: head.indexOf(id) })),
  };
}
const plan = (question: string, design: AnalysisPlan["design"], analyses: AnalysisSpec[], derivations: Derivation[] = []): AnalysisPlan => ({ question, design, derivations, analyses, questions: [] });

export interface Case { name: string; dataset: Dataset; plan: AnalysisPlan }

export function cases(): Case[] {
  const birthwt = load("birthwt", "Low birth weight", {
    low: ["binary", "Low birth weight", { levels: yes }], age: ["continuous", "Age", { unit: "years" }], lwt: ["continuous", "Weight at last period", { unit: "lb" }],
    race: ["nominal", "Ethnic group", { levels: codes(1, "White", "Black", "Other") }], smoke: ["binary", "Smoking in pregnancy", { levels: yes }], ptl: ["ordinal", "Previous preterm labours"],
    ht: ["binary", "Hypertension", { levels: yes }], ui: ["binary", "Uterine irritability", { levels: yes }], ftv: ["ordinal", "First-trimester visits"], bwt: ["continuous", "Birth weight", { unit: "g" }],
  });
  const lung = load("lung", "Advanced lung cancer", {
    time: ["continuous", "Survival time", { unit: "days" }], status: ["binary", "Death", { levels: yes }], age: ["continuous", "Age", { unit: "years" }], sex: ["binary", "Sex", { levels: codes(1, "Male", "Female") }],
    ph_ecog: ["ordinal", "ECOG performance status", { levels: codes(0, "0", "1", "2", "3") }], ph_karno: ["ordinal", "Karnofsky score"], wt_loss: ["continuous", "Weight loss", { unit: "lb" }],
  });
  const veteran = load("veteran", "Lung cancer trial", {
    trt: ["binary", "Treatment", { levels: codes(1, "Standard", "Test") }], celltype: ["nominal", "Cell type", { levels: words("squamous", "smallcell", "adeno", "large") }],
    time: ["continuous", "Survival time", { unit: "days" }], status: ["binary", "Death", { levels: yes }], karno: ["continuous", "Karnofsky score"], age: ["continuous", "Age", { unit: "years" }], prior: ["binary", "Prior therapy", { levels: yes }],
  });
  const asah = load("asah", "Subarachnoid haemorrhage", {
    outcome: ["binary", "Outcome", { levels: words("Good", "Poor") }], gender: ["binary", "Sex", { levels: words("Male", "Female") }], age: ["continuous", "Age", { unit: "years" }],
    wfns: ["ordinal", "WFNS grade", { levels: codes(1, "1", "2", "3", "4", "5") }], s100b: ["continuous", "S100B", { unit: "µg/L", decimals: 2 }], ndka: ["continuous", "NDKA", { unit: "µg/L" }],
  });
  const jaw = { sex: ["binary", "Sex", { levels: words("Male", "Female") }], mm8: ["continuous", "Age 8", { unit: "mm" }], mm10: ["continuous", "Age 10", { unit: "mm" }], mm12: ["continuous", "Age 12", { unit: "mm" }], mm14: ["continuous", "Age 14", { unit: "mm" }] } satisfies Record<string, Given>;
  const visits = ["mm8", "mm10", "mm12", "mm14"];
  const trial = load("trial", "Pain trial", {
    arm: ["binary", "Arm", { levels: words("Placebo", "Drug") }], base: ["ordinal", "Pain at baseline"], day1: ["ordinal", "Pain on day 1"], day7: ["ordinal", "Pain on day 7"],
    n0: ["binary", "Nausea at baseline", { levels: words("No", "Yes") }], n1: ["binary", "Nausea on day 1", { levels: words("No", "Yes") }], n7: ["binary", "Nausea on day 7", { levels: words("No", "Yes") }],
    stay: ["continuous", "Hospital stay", { unit: "days" }], admitted: ["date", "Date of admission"], crp: ["continuous", "CRP", { unit: "mg/L" }], grade: ["ordinal", "Grade", { levels: words("I", "II", "III") }],
  });
  const cars = load("mtcars", "Small sample", {
    mpg: ["continuous", "Miles per gallon"], cyl: ["nominal", "Cylinders", { levels: codes(4, "4", "5", "6", "7", "8") }], disp: ["continuous", "Displacement"], hp: ["continuous", "Horsepower"], wt: ["continuous", "Weight"],
    am: ["binary", "Manual gearbox", { levels: yes }], gear: ["nominal", "Gears", { levels: codes(3, "3", "4", "5") }],
  });
  const infert = load("infert", "Infertility", {
    education: ["ordinal", "Education", { levels: words("0-5yrs", "6-11yrs", "12+ yrs") }], age: ["continuous", "Age", { unit: "years" }], parity: ["ordinal", "Parity"], induced: ["ordinal", "Induced abortions", { levels: codes(0, "None", "One", "Two or more") }],
    case: ["binary", "Infertility", { levels: yes }], spontaneous: ["ordinal", "Spontaneous abortions", { levels: codes(0, "None", "One", "Two or more") }],
  });
  const weight = load("anorexia", "Anorexia trial", { treat: ["nominal", "Treatment", { levels: words("Cont", "CBT", "FT") }], prewt: ["continuous", "Weight before", { unit: "lb" }], postwt: ["continuous", "Weight after", { unit: "lb" }] });
  const likert = ["a1", "a2", "a3", "a4", "a5"];
  const graded = words("None", "Mild", "Severe");

  return [
    {
      name: "birthwt", dataset: birthwt,
      plan: plan("What predicts low birth weight?", "cross_sectional", [
        { id: "a1", title: "Characteristics", type: "describe", variables: ["age", "lwt", "race", "smoke", "ptl", "weight_kg", "older"] },
        { id: "a2", title: "By birth weight", type: "compare_groups", group: "low", variables: ["age", "lwt", "race", "smoke", "ht", "ui", "ftv", "bwt", "band"] },
        { id: "a3", title: "By ethnic group", type: "compare_groups", group: "race", variables: ["age", "lwt", "bwt", "smoke", "ui", "ht"] },
        { id: "a4", title: "Predictors of low birth weight", type: "regression", family: "logistic", outcome: "low", predictors: ["age", "lwt", "race", "smoke", "ht"], univariable: true, multivariable: true, reference: { race: 3 } },
        { id: "a5", title: "Predictors of birth weight", type: "regression", family: "linear", outcome: "bwt", predictors: ["age", "weight_kg", "race", "smoke"], univariable: true, multivariable: true },
        { id: "a6", title: "Predictors of visits", type: "regression", family: "poisson", outcome: "ftv", predictors: ["age", "race", "ht"], univariable: true, multivariable: true },
        { id: "a7", title: "Smokers only", type: "compare_groups", group: "low", variables: ["age", "race"], filter: [{ columnId: "smoke", op: "==", value: 1 }, { columnId: "age", op: ">=", value: 18 }] },
        { id: "a8", title: "Relative risk", type: "regression", family: "poisson", outcome: "low", predictors: ["smoke", "ht"], univariable: true, multivariable: true },
        { id: "a9", title: "Correlation", type: "correlation", variables: ["age", "weight_kg"], with: ["bwt", "ftv"] },
      ], [
        { id: "weight_kg", label: "Weight", kind: "continuous", unit: "kg", expression: "lwt * 0.45359237" },
        { id: "older", label: "Age 30 or over", kind: "binary", expression: "age >= 30" },
        { id: "band", label: "Age band", kind: "ordinal", expression: "if(age < 20, 'Under 20', if(age < 30, '20 to 29', '30 or over'))", levels: codes(1, "Under 20", "20 to 29", "30 or over") },
        { id: "log_lwt", label: "Log weight", kind: "continuous", expression: "log(lwt) + sqrt(age) - min(age, 20) / max(age, 20)" },
      ]),
    },
    {
      name: "tests named in the plan", dataset: birthwt,
      plan: plan("Every named test", "cohort", [
        { id: "b1", title: "Student", type: "compare_groups", group: "low", variables: ["age", "lwt"], test: "student_t" },
        { id: "b2", title: "Welch", type: "compare_groups", group: "low", variables: ["age", "lwt"], test: "welch_t", summary: "mean_se" },
        { id: "b3", title: "Mann-Whitney", type: "compare_groups", group: "low", variables: ["age", "lwt", "ptl"], test: "mann_whitney" },
        { id: "b4", title: "ANOVA", type: "compare_groups", group: "race", variables: ["age", "bwt"], test: "anova", posthoc: "tukey" },
        { id: "b5", title: "ANOVA, Bonferroni", type: "compare_groups", group: "race", variables: ["age", "bwt"], test: "anova", posthoc: "bonferroni" },
        { id: "b6", title: "ANOVA, Holm", type: "compare_groups", group: "race", variables: ["bwt"], test: "anova", posthoc: "holm" },
        { id: "b7", title: "Welch ANOVA", type: "compare_groups", group: "race", variables: ["lwt", "bwt"], test: "welch_anova", posthoc: "games_howell" },
        { id: "b8", title: "Kruskal-Wallis", type: "compare_groups", group: "race", variables: ["lwt", "bwt", "ftv"], test: "kruskal", posthoc: "dunn" },
        { id: "b9", title: "Chi-square", type: "compare_groups", group: "low", variables: ["race", "smoke", "ht"], test: "chi_square" },
        { id: "b10", title: "Yates", type: "compare_groups", group: "low", variables: ["smoke", "ht"], test: "chi_square_yates" },
        { id: "b11", title: "Fisher", type: "compare_groups", group: "low", variables: ["smoke", "ht", "race"], test: "fisher" },
      ]),
    },
    {
      name: "lung", dataset: lung,
      plan: plan("What predicts death?", "survival", [
        { id: "a1", title: "By sex", type: "compare_groups", group: "sex", variables: ["age", "ph_ecog", "ph_karno", "wt_loss"] },
        { id: "a2", title: "Survival by sex", type: "survival", time: "time", event: "status", group: "sex", timeUnit: "days", at: [180, 365, 730] },
        { id: "a3", title: "Survival overall", type: "survival", time: "time", event: "status", at: [365] },
        { id: "a4", title: "Survival by ECOG", type: "survival", time: "time", event: "status", group: "ph_ecog", filter: [{ columnId: "ph_ecog", op: "<=", value: 2 }] },
        { id: "a5", title: "Cox", type: "regression", family: "cox", outcome: "status", time: "time", predictors: ["age", "sex", "ph_ecog", "wt_loss"], univariable: true, multivariable: true, filter: [{ columnId: "ph_ecog", op: "in", value: [0, 1, 2] }] },
      ]),
    },
    {
      name: "veteran", dataset: veteran,
      plan: plan("Does treatment help?", "rct", [
        { id: "a1", title: "By treatment", type: "compare_groups", group: "trt", variables: ["age", "karno", "celltype", "prior", "time"] },
        { id: "a2", title: "Survival by cell type", type: "survival", time: "time", event: "status", group: "celltype", at: [90, 180] },
        { id: "a3", title: "Cox", type: "regression", family: "cox", outcome: "status", time: "time", predictors: ["trt", "celltype", "karno", "age", "prior"], univariable: true, multivariable: true, reference: { celltype: "large" } },
      ]),
    },
    {
      name: "asah", dataset: asah,
      plan: plan("Do markers predict a poor outcome?", "diagnostic", [
        { id: "a1", title: "By outcome", type: "compare_groups", group: "outcome", variables: ["age", "gender", "wfns", "s100b", "ndka"] },
        { id: "a2", title: "ROC", type: "roc", outcome: "outcome", markers: ["s100b", "ndka", "wfns"], compare: true, cutoff: "youden" },
        { id: "a3", title: "Fixed cut-off", type: "roc", outcome: "outcome", markers: ["s100b"], cutoff: 0.3 },
        { id: "a4", title: "Accuracy", type: "diagnostic", reference: "outcome", tests: ["high_s100b", "high_wfns"] },
        { id: "a5", title: "Accuracy, exact", type: "diagnostic", reference: "outcome", tests: ["high_s100b"], ci: "clopper_pearson" },
        { id: "a6", title: "Correlation", type: "correlation", variables: ["age", "s100b", "ndka", "wfns"] },
        { id: "a7", title: "Kendall", type: "correlation", variables: ["s100b", "ndka"], method: "kendall" },
        { id: "a8", title: "Pearson", type: "correlation", variables: ["s100b", "ndka"], method: "pearson" },
      ], [
        { id: "high_s100b", label: "S100B above 0.2", kind: "binary", expression: "s100b > 0.2" },
        { id: "high_wfns", label: "WFNS 4 or 5", kind: "binary", expression: "wfns >= 4" },
      ]),
    },
    {
      name: "orthodont", dataset: load("orthodont", "Jaw growth", jaw),
      plan: plan("Does the jaw grow differently in boys and girls?", "cohort", [
        { id: "a1", title: "Growth", type: "paired", measures: visits },
        { id: "a2", title: "Growth by sex", type: "paired", measures: visits, group: "sex", test: "rm_anova" },
        { id: "a3", title: "Friedman", type: "paired", measures: visits, test: "friedman" },
        { id: "a4", title: "Mixed model", type: "paired", measures: visits, group: "sex", test: "lmm" },
        { id: "a5", title: "Two visits", type: "paired", measures: ["mm8", "mm14"], group: "sex" },
        { id: "a6", title: "Two visits, ranks", type: "paired", measures: ["mm8", "mm10"], test: "wilcoxon_signed_rank" },
        { id: "a7", title: "Consistency", type: "agreement", raters: visits, method: "icc" },
      ]),
    },
    {
      name: "orthodont with gaps", dataset: load("orthodont_gaps", "Jaw growth", jaw),
      plan: plan("Does the jaw grow differently in boys and girls?", "cohort", [
        { id: "a1", title: "Growth by sex", type: "paired", measures: visits, group: "sex" },
        { id: "a2", title: "Growth", type: "paired", measures: visits, test: "lmm" },
        { id: "a3", title: "Growth, complete cases", type: "paired", measures: visits, test: "rm_anova" },
      ]),
    },
    {
      name: "anorexia", dataset: weight,
      plan: plan("Does therapy increase weight?", "rct", [
        { id: "a1", title: "Weight", type: "paired", measures: ["prewt", "postwt"] },
        { id: "a2", title: "Weight by treatment", type: "paired", measures: ["prewt", "postwt"], group: "treat" },
        { id: "a3", title: "Gain", type: "compare_groups", group: "treat", variables: ["gain"], test: "anova" },
        { id: "a4", title: "Adjusted", type: "regression", family: "linear", outcome: "postwt", predictors: ["prewt", "treat"], univariable: false, multivariable: true },
        { id: "a5", title: "By treatment, ranks", type: "paired", measures: ["prewt", "postwt"], group: "treat", test: "wilcoxon_signed_rank" },
      ], [{ id: "gain", label: "Gain", kind: "continuous", unit: "lb", expression: "postwt - prewt" }]),
    },
    {
      name: "trial", dataset: trial,
      plan: plan("Does the drug relieve pain?", "rct", [
        { id: "a1", title: "Baseline", type: "compare_groups", group: "arm", variables: ["base", "stay", "crp", "grade", "n0", "late"] },
        { id: "a2", title: "Pain over time", type: "paired", measures: ["base", "day1", "day7"], group: "arm" },
        { id: "a3", title: "Pain, two visits", type: "paired", measures: ["base", "day1"] },
        { id: "a4", title: "Nausea", type: "paired", measures: ["n0", "n1", "n7"] },
        { id: "a5", title: "Nausea, two visits", type: "paired", measures: ["n0", "n7"], group: "arm" },
        { id: "a6", title: "Nausea, McNemar", type: "paired", measures: ["n0", "n7"], test: "mcnemar" },
        { id: "a7", title: "Stay by grade", type: "compare_groups", group: "grade", variables: ["stay", "crp", "n1"] },
        { id: "a8", title: "CRP and stay", type: "correlation", variables: ["crp", "stay", "base"], method: "spearman" },
        { id: "a9", title: "Kendall", type: "correlation", variables: ["crp", "stay"], method: "kendall" },
      ], [
        { id: "discharged_after", label: "Days since January", kind: "continuous", expression: "days_between('2024-01-01', admitted)" },
        { id: "late", label: "Admitted after June", kind: "binary", expression: "admitted > '2024-04-30' and not (stay > 20)" },
      ]),
    },
    {
      name: "small sample", dataset: cars,
      plan: plan("Small groups", "other", [
        { id: "a1", title: "By gearbox", type: "compare_groups", group: "am", variables: ["mpg", "hp", "wt", "disp", "cyl", "gear"] },
        { id: "a2", title: "By gears", type: "compare_groups", group: "gear", variables: ["mpg", "hp", "wt", "cyl", "am"] },
        { id: "a3", title: "Correlation", type: "correlation", variables: ["mpg", "hp", "wt"] },
        { id: "a4", title: "Mileage", type: "regression", family: "linear", outcome: "mpg", predictors: ["wt", "hp"], univariable: true, multivariable: true },
        { id: "a5", title: "Weight", type: "roc", outcome: "am", markers: ["mpg", "wt"], compare: true },
      ]),
    },
    {
      name: "plantgrowth", dataset: load("plantgrowth", "Plant growth", { group: ["nominal", "Group", { levels: words("ctrl", "trt1", "trt2") }], weight: ["continuous", "Dry weight", { unit: "g", decimals: 2 }] }),
      plan: plan("Do the treatments change yield?", "rct", [{ id: "a1", title: "Yield", type: "compare_groups", group: "group", variables: ["weight"] }]),
    },
    {
      name: "infert", dataset: infert,
      plan: plan("Are abortions linked to infertility?", "case_control", [
        { id: "a1", title: "By infertility", type: "compare_groups", group: "case", variables: ["age", "education", "parity", "induced", "spontaneous"] },
        { id: "a2", title: "Predictors", type: "regression", family: "logistic", outcome: "case", predictors: ["age", "parity", "induced", "spontaneous", "education"], univariable: true, multivariable: true },
      ]),
    },
    {
      name: "agreeableness", dataset: load("agreeableness", "Personality items", Object.fromEntries(likert.map((id, i): [string, Given] => [id, ["ordinal", `Item ${i + 1}`]]))),
      plan: plan("Is the scale consistent?", "agreement", [{ id: "a1", title: "Alpha", type: "agreement", raters: likert, method: "cronbach" }]),
    },
    {
      name: "pefr", dataset: load("pefr", "Peak flow meters", { wright: ["continuous", "Wright meter", { unit: "L/min" }], mini: ["continuous", "Mini meter", { unit: "L/min" }] }),
      plan: plan("Do the meters agree?", "agreement", [{ id: "a1", title: "Agreement", type: "agreement", raters: ["wright", "mini"] }]),
    },
    {
      name: "shrout_fleiss", dataset: load("shrout_fleiss", "Judges", { j1: ["continuous", "Judge 1"], j2: ["continuous", "Judge 2"], j3: ["continuous", "Judge 3"], j4: ["continuous", "Judge 4"] }),
      plan: plan("Do the judges agree?", "agreement", [
        { id: "a1", title: "ICC", type: "agreement", raters: ["j1", "j2", "j3", "j4"] },
        { id: "a2", title: "Pairs", type: "agreement", raters: ["j1", "j2", "j3"], method: "bland_altman" },
      ]),
    },
    {
      name: "scans", dataset: load("scans", "Scan grades", { reader_a: ["ordinal", "Reader A", { levels: graded }], reader_b: ["ordinal", "Reader B", { levels: graded }], reader_c: ["ordinal", "Reader C", { levels: graded }] }),
      plan: plan("Do the readers agree?", "agreement", [
        { id: "a1", title: "Two readers", type: "agreement", raters: ["reader_a", "reader_b"] },
        { id: "a2", title: "Two readers, plain", type: "agreement", raters: ["reader_a", "reader_c"], method: "kappa" },
        { id: "a3", title: "All readers", type: "agreement", raters: ["reader_a", "reader_b", "reader_c"] },
        { id: "a4", title: "Change of category", type: "paired", measures: ["reader_a", "reader_c"] },
      ]),
    },
    {
      name: "choices for each variable", dataset: birthwt,
      plan: plan("What predicts low birth weight?", "cohort", [
        { id: "a1", title: "Named for each variable", type: "compare_groups", group: "low", variables: ["age", "lwt", "race", "smoke", "ht", "ui"], test: "student_t", tests: { lwt: "mann_whitney", smoke: "chi_square_yates", ht: "chi_square", ui: "welch_t" } },
        { id: "a2", title: "Three groups", type: "compare_groups", group: "race", variables: ["age", "lwt", "ht", "smoke"], tests: { age: "student_t", lwt: "chi_square", ht: "chi_square", smoke: "chi_square" } },
        { id: "a3", title: "Correlation by smoking", type: "correlation", variables: ["age", "lwt"], with: ["bwt"], by: "smoke" },
        { id: "a4", title: "Correlation by group, ranks", type: "correlation", variables: ["age", "lwt"], by: "race", method: "kendall" },
        { id: "a5", title: "Screened model", type: "regression", family: "logistic", outcome: "low", predictors: ["age", "lwt", "race", "smoke", "ht", "ui", "ptl"], keep: ["age"], select: { below: 0.05 } },
        { id: "a6", title: "Screened linear model", type: "regression", family: "linear", outcome: "bwt", predictors: ["age", "lwt", "race", "smoke", "ftv"], select: { below: 0.1 } },
        { id: "a7", title: "Nothing passes", type: "regression", family: "logistic", outcome: "low", predictors: ["age", "ftv"], select: { below: 0.001 } },
        { id: "a8", title: "Firth", type: "regression", family: "logistic", outcome: "ht", predictors: ["age", "race", "smoke"], univariable: true, multivariable: true, firth: true },
        { id: "a9", title: "Firth, screened", type: "regression", family: "logistic", outcome: "low", predictors: ["age", "race", "ht"], keep: ["smoke"], select: { below: 0.2 }, firth: true },
      ]),
    },
    {
      name: "rates and models", dataset: lung,
      plan: plan("How often do patients die?", "survival", [
        { id: "a1", title: "Rates by sex", type: "survival", time: "time", event: "status", group: "sex", timeUnit: "days", at: [365], ratePer: 1000 },
        { id: "a2", title: "Rate overall", type: "survival", time: "time", event: "status", at: [365], ratePer: 100 },
        { id: "a3", title: "Models as markers", type: "roc", outcome: "status", markers: ["age", "ph_karno"], models: [{ label: "Clinical model", predictors: ["age", "sex", "ph_ecog"] }, { label: "Full model", predictors: ["age", "sex", "ph_ecog", "wt_loss"] }], compare: true, cutoff: "youden", filter: [{ columnId: "ph_ecog", op: "<=", value: 2 }] },
        { id: "a4", title: "Model alone", type: "roc", outcome: "status", markers: ["age"], models: [{ label: "Model", predictors: ["sex", "ph_karno"] }], cutoff: 65 },
        { id: "a5", title: "Model that cannot be fitted", type: "roc", outcome: "status", markers: ["age"], models: [{ label: "Bad model", predictors: ["status"] }] },
      ]),
    },
    { name: "borderline results", dataset: borderline(), plan: borderlinePlan() },
    { name: "groups of one", dataset: smallGroups(), plan: plan("What is done with very small groups?", "cohort", [
      { id: "a1", title: "By the rule", type: "compare_groups", group: "ward", variables: ["age", "stay", "died", "sites"] },
      { id: "a2", title: "Means named", type: "compare_groups", group: "ward", variables: ["age", "stay", "died"], test: "welch_anova", posthoc: "holm" },
      { id: "a3", title: "Two groups left", type: "compare_groups", group: "ward", variables: ["age", "stay"], test: "welch_t", filter: [{ columnId: "ward", op: "in", value: ["B", "C", "D"] }] },
      { id: "a4", title: "Two groups left, ranks", type: "compare_groups", group: "ward", variables: ["late"] },
    ]) },
    { name: "empty cells", dataset: emptyCells(), plan: plan("Do empty cells give endless limits and no nonsense?", "cohort", [
      { id: "a1", title: "By arm", type: "compare_groups", group: "arm", variables: ["event", "cured", "score"] },
      { id: "a2", title: "Fisher", type: "compare_groups", group: "arm", variables: ["event", "cured"], test: "fisher" },
      { id: "a3", title: "Time to event", type: "survival", time: "time", event: "event", group: "arm", at: [6], ratePer: 100 },
      { id: "a4", title: "Accuracy", type: "diagnostic", reference: "event", tests: ["cured"] },
    ]) },
    {
      name: "new: backward logistic", dataset: birthwt,
      plan: plan("Which factors stay?", "cross_sectional", [
        { id: "a1", title: "By P value", type: "regression", family: "logistic", outcome: "low", predictors: ["age", "lwt", "race", "smoke", "ptl", "ht", "ui", "ftv"], univariable: true, multivariable: true, backward: { by: "p", removeAbove: 0.1 } },
        { id: "a2", title: "By AIC", type: "regression", family: "logistic", outcome: "low", predictors: ["age", "lwt", "race", "smoke", "ptl", "ht", "ui", "ftv"], univariable: false, multivariable: true, backward: { by: "aic" } },
        { id: "a3", title: "Wald, age kept", type: "regression", family: "logistic", outcome: "low", predictors: ["lwt", "race", "smoke", "ui", "ftv"], keep: ["age"], multivariable: true, backward: { by: "p", removeAbove: 0.05, test: "wald" }, reference: { race: 3 } },
        { id: "a4", title: "Nothing to remove", type: "regression", family: "logistic", outcome: "low", predictors: ["lwt", "smoke", "ht"], multivariable: true, backward: { by: "p", removeAbove: 0.2 } },
        { id: "a5", title: "Everything goes", type: "regression", family: "logistic", outcome: "low", predictors: ["age", "ftv"], multivariable: true, backward: { by: "p", removeAbove: 0.05 } },
        { id: "a6", title: "Screened, then reduced", type: "regression", family: "logistic", outcome: "low", predictors: ["age", "lwt", "race", "smoke", "ht", "ui", "ftv"], multivariable: true, select: { below: 0.2 }, backward: { by: "p", removeAbove: 0.05 } },
        { id: "a7", title: "Repeated variable", type: "regression", family: "logistic", outcome: "low", predictors: ["lwt", "smoke", "weight_kg", "ftv"], multivariable: true, backward: { by: "aic" } },
        { id: "a8", title: "Linear keeps everything", type: "regression", family: "linear", outcome: "bwt", predictors: ["age", "smoke"], multivariable: true, backward: { by: "aic" } },
        { id: "b1", title: "Repeated variable, linear", type: "regression", family: "linear", outcome: "bwt", predictors: ["lwt", "race", "weight_kg", "smoke"], multivariable: true },
        { id: "a9", title: "Repeated variable, Wald", type: "regression", family: "logistic", outcome: "low", predictors: ["lwt", "smoke", "weight_kg", "ftv"], multivariable: true, backward: { by: "p", removeAbove: 0.1, test: "wald" } },
      ], [{ id: "weight_kg", label: "Weight", expression: "lwt * 0.45359237", kind: "continuous", unit: "kg" }]),
    },
    {
      name: "new: backward cox", dataset: lung,
      plan: plan("Which factors stay?", "survival", [
        { id: "a1", title: "By P value, missing values", type: "regression", family: "cox", outcome: "status", time: "time", predictors: ["age", "sex", "ph_ecog", "ph_karno", "wt_loss"], univariable: true, multivariable: true, backward: { by: "p", removeAbove: 0.1 } },
        { id: "a2", title: "By AIC", type: "regression", family: "cox", outcome: "status", time: "time", predictors: ["age", "sex", "ph_karno", "wt_loss"], multivariable: true, backward: { by: "aic" } },
        { id: "a3", title: "Wald, weight loss kept", type: "regression", family: "cox", outcome: "status", time: "time", predictors: ["age", "sex", "ph_ecog"], keep: ["wt_loss"], multivariable: true, backward: { by: "p", removeAbove: 0.05, test: "wald" } },
        { id: "a5", title: "Repeated variable", type: "regression", family: "cox", outcome: "status", time: "time", predictors: ["age", "months", "sex", "wt_loss"], multivariable: true, backward: { by: "p", removeAbove: 0.1 } },
        { id: "a4", title: "Everything goes", type: "regression", family: "cox", outcome: "status", time: "time", predictors: ["wt_loss"], keep: [], multivariable: true, univariable: false, backward: { by: "p", removeAbove: 0.05 } },
      ], [{ id: "months", label: "Age in months", expression: "age * 12", kind: "continuous" }]),
    },
    {
      name: "new: backward veteran", dataset: veteran,
      plan: plan("Which factors stay?", "survival", [
        { id: "a1", title: "By P value", type: "regression", family: "cox", outcome: "status", time: "time", predictors: ["trt", "celltype", "karno", "age", "prior"], multivariable: true, backward: { by: "p", removeAbove: 0.1 } },
        { id: "a2", title: "By AIC", type: "regression", family: "cox", outcome: "status", time: "time", predictors: ["trt", "celltype", "karno", "age", "prior"], multivariable: true, backward: { by: "aic" }, filter: [{ columnId: "prior", op: "==", value: 0 }] },
        { id: "a3", title: "Everything goes", type: "regression", family: "cox", outcome: "status", time: "time", predictors: ["trt", "age"], multivariable: true, backward: { by: "p", removeAbove: 0.05 } },
      ]),
    },
    {
      name: "new: sample cut-offs", dataset: birthwt,
      plan: plan("Do groups made from the sample differ?", "cross_sectional", [
        { id: "a1", title: "By median age", type: "compare_groups", group: "old", variables: ["low", "lwt", "age", "bwt", "smoke"] },
        { id: "a2", title: "By weight quartile", type: "compare_groups", group: "lwt4", variables: ["low", "bwt", "age"] },
        { id: "a3", title: "Groups described", type: "describe", variables: ["old", "bwt3", "lwt4", "far", "outer"] },
        { id: "a4", title: "Tertiles as a factor", type: "regression", family: "logistic", outcome: "low", predictors: ["bwt3x", "smoke"], multivariable: true },
        { id: "a5", title: "Smokers, by the median of everyone", type: "compare_groups", group: "old", variables: ["low", "lwt"], filter: [{ columnId: "smoke", op: "==", value: 1 }] },
        { id: "a6", title: "Cut-off from non-smokers", type: "compare_groups", group: "ns", variables: ["bwt"] },
      ], [
        { id: "old", label: "Age group", expression: "age", kind: "binary", cut: { at: "median" } },
        { id: "lwt4", label: "Weight quarter", expression: "lwt", kind: "ordinal", cut: { at: "quartiles", equal: "upper" }, levels: codes(1, "Lightest", "Second", "Third", "Heaviest") },
        { id: "bwt3", label: "Birth weight third", expression: "bwt", kind: "ordinal", cut: { at: "tertiles" } },
        { id: "bwt3x", label: "Mother's weight third", expression: "lwt", kind: "ordinal", cut: { at: "tertiles" }, levels: words("low", "middle", "high") },
        { id: "far", label: "Far from the mean", expression: "bwt", kind: "ordinal", cut: { at: "mean_sd", sd: [1, -1] } },
        { id: "outer", label: "Very heavy", expression: "lwt * 0.45359237", kind: "binary", unit: "kg", cut: { at: "mean_sd", sd: [2] } },
        { id: "ns", label: "Heavier than a usual non-smoker", expression: "lwt", kind: "binary", cut: { at: "median", among: [{ columnId: "smoke", op: "==", value: "No" }] } },
      ]),
    },
    {
      name: "new: cut on a change", dataset: weight,
      plan: plan("Who gained more?", "before_after", [
        { id: "a1", title: "Gain groups by treatment", type: "compare_groups", group: "treat", variables: ["gained", "gain"], summary: "both" },
        { id: "a2", title: "Described", type: "describe", variables: ["prewt", "gain", "gained", "gain_sd"], summary: "both", norms: { prewt: { value: 85, source: "Smith 2010" }, gain: { value: 0 }, gained: { value: 0.4, level: 2, test: "z_proportion" }, treat: { value: 0.3, level: "CBT" } } },
      ], [
        { id: "gain", label: "Weight gain", expression: "postwt - prewt", kind: "continuous", unit: "lb" },
        { id: "gained", label: "Gain group", expression: "postwt - prewt", kind: "binary", cut: { at: "median" } },
        { id: "gain_sd", label: "Gain by SD", expression: "postwt - prewt", kind: "ordinal", cut: { at: "mean_sd", sd: [-1, 0, 1] } },
      ]),
    },
    {
      name: "new: published norms", dataset: trial,
      plan: plan("Are these patients like others?", "cohort", [
        { id: "a1", title: "Against published values", type: "describe", variables: ["stay", "crp", "grade"], norms: { stay: { value: 5, source: "Registry 2020" }, crp: { value: 12.5 }, base: { value: 6 }, n0: { value: 0.35, source: "Lee 2015" }, grade: { value: 0.2, level: "III" } } },
        { id: "a2", title: "Drug arm only", type: "describe", variables: [], filter: [{ columnId: "arm", op: "==", value: "Drug" }], norms: { stay: { value: 5, test: "signed_rank" }, crp: { value: 12.5, test: "one_sample_t" }, n1: { value: 0.5, test: "z_proportion" }, n0: { value: 35 } } },
        { id: "a3", title: "Both summaries", type: "compare_groups", group: "arm", variables: ["stay", "crp", "base", "n0"], summary: "both" },
      ]),
    },
    {
      name: "new: small norms", dataset: cars,
      plan: plan("Are these cars usual?", "cross_sectional", [
        { id: "a1", title: "Norms", type: "describe", variables: ["hp"], summary: "both", norms: { hp: { value: 120 }, mpg: { value: 18 }, disp: { value: 200 }, wt: { value: 3 }, am: { value: 0.6, level: 1 }, cyl: { value: 0.2, level: 4 } } },
      ]),
    },
    {
      name: "trend real data", dataset: infert,
      plan: plan("What changes with education?", "case_control", [
        { id: "a1", title: "By education", type: "compare_groups", group: "education", variables: ["age", "parity", "induced", "spontaneous", "case"], ordered: true },
        { id: "a2", title: "By education, tests named", type: "compare_groups", group: "education", variables: ["age", "parity", "induced", "case"], ordered: true, tests: { age: "anova", parity: "kruskal", induced: "kruskal", case: "fisher" }, posthoc: "holm" },
      ]),
    },
    {
      name: "trend grades", dataset: asah,
      plan: plan("What changes with the grade?", "cohort", [
        { id: "a1", title: "By WFNS grade", type: "compare_groups", group: "wfns", variables: ["age", "s100b", "ndka", "gender", "outcome"], ordered: true },
        { id: "a2", title: "In women", type: "compare_groups", group: "wfns", variables: ["age", "outcome"], ordered: true, tests: { age: "welch_t" }, filter: [{ columnId: "gender", op: "==", value: "Female" }] },
      ]),
    },
    {
      name: "trend gaps and names", dataset: cars,
      plan: plan("Do heavier engines cost miles?", "cross_sectional", [
        { id: "a1", title: "By cylinders", type: "compare_groups", group: "cyl", variables: ["mpg", "hp", "wt", "am", "gear"], ordered: true },
        { id: "a2", title: "By gearbox", type: "compare_groups", group: "am", variables: ["mpg"], ordered: true },
      ]),
    },
    {
      name: "trend refused", dataset: veteran,
      plan: plan("Does the cell type matter?", "rct", [{ id: "a1", title: "By cell type", type: "compare_groups", group: "celltype", variables: ["age", "karno", "prior"], ordered: true }]),
    },
    ...[3, 8, 14, 21].map((seed) => orderedGroups(seed)),
    {
      name: "models too large", dataset: birthwt,
      plan: plan("What predicts low birth weight in these few?", "cohort", [
        { id: "a1", title: "Irritable uterus", type: "regression", family: "logistic", outcome: "low", predictors: ["age", "lwt", "race", "smoke", "ptl"], univariable: true, multivariable: true, filter: [{ columnId: "ui", op: "==", value: 1 }] },
        { id: "a2", title: "Only the full model asked for", type: "regression", family: "logistic", outcome: "low", predictors: ["age", "lwt", "race", "smoke"], univariable: false, multivariable: true, filter: [{ columnId: "ui", op: "==", value: 1 }] },
        { id: "a3", title: "Backward", type: "regression", family: "logistic", outcome: "low", predictors: ["age", "lwt", "race", "smoke"], backward: { by: "p", removeAbove: 0.1 }, filter: [{ columnId: "ui", op: "==", value: 1 }] },
        { id: "a4", title: "Weight in few", type: "regression", family: "linear", outcome: "bwt", predictors: ["age", "lwt", "race", "smoke"], filter: [{ columnId: "ht", op: "==", value: 1 }] },
      ]),
    },
    {
      name: "cox models too large", dataset: veteran,
      plan: plan("What predicts survival in these few?", "rct", [
        { id: "a1", title: "Treated before", type: "regression", family: "cox", time: "time", outcome: "status", predictors: ["trt", "karno", "age"], univariable: false, filter: [{ columnId: "prior", op: "==", value: 1 }, { columnId: "celltype", op: "==", value: "adeno" }] },
      ]),
    },
    {
      // "Pale" is not a category, so `shade` and `darker` cannot be made; only what rests on them is lost.
      name: "columns that could not be made", dataset: birthwt,
      plan: plan("What predicts low birth weight?", "cohort", [
        { id: "a1", title: "Mothers", type: "describe", variables: ["age", "shade", "race"], norms: { age: { value: 25 }, shade: { value: 1 } } },
        { id: "a2", title: "By birth weight", type: "compare_groups", group: "low", variables: ["shade", "age", "smoke"], tests: { shade: "fisher" } },
        { id: "a3", title: "Predictors", type: "regression", family: "logistic", outcome: "low", predictors: ["age", "shade", "smoke", "darker"], keep: ["age", "shade"], univariable: true, multivariable: true },
        { id: "a4", title: "Correlations", type: "correlation", variables: ["darker", "age"], with: ["lwt", "bwt", "shade"] },
        { id: "a5", title: "Markers", type: "roc", outcome: "low", markers: ["shade", "lwt", "age"], models: [{ label: "With shade", predictors: ["lwt", "shade"] }, { label: "Without", predictors: ["lwt", "age"] }], compare: true },
        { id: "a6", title: "Tests", type: "diagnostic", reference: "low", tests: ["smoke", "darker", "ht"] },
        { id: "a7", title: "By shade", type: "compare_groups", group: "shade", variables: ["age"] },
      ], [
        { id: "shade", label: "Shade", kind: "ordinal", expression: 'if(race == "Pale", 1, 2)' },
        { id: "darker", label: "Darker shade", kind: "binary", expression: "shade == 2" },
      ]),
    },
    {
      name: "two categories in order", dataset: birthwt,
      plan: plan("Do these go together?", "cross_sectional", [
        { id: "a1", title: "Yes and no", type: "correlation", variables: ["smoke", "ht", "low"], method: "spearman" },
        { id: "a2", title: "Yes first", type: "correlation", variables: ["bwt", "lwt"], with: ["smoker", "heavy", "ptl"] },
        { id: "a3", title: "Within groups", type: "correlation", variables: ["smoker", "bwt"], by: "race", method: "kendall" },
        { id: "a4", title: "Straight line", type: "correlation", variables: ["smoker", "bwt"], method: "pearson" },
      ], [
        { id: "smoker", label: "Smoker", kind: "binary", expression: "if(smoke == 1, 1, 2)", levels: [{ value: 1, label: "Yes" }, { value: 2, label: "No" }] },
        { id: "heavy", label: "Heavy", kind: "binary", expression: "if(lwt > 130, 5, 7)", levels: [{ value: 5, label: "High weight" }, { value: 7, label: "Low weight" }] },
      ]),
    },
    {
      name: "items read as numbers and as categories", dataset: load("agreeableness", "Personality items", Object.fromEntries(likert.map((id, i): [string, Given] => [id, i % 2 ? ["continuous", `Item ${i + 1}`] : ["ordinal", `Item ${i + 1}`, { levels: codes(1, "1", "2", "3", "4", "5", "6") }]]))),
      plan: plan("Is the scale consistent?", "agreement", [{ id: "a1", title: "Alpha", type: "agreement", raters: likert, method: "cronbach" }]),
    },
    {
      name: "the same codes with other names", dataset: trial,
      plan: plan("Does nausea change?", "rct", [
        { id: "a1", title: "Twice", type: "paired", measures: ["sick0", "sick1"], test: "mcnemar_exact" },
        { id: "a2", title: "Twice in each arm", type: "paired", measures: ["sick0", "sick1"], group: "arm" },
        { id: "a3", title: "Three times", type: "paired", measures: ["sick0", "sick1", "sick7"] },
      ], [
        { id: "sick0", label: "Nausea before", kind: "binary", expression: 'n0 == "Yes"' },
        { id: "sick1", label: "Nausea on the next day", kind: "binary", expression: 'n1 == "Yes"', levels: [{ value: 1, label: "Present" }, { value: 0, label: "Absent" }] },
        { id: "sick7", label: "Nausea a week later", kind: "binary", expression: 'n7 == "Yes"', levels: [{ value: 0, label: "Not sick" }, { value: 1, label: "Sick" }] },
      ]),
    },
  ];
}

/** Two arms of 12. Nobody in the first arm has the event, everybody in the second is cured. */
function emptyCells(): Dataset {
  const rows = Array.from({ length: 24 }, (_, i) => ({
    arm: i < 12 ? "A" : "B", event: i >= 12 && i < 17 ? 1 : 0, cured: i >= 12 || i % 3 === 0 ? 1 : 0, score: (i * 7) % 11, time: 1 + ((i * 5) % 12),
  }));
  const column = (id: string, label: string, kind: ColumnKind, levels?: Level[]): Column => ({ id, label, kind, levels, missing: 0, sourceIndex: -1 });
  return { name: "Empty cells", rows, columns: [
    column("arm", "Arm", "binary", words("A", "B")), column("event", "Bleeding", "binary", yes), column("cured", "Cured", "binary", yes), column("score", "Score", "continuous"), column("time", "Follow-up", "continuous"),
  ] };
}

/** Weak effects in 40 variables of each kind, so that some fall between two tests. */
function borderline(): Dataset {
  let state = 20240607;
  const next = (): number => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return (state >>> 8) / 0x7fffff; };
  const bell = (): number => { let t = 0; for (let k = 0; k < 6; k++) t += next(); return (t - 3) * 1.4; };
  const many = Array.from({ length: 16 }, (_, i) => i + 1);
  const rows = Array.from({ length: 48 }, (_, i) => {
    const arm = i % 2; const ward = i % 3;
    const row: Record<string, number | null> = { arm, ward };
    for (const k of many) {
      row[`m${k}`] = Number((50 + 10 * bell() * (k % 3 === 0 && arm ? 1.7 : 1) + 5.5 * arm).toFixed(1));
      row[`w${k}`] = Number((50 + 10 * bell() * (k % 3 === 0 && ward ? 1.8 : 1) + 4 * ward).toFixed(1));
      row[`y${k}`] = next() < 0.3 + 0.25 * arm ? 1 : 0;
      row[`o${k}`] = Math.min(2, Math.floor(next() * 3 + 0.5 * arm));
      row[`p${k}`] = Number((60 + 8 * bell()).toFixed(1));
      row[`q${k}`] = Number(((row[`p${k}`] ?? 0) - 2.8 + 7 * bell() - 2 * arm).toFixed(1));
    }
    return row;
  });
  const column = (id: string, label: string, kind: ColumnKind, levels?: Level[]): Column => ({ id, label, kind, levels, missing: 0, sourceIndex: -1 });
  return { name: "Borderline", rows, columns: [
    column("arm", "Arm", "binary", codes(0, "Control", "Drug")), column("ward", "Ward", "nominal", codes(0, "A", "B", "C")),
    ...many.flatMap((k) => [column(`m${k}`, `Marker ${k}`, "continuous"), column(`w${k}`, `Level ${k}`, "continuous"), column(`y${k}`, `Sign ${k}`, "binary", yes),
      column(`o${k}`, `Sites ${k}`, "nominal", codes(0, "0", "1", "2")), column(`p${k}`, `Before ${k}`, "continuous"), column(`q${k}`, `After ${k}`, "continuous")]),
  ] };
}
function borderlinePlan(): AnalysisPlan {
  const ids = (letter: string): string[] => Array.from({ length: 16 }, (_, i) => `${letter}${i + 1}`);
  return plan("Which answers depend on the test?", "cohort", [
    { id: "a1", title: "Two groups", type: "compare_groups", group: "arm", variables: [...ids("m"), ...ids("y"), ...ids("o")] },
    { id: "a2", title: "Three groups", type: "compare_groups", group: "ward", variables: [...ids("w"), ...ids("y"), ...ids("o")] },
    { id: "a3", title: "Ranks named", type: "compare_groups", group: "arm", variables: ids("m"), test: "mann_whitney" },
    ...ids("p").map((p, i): AnalysisSpec => ({ id: `b${i + 1}`, title: `Pair ${i + 1}`, type: "paired", measures: [p, `q${i + 1}`], ...(i % 2 ? { group: "arm" } : {}) })),
  ]);
}

/** Three to eight periods with weak trends, ties, tiny periods, empty cells and values missing. */
export function orderedGroups(seed: number): Case {
  let state = seed * 7919 + 1;
  const next = (): number => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return (state >>> 8) / 0x7fffff; };
  const bell = (): number => { let t = 0; for (let k = 0; k < 6; k++) t += next(); return (t - 3) * 1.4; };
  for (let i = 0; i < 5; i++) next();
  const k = 3 + (seed % 6);
  const most = seed % 3 === 0 ? 6 : seed % 3 === 1 ? 14 : 40;
  const sizes = Array.from({ length: k }, () => 1 + Math.floor(next() * most));
  sizes[Math.floor(next() * k)] += 8;
  const slope = [0, 0.3, -0.5, 0.8][seed % 4];
  const never = Math.floor(next() * k);
  const rows = sizes.flatMap((n, g) => Array.from({ length: n }, () => {
    const lift = slope * (g - (k - 1) / 2);
    const row: Record<string, number | null> = {
      period: g + 1, hb: Number((11 + 1.2 * bell() + lift / 2).toFixed(1)), bp: Number((120 + (6 + 3 * g) * bell() + 6 * lift).toFixed(4)), crp: Number(Math.exp(1.5 + bell() + lift / 2).toFixed(1)),
      died: g !== never && next() < 0.3 + 0.12 * lift ? 1 : 0, stage: Math.min(3, Math.max(0, Math.floor(next() * 4 + lift / 2))), sites: Math.min(2, Math.max(0, Math.floor(next() * 3 + lift / 2))), blood: Math.floor(next() * 3),
      late: g === 1 || next() < 0.2 ? null : Number((30 + 5 * bell() + 2 * lift).toFixed(2)),
    };
    return row;
  }));
  const column = (id: string, label: string, kind: ColumnKind, levels?: Level[], unit?: string): Column => ({ id, label, kind, levels, unit, missing: rows.filter((r) => r[id] === null).length, sourceIndex: -1 });
  const variables = ["hb", "bp", "crp", "died", "stage", "sites", "blood", "late"];
  return {
    name: `trend made up ${seed}`,
    dataset: { name: "Periods", rows, columns: [
      column("period", "Period", "ordinal", sizes.map((_, g) => ({ value: g + 1, label: `${2001 + 3 * g}-${2003 + 3 * g}` }))), column("hb", "Haemoglobin", "continuous", undefined, "g/dL"), column("bp", "Systolic pressure", "continuous", undefined, "mmHg"),
      column("crp", "CRP", "continuous", undefined, "mg/L"), column("died", "Death", "binary", yes), column("stage", "Stage", "ordinal", codes(0, "I", "II", "III", "IV")), column("sites", "Sites", "nominal", codes(0, "0", "1", "2")),
      column("blood", "Blood group", "nominal", codes(0, "A", "B", "O")), column("late", "Late reading", "continuous"),
    ] },
    plan: plan("What changed over the years?", "cohort", [
      { id: "a1", title: "By period", type: "compare_groups", group: "period", variables, ordered: true },
      { id: "a2", title: "By period, tests of means", type: "compare_groups", group: "period", variables: ["hb", "bp", "died"], tests: { hb: "anova", bp: "welch_anova", died: "fisher" }, ordered: true },
      { id: "a3", title: "By period, ranks", type: "compare_groups", group: "period", variables: ["bp", "stage"], test: "kruskal", ordered: true },
    ]),
  };
}

/** Wards of 14, 12, 9 and 1; the last ward has no value of "late". */
function smallGroups(): Dataset {
  const rows = Array.from({ length: 36 }, (_, i) => {
    const ward = i < 14 ? "A" : i < 26 ? "B" : i < 35 ? "C" : "D";
    return { ward, age: 40 + ((i * 17) % 31) + (ward === "B" ? 6 : 0), stay: 2 + ((i * 11) % 13) / 2 + (ward === "C" ? 4 : 0), died: (i * 5) % 7 < 2 ? 1 : 0, sites: (i * 4) % 3, late: ward === "A" || ward === "B" ? (i * 13) % 29 : null };
  });
  const column = (id: string, label: string, kind: ColumnKind, levels?: Level[]): Column => ({ id, label, kind, levels, missing: rows.filter((r) => (r as Record<string, unknown>)[id] === null).length, sourceIndex: -1 });
  return { name: "Small groups", rows, columns: [
    column("ward", "Ward", "nominal", words("A", "B", "C", "D")), column("age", "Age", "continuous"), column("stay", "Stay", "continuous"), column("died", "Death", "binary", yes), column("sites", "Sites", "nominal", codes(0, "0", "1", "2")), column("late", "Late reading", "continuous"),
  ] };
}
