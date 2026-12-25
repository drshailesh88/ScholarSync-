import { describe, expect, it } from "vitest";
import { autoPlan, NO_GROUPS, NOT_ANSWERED } from "../autoplan";
import type { PlanColumn, PlanContext } from "../context";
import { validatePlan } from "../schema";

const slug = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const amount = (label: string, over: Partial<PlanColumn> = {}): PlanColumn => ({ id: slug(label), label, kind: "continuous", present: 96, distinct: 60, min: 1, max: 80, ...over });
const kinds = (label: string, ...levels: string[]): PlanColumn => ({ id: slug(label), label, kind: levels.length === 2 ? "binary" : "nominal", present: 96, distinct: levels.length, levels: levels.map((l) => ({ value: l, label: l, count: Math.floor(96 / levels.length) })) });
const sheet = (...columns: PlanColumn[]): PlanContext => ({ n: 96, columns: [amount("Age"), kinds("Sex", "Female", "Male"), kinds("HTN", "No", "Yes"), ...columns] });

const role = (plan: ReturnType<typeof autoPlan>, id: "main_group" | "main_outcome") => plan.questions.find((q) => q.id === id)?.assumed;
const roles = (data: PlanContext, question: string) => {
  const plan = autoPlan(data, question);
  expect(validatePlan(plan, data)).toEqual([]);
  return [role(plan, "main_group"), role(plan, "main_outcome")];
};

describe("the group and the outcome of a basic plan", () => {
  const MI = "Does early treatment reduce major cardiac events in patients with heart attack?";
  const others = [amount("Trop I"), amount("Hospital stay (days)", { unit: "days" })];

  it.each([
    ["Treatment timing", ["Early", "Late"], "MACE"],
    ["Rx timing", ["Early", "Late"], "MACE 30 days"],
    ["Timing", ["Early", "Delayed"], "Cardiac event"],
    ["Group", ["Early", "Late"], "MACE"],
    ["Thrombolysis", ["Early", "Late"], "Event within 30 days"],
  ])("%s with categories %j, and %s", (group, levels, outcome) => {
    const data = sheet(kinds(group, ...levels), ...others, kinds(outcome, "No", "Yes"));
    expect(roles(data, MI)).toEqual([group, outcome]);
    expect(autoPlan(data, MI).analyses).toContainEqual(expect.objectContaining({ id: "outcome_by_group", group: slug(group), variables: [slug(outcome)] }));
  });

  it.each([
    ["Laparoscopic versus open cholecystectomy: postoperative pain", kinds("Approach", "Lap", "Open"), amount("VAS 24h")],
    ["Mortality in sepsis with and without steroids", kinds("Steroid", "No", "Yes"), kinds("Expired", "No", "Yes")],
    ["Is Helicobacter infection more common in patients with urticaria than in healthy people?", kinds("Subject", "Healthy", "Urticaria"), kinds("Helicobacter", "Neg", "Pos")],
    ["Comparison of wound infection between nailing and plating", kinds("Implant", "Nail", "Plate"), kinds("SSI", "No", "Yes")],
    ["Effect of oral versus intravenous iron on haemoglobin", kinds("Route", "Oral", "IV"), amount("Hb 4 weeks")],
  ])("%s", (question, group, outcome) => {
    expect(roles(sheet(group, outcome), question)).toEqual([group.label, outcome.label]);
  });

  it("never prints an analysis with the treatment as the outcome", () => {
    const data = sheet(kinds("Mobilisation", "Early", "Routine"), amount("LOS (days)", { unit: "days" }), kinds("Pressure sore", "No", "Yes"));
    const plan = autoPlan(data, "Does early mobilisation shorten hospital stay after hip fracture surgery?");
    expect(plan.primaryOutcome).toBe("los_days");
    expect(plan.analyses.filter((a) => (a.type === "regression" || a.type === "roc") && a.outcome === "mobilisation")).toEqual([]);
  });

  it("asks first, assumes nothing and compares nothing when the match is weak", () => {
    const data = sheet(kinds("Batch", "P", "Q"), kinds("Ward", "A", "B"), amount("Q7"), amount("Q8"));
    const plan = autoPlan(data, "Does the new counselling reduce worry?");
    expect(plan.questions.slice(0, 2).map((q) => [q.id, q.assumed])).toEqual([["main_group", NOT_ANSWERED], ["main_outcome", NOT_ANSWERED]]);
    expect(plan.analyses.map((a) => a.type)).toEqual(["describe"]);
    expect(plan.primaryOutcome).toBeUndefined();
    expect(validatePlan(plan, data)).toEqual([]);
  });

  it("asks when two columns answer the same words", () => {
    const data = sheet(kinds("Arm", "Drug", "Placebo"), kinds("Death at 1 y", "No", "Yes"), kinds("Death at 2 y", "No", "Yes"));
    const plan = autoPlan(data, "Does the drug reduce death?");
    expect(role(plan, "main_group")).toBe("Arm");
    expect(plan.questions[0]).toMatchObject({ id: "main_outcome", assumed: NOT_ANSWERED });
  });

  it("offers every column, whatever its heading", () => {
    const many = Array.from({ length: 14 }, (_, i) => kinds(`Item ${i + 1}`, "No", "Yes"));
    const data = sheet(...many, kinds("Zz", "a", "b"), amount("Qq"));
    const [group, outcome] = ["main_group", "main_outcome"].map((id) => autoPlan(data, "Does X reduce Y?").questions.find((q) => q.id === id)?.options ?? []);
    expect(group).toEqual(expect.arrayContaining([...many.map((c) => c.label), "Zz", "Sex", "HTN"]));
    expect(outcome).toEqual(expect.arrayContaining(data.columns.map((c) => c.label)));
  });

  it("keeps an open question when codes need explaining too", () => {
    const coded = Array.from({ length: 9 }, (_, i): PlanColumn => ({ ...kinds(`Sign ${i + 1}`), kind: "binary", distinct: 2, levels: [{ value: 1, label: "1", count: 48 }, { value: 2, label: "2", count: 48 }] }));
    const plan = autoPlan(sheet(...coded), "Does the new counselling reduce worry?");
    expect(plan.questions.slice(0, 2).map((q) => q.id)).toEqual(["main_group", "main_outcome"]);
  });

  it("has no groups when the exposure is an amount", () => {
    const data = sheet(amount("BMI"), amount("Hearing threshold"));
    expect(roles(data, "Relationship between body mass index and hearing threshold")).toEqual([NO_GROUPS, "Hearing threshold"]);
  });

  it("builds on the columns a person names", () => {
    const data = sheet(kinds("Batch", "P", "Q"), amount("Q7"), kinds("Q9", "No", "Yes"));
    const question = "Does the new counselling reduce worry?";
    expect(autoPlan(data, question, undefined, { group: "batch", outcome: "q7" }).analyses).toContainEqual(expect.objectContaining({ id: "outcome_by_group", group: "batch", variables: ["q7"] }));
    const none = autoPlan(data, question, undefined, { group: null, outcome: "q9" });
    expect(none.analyses.some((a) => a.id === "baseline_by_group")).toBe(false);
    expect(none.primaryOutcome).toBe("q9");
  });
});
