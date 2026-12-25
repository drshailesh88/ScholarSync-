/** What the optional plan fields add to the results and to the words. */
import { describe, expect, it } from "vitest";
import type { AnalysisSpec, Dataset } from "../../types";
import { dataset, noYes, planOf, trial } from "../../run/__tests__/fixtures";
import { selectionOf } from "../../run/context";
import { scaleWarning } from "../../run/prepare";
import { runPlan } from "../../run/runAnalysis";
import { writeChapter } from "../chapter";
import { checkProse } from "../prose";

function all(spec: AnalysisSpec, data: Dataset = trial()) {
  const plan = planOf([spec]);
  const outputs = runPlan(data, plan);
  const chapter = writeChapter(data, plan, outputs);
  const text = chapter.blocks.flatMap((b) => (b.type === "paragraph" ? [b.text] : []));
  for (const t of text) expect(checkProse(t, outputs).problems, t).toEqual([]);
  const of = (key: string) => outputs[0].results.find((r) => r.key === key)?.result;
  return { out: outputs[0], of, chapter, text: text.join(" "), notes: outputs[0].tables.flatMap((t) => t.footnotes).join(" ") };
}

describe("tests named for one variable", () => {
  it("win over the test for all, and are replaced when they cannot apply", () => {
    const { of, notes } = all({ id: "a1", title: "T", type: "compare_groups", group: "arm", variables: ["age", "hb", "rare", "relief"], test: "student_t", tests: { hb: "mann_whitney", rare: "chi_square", relief: "welch_t" } });
    expect(of("age")?.method).toBe("student_t");
    expect(of("hb")?.method).toBe("mann_whitney");
    expect(notes).toMatch(/For Rash, Fisher's exact test was used instead of the chi-square test, because the expected counts were too small/);
    expect(notes).toMatch(/For Pain relief, Pearson's chi-square test was used instead of Welch's t test/);
    expect(notes).toMatch(/Mann-Whitney U test \((exact|approximate) P\)/);
  });
});

describe("correlation by group", () => {
  it("adds one result for each group", () => {
    const { of, out } = all({ id: "a1", title: "T", type: "correlation", variables: ["age"], with: ["hb"], by: "arm" });
    expect((of("age__hb__in_g1")?.n ?? 0) + (of("age__hb__in_g2")?.n ?? 0)).toBe(of("age__hb")?.n);
    expect(out.tables[0].rows).toHaveLength(3);
  });
});

describe("predictors chosen by P value", () => {
  const spec = (below: number): AnalysisSpec => ({ id: "a1", title: "T", type: "regression", family: "logistic", outcome: "relief", predictors: ["arm", "age", "sex"], keep: ["grade"], select: { below } });
  it("enters those that pass and those always kept, and calls it weak practice", () => {
    const { out, chapter, notes } = all(spec(0.2));
    const s = selectionOf(out.results);
    expect(s?.entered.map((e) => e.id)).toEqual(expect.arrayContaining(["arm", "grade"]));
    expect(notes).toMatch(/Grade was entered whatever its P value/);
    expect(chapter.methodsParagraph).toMatch(/weak practice/);
    expect(chapter.teaching[0].howToRead).toMatch(/weak practice/);
  });
  it("says so when nothing passes", () => {
    const { of } = all({ ...spec(0.0000001), keep: undefined } as AnalysisSpec);
    expect(of("multi")?.refusal).toMatch(/nothing to enter/);
  });
});

it("names Firth's method when the plan asks for it", () => {
  const { of, chapter } = all({ id: "a1", title: "T", type: "regression", family: "logistic", outcome: "relief", predictors: ["arm", "age"], firth: true });
  expect(of("multi")?.method).toBe("firth_logistic");
  expect(chapter.methodsParagraph).toMatch(/Firth/);
});

it("gives event rates with exact Poisson limits", () => {
  // poisson.test(5, 50): 0.1, 0.0324697 to 0.2333670.
  const rows = Array.from({ length: 10 }, (_, i) => ({ t: 5, d: i < 5 ? 1 : 0 }));
  const data = dataset([{ id: "t", label: "Follow-up", kind: "continuous", unit: "years" }, { id: "d", label: "Death", kind: "binary", levels: noYes }], rows);
  const { of } = all({ id: "a1", title: "T", type: "survival", time: "t", event: "d", timeUnit: "years", ratePer: 100 }, data);
  const e = of("rates")?.estimates[0];
  expect(e?.value).toBeCloseTo(10, 10);
  expect(e?.ci?.low).toBeCloseTo(3.24697, 4);
  expect(e?.ci?.high).toBeCloseTo(23.3367, 3);
});

it("calls the AUC of a model apparent performance", () => {
  const { of, text, notes } = all({ id: "a1", title: "T", type: "roc", outcome: "relief", markers: ["after"], models: [{ label: "Bedside model", predictors: ["after", "arm"] }] });
  expect(of("roc_model_1")?.status).toBe("ok");
  expect(text).toMatch(/For the bedside model/);
  expect(text).toMatch(/apparent performance/);
  expect(notes).toMatch(/not cross-validated/);
});

describe("a column on two scales", () => {
  const warn = (xs: number[]) => scaleWarning({ id: "x", label: "Platelets", kind: "continuous", missing: 0, sourceIndex: 0 }, xs.map((x) => ({ x })));
  it("is pointed out", () => {
    expect(warn([1.5, 2.1, 1.8, 150000, 210000, 2.4])).toMatch(/runs from 1\.5 to 150,?000|runs from 1\.5 to 210,?000, with nothing between 2\.4 and 150,?000/);
  });
  it("is not suspected in a skewed marker", () => {
    expect(warn([2, 5, 11, 30, 80, 400, 2500])).toBeNull();
  });
});

it("explains why the course over time and the change can disagree", () => {
  // The drug group dips in the middle and comes back; the ends are alike.
  const rows = Array.from({ length: 40 }, (_, i) => { const n = (k: number) => ((i * 7 + k * 5) % 11) / 5; const g = i % 2; return { g, a: 50 + n(1), b: 50 + n(2) - 8 * g, c: 50 + n(3) }; });
  const data = dataset([{ id: "g", label: "Arm", kind: "binary", levels: [{ value: 0, label: "A" }, { value: 1, label: "B" }] }, ...["a", "b", "c"].map((id) => ({ id, label: `Week ${id}`, kind: "continuous" as const }))], rows);
  const { text, chapter } = all({ id: "a1", title: "T", type: "paired", measures: ["a", "b", "c"], group: "g", test: "rm_anova" }, data);
  expect(text).toMatch(/Both results can be right/);
  expect(chapter.methodsParagraph).toMatch(/Greenhouse-Geisser correction was always applied/);
});

it("prints a kappa of 1 without a P value of zero", () => {
  const levels = [{ value: 0, label: "Benign" }, { value: 1, label: "Malignant" }];
  const rows = Array.from({ length: 200 }, (_, i) => ({ r1: i % 2, r2: i % 2 }));
  const data = dataset([{ id: "r1", label: "Reader A", kind: "nominal", levels }, { id: "r2", label: "Reader B", kind: "nominal", levels }], rows);
  const { out, text } = all({ id: "a1", title: "T", type: "agreement", raters: ["r1", "r2"], method: "kappa" }, data);
  const printed = [text, ...out.tables.flatMap((t) => [...t.rows.flat().map((c) => c.text), ...t.footnotes])].join(" | ");
  expect(printed).toMatch(/<0\.001/);
  expect(printed).not.toMatch(/P = 0(?:\.0+)?(?![.\d])/);
  expect(out.tables[0].rows.flat().map((c) => c.text)).not.toContain("0.000");
});

it("names the log-log method under the table and in the methods", () => {
  const { chapter, notes } = all({ id: "a1", title: "T", type: "survival", time: "months", event: "died", group: "arm", timeUnit: "months" });
  expect(notes).toMatch(/log-log method/);
  expect(chapter.methodsParagraph).toMatch(/log-log method/);
});

it("says in the teaching note which way a difference runs, and why a named test was replaced", () => {
  const { chapter } = all({ id: "a1", title: "T", type: "compare_groups", group: "relief", variables: ["hb"] });
  expect(chapter.teaching[0].howToRead).toMatch(/\(patients with pain relief minus patients without pain relief\)/i);
  const replaced = all({ id: "a1", title: "T", type: "compare_groups", group: "arm", variables: ["rare"], test: "chi_square" });
  expect(replaced.chapter.teaching[0].why).toMatch(/the plan named the chi-square test, but the smallest expected count was 0\.5, below 5/);
});
