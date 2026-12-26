import { describe, expect, it } from "vitest";
import type { AnalysisSpec, Dataset, Derivation } from "../../types";
import { parsePlan, reviewPlan, validatePlan } from "../schema";
import { asProfile, cohort, plan } from "./fixtures";

const base = { id: "a", title: "t" };
const check = (spec: AnalysisSpec, derivations: Derivation[] = []) => validatePlan(plan([spec], derivations), cohort);
const derived = (id: string, kind: Derivation["kind"], expression: string, levels?: Derivation["levels"]): Derivation => ({ id, label: id, kind, expression, levels });
const noYes = [{ value: 0, label: "No" }, { value: 1, label: "Yes" }];

describe("validatePlan accepts sound analyses", () => {
  const stay = derived("stay", "continuous", "days(surgery_date, discharge_date)");
  it.each<AnalysisSpec>([
    { ...base, type: "describe", variables: ["age", "sex", "site"], summary: "mean_sd" },
    { ...base, type: "compare_groups", group: "treatment_group", variables: ["age", "sex", "stay"], test: "student_t" },
    { ...base, type: "compare_groups", group: "site", variables: ["age"], test: "anova", posthoc: "tukey" },
    { ...base, type: "compare_groups", group: "site", variables: ["age"], test: "student_t", filter: [{ columnId: "site", op: "in", value: [1, 2] }] },
    { ...base, type: "paired", measures: ["hb_pre", "hb_post"], test: "paired_t" },
    { ...base, type: "paired", measures: ["hb_pre", "hb_post"], group: "treatment_group", test: "rm_anova" },
    { ...base, type: "correlation", variables: ["age"], with: ["hb_pre", "stay"] },
    { ...base, type: "correlation", variables: ["age", "hb_pre"], with: ["hb_pre", "stay"] },
    { ...base, type: "regression", family: "logistic", outcome: "infection", predictors: ["treatment_group", "age"], reference: { treatment_group: "A" } },
    { ...base, type: "regression", family: "cox", outcome: "infection", time: "followup_months", predictors: ["treatment_group"] },
    { ...base, type: "survival", time: "followup_months", event: "death", group: "treatment_group", at: [12, 24] },
    { ...base, type: "roc", outcome: "infection", markers: ["age", "hb_pre"], compare: true },
    { ...base, type: "diagnostic", reference: "infection", tests: ["death"] },
    { ...base, type: "agreement", raters: ["hb_pre", "hb_post"], method: "bland_altman" },
  ])("$type", (spec) => {
    expect(check(spec, [stay])).toEqual([]);
  });
});

