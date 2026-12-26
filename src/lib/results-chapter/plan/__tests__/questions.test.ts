import { describe, expect, it, vi } from "vitest";
import type { AnalysisPlan, AnalysisSpec } from "../../types";
import { autoPlan } from "../autoplan";
import type { PlanContext } from "../context";
import { makePlan } from "../planLoop";
import { applyCovariates, MAX_QUESTIONS, provisionalResults, tidyQuestions, withQuestions, type PlanQuestion } from "../questions";
import { validatePlan } from "../schema";
import { asProfile, category, cohort, numeric, plan, yesNo } from "./fixtures";

const coded: PlanContext = {
  n: 100,
  columns: [numeric("age"), category("arm", [1, 2], { kind: "binary" }), category("death", [1, 2], { kind: "binary" }), category("relapse", [1, 2], { kind: "binary" }), category("mna_cat", [1, 2, 3]), category("grade", [1, 2, 3], { kind: "ordinal" }), numeric("months")],
};
const compare: AnalysisSpec = { id: "table1", type: "compare_groups", title: "Age by arm", group: "arm", variables: ["age", "months"] };
const died: AnalysisSpec = { id: "risk", type: "regression", title: "Factors associated with death", family: "logistic", outcome: "death", predictors: ["arm", "age"] };
const ask = (id: string, extra: Partial<PlanQuestion> = {}): PlanQuestion => ({ id, question: `About ${id}?`, options: ["a", "b"], assumed: "a", ...extra });
const ids = (p: AnalysisPlan) => p.questions.map((q) => q.id);

describe("code meanings", () => {
  it("are asked for groups and outcomes, not for columns that are only listed", () => {
    const made = withQuestions(plan([compare, died]), coded);
    expect(ids(made)).toEqual(["codes_arm", "codes_death"]);
    expect(made.questions[1]).toMatchObject({ options: ["1 = No, 2 = Yes", "1 = Yes, 2 = No", "They mean something else", "I am not sure"] });
    expect(ids(withQuestions(plan([{ ...compare, group: "grade" }]), coded))).toEqual([]);
  });
  it("share one question when several yes/no columns share the codes", () => {
    const made = withQuestions(plan([died, { ...died, id: "risk2", outcome: "relapse", predictors: ["age"] }]), coded);
    expect(ids(made)).toEqual(["codes_death", "codes_arm"]);
    // Two unnamed arms are not no and yes.
    expect(made.questions[1].options).toEqual(["I will name each code", "I am not sure"]);
    expect(made.questions[0].question).toContain('"death", "relapse"');
  });
  it("are asked when the plan puts names on codes, but not when Methods give the key", () => {
    const named = plan([{ ...compare, group: "nutrition" }], [{ id: "nutrition", label: "Nutrition", kind: "nominal", expression: 'if(mna_cat == 1, "low", if(mna_cat == 2, "mid", "good"))', levels: [{ value: "low", label: "Malnourished" }, { value: "mid", label: "At risk" }, { value: "good", label: "Normal" }] }]);
    expect(validatePlan(named, coded)).toEqual([]);
    expect(ids(withQuestions(named, coded))).toEqual(["codes_mna_cat"]);
    expect(ids(withQuestions(named, coded, { text: "The mna cat was coded 1 = malnourished, 2 = at risk, 3 = normal." }))).toEqual([]);
    expect(provisionalResults(withQuestions(named, coded), coded)).toMatchObject([{ questionId: "codes_mna_cat", analyses: ["table1"] }]);
  });
  it("are not taken as asked when a question only mentions a code", () => {
    const own = ask("subgroups", { question: 'Only 25 patients have code 1 in "arm". Show them separately?' });
    const made = withQuestions({ ...plan([compare]), questions: [own, ask("codes_months", { question: "How is time coded?" })] }, coded);
    expect(ids(made)).toEqual(["codes_months", "codes_arm", "subgroups"]);
    expect(made.questions[0].options).toEqual(["a", "b", "I am not sure"]);
  });
  it("keep results provisional until somebody who knows confirms them", () => {
    const made = withQuestions(plan([compare, died, { id: "ages", type: "describe", title: "Age", variables: ["age"] }]), coded);
    expect(provisionalResults(made, coded)).toMatchObject([{ questionId: "codes_arm", analyses: ["table1", "risk"] }, { questionId: "codes_death", analyses: ["risk"] }]);
    expect(provisionalResults(made, coded, { codes_arm: "I am not sure", codes_death: "1 = No, 2 = Yes" }).map((p) => p.questionId)).toEqual(["codes_arm"]);
    expect(provisionalResults(made, coded, { codes_arm: "Not known yet, keep the codes 1 and 2", codes_death: "1 = Yes" }).map((p) => p.questionId)).toEqual(["codes_arm"]);
  });
});

