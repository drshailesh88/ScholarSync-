/** Backward selection, cut-offs from the sample, published norms and the "both" summary, from plan to chapter. */
import { describe, expect, it } from "vitest";
import { openDocx, PNG_BYTES } from "@/components/export/__tests__/docx-test-utils";
import type { AnalysisSpec, Column, Dataset, Derivation, SampleCut } from "../../types";
import { chapterToDocx } from "../../docx";
import { generateRScript } from "../../r/generate";
import { dataset, planOf, trial } from "../../run/__tests__/fixtures";
import { backwardOf, TOO_CERTAIN } from "../../run/context";
import { runPlan } from "../../run/runAnalysis";
import { writeChapter } from "../chapter";
import { checkProse } from "../prose";

function all(spec: AnalysisSpec, data: Dataset = trial(), derivations: Derivation[] = []) {
  const plan = planOf([spec], derivations);
  const outputs = runPlan(data, plan);
  const chapter = writeChapter(data, plan, outputs);
  const paragraphs = chapter.blocks.flatMap((b) => (b.type === "paragraph" ? [b.text] : []));
  for (const t of paragraphs) expect(checkProse(t, outputs).problems, t).toEqual([]);
  expect(JSON.stringify(chapter)).not.toMatch(/NaN|undefined/);
  const table = (id: string) => outputs[0].tables.find((t) => t.id === id);
  return {
    out: outputs[0], plan, outputs, chapter, table, text: paragraphs.join("\n"),
    of: (key: string) => outputs[0].results.find((r) => r.key === key)?.result,
    notes: outputs[0].tables.flatMap((t) => t.footnotes).join("\n"),
    rows: (id: string) => table(id)?.rows.map((r) => r.map((c) => c.text)) ?? [],
  };
}

