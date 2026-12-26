/** A cut-off that the ROC curve of the same patients gave is said to be one, by the table and in the Methods. */
import { describe, expect, it } from "vitest";
import { settleOnRows } from "../../plan/onRows";
import { runPlan } from "../../run";
import { dataset, noYes, planOf, random } from "../../run/__tests__/fixtures";
import type { AnalysisPlan, AnalysisSpec, Derivation } from "../../types";
import { writeChapter } from "..";

const next = random(3);
const data = dataset(
  [
    { id: "nlr", label: "NLR", kind: "continuous" },
    { id: "relapse", label: "Relapse", kind: "binary", levels: noYes },
    { id: "age", label: "Age", kind: "continuous" },
    { id: "severe", label: "Severe disease", kind: "binary", levels: noYes },
  ],
  Array.from({ length: 80 }, (_, i) => ({ nlr: Math.round((2 + (i % 2) * 1.5 + 3 * next()) * 10) / 10, relapse: i % 2, age: Math.round(30 + 40 * next()), severe: Number(next() < 0.4) })),
);
const METHODS = "The optimal cut-off value of NLR was determined by receiver operating characteristic (ROC) analysis. High and low groups were compared.";
const high = (number: number): Derivation => ({ id: "nlr_high", label: "NLR group", kind: "binary", expression: `if(nlr > ${number}, 1, 0)`, levels: [{ value: 0, label: "Low" }, { value: 1, label: "High" }] });
const roc: AnalysisSpec = { id: "roc", type: "roc", title: "ROC curve", outcome: "relapse", markers: ["nlr"] };
const others: AnalysisSpec[] = [
  { id: "cmp", type: "compare_groups", title: "By NLR group", group: "nlr_high", variables: ["age", "severe"] },
  { id: "reg", type: "regression", title: "Predictors", family: "logistic", outcome: "severe", predictors: ["nlr_high", "age"] },
  { id: "plain", type: "compare_groups", title: "By relapse", group: "relapse", variables: ["age"] },
];
const chapterOf = (plan: AnalysisPlan, text?: string) => {
  const outputs = runPlan(data, plan);
  return { outputs, chapter: writeChapter(data, plan, outputs, undefined, text) };
};
const notes = (chapter: ReturnType<typeof chapterOf>["chapter"], id: string) => chapter.tables.filter((t) => t.id.startsWith(id)).flatMap((t) => t.footnotes).join(" ");
const plan = settleOnRows(planOf([roc, ...others], [high(4)]), data, { text: METHODS });

describe("a cut-off from the ROC curve of the same patients", () => {
  const { outputs, chapter } = chapterOf(plan, METHODS);

  it("is said under each table that compares across it, and under no other", () => {
    expect(plan.derivations[0].expression).not.toContain("> 4,");
    expect(notes(chapter, "cmp")).toMatch(/The cut-off of NLR \([\d.]+\) came from the ROC curve of these same patients\. This makes differences between these groups look stronger than they are\./);
    expect(notes(chapter, "reg")).toContain("its link with the outcome look stronger than it is");
    expect(notes(chapter, "plain")).not.toContain("ROC curve");
    expect(notes(chapter, "roc")).not.toContain("same patients");
  });

  it("is said in the Methods and the warnings, and changes no number", () => {
    expect(chapter.methodsParagraph).toContain("The cut-off of NLR was taken from the ROC curve of these same patients against relapse, at the highest Youden index. It was not fixed beforehand");
    expect(chapter.warnings.join(" ")).toContain("look stronger than they are");
    expect(chapter.tables.map((t) => t.rows)).toEqual(outputs.flatMap((o) => o.tables).map((t) => t.rows));
  });

  it("is not said of a cut-off that the Methods fix, or one of the resident's own", () => {
    const fixed = planOf([roc, ...others], [{ ...high(4), expression: plan.derivations[0].expression }]);
    const found = /(?:>=|>|<=|<)\s*([\d.]+)/.exec(fixed.derivations[0].expression)?.[1];
    expect(chapterOf(fixed, `Patients with an NLR of ${found} or more were called high.`).chapter.methodsParagraph).not.toContain("same patients against");
    expect(chapterOf(planOf([roc, ...others], [high(4.123)]), METHODS).chapter.methodsParagraph).not.toContain("same patients against");
  });

  it("is still said when the curve has been taken out of the plan", () => {
    const named = { ...plan, analyses: others, derivations: [{ ...plan.derivations[0], label: `NLR group (ROC cut-off ${/(?:>=|>)\s*([\d.]+)/.exec(plan.derivations[0].expression)?.[1]})` }] };
    expect(chapterOf(named, METHODS).chapter.methodsParagraph).toContain("was taken from the ROC curve of these same patients, at");
    expect(plan.questions[0].id).toBe("cutoffs_roc");
    expect(chapterOf({ ...plan, analyses: others }, METHODS).chapter.methodsParagraph).toContain("was taken from the ROC curve");
    expect(chapterOf({ ...plan, analyses: others, questions: [] }, METHODS).chapter.methodsParagraph).not.toContain("was taken from the ROC curve");
  });
});