describe("validatePlan explains what is wrong", () => {
  it.each<[string, AnalysisSpec, RegExp]>([
    ["unknown column", { ...base, type: "describe", variables: ["hb_before"] }, /"hb_before" does not exist/],
    ["identifier", { ...base, type: "describe", variables: ["case_no"] }, /identifier/],
    ["date", { ...base, type: "describe", variables: ["surgery_date"] }, /is a date\. Derive a duration/],
    ["free text", { ...base, type: "describe", variables: ["remarks"] }, /free text/],
    ["mean of a nominal code", { ...base, type: "describe", variables: ["site"], summary: "mean_sd" }, /every variable is a category/],
    ["t test on categories", { ...base, type: "compare_groups", group: "treatment_group", variables: ["sex"], test: "welch_t" }, /needs measurements/],
    ["chi-square on measurements", { ...base, type: "compare_groups", group: "treatment_group", variables: ["age"], test: "chi_square" }, /needs categories/],
    ["group is a measurement", { ...base, type: "compare_groups", group: "age", variables: ["hb_pre"] }, /not a set of groups/],
    ["group among variables", { ...base, type: "compare_groups", group: "sex", variables: ["sex", "age"] }, /also listed as a variable/],
    ["two-group test, three groups", { ...base, type: "compare_groups", group: "site", variables: ["age"], test: "student_t" }, /has 3\. Use anova/],
    ["posthoc with two groups", { ...base, type: "compare_groups", group: "sex", variables: ["age"], posthoc: "tukey" }, /three or more groups/],
    ["one group left by filter", { ...base, type: "compare_groups", group: "sex", variables: ["age"], filter: [{ columnId: "sex", op: "==", value: "F" }] }, /fewer than two groups after the filter/],
    ["unknown filter level", { ...base, type: "describe", variables: ["age"], filter: [{ columnId: "sex", op: "==", value: "female" }] }, /no level "female"\. Its levels are "F", "M"/],
    ["outcome predicts itself", { ...base, type: "regression", family: "logistic", outcome: "infection", predictors: ["infection", "age"] }, /also a predictor/],
    ["time as predictor", { ...base, type: "regression", family: "cox", outcome: "infection", time: "followup_months", predictors: ["followup_months"] }, /follow-up time .* also a predictor/],
    ["cox without time", { ...base, type: "regression", family: "cox", outcome: "infection", predictors: ["age"] }, /needs "time"/],
    ["linear on yes/no", { ...base, type: "regression", family: "linear", outcome: "infection", predictors: ["age"] }, /Use family "logistic"/],
    ["logistic on measurement", { ...base, type: "regression", family: "logistic", outcome: "hb_post", predictors: ["age"] }, /exactly two values/],
    ["constant predictor", { ...base, type: "regression", family: "logistic", outcome: "infection", predictors: ["constant"] }, /same value in every patient/],
    ["bad reference level", { ...base, type: "regression", family: "logistic", outcome: "infection", predictors: ["site"], reference: { site: 9 } }, /no level "9"/],
    ["too few events", { ...base, type: "regression", family: "logistic", outcome: "death", predictors: ["age", "sex", "site", "asa_grade", "hb_pre"], multivariable: true }, /7 coefficients from only 6 events/],
    ["swapped time and event", { ...base, type: "survival", time: "death", event: "followup_months" }, /swapped/],
    ["roc on categories", { ...base, type: "roc", outcome: "infection", markers: ["site"] }, /unordered categories/],
    ["diagnostic on measurement", { ...base, type: "diagnostic", reference: "infection", tests: ["age"] }, /derive one from a cut-off/],
    ["rm anova on two", { ...base, type: "paired", measures: ["hb_pre", "hb_post"], test: "rm_anova" }, /three or more/],
    ["paired of different kinds", { ...base, type: "paired", measures: ["hb_pre", "infection"] }, /different kinds/],
    ["nominal correlation", { ...base, type: "correlation", variables: ["age", "site"] }, /unordered categories/],
    ["kappa on measurements", { ...base, type: "agreement", raters: ["hb_pre", "hb_post"], method: "kappa" }, /kappa needs categories/],
  ])("%s", (_name, spec, message) => {
    const errors = check(spec);
    expect(errors.join("\n")).toMatch(message);
    expect(errors.length).toBeLessThanOrEqual(2);
  });

  it("lets a univariable-only model run where the joint one cannot", () => {
    const spec: AnalysisSpec = { ...base, type: "regression", family: "logistic", outcome: "death", predictors: ["age", "sex", "site", "asa_grade", "hb_pre"], multivariable: false };
    expect(check(spec)).toEqual([]);
  });

  it("holds models to the runner's own limit of 5 events per coefficient", () => {
    const model = (predictors: string[]): AnalysisSpec => ({ ...base, type: "regression", family: "logistic", outcome: "death", predictors });
    expect(check(model(["age"]))).toEqual([]);
    expect(check(model(["age", "sex"])).join()).toMatch(/2 coefficients from only 6 events.*at most 1 coefficient/);
    const rare = { n: cohort.n, columns: cohort.columns.map((c) => (c.id === "death" ? { ...c, levels: c.levels?.map((l, i) => ({ ...l, count: i ? 3 : cohort.n - 3 })) } : c)) };
    expect(validatePlan(plan([model(["age"])]), rare).join()).toMatch(/too few for any model/);
  });

  it("refuses more coefficients than patients", () => {
    const small = { n: 6, columns: cohort.columns.map((c) => ({ ...c, present: Math.min(6, c.present) })) };
    const spec: AnalysisSpec = { ...base, type: "regression", family: "linear", outcome: "hb_post", predictors: ["age", "sex", "site"] };
    expect(validatePlan(plan([spec]), small).join()).toMatch(/4 coefficients cannot be estimated from 6 patients/);
  });
});

describe("derivations", () => {
  const use = (id: string): AnalysisSpec => ({ ...base, type: "describe", variables: [id] });
  it("accepts bands, flags and re-declared codes, and later use of earlier ones", () => {
    expect(
      check(use("band"), [
        derived("change", "continuous", "hb_post - hb_pre"),
        derived("improved", "binary", "if(change > 1, 1, 0)", noYes),
        derived("band", "ordinal", 'if(age < 40, "<40", "40+")', [{ value: "<40", label: "<40" }, { value: "40+", label: "40+" }]),
        derived("infected_death", "binary", "death == 1 and infection == 1"),
      ]),
    ).toEqual([]);
  });
  it.each<[string, Derivation, RegExp]>([
    ["unreadable", derived("x", "continuous", "age +"), /cannot use the expression/],
    ["unknown column", derived("x", "continuous", "hb_preop - hb_post"), /no column called "hb_preop"/],
    ["arithmetic on labels", derived("x", "continuous", "sex * 2"), /needs a number/],
    ["unknown label", derived("x", "binary", 'if(sex == "Woman", 1, 0)', noYes), /not a category of sex/],
    ["unknown code", derived("x", "binary", "if(site == 7, 1, 0)", noYes), /no level "7"/],
    ["value outside levels", derived("x", "binary", "if(age > 60, 2, 0)", noYes), /can give "2"/],
    ["level never given", derived("x", "nominal", 'if(age > 60, "old", "young")', [{ value: "old", label: "" }, { value: "young", label: "" }, { value: "mid", label: "" }]), /never gives it/],
    ["no levels", derived("x", "nominal", "site"), /must list its levels/],
    ["name taken", derived("age", "continuous", "hb_pre"), /already belongs/],
  ])("%s", (_name, derivation, message) => {
    expect(check(use(derivation.id), [derivation]).join("\n")).toMatch(message);
  });
  it("asks for the right order", () => {
    expect(check(use("y"), [derived("y", "continuous", "x + 1"), derived("x", "continuous", "age + 1")]).join()).toMatch(/derived later/);
  });
  it("spots an outcome defined by its predictor", () => {
    const anaemia = derived("anaemia", "binary", "if(hb_post < 11, 1, 0)", noYes);
    expect(check({ ...base, type: "regression", family: "logistic", outcome: "anaemia", predictors: ["hb_post", "age"] }, [anaemia]).join()).toMatch(/by definition.*Remove "hb_post"/);
    expect(check({ ...base, type: "regression", family: "logistic", outcome: "anaemia", predictors: ["age"] }, [anaemia])).toEqual([]);
  });
  it("allows a baseline as covariate for a change score", () => {
    const change = derived("change", "continuous", "hb_post - hb_pre");
    expect(check({ ...base, type: "regression", family: "linear", outcome: "change", predictors: ["hb_pre", "treatment_group"] }, [change])).toEqual([]);
  });
});