describe("backward selection", () => {
  const base = { id: "a1", title: "T", type: "regression", family: "logistic", outcome: "relief", predictors: ["arm", "age", "sex", "hb", "grade"] } as const;
  const byP: AnalysisSpec = { ...base, predictors: [...base.predictors], keep: ["age"], backward: { by: "p", removeAbove: 0.1 } };

  it("shows the full model beside the selected one, on the same patients", () => {
    const { of, out, table, notes, text } = all(byP);
    const full = of("full"), chosen = of("multi"), back = backwardOf(out.results);
    expect(full?.n).toBe(76); // four patients have no haemoglobin, and stay out after it is removed
    expect(chosen?.n).toBe(76);
    expect(chosen?.details.events).toBe(full?.details.events);
    expect(table("a1_table")?.header[0].map((c) => c.text)).toEqual(["", "", "Univariable", "Full model", "Selected model"]);
    const events = String(full?.details.events);
    expect(notes).toContain(`Full model: 76 patients with complete data and ${events} events. Selected model: the same 76 patients and ${events} events.`);
    expect(text).toContain(`The full model included 76 patients and ${events} events.`);
    expect(text).toContain(`The selected model used the same 76 patients and ${events} events as the full model.`);
    expect(back?.final).toContain("age");
    expect(notes).toMatch(/Age was always kept/);
  });
  it("lists every step in order", () => {
    const { out, rows, text } = all(byP);
    const steps = backwardOf(out.results)?.steps ?? [];
    expect(steps.length).toBeGreaterThan(1);
    expect(rows("a1_steps").map((r) => r[1])).toEqual(["None (full model)", ...steps.map((s) => s.label)]);
    expect(steps.every((s) => (s.p ?? 1) > 0.1)).toBe(true);
    expect(steps.find((s) => s.id === "grade")?.df ?? 2).toBe(2); // all categories together
    expect(text).toMatch(/The variables removed were, in this order, /);
  });
  it("never calls a P value of the selected model significant", () => {
    const { text, table, chapter, out } = all(byP);
    const about = text.split("\n").find((p) => p.includes("The selected model used")) ?? "";
    expect(about).toContain(TOO_CERTAIN);
    expect(about).not.toMatch(/significant/);
    const last = table("a1_table")?.rows.map((r) => r[r.length - 1]) ?? [];
    expect(last.some((c) => (c.values?.[0] ?? 1) < 0.05)).toBe(true);
    expect(last.every((c) => !c.bold)).toBe(true);
    expect(table("a1_table")?.footnotes.join(" ")).toContain(TOO_CERTAIN);
    expect(chapter.methodsParagraph).toContain(TOO_CERTAIN);
    expect(chapter.teaching[0].howToRead).toMatch(/looks more certain than it is/);
    expect(out.figures[0].legend).toContain(TOO_CERTAIN);
    expect(out.figures[0].legend).not.toMatch(/significant/);
  });
  it("removes by the AIC, and leaves the full model alone when nothing goes", () => {
    const aic = all({ ...byP, backward: { by: "aic" } } as AnalysisSpec);
    expect(backwardOf(aic.out.results)?.aicFinal).toBeLessThan(backwardOf(aic.out.results)?.aicStart ?? 0);
    const none = all({ ...byP, predictors: ["arm", "age"] } as AnalysisSpec);
    expect(none.of("full")).toBeUndefined();
    expect(none.text).toMatch(/No variable was removed/);
    expect(none.table("a1_steps")).toBeUndefined();
  });
  it("shows the full model when every variable goes, and says why there is no other", () => {
    const { of, text, notes } = all({ ...byP, predictors: ["sex", "hb"], keep: undefined, backward: { by: "p", removeAbove: 0.0001 } } as AnalysisSpec);
    expect(of("full")?.status).toBe("ok");
    expect(of("multi")?.refusal).toMatch(/removed every variable/);
    expect(notes).toMatch(/Selected model not shown/);
    expect(text).toMatch(/The full model included/);
  });
  it("is refused with the reason when the full model has no finite answer", () => {
    const data = trial();
    data.rows.forEach((r, i) => { r.rare = r.relief === 1 && i % 3 === 0 ? 1 : 0; });
    const { of } = all({ ...byP, predictors: ["arm", "rare"], keep: undefined } as AnalysisSpec, data);
    expect(of("multi")?.status).toBe("refused");
    expect(of("multi")?.refusal).toMatch(/^Backward selection starts from the model with every variable/);
  });
  it("works for Cox models, and keeps the full model for a family it does not cover", () => {
    const cox = all({ ...byP, family: "cox", outcome: "died", time: "months" } as AnalysisSpec);
    expect(cox.of("full")?.method).toBe("cox");
    expect(cox.of("multi")?.n).toBe(cox.of("full")?.n);
    const linear = all({ ...byP, family: "linear", outcome: "after" } as AnalysisSpec);
    expect(linear.of("full")).toBeUndefined();
    expect(linear.chapter.warnings.join(" ")).toMatch(/Backward selection was asked for, but it works here only for ordinary logistic and Cox regression/);
  });
  it("reaches the Word file with its three models and its steps", async () => {
    const { xml } = await openDocx(await chapterToDocx(all(byP).chapter, { rasterizeSvg: async () => PNG_BYTES }));
    for (const t of ["Full model", "Selected model", "Variable removed", "None (full model)"]) expect(xml, t).toContain(`${t}<`);
  });
  it("does not give a P value to a variable that repeats another", () => {
    const { text } = all({ ...base, predictors: ["arm", "before", "copy"], backward: undefined } as AnalysisSpec, trial(), [{ id: "copy", label: "Pain copied", kind: "continuous", expression: "before * 2" }]);
    expect(text).toMatch(/Pain copied could not be estimated in this model, because the other variables already say the same/);
    expect(text).not.toMatch(/>0\.999/);
  });
});

