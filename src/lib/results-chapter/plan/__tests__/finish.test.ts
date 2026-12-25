import { describe, expect, it, vi } from "vitest";
import type { AnalysisSpec, Derivation } from "../../types";
import { addToPlan, asDrafted, dropInventedNorms, followReporting, keepRecordedValues, missingSettings } from "../finish";
import { makePlan } from "../planLoop";
import { validatePlan } from "../schema";
import { asProfile, cohort, numeric, plan } from "./fixtures";

const silent = { text: "Does treatment group affect haemoglobin?" };
const clean: Derivation = { id: "hb_ok", label: "Hb, values above 25 set to missing", kind: "continuous", expression: "if(hb_post > 25, NA, hb_post)" };
const drop: Derivation = { id: "hb_drop", label: "Fall in Hb", kind: "continuous", expression: "hb_pre - hb_ok" };
const table: AnalysisSpec = {
  id: "t1", type: "compare_groups", title: "Haemoglobin by group", group: "treatment_group", variables: ["age", "hb_ok"],
  tests: { hb_ok: "welch_t" }, rationale: "Compares the arms. A value above 25 is an entry error and is left out.",
};
const model: AnalysisSpec = { id: "m1", type: "regression", title: "Model", family: "logistic", outcome: "infection", predictors: ["age", "sex", "treatment_group"], univariable: true, multivariable: true };

describe("keepRecordedValues", () => {
  const messy = plan([table], [clean, drop]);
  it("analyses the values as recorded, says so, and repeats the analysis without them", () => {
    const kept = keepRecordedValues(messy, cohort, silent);
    expect(kept.analyses).toHaveLength(2);
    expect(kept.analyses[0]).toMatchObject({ variables: ["age", "hb_post"], tests: { hb_post: "welch_t" }, rationale: "Compares the arms." });
    expect(kept.analyses[0].title).toContain("as recorded, including some that look impossible");
    expect(kept.analyses[1]).toMatchObject({ id: "t1_checked", variables: ["hb_ok"] });
    expect(validatePlan(kept, cohort)).toEqual([]);
  });
  it("keeps a change made from cleaned values, beside a twin made from the recorded ones", () => {
    const change: AnalysisSpec = { ...table, id: "t2", variables: ["hb_fall"], tests: undefined };
    const fall = { ...drop, id: "hb_fall", label: "Fall in Hb (impossible value set to missing)" };
    const kept = keepRecordedValues(plan([change], [clean, fall]), cohort, silent);
    expect(kept.derivations.slice(1)).toEqual([fall, { ...fall, id: "hb_fall_recorded", label: "Fall in Hb", expression: "hb_pre - hb_post" }]);
    expect(kept.analyses).toMatchObject([{ id: "t2", variables: ["hb_fall_recorded"] }, { id: "t2_checked", variables: ["hb_fall"] }]);
    expect(validatePlan(kept, cohort)).toEqual([]);
    const draft = asDrafted(kept, cohort);
    expect(draft.derivations).toEqual([clean, fall]);
    expect(draft.analyses).toMatchObject([{ id: "t2", title: table.title, variables: ["hb_fall"] }]);
  });
  it("leaves a plan alone that already does what the resident chose, and names the values in the title", () => {
    const answers = [{ question: '"hb post" goes up to 90. What should be done?', answer: "Keep them as recorded, and repeat the analysis without them" }];
    const raw: AnalysisSpec = { ...table, id: "t0", variables: ["hb_post"], tests: undefined };
    const own = keepRecordedValues(plan([raw, { ...table, title: "Without them" }], [clean]), cohort, { ...silent, answers });
    expect(own.analyses).toMatchObject([{ title: "Haemoglobin by group (as recorded, including values that look impossible)" }, { title: "Without them", variables: ["age", "hb_ok"] }]);
    expect(asDrafted(own, cohort).analyses[0].title).toBe(raw.title);
  });
  it("goes back to the model's draft, and forward again to the same plan", () => {
    const kept = keepRecordedValues(messy, cohort, silent);
    const draft = asDrafted(kept, cohort);
    expect(draft.analyses).toMatchObject([{ id: "t1", title: table.title, variables: ["age", "hb_ok"] }]);
    expect(keepRecordedValues(draft, cohort, silent).analyses).toEqual(kept.analyses);
  });
  it("leaves values out when the Methods or an answer say so", () => {
    expect(keepRecordedValues(messy, cohort, { text: "Implausible values of hb post were removed." })).toBe(messy);
    expect(keepRecordedValues(messy, cohort, { ...silent, answers: [{ question: 'What about "hb post" above 25?', answer: "Treat them as missing" }] })).toBe(messy);
  });
  it("offers to keep the values, and that choice stands", () => {
    const asks = { ...messy, questions: [{ id: "q", question: '"hb post" goes up to 90, which is impossible. What should be done?', options: ["Treat as missing"], assumed: "Treat as missing" }] };
    const [question] = keepRecordedValues(asks, cohort, silent).questions;
    expect(question.assumed).toMatch(/^Keep them as recorded/);
    expect(question.options).toEqual([question.assumed, "Treat as missing"]);
    expect(keepRecordedValues(asks, cohort, { ...silent, answers: [{ question: question.question, answer: question.assumed }] }).analyses).toHaveLength(2);
  });
  it.each(["if(hb_post == 99, NA, hb_post)", "if(hb_post > 0, hb_post, NA)", "if(hb_post == 0, NA, hb_post)", "if(hb_post >= 999, NA, hb_post)"])("does not touch codes for missing or 'users only': %s", (expression) => {
    const own = plan([table], [{ ...clean, expression }]);
    expect(keepRecordedValues(own, cohort, silent)).toBe(own);
  });
  it("does not repeat an analysis that the plan already has both ways", () => {
    const raw: AnalysisSpec = { ...table, id: "t0", variables: ["age", "hb_post"], tests: { hb_post: "welch_t" } };
    const both = plan([raw, table], [clean]);
    expect(keepRecordedValues(both, cohort, silent).analyses).toEqual(both.analyses);
  });
});