describe("numbers that may be an order or kinds", () => {
  const site: PlanContext = { n: 100, columns: [category("group", ["A", "B"], { kind: "binary" }), category("job", [1, 2, 3])] };
  const spec: AnalysisSpec = { ...compare, group: "group", variables: ["job"] };
  it("are asked about last, unless the test is named or the answer is in", () => {
    const made = withQuestions({ ...plan([spec]), questions: [ask("q")] }, site);
    expect(ids(made)).toEqual(["q", "order_job"]);
    expect(provisionalResults(made, site)).toEqual([]);
    expect(ids(withQuestions(plan([{ ...spec, tests: { job: "chi_square" } }]), site))).toEqual([]);
    expect(ids(withQuestions(plan([spec]), site, { answers: [{ question: made.questions[1].question, answer: "Steps in order" }] }))).toEqual([]);
  });
});

describe("withQuestions", () => {
  it("puts codes first and stops at six", () => {
    const made = withQuestions({ ...plan([compare]), questions: Array.from({ length: 8 }, (_, i) => ask(`q${i}`)) }, coded);
    expect(ids(made)).toEqual(["codes_arm", "q0", "q1", "q2", "q3", "q4"]);
    expect(made.questions).toHaveLength(MAX_QUESTIONS);
  });
  it("offers the covariates of the main model as a list of columns", () => {
    const made = withQuestions(plan([{ id: "t", type: "compare_groups", title: "Table 1", group: "treatment_group", variables: ["age", "sex", "site"] }, { ...died, outcome: "infection", predictors: ["treatment_group", "age"] }]), cohort, { covariates: true });
    expect(made.questions[0]).toEqual(expect.objectContaining({ id: "covariates_risk", multiple: true, options: ["age", "sex", "site"], assumed: "age" }));
    const changed = applyCovariates(made, cohort, "covariates_risk", "sex; site");
    expect(changed.analyses[1]).toMatchObject({ predictors: ["treatment_group", "sex", "site"], multivariable: true });
    expect(applyCovariates(made, cohort, "covariates_risk", "").analyses[1]).toMatchObject({ predictors: ["treatment_group"], multivariable: false });
    expect(validatePlan(changed, cohort)).toEqual([]);
  });
  it("comes with the basic plan too", () => {
    const made = autoPlan(cohort, "Effect of treatment group on infection after surgery");
    expect(ids(made)).toEqual(["main_group", "main_outcome", "covariates_model", "order_site"]);
    expect(made.analyses).toContainEqual(expect.objectContaining({ id: "patients_by_outcome", group: "infection" }));
    expect(validatePlan(made, cohort)).toEqual([]);
  });
});

describe("the form of a question", () => {
  it("is refused when a choice holds the separator or an unknown assumption", () => {
    const bad = { ...plan([compare]), questions: [ask("m", { multiple: true, options: ["age; sex", "site"], assumed: "bmi" })] };
    expect(validatePlan(bad, coded).join("\n")).toMatch(/contains ";"[\s\S]*"bmi", which is not among its options/);
  });
  it("is mended when a model slips", () => {
    const [one, two, three] = tidyQuestions([ask("m", { multiple: true, options: ["Age; years", "Sex"], assumed: "Age; years; Sex" }), ask("m", { assumed: "c" }), ask("n", { multiple: true, assumed: "" })]);
    expect(one).toMatchObject({ options: ["Age, years", "Sex"], assumed: "Age, years; Sex" });
    expect(two).toMatchObject({ id: "m_2", options: ["c", "a", "b"] });
    expect(validatePlan({ ...plan([compare]), questions: [one, two, three] }, coded)).toEqual([]);
  });
});

describe("the second round", () => {
  const draft = { ...plan([compare, died]), questions: [ask("codes_arm", { question: 'What do the codes in "arm" stand for?', options: ["1 = drug, 2 = placebo", "1 = placebo, 2 = drug", "I am not sure"], assumed: "1 = drug, 2 = placebo" }), ask("codes_death", { question: 'What do the codes in "death" stand for?' }), ask("strata", { multiple: true, options: ["By sex", "By site"], assumed: "" })] };
  const input = { question: "Does the drug prevent death?", profile: asProfile(coded), draft, answers: [{ question: 'What do the codes in "arm" stand for?', answer: "1 = placebo, 2 = drug" }, { question: "About strata?", answer: "By sex; By age" }] };

  it("sends the draft and the answers, and keeps the questions on the page standing on them", async () => {
    const call = vi.fn((_system: string, _user: string) => Promise.resolve(JSON.stringify({ ...plan([compare, died]), questions: [ask("codes_arm")] })));
    const result = await makePlan(input, call);
    const user = call.mock.calls[0][1];
    expect(user).toContain("<your_draft_plan>");
    expect(user).toContain("A: 1 = placebo, 2 = drug");
    expect(user).toContain("obeys every answer");
    expect(ids(result.plan)).toEqual(["codes_arm", "codes_death", "strata"]);
    expect(result.plan.questions[0].assumed).toBe("1 = placebo, 2 = drug");
    expect(result.plan.questions[2]).toMatchObject({ options: ["By sex", "By site", "By age"], assumed: "By sex; By age" });
    // The arm is confirmed; what death's codes mean is still open.
    expect(result.provisional).toMatchObject([{ questionId: "codes_death", analyses: ["risk"] }]);
  });
  it("reads \"None of these\" as an empty choice", async () => {
    const result = await makePlan({ ...input, answers: [{ question: "About strata?", answer: "None of these" }] }, () => Promise.resolve(JSON.stringify(plan([compare]))));
    expect(result.plan.questions.find((q) => q.id === "strata")).toMatchObject({ options: ["By sex", "By site"], assumed: "" });
  });
  it("marks a first plan provisional", async () => {
    const result = await makePlan({ question: input.question, profile: input.profile }, () => Promise.resolve(JSON.stringify(plan([compare]))));
    expect(result.provisional).toMatchObject([{ questionId: "codes_arm", analyses: ["table1"] }]);
  });
});