describe("groups cut from the sample", () => {
  const cut = (rule: SampleCut, more: Partial<Derivation> = {}): Derivation => ({ id: "group", label: "Change group", kind: "ordinal", expression: "after - before", cut: rule, ...more });
  const describeIt: AnalysisSpec = { id: "a1", title: "T", type: "describe", variables: ["group"] };
  const counts = (r: ReturnType<typeof all>): number[] => r.rows("a1_table").slice(1).map((row) => Number.parseInt(row[1], 10));

  it("states the cut-off and the side of equal values under the table and in the Methods", () => {
    const lower = all(describeIt, trial(), [cut({ at: "median" })]);
    expect(lower.notes).toMatch(/Change group was made from the values of all patients \(n = 80\), at the median: −?[\d.]+ mm\. A value equal to the cut-off is in the lower group\./);
    expect(lower.chapter.methodsParagraph).toMatch(/Change group was made at the median of all patients; a value equal to the cut-off was put in the lower group/);
    expect(lower.chapter.teaching[0].howToRead).toMatch(/do not use it as a clinical threshold/);
    const upper = all(describeIt, trial(), [cut({ at: "median", equal: "upper" })]);
    expect(upper.notes).toMatch(/equal to the cut-off is in the upper group/);
    expect(counts(upper)[1]).toBeGreaterThanOrEqual(counts(lower)[1]);
  });
  it("makes three, four and SD groups that hold everyone once", () => {
    for (const [rule, groups] of [[{ at: "tertiles" }, 3], [{ at: "quartiles" }, 4], [{ at: "mean_sd", sd: [-1, 1] }, 3], [{ at: "mean_sd", sd: [2] }, 2]] as [SampleCut, number][]) {
      const n = counts(all(describeIt, trial(), [cut(rule)]));
      expect(n).toHaveLength(groups);
      expect(n.reduce((a, b) => a + b, 0)).toBe(80);
    }
  });
  it("takes the cut-off from everyone, not from the patients of one analysis", () => {
    const cutOf = (r: ReturnType<typeof all>) => /at the median: (\S+) mm\. /.exec(r.notes)?.[1];
    const one = all({ ...describeIt, filter: [{ columnId: "arm", op: "==", value: 1 }] } as AnalysisSpec, trial(), [cut({ at: "median" })]);
    expect(cutOf(one)).toBe(cutOf(all(describeIt, trial(), [cut({ at: "median" })])));
    const own = all(describeIt, trial(), [cut({ at: "median", among: [{ columnId: "arm", op: "==", value: 1 }] })]);
    expect(own.notes).toMatch(/patients with Arm: Drug \(n = 40\)/);
    expect(cutOf(own)).not.toBe(cutOf(one));
  });
  it("warns when a group is compared on the measurement that made it", () => {
    const { notes, chapter } = all({ id: "a1", title: "T", type: "compare_groups", group: "group", variables: ["age", "hb"] }, trial(), [cut({ at: "median" }, { expression: "age" })]);
    expect(notes).toMatch(/Change group was made from Age, so the groups must differ in it and that P value means nothing/);
    expect(chapter.warnings.join(" ")).toMatch(/P value means nothing/);
  });
  it("says why when the values cannot be divided", () => {
    const { chapter, of } = all(describeIt, trial(), [cut({ at: "median" }, { expression: "before - before" })]);
    expect(of("group")?.status).not.toBe("ok");
    expect(chapter.warnings.join(" ")).toMatch(/every patient has the same value/);
  });
});

