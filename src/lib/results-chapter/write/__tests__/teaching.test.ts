import { describe, expect, it } from "vitest";
import { planOf, trial } from "../../run/__tests__/fixtures";
import { runPlan } from "../../run/runAnalysis";
import type { AnalysisSpec, TeachingNote } from "../../types";
import { writeChapter } from "../chapter";

const note = (spec: AnalysisSpec): TeachingNote => {
  const plan = planOf([spec]);
  return writeChapter(trial(), plan, runPlan(trial(), plan)).teaching[0];
};
/** Every kind of analysis, each using haemoglobin, which is missing for 4 patients. */
const specs: AnalysisSpec[] = [
  { id: "a", title: "T", type: "describe", variables: ["hb", "age"] },
  { id: "a", title: "T", type: "compare_groups", group: "arm", variables: ["hb", "age", "relief"] },
  { id: "a", title: "T", type: "paired", measures: ["hb", "age"] },
  { id: "a", title: "T", type: "correlation", variables: ["hb"], with: ["age", "before"] },
  { id: "a", title: "T", type: "regression", family: "logistic", outcome: "relief", predictors: ["hb", "arm", "age"], multivariable: true },
  { id: "a", title: "T", type: "regression", family: "linear", outcome: "after", predictors: ["hb", "arm"], multivariable: true },
  { id: "a", title: "T", type: "regression", family: "cox", time: "months", outcome: "died", predictors: ["hb", "arm"], multivariable: true },
  { id: "a", title: "T", type: "roc", outcome: "relief", markers: ["hb", "after"] },
  { id: "a", title: "T", type: "agreement", raters: ["hb", "age"], method: "icc" },
];

describe("why a method was used", () => {
  it.each(specs.map((s) => [`${s.type}${s.type === "regression" ? ` (${s.family})` : ""}`, s] as const))("%s: never blames missing values, and says nothing twice", (_, spec) => {
    const { why, howToRead } = note(spec);
    expect(why).not.toMatch(/missing|left out|recorded/i);
    const sentences = why.split(/(?<=\.)\s+/);
    expect(new Set(sentences).size).toBe(sentences.length);
    expect(howToRead.match(/Missing values:/g)).toHaveLength(1);
    expect(howToRead).toContain("haemoglobin (4)");
  });
  it("gives the kind of outcome and the question as the reason", () => {
    expect(note(specs[4]).why).toBe("Logistic regression was used because the outcome, pain relief, has two possible values and several factors were studied together, each allowing for the others.");
    expect(note(specs[5]).why).toMatch(/^Linear regression was used because the outcome, pain after, is a measurement/);
    expect(note(specs[6]).why).toMatch(/is an event that takes time to happen/);
    expect(note(specs[1]).why).toMatch(/two separate groups of patients were compared/);
    expect(note({ id: "a", title: "T", type: "survival", time: "months", event: "died", group: "arm" }).why).toMatch(/how long patients went without the event, death, and some/);
  });
  it("keeps the planner's own reason first, and names the plan when it chose the test", () => {
    const { why } = note({ id: "a", title: "T", type: "compare_groups", group: "arm", variables: ["age"], test: "welch_t", rationale: "Age may confound the result" });
    expect(why).toMatch(/^Age may confound the result\. Welch's t test was used because two separate groups/);
    expect(why).toMatch(/For age, your plan asked for it\.$/);
  });
  it("says nothing about missing values when there are none", () => {
    expect(note({ id: "a", title: "T", type: "describe", variables: ["age"] }).howToRead).not.toMatch(/Missing values/);
  });
});