it("the basic plan never explains the column that only names the groups", () => {
  const made = autoPlan({ n: 100, columns: [category("group", [0, 1], { kind: "binary" }), numeric("crp"), numeric("pct")] }, "Which markers predict bacterial infection?");
  expect(made.analyses.map((a) => a.type)).toEqual(["describe", "compare_groups"]);
  expect(made.primaryOutcome).toBeUndefined();
});
it("a filter on a blank is explained", () => {
  expect(validatePlan(plan([{ ...compare, group: "treatment_group", variables: ["age"], filter: [{ columnId: "sex", op: "!=", value: "NA" }] }]), cohort).join()).toContain('op "notMissing"');
});

it("a test named for a mixed table goes to the variables it suits", async () => {
  const spec: AnalysisSpec = { ...compare, group: "treatment_group", variables: ["age", "sex"], test: "student_t" };
  const made = await makePlan({ question: "q", profile: asProfile(cohort) }, () => Promise.resolve(JSON.stringify(plan([spec, { ...spec, id: "t2", variables: ["age"] }]))));
  expect(made.plan.analyses[0]).toMatchObject({ test: "auto", tests: { age: "student_t" } });
  expect(made.plan.analyses[1]).toMatchObject({ test: "student_t" });
});

describe("newer settings", () => {
  const errors = (spec: AnalysisSpec) => validatePlan(plan([spec]), cohort).join("\n");
  it("accepts them where they fit", () => {
    expect(errors({ ...compare, group: "treatment_group", variables: ["age", "sex"], tests: { age: "mann_whitney", sex: "fisher" } })).toBe("");
    expect(errors({ id: "c", type: "correlation", title: "c", variables: ["hb_pre"], with: ["hb_post"], by: "sex" })).toBe("");
    expect(errors({ ...died, outcome: "infection", predictors: ["treatment_group", "age", "site"], keep: ["treatment_group"], select: { below: 0.1 } })).toBe("");
    expect(errors({ ...died, outcome: "death", predictors: ["treatment_group", "age"], firth: true })).toBe("");
    expect(errors({ id: "s", type: "survival", title: "s", time: "followup_months", event: "infection", ratePer: 1000 })).toBe("");
    expect(errors({ id: "r", type: "roc", title: "r", outcome: "infection", markers: ["age"], models: [{ label: "Both", predictors: ["age", "hb_pre"] }] })).toBe("");
  });
  it("explains what is wrong with them otherwise", () => {
    expect(errors({ ...compare, group: "site", variables: ["age", "sex"], tests: { age: "student_t", sex: "anova", bmi: "fisher" } })).toMatch(/compares two groups[\s\S]*anova does not fit "sex"[\s\S]*"bmi", which is not among/);
    expect(errors({ id: "c", type: "correlation", title: "c", variables: ["hb_pre", "sex"], by: "sex" })).toMatch(/both a correlated variable and the grouping/);
    expect(errors({ ...died, outcome: "death", predictors: ["age"], family: "poisson", firth: true, keep: ["bmi"], select: { below: 5 } })).toMatch(/"keep" names "bmi"[\s\S]*P value[\s\S]*logistic regression only/);
    expect(errors({ ...died, outcome: "death", predictors: ["treatment_group", "age"] })).toMatch(/fewer than 5 events/);
    expect(errors({ id: "r", type: "roc", title: "r", outcome: "infection", markers: ["age"], models: [{ label: "Bad", predictors: ["infection", "nope"] }] })).toMatch(/"nope" does not exist[\s\S]*outcome is a predictor/);
  });
});

it("a yes/no column with words needs no question", () => {
  expect(withQuestions(plan([{ ...died, outcome: "infection", predictors: ["age"] }]), { n: 100, columns: [numeric("age"), yesNo("infection")] }).questions).toEqual([]);
});