describe("followReporting", () => {
  const skewed = { ...cohort, columns: cohort.columns.map((c) => (c.id === "followup_months" ? numeric(c.id, { median: 6 }) : { ...c, median: c.kind === "continuous" ? 45 : undefined })) };
  const summaries = (variables: string[], text: string, answers?: { question: string; answer: string }[]) =>
    followReporting(plan([{ id: "d", type: "describe", title: "D", variables }]), skewed, { text, answers }).analyses[0];
  it("prints means and medians for a skewed measurement when nobody said how", () => {
    expect(summaries(["age", "followup_months"], "What predicts death?")).toMatchObject({ summary: "both" });
    expect(summaries(["age"], "What predicts death?")).not.toHaveProperty("summary");
  });
  it("follows the Methods and the answer", () => {
    expect(summaries(["followup_months"], "Data are given as median and IQR.")).not.toHaveProperty("summary");
    const question = "How does your thesis report measurements?";
    expect(summaries(["followup_months"], "What?", [{ question, answer: "Mean and SD, with t tests" }])).toMatchObject({ summary: "mean_sd" });
    const correlated = plan([{ id: "c", type: "correlation", title: "C", variables: ["age", "followup_months"], method: "auto" }]);
    expect(followReporting(correlated, skewed, { text: "", answers: [{ question, answer: "Median and IQR" }] }).analyses[0]).toMatchObject({ method: "spearman" });
  });
});