describe("published norms", () => {
  const smokers = (one: string, two: string, kind: Column["kind"] = "binary"): Dataset => dataset(
    [{ id: "smoke", label: "Smoking", kind, levels: [{ value: 1, label: one }, { value: 2, label: two }] }, { id: "stay", label: "Hospital stay", kind: "continuous", unit: "days" }],
    Array.from({ length: 30 }, (_, i) => ({ smoke: i < 9 ? 1 : 2, stay: 22 + ((i * 7) % 11) / 2 })),
  );
  const against = (norm: { value: number; level?: string | number; source?: string }): AnalysisSpec => ({ id: "a1", title: "T", type: "describe", variables: [], norms: { smoke: norm } });

  it("never guesses which category is meant", () => {
    for (const [one, two] of [["Smoker", "Non-smoker"], ["1", "2"], ["Male", "Female"], ["Alive", "Died"]]) {
      const { of, chapter } = all(against({ value: 0.2 }), smokers(one, two));
      expect(of("smoke__norm")?.refusal, one).toBe(`The plan does not say which category of "Smoking" the published proportion is for (${one} or ${two}).`);
      expect(chapter.warnings.join(" ")).toContain("does not say which category");
    }
  });
  it("counts yes when the categories can only mean yes and no, whichever comes first", () => {
    for (const [one, two, count] of [["Yes", "No", 9], ["No", "Yes", 21], ["Present", "Absent", 9]] as const) {
      const { rows, text } = all(against({ value: 0.2, source: "Survey 2019" }), smokers(one, two));
      const yes = one === "No" ? two : one;
      expect(rows("a1_norms")[0].slice(0, 4)).toEqual([`Smoking: ${yes}, n (%)`, "30", `${count} (${((100 * count) / 30).toFixed(1)})`, "20%"]);
      expect(text).toContain(`Smoking: ${yes} was recorded in ${count} of 30 patients`);
    }
  });
  it("names the category that the plan gives", () => {
    const { rows, text, notes } = all(against({ value: 0.2, level: 1, source: "Survey 2019" }), smokers("Smoker", "Non-smoker"));
    expect(rows("a1_norms")[0][0]).toBe("Smoking: Smoker, n (%)");
    expect(text).toMatch(/Smoking: Smoker was recorded in 9 of 30 patients/);
    expect(notes).toMatch(/Source of the published value: Smoking, Survey 2019/);
  });
  it("refuses a percentage given as a proportion, and asks for a missing source", () => {
    expect(all(against({ value: 20, level: 1 }), smokers("a", "b")).of("smoke__norm")?.refusal).toMatch(/For 20%, give 0\.2/);
    expect(all(against({ value: 0.2, level: 1 }), smokers("a", "b")).chapter.warnings.join(" ")).toMatch(/Say where the published value for Smoking comes from/);
  });
  it("compares a mean, or ranks when asked", () => {
    const t = all({ id: "a1", title: "T", type: "describe", variables: ["stay"], norms: { stay: { value: 23 } } }, smokers("a", "b"));
    expect(t.of("stay__norm")?.method).toBe("one_sample_t");
    expect(t.text).toMatch(/higher than the published value of 23 days/);
    const w = all({ id: "a1", title: "T", type: "describe", variables: [], norms: { stay: { value: 23, test: "signed_rank" } } }, smokers("a", "b"));
    expect(w.of("stay__norm")?.method).toBe("one_sample_signed_rank");
    expect(w.chapter.warnings.join(" ")).toMatch(/as a median/);
  });
});

describe("mean and median together", () => {
  const spec = (summary: "both" | "auto"): AnalysisSpec => ({ id: "a1", title: "T", type: "compare_groups", group: "arm", variables: ["hb", "after", "relief"], summary });
  it("puts two labelled lines under the variable and keeps the test and its P value", () => {
    const both = all(spec("both")), auto = all(spec("auto"));
    const table = both.table("a1_table");
    const [name, mean, median] = table?.rows ?? [];
    expect([name[0].text, mean[0].text, median[0].text]).toEqual(["Haemoglobin (g/dL)", "mean ± SD", "median (IQR)"]);
    expect([name[0].indent ?? 0, mean[0].indent, median[0].indent]).toEqual([0, 1, 1]);
    expect(table?.header[0]).toHaveLength(auto.table("a1_table")?.header[0].length ?? 0);
    expect(both.of("hb")).toEqual(auto.of("hb"));
    expect(name[name.length - 1].text).toBe(auto.rows("a1_table")[0].at(-1));
    expect(mean[mean.length - 1].text).toBe("");
    expect(both.notes).toMatch(new RegExp(both.of("hb")?.label.replace(/[()]/g, "\\$&") ?? "-"));
  });
  it("reaches the Word file and the R script", async () => {
    const { chapter, plan, outputs } = all(spec("both"));
    const { xml } = await openDocx(await chapterToDocx(chapter, { rasterizeSvg: async () => PNG_BYTES }));
    const at = ["Haemoglobin (g/dL)", "mean ± SD", "median (IQR)"].map((t) => xml.indexOf(`${t}<`));
    expect(at.every((i) => i > 0) && at[0] < at[1] && at[1] < at[2]).toBe(true);
    expect(generateRScript(trial(), plan, outputs)).toContain("report_summary(");
  });
});
