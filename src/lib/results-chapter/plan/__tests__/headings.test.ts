import { describe, expect, it } from "vitest";
import type { AnalysisSpec } from "../../types";
import { autoPlan } from "../autoplan";
import { toContext } from "../context";
import { headingFor, headingNames, isThesisHeading, withHeadings } from "../headings";
import { makePlan } from "../planLoop";
import { asProfile, category, cohort, numeric, plan, yesNo } from "./fixtures";

const names = headingNames(
  toContext({
    n: 60,
    columns: [
      { ...category("feeding", [1, 2], { present: 60 }), label: "Feeding", levels: [{ value: 1, label: "Early", count: 30 }, { value: 2, label: "Late", count: 30 }] },
      { ...yesNo("sepsis", 20, { present: 60 }), label: "Sepsis", levels: [{ value: 0, label: "No", count: 40 }, { value: 1, label: "Yes", count: 20 }] },
      { ...yesNo("arm", 20, { present: 60 }), label: "Arm", levels: [{ value: 1, label: "1", count: 40 }, { value: 2, label: "2", count: 20 }] },
      { ...numeric("stay", { present: 60 }), label: "Length of stay" },
      { ...numeric("crp", { present: 60 }), label: "CRP" },
      { ...numeric("hb_pre", { present: 60 }), label: "Hb pre" },
      { ...numeric("hb_post", { present: 60 }), label: "Hb post" },
    ],
  }),
  [],
);
const base = { id: "a", title: "" };

describe("headingFor", () => {
  it.each<[AnalysisSpec, string]>([
    [{ ...base, type: "describe", variables: ["stay", "crp", "sepsis", "arm"] }, "Characteristics of the study population"],
    [{ ...base, type: "compare_groups", group: "feeding", variables: ["stay"] }, "Comparison of length of stay between early and late"],
    [{ ...base, type: "compare_groups", group: "sepsis", variables: ["crp", "stay"] }, "Comparison of CRP and length of stay between patients with and without sepsis"],
    [{ ...base, type: "compare_groups", group: "arm", variables: ["stay"] }, "Comparison of length of stay by arm"],
    [{ ...base, type: "paired", measures: ["hb_pre", "hb_post"] }, "Change in Hb over time"],
    [{ ...base, type: "regression", family: "logistic", outcome: "sepsis", predictors: ["crp", "stay"] }, "Factors associated with sepsis"],
    [{ ...base, type: "regression", family: "logistic", outcome: "sepsis", predictors: ["crp"] }, "Association of CRP with sepsis"],
    [{ ...base, type: "roc", outcome: "sepsis", markers: ["crp"] }, "Discrimination of sepsis by CRP"],
    [{ ...base, type: "agreement", raters: ["hb_pre", "hb_post"] }, "Agreement between Hb pre and Hb post"],
  ])("%#", (spec, heading) => {
    expect(headingFor(spec, names)).toBe(heading);
    expect(isThesisHeading(heading)).toBe(true);
  });
});

describe("isThesisHeading", () => {
  it.each(["Describe who was studied", "Compare the groups", "Adjust for other differences between patients", "Check whether the groups are alike", "How well does CRP predict sepsis", "Effect of feeding on length of stay", "Early feeding reduces length of stay", "Deaths due to sepsis", ""])("refuses %j", (text) => {
    expect(isThesisHeading(text)).toBe(false);
  });
  it.each(["Baseline characteristics of the study population", "Causes of death by treatment group", "Adverse effects of treatment by arm", "Factors associated with wound infection", "Test results by site"])("accepts %j", (text) => {
    expect(isThesisHeading(text)).toBe(true);
  });
});

describe("headings of a finished plan", () => {
  const questions = [
    "Effect of treatment group on infection after surgery",
    "Predictors of infection after surgery",
    "Survival after surgery by treatment group",
    "Change in haemoglobin over time",
    "Describe patients having surgery",
  ];
  it.each(questions)("autoPlan writes thesis headings for %j", (question) => {
    const made = autoPlan(cohort, question);
    expect(made.analyses.length).toBeGreaterThan(0);
    for (const { title, objective } of made.analyses) {
      expect(isThesisHeading(title)).toBe(true);
      expect(isThesisHeading(objective ?? "")).toBe(true);
    }
  });

  it("names the outcome and the groups", () => {
    const headings = autoPlan(cohort, "Effect of treatment group on infection after surgery").analyses.map((a) => a.objective?.toLowerCase());
    expect(headings).toContainEqual(expect.stringMatching(/^comparison of infection .*(treatment group|between)/));
    expect(headings).toContain("factors associated with infection");
  });

  it("mends a model's headings and leaves good ones alone", () => {
    const spec = { id: "a", type: "compare_groups", group: "treatment_group", variables: ["infection"] } as const;
    const model = (title: string, objective?: string) => withHeadings(plan([{ ...spec, variables: ["infection"], title, objective }]), cohort).analyses[0];
    expect(model("Infection by treatment group", "Primary: wound infection")).toMatchObject({ title: "Infection by treatment group", objective: "Wound infection" });
    expect(model("Infection by treatment group", "Check whether the groups differ")).toMatchObject({ objective: "Infection by treatment group" });
    expect(model("Effect of drug A on infection, adjusted for age")).toMatchObject({ title: "Association of drug A with infection, adjusted for age" });
    expect(model("Drug A reduces infection", "Compare the groups").title).toMatch(/^Comparison of /);
    expect(model("Infection by treatment group").objective).toBeUndefined();
    expect(model("eGFR at week 12 by arm", "hs-CRP by arm")).toMatchObject({ title: "eGFR at week 12 by arm", objective: "hs-CRP by arm" });
  });

  it("is applied to the plan a model returns", async () => {
    const reply = plan([{ id: "a", type: "describe", variables: ["age", "sex"], title: "Patients", objective: "Describe who was studied" }]);
    const result = await makePlan({ question: "Who has surgery?", profile: asProfile(cohort) }, () => Promise.resolve(JSON.stringify(reply)));
    expect(result.source).toBe("model");
    expect(result.plan.analyses[0].objective).toBe("Patients");
  });
});
