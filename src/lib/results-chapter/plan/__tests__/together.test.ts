import { describe, expect, it, vi } from "vitest";
import type { AnalysisSpec, Derivation } from "../../types";
import { gapNotes, mergedLeftOut, readLeftOut, withoutNews } from "../coverage";
import { makePlan } from "../planLoop";
import { modelsAsAdditions, together, withoutUnaskedModels, withTrends } from "../together";
import { asProfile, category, cohort, plan } from "./fixtures";

type Compare = Extract<AnalysisSpec, { type: "compare_groups" }>;
const compare = (id: string, variables: string[], extra: Partial<Compare> = {}): Compare => ({ id, type: "compare_groups", title: id, objective: "Memory by group", group: "treatment_group", variables, ...extra });
const model: Extract<AnalysisSpec, { type: "regression" }> = { id: "m", type: "regression", family: "logistic", title: "Factors", outcome: "infection", predictors: ["treatment_group", "age"] };

describe("one table", () => {
  it("joins the same comparison of further items and keeps each test", () => {
    const { analyses } = together(plan([compare("a", ["age"], { test: "student_t" }), compare("b", ["hb_pre"], { test: "mann_whitney" })]));
    expect(analyses).toEqual([expect.objectContaining({ id: "a", title: "Memory by group", variables: ["age", "hb_pre"], tests: { age: "student_t", hb_pre: "mann_whitney" } })]);
    expect(analyses[0]).not.toHaveProperty("test");
  });
  it.each([
    ["another summary", { summary: "mean_sd" }],
    ["other patients", { filter: [{ columnId: "sex", op: "==", value: "F" }] }],
    ["another section", { objective: "Mood by group" }],
    ["a table of characteristics", { title: "Baseline characteristics" }],
    ["the same item", { variables: ["age"] }],
  ] satisfies [string, Partial<Compare>][])("keeps apart: %s", (_, extra) => {
    expect(together(plan([compare("a", ["age"]), compare("b", ["hb_pre"], extra)])).analyses).toHaveLength(2);
  });
});

describe("trends", () => {
  const context = { ...cohort, columns: [...cohort.columns, category("period", ["2001-2005", "2006-2010", "2011-2015"]), category("ward", ["x", "y", "z"])] };
  const by = (group: string, ordered?: boolean) => plan([compare("a", ["age"], { group, ...(ordered === undefined ? {} : { ordered }) })]);
  const trend = (p: ReturnType<typeof by>, text = "") => (withTrends(p, context, text).analyses[0] as Compare).ordered;
  it("are asked for when the text names one and the groups have an order", () => {
    expect(trend(by("asa_grade"), "A test for trend was used")).toBe(true);
    expect(trend(by("period"), "trends over time")).toBe(true);
    expect(trend(by("asa_grade"))).toBeUndefined();
    expect(trend(by("asa_grade", true))).toBe(true);
  });
  it("are never asked for numbered places, whatever kind they have, but are for numbered stages", () => {
    const named = (word: string, kind: "nominal" | "ordinal") => ({ ...context, columns: [...context.columns, category("x", [1, 10, 12], { kind, levels: [1, 10, 12].map((n) => ({ value: n, label: `${word} ${n}`, count: 20 })) })] });
    const ordered = (word: string, kind: "nominal" | "ordinal") => (withTrends(by("x", true), named(word, kind), "trend").analyses[0] as Compare).ordered;
    expect([ordered("Ward", "ordinal"), ordered("Ward", "nominal"), ordered("Hospital", "ordinal"), ordered("Method", "nominal")]).toEqual([undefined, undefined, undefined, undefined]);
    expect(ordered("Stage", "nominal")).toBe(true);
  });
  it("are dropped where there is no order or only two groups", () => {
    for (const group of ["ward", "site", "treatment_group"]) expect(trend(by(group, true), "trend")).toBeUndefined();
  });
  it("make a new category that the plan calls ordered ordinal", () => {
    const d: Derivation = { id: "sev", label: "Severity", kind: "nominal", expression: "x", levels: ["Mild", "Moderate", "Severe"].map((value) => ({ value, label: value })) };
    const now = withTrends({ ...by("sev", true), derivations: [d] }, context, "");
    expect(now.derivations[0].kind).toBe("ordinal");
    expect(now.analyses[0]).toMatchObject({ ordered: true });
  });
});