it("warns, without failing, when events per coefficient are low", () => {
  const spec: AnalysisSpec = { ...base, type: "regression", family: "logistic", outcome: "infection", predictors: ["age", "sex", "site", "asa_grade", "hb_pre"] };
  const issues = reviewPlan(plan([spec]), cohort);
  expect(issues.map((i) => i.severity)).toEqual(["warning"]);
});

it("reads a Dataset directly", () => {
  const dataset: Dataset = {
    name: "d",
    columns: [
      { id: "arm", label: "Arm", kind: "binary", levels: [{ value: "x", label: "x" }, { value: "y", label: "y" }], missing: 0, sourceIndex: 0 },
      { id: "score", label: "Score", kind: "continuous", missing: 0, sourceIndex: 1 },
    ],
    rows: [{ arm: "x", score: 1 }, { arm: "x", score: 2 }],
  };
  const spec: AnalysisSpec = { ...base, type: "compare_groups", group: "arm", variables: ["score"] };
  expect(validatePlan(plan([spec]), dataset).join()).toMatch(/fewer than two groups/);
});

describe("a category that does not exist", () => {
  const named = (...values: string[]) => values.map((value) => ({ value, label: value }));
  const use = (id: string): AnalysisSpec => ({ ...base, type: "describe", variables: [id] });
  it("is refused as a level of a column that hands on the recorded categories", () => {
    const arm = derived("arm", "nominal", 'if(age > 80, NA, treatment_group)', named("A", "C"));
    expect(check(use("arm"), [arm]).join()).toMatch(/level "C" is listed, but the expression never gives it\. It gives "A", "B"/);
    expect(check(use("arm"), [{ ...arm, levels: named("A", "B") }])).toEqual([]);
  });
  it("is refused among the patients whose values give a cut-off", () => {
    const cut = (value: string): Derivation => ({ ...derived("old", "binary", "age"), cut: { at: "median", among: [{ columnId: "sex", op: "==", value }] } });
    expect(check(use("old"), [cut("Female")]).join()).toMatch(/"sex" has no level "Female"/);
    expect(check(use("old"), [cut("F")])).toEqual([]);
  });
  it("is not claimed when the profile leaves rare categories out", () => {
    const profile = asProfile(cohort);
    const rare = { ...profile, columns: profile.columns.map((c) => (c.id === "site" ? { ...c, hiddenLevels: { levels: 1, patients: 2 } } : c)) };
    const site = { ...derived("place", "nominal", "site"), levels: [1, 2, 3, 4].map((value) => ({ value, label: `Site ${value}` })) };
    expect(validatePlan(plan([use("place")], [site]), rare)).toEqual([]);
    expect(validatePlan(plan([use("place")], [site]), profile).join()).toMatch(/level "4"/);
  });
});

describe("parsePlan", () => {
  const good = plan([{ ...base, type: "describe", variables: ["age"] }]);
  it("reads fenced JSON and treats null as absent", () => {
    const reply = `Here it is:\n\`\`\`json\n${JSON.stringify({ ...good, studyTitle: null })}\n\`\`\``;
    expect(parsePlan(reply)).toEqual({ ok: true, plan: good });
  });
  it("reports unknown fields, bad values and truncated replies", () => {
    const bad = { ...good, analyses: [{ ...base, type: "regression", family: "logit", outcome: "x", predictors: [], covariates: ["age"] }] };
    const parsed = parsePlan(JSON.stringify(bad));
    expect(parsed.ok ? "" : parsed.errors.join("\n")).toMatch(/analyses\.0\.family[\s\S]*covariates/);
    expect(parsePlan('{"question": "q", "x": {}').ok).toBe(false);
    expect(parsePlan("I cannot help").ok).toBe(false);
  });
});