describe("settings named in the Methods", () => {
  it("asks once more only when one is named and not used", async () => {
    const reply = JSON.stringify(plan([model]));
    const queue = [reply, JSON.stringify({ change: [{ id: "m1", backward: { by: "p", removeAbove: 0.1 } }] })];
    const call = vi.fn(() => Promise.resolve(queue.shift() ?? ""));
    const input = { question: "What predicts infection?", profile: asProfile(cohort), methods: "Backward elimination was used, with removal at P > 0.10." };
    const result = await makePlan(input, call);
    expect(result).toMatchObject({ source: "model", calls: 2 });
    expect(result.plan.analyses[0]).toMatchObject({ backward: { by: "p", removeAbove: 0.1 } });
    const plain = vi.fn(() => Promise.resolve(reply));
    await makePlan({ ...input, methods: "Logistic regression. Data are median and IQR." }, plain);
    expect(plain).toHaveBeenCalledTimes(1);
  });
  it("keeps the plan when the extra request fails or returns something unusable", async () => {
    const input = { question: "What predicts infection?", profile: asProfile(cohort), methods: "Stepwise logistic regression." };
    let n = 0;
    const result = await makePlan(input, () => ((n += 1) === 1 ? Promise.resolve(JSON.stringify(plan([model]))) : Promise.reject(new Error("down"))));
    expect(result).toMatchObject({ source: "model", plan: { analyses: [{ id: "m1" }] } });
    expect(addToPlan(plan([model]), "no JSON here", cohort).added).toEqual([]);
    expect(addToPlan(plan([model]), JSON.stringify({ extend: [{ id: "m1", variables: ["nope"] }], change: [{ id: "zz", backward: { by: "aic" } }] }), cohort).plan.analyses).toEqual([model]);
  });
  it("notices cut-offs at the median, but not a median that only describes", () => {
    expect(missingSettings(plan([table], [clean]), { text: "Patients were divided at the median age." })).toHaveLength(1);
    expect(missingSettings(plan([table], [clean]), { text: "Values are median and interquartile range." })).toEqual([]);
  });
  it("takes out a published value that nobody gave", () => {
    const spec: AnalysisSpec = { id: "n", type: "describe", title: "N", variables: ["age"], norms: { age: { value: 50 }, hb_pre: { value: 13.5 } } };
    expect(dropInventedNorms(plan([spec]), { text: "Haemoglobin was compared with the published mean of 13.5 g/dL." }).analyses[0]).toMatchObject({ norms: { hb_pre: { value: 13.5 } } });
    expect(dropInventedNorms(plan([spec]), silent).analyses[0]).not.toHaveProperty("norms");
  });
});

describe("checks on the new fields", () => {
  const errors = (analyses: AnalysisSpec[], derivations: Derivation[] = []) => validatePlan(plan(analyses, derivations), cohort).join("\n");
  const byAge: AnalysisSpec = { id: "g", type: "compare_groups", title: "G", group: "age_group", variables: ["hb_pre"] };
  const cut: Derivation = { id: "age_group", label: "Age group", kind: "ordinal", expression: "age", cut: { at: "tertiles" } };
  it("accepts groups cut from the sample and refuses impossible ones", () => {
    expect(errors([byAge], [cut])).toBe("");
    expect(errors([byAge], [{ ...cut, kind: "binary" }])).toContain('kind "ordinal"');
    expect(errors([byAge], [{ ...cut, cut: { at: "mean_sd" } }])).toContain('needs "sd"');
    expect(errors([byAge], [{ ...cut, levels: [{ value: "young", label: "young" }] }])).toContain("1, 2, 3");
  });
  it("wants a level and a proportion for the published value of a category", () => {
    const norm = (value: number, level?: number): AnalysisSpec => ({ id: "d", type: "describe", title: "D", variables: ["infection"], norms: { infection: { value, level, source: "registry" } } });
    expect(errors([norm(0.2, 1)])).toBe("");
    expect(errors([norm(20, 1)])).toContain("between 0 and 1");
    expect(errors([norm(0.2)])).toContain('which "level"');
  });
  it("allows backward selection for logistic and cox models only", () => {
    expect(errors([{ ...model, backward: { by: "aic" } }])).toBe("");
    expect(errors([{ ...model, family: "linear", outcome: "hb_post", backward: { by: "aic" } }])).toContain("logistic and cox models only");
    expect(errors([{ ...model, backward: { by: "p", removeAbove: 10 } }])).toContain("is a P value");
  });
});
