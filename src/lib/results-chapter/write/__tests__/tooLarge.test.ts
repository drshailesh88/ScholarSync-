/** A model with more factors than its events can carry: refused, explained, and the single-factor results kept. */
import { describe, expect, it } from "vitest";
import { runPlan } from "../../run";
import { dataset, noYes, planOf, random } from "../../run/__tests__/fixtures";
import { tooLargeOf } from "../../stats/regression";
import type { AnalysisSpec, Dataset } from "../../types";
import { checkProse, writeChapter } from "..";

type Regression = Extract<AnalysisSpec, { type: "regression" }>;
const FACTORS = ["age", "sex", "stage", "smoker", "bmi"];
function patients(n: number, events: number, seed = 3): Dataset {
  const next = random(seed);
  return dataset([
    { id: "died", label: "Death", kind: "binary", levels: noYes }, { id: "months", label: "Follow-up", kind: "continuous", unit: "months" }, { id: "age", label: "Age", kind: "continuous", unit: "years" },
    { id: "sex", label: "Sex", kind: "binary", levels: [{ value: 0, label: "Men" }, { value: 1, label: "Women" }] }, { id: "stage", label: "Tumour site", kind: "nominal", levels: ["Colon", "Rectum", "Anus"].map((label, value) => ({ value, label })) },
    { id: "smoker", label: "Smoking", kind: "binary", levels: noYes }, { id: "bmi", label: "Body mass index", kind: "continuous" },
  ], Array.from({ length: n }, (_, i) => ({
    died: i < events ? 1 : 0, months: 1 + Math.floor(next() * 600) / 10, age: 40 + Math.floor(next() * 40), sex: Math.floor(next() * 2), stage: Math.floor(next() * 3), smoker: Math.floor(next() * 2), bmi: 18 + Math.floor(next() * 150) / 10,
  })));
}
const model = (more: Partial<Regression> = {}): Regression => ({ id: "a1", title: "Factors", type: "regression", family: "logistic", outcome: "died", predictors: FACTORS, ...more });
function run(data: Dataset, spec: Regression) {
  const plan = planOf([spec]);
  const outputs = runPlan(data, plan);
  const chapter = writeChapter(data, plan, outputs);
  for (const b of chapter.blocks) if (b.type === "paragraph") expect(checkProse(b.text, outputs).problems, b.text).toEqual([]);
  const results = outputs[0].results;
  return { chapter, results, multi: results.find((r) => r.key === "multi")?.result, text: chapter.blocks.flatMap((b) => (b.type === "paragraph" ? [b.text] : [])).join("\n") };
}

describe("a model too large for its events", () => {
  const cases: [string, Partial<Regression>][] = [
    ["logistic", {}], ["Cox", { family: "cox", time: "months" }], ["only the full model asked for", { univariable: false }],
    ["Cox, only the full model asked for", { family: "cox", time: "months", univariable: false }], ["backward selection", { backward: { by: "p", removeAbove: 0.1 } }], ["a screen everything passes", { select: { below: 1 } }],
  ];
  it.each(cases)("%s: says what was refused, the events, what they carry and what to do", (_, more) => {
    const { chapter, results, multi, text } = run(patients(200, 24), model(more));
    expect(multi?.status).toBe("refused");
    expect(tooLargeOf(multi)).toEqual({ cases: 24, noun: "events", factors: 5, terms: 6, usual: { perTerm: 10, carry: 2 }, limit: { perTerm: 5, carry: 4 } });
    expect(text).toMatch(/The multivariable model is not reported\. It was to hold 5 factors, which count as 6 \(a factor with several categories counts once for each category after the first\), but had only 24 events\. At the usual 10 for each factor, that is enough for 2 factors, and at the very most for 4\./);
    expect(text).toMatch(/for each factor alone and are not adjusted for the others\. An adjusted model needs fewer factors, chosen on medical grounds/);
    expect(chapter.warnings.join(" ")).toMatch(/Choose fewer factors, on medical grounds and not by their results here/);
    // Every factor alone is still there, in the results, the table and the figure.
    expect(results.filter((r) => r.key.startsWith("uni_") && r.result.status === "ok")).toHaveLength(5);
    const [table] = chapter.tables;
    const age = table.rows.find((r) => r[0].text.startsWith("Age"));
    expect(age?.[2].text).toMatch(/^\d\.\d+ \(\d\.\d+ to \d\.\d+\)$/);
    expect(age?.[4].text).toBe("Not fitted");
    expect(JSON.stringify(table)).not.toMatch(/Not estimable/);
    expect(table.footnotes.join(" ")).toMatch(/Multivariable model not fitted\..*24 events for 6 predictor terms/);
    expect(chapter.figures[0].title).toMatch(/^Unadjusted/);
  });

  it("names no factor to keep or drop", () => {
    const { multi } = run(patients(200, 24), model());
    for (const label of ["Age", "Sex", "Tumour", "Smoking", "Body mass"]) expect(multi?.refusal).not.toMatch(new RegExp(label, "i"));
  });

  it("counts the rarer outcome, and says when no adjusted model is possible at all", () => {
    expect(run(patients(200, 176), model()).text).toMatch(/only 24 patients without the event/);
    const few = run(patients(200, 9), model({ univariable: true }));
    expect(few.text).toMatch(/only 9 events\. That is too few by the usual 10 for each factor, and enough for 1 at the very most\..*There were too few for any adjusted model/);
    expect(few.text).not.toMatch(/needs fewer factors/);
    const none = run(patients(200, 3), model({ predictors: ["age", "bmi"] }));
    expect(none.text).toMatch(/That is too few even for one factor/);
  });

  it("gives the counts it can carry for any number of events", () => {
    for (let events = 5; events < 30; events++) {
      const multi = run(patients(150, events, events), model({ univariable: false })).multi;
      expect(multi?.status, String(events)).toBe("refused");
      expect(tooLargeOf(multi)).toMatchObject({ cases: events, usual: { carry: Math.floor(events / 10) }, limit: { carry: Math.floor(events / 5) } });
      expect(multi?.refusal).toMatch(/Choose fewer factors|No adjusted model is possible/);
    }
  });

  it("leaves a model that fits, and the choice not to show single factors, alone", () => {
    const { results, text } = run(patients(200, 80), model({ univariable: false }));
    expect(results.map((r) => r.key)).toEqual(["multi"]);
    expect(text).not.toMatch(/not reported/);
  });
});