describe("adjusted models", () => {
  const question = { id: "covariates_m", question: "Which?", options: ["age"], assumed: "age", multiple: true };
  const draft = { ...plan([compare("a", ["infection"]), model]), questions: [question] };
  it("go when the Methods describe none, and the question stays with nothing assumed", () => {
    const now = withoutUnaskedModels(draft, { question: "Is infection related to treatment?", methods: "Groups were compared with the chi-square test." }, cohort);
    expect(now.analyses.map((a) => a.id)).toEqual(["a"]);
    expect(now.questions).toEqual([expect.objectContaining({ id: "adjust_m", assumed: "", multiple: true, options: ["age"] })]);
  });
  it("leave the plain estimate where no other analysis gives it", () => {
    const now = withoutUnaskedModels({ ...draft, analyses: [model] }, { question: "Is infection related to treatment?", methods: "Chi-square test." }, cohort);
    expect(now.analyses).toEqual([expect.objectContaining({ predictors: ["treatment_group"], univariable: true, multivariable: false })]);
  });
  it("stay when the Methods or an answer name one", () => {
    expect(withoutUnaskedModels(draft, { question: "q", methods: "Multivariable logistic regression was used." }, cohort)).toBe(draft);
    expect(withoutUnaskedModels(draft, { question: "q", methods: "Chi-square test.", answers: [{ question: "Should the comparison also be adjusted?", answer: "age" }] }, cohort)).toBe(draft);
    expect(withoutUnaskedModels(draft, { question: "q", methods: "Chi-square test.", answers: [{ question: "Which factors should the adjusted model allow for?", answer: "This has not been decided; I leave the factors to the statistician." }] }, cohort).analyses).toHaveLength(1);
    expect(withoutUnaskedModels(draft, { question: "q", methods: undefined }, cohort)).toBe(draft);
  });
  it("are not asked for by the word \"or\"", () => {
    expect(withoutUnaskedModels(draft, { question: "Is infection more common with one treatment or the other?", methods: "Chi-square or Fisher's exact test.", answers: [{ question: "By age or sex?", answer: "Age" }] }, cohort).analyses.map((a) => a.id)).toEqual(["a"]);
    expect(withoutUnaskedModels(draft, { question: "q", methods: "ORs with 95% CI were given." }, cohort)).toBe(draft);
  });
  it("do not slip into a revision on an answer that settles nothing", () => {
    const asked = { question: "What are the risk factors of infection?", methods: "Chi-square test.", answers: [{ question: "Which factors should a model include?", answer: "Not decided, I leave it to the statistician." }] };
    expect(withoutUnaskedModels(draft, { ...asked, draft: plan([compare("a", ["infection"])]) }, cohort).analyses.map((a) => a.id)).toEqual(["a"]);
    expect(withoutUnaskedModels(draft, { ...asked, draft }, cohort)).toBe(draft);
  });
  it("say that they are an addition when nobody gave Methods", () => {
    const now = modelsAsAdditions(draft, { question: "Is infection related to treatment?" }, cohort);
    expect(now.analyses[1]).toMatchObject({ univariable: true, rationale: expect.stringContaining("not by your protocol") });
    expect(modelsAsAdditions(now, { question: "Is infection related to treatment?" }, cohort)).toEqual(now);
  });
});

describe("what is left out", () => {
  const none = { id: "bmi", question: "The sheet has no column for BMI. Should it be left out?", options: ["Leave it out", "I will add it to the sheet"], assumed: "Leave it out" };
  it("is listed and not asked when the sheet cannot carry it", () => {
    const { plan: now, leftOut } = withoutNews({ ...plan([]), questions: [none, { ...none, id: "real", options: ["Leave it out", "Use weight instead"] }] });
    expect(now.questions.map((q) => q.id)).toEqual(["real"]);
    expect(leftOut).toEqual([{ what: "The sheet has no column for BMI", why: expect.stringContaining("no column") }]);
  });
  it("is noted for the extra request when the text names it", () => {
    const notes = gapNotes(plan([compare("a", ["age"]), model]), cohort, "Pearson's chi-square test and Spearman correlation were used. Models were adjusted for age, sex and Hb pre.", []);
    expect(notes).toHaveLength(2);
    expect(notes[0]).toContain("correlation");
    expect(notes[1]).toContain('"sex" (sex), "hb pre" (hb_pre)');
    expect(gapNotes(plan([]), cohort, "Spearman correlation", [{ what: "Spearman correlation", why: "One measurement only" }])).toEqual([]);
  });
  it("is not lost when the plan is revised", async () => {
    const draft = plan([compare("a", ["age"])]);
    const leftOut = [{ what: "Survival", why: "No follow-up time" }];
    const revise = (reply: AnalysisSpec[]) => makePlan({ question: "Is age related to treatment?", methods: "t test", profile: asProfile(cohort), draft, leftOut, answers: [{ question: "q", answer: "a" }] }, (_, user) => { expect(user).toContain("Survival: No follow-up time"); return Promise.resolve(JSON.stringify({ ...plan(reply), leftOut: [] })); });
    expect((await revise([compare("a", ["age"])])).leftOut).toEqual(leftOut);
    expect((await revise([compare("a", ["age", "hb_pre"])])).leftOut).toEqual([]);
  });
  it("does not take an unpaired test for a paired one", () => {
    expect(gapNotes(plan([]), cohort, "Unpaired Student's t-test", [])).toEqual([]);
    expect(gapNotes(plan([]), cohort, "Paired t test", [])).toHaveLength(1);
    expect(gapNotes(plan([]), cohort, "The intraclass correlation coefficient", [])).toEqual([expect.stringContaining("agreement")]);
  });
  it("is read from an untrusted reply", () => {
    expect(readLeftOut([{ what: "KM", why: "no dates" }, { what: 3 }, null, { what: "x" }])).toEqual([{ what: "KM", why: "no dates" }]);
    expect(readLeftOut("no")).toEqual([]);
    expect(mergedLeftOut([{ what: "KM", why: "a" }], [{ what: "km ", why: "b" }])).toHaveLength(1);
  });
  it("comes with the plan, and an answer to the extra request puts it right", async () => {
    const first = { ...plan([compare("a", ["age"])]), leftOut: [{ what: "The primary outcome", why: "no column" }] };
    const more = JSON.stringify({ analyses: [{ id: "c", type: "correlation", title: "Age and Hb", variables: ["age", "hb_pre"] }] });
    const queue = [JSON.stringify(first), more];
    const call = vi.fn((_s: string, _u: string) => Promise.resolve(queue.shift() ?? ""));
    const input = { question: "Is memory related to treatment?", methods: "Spearman correlation and t test.", profile: asProfile(cohort) };
    const result = await makePlan(input, call);
    expect(result.plan.analyses.map((a) => a.id)).toEqual(["a", "c"]);
    expect(result.leftOut).toEqual([{ what: "The primary outcome", why: "no column" }]);
    expect(result.warnings[0]).toContain("primary outcome");
    const silent = await makePlan(input, () => Promise.resolve(JSON.stringify(plan([compare("a", ["age"])]))));
    expect(silent.leftOut).toEqual([expect.objectContaining({ what: "Correlation" })]);
  });
});
