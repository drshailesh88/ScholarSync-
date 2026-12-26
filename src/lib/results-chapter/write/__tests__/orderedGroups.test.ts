/** Ordered groups: the overall test and the test for trend, side by side whatever they show. */
import { describe, expect, it } from "vitest";
import { runPlan } from "../../run";
import { dataset, noYes, planOf, random } from "../../run/__tests__/fixtures";
import type { AnalysisSpec, Column, Dataset, Level, ResultsChapter } from "../../types";
import { checkProse, writeChapter } from "..";

type Compare = Extract<AnalysisSpec, { type: "compare_groups" }>;
const periods: Level[] = ["2001-2005", "2006-2010", "2011-2015", "2016-2020"].map((label, i) => ({ value: i + 1, label }));
const grades: Level[] = ["Mild", "Moderate", "Severe"].map((label, i) => ({ value: i, label }));

/** `died` in each period, out of 40; a measurement that climbs, one that peaks, and noise. */
function periodsData(died: number[], kind: Column["kind"] = "ordinal", levels = periods): Dataset {
  const next = random(5);
  const rows = levels.flatMap((l, g) => Array.from({ length: 40 }, (_, i) => ({
    period: l.value, died: i < died[g] ? 1 : 0, bp: 120 + 1.7 * g + 8 * (next() + next() + next() - 1.5), peak: (g === 1 || g === 2 ? 15 : 5) + 3 * (next() + next() + next() - 1.5),
    grade: Math.min(2, Math.floor(next() * 2 + g / 3)), blood: Math.floor(next() * 3),
  })));
  return dataset([
    { id: "period", label: "Period", kind, levels }, { id: "died", label: "Death", kind: "binary", levels: noYes }, { id: "bp", label: "Systolic pressure", kind: "continuous", unit: "mmHg" },
    { id: "peak", label: "Peak flow", kind: "continuous" }, { id: "grade", label: "Severity", kind: "ordinal", levels: grades }, { id: "blood", label: "Blood group", kind: "nominal", levels: ["A", "B", "O"].map((label, value) => ({ value, label })) },
  ], rows);
}
const compare = (variables: string[], more: Partial<Compare> = {}): Compare => ({ id: "a1", title: "By period", type: "compare_groups", group: "period", variables, ordered: true, ...more });
function chapterOf(data: Dataset, spec: Compare): { chapter: ResultsChapter; text: string; results: ReturnType<typeof runPlan>[number]["results"] } {
  const plan = planOf([spec]);
  const outputs = runPlan(data, plan);
  const chapter = writeChapter(data, plan, outputs);
  for (const b of chapter.blocks) if (b.type === "paragraph") expect(checkProse(b.text, outputs).problems, b.text).toEqual([]);
  return { chapter, text: chapter.blocks.flatMap((b) => (b.type === "paragraph" ? [b.text] : [])).join("\n"), results: outputs[0].results };
}
const sentenceWith = (text: string, words: RegExp): string => text.split(/(?<=[.])\s+(?=[A-Z{])/).find((s) => words.test(s)) ?? "";

describe("ordered groups", () => {
  it("prints a rise the overall test misses in the same sentence and the same table row", () => {
    const { chapter, text } = chapterOf(periodsData([8, 11, 14, 17]), compare(["died"]));
    const s = sentenceWith(text, /Death was recorded/);
    expect(s).toMatch(/no significant difference was found \(χ² = [\d.]+, df 3; P = 0\.1\d+\), but there was a significant rising trend from the 2001-2005 group to the 2016-2020 group \(z = 2\.\d+; P for trend = 0\.0\d+\)/);
    const [table] = chapter.tables;
    expect(table.header[0].map((c) => c.text).slice(-4)).toEqual(["Test statistic", "P value", "Test for trend", "P for trend"]);
    expect(table.rows[0].at(-2)?.text).toMatch(/^Rising; z = 2\.\d+$/);
    expect(table.footnotes.join(" ")).toMatch(/taken in the order shown/);
  });

  it("prints both when neither, both or only the overall test is significant", () => {
    const flat = chapterOf(periodsData([10, 11, 10, 11]), compare(["died"])).text;
    expect(flat).toMatch(/no significant difference was found \(.*?P = .*?\), and the rising trend from .*? was not significant \(.*?P for trend = /);
    const fall = chapterOf(periodsData([30, 22, 14, 5]), compare(["died"])).text;
    expect(fall).toMatch(/differed significantly \(.*?P <0\.001\), and there was a significant falling trend .*?P for trend <0\.001/);
    const peak = chapterOf(periodsData([10, 11, 10, 11]), compare(["peak"])).text;
    expect(peak).toMatch(/differed significantly \(.*?P <0\.001\), but the (?:rising|falling) trend .*? was not significant \(.*?P for trend = /);
  });

  it("follows the overall test: means, ranks, proportions, ordered categories", () => {
    const { results, chapter } = chapterOf(periodsData([8, 11, 14, 17]), compare(["bp", "peak", "died", "grade"], { tests: { bp: "anova", peak: "kruskal" } }));
    const method = (key: string) => results.find((r) => r.key === key)?.result.method;
    expect(["bp", "peak", "died", "grade"].map((id) => method(`${id}__trend`))).toEqual(["linear_contrast", "jonckheere_terpstra", "cochran_armitage", "linear_by_linear"]);
    expect(method("bp")).toBe("anova");
    expect(chapter.tables[0].rows.map((r) => r.at(-2)?.text ?? "").join(" ")).toMatch(/Rising; t = [\d.]+ \(df 156\).*Towards Severe; χ² = [\d.]+ \(df 1\)/);
    expect(chapter.methodsParagraph).toMatch(/the trend across them was tested beside the overall test with a linear contrast between the means, the Jonckheere-Terpstra test \(ranks\), the Cochran-Armitage test \(proportions\) or the linear-by-linear association test/);
    expect(chapter.methodsParagraph).toMatch(/followed the overall test and never its result/);
    expect(chapter.teaching[0].howToRead).toMatch(/two questions were asked/);
  });

  it("lists many variables with both P values", () => {
    const { text } = chapterOf(periodsData([10, 11, 10, 11]), compare(["bp", "peak", "died", "grade", "blood"]));
    expect(text).toMatch(/death \(P = [\d.]+; P for trend = [\d.]+\)/);
  });

  it("never gives a trend to groups that are only names", () => {
    const names = ["Delhi", "Agra", "Pune", "Goa"].map((label, i) => ({ value: i + 1, label }));
    const { results, chapter, text } = chapterOf(periodsData([8, 11, 14, 17], "nominal", names), compare(["died"]));
    expect(results.map((r) => r.key)).toContain("__trend");
    expect(results.some((r) => r.key === "died__trend")).toBe(false);
    expect(results.find((r) => r.key === "__trend")?.result.refusal).toMatch(/names without an order/);
    expect(text).not.toMatch(/P for trend/);
    expect(chapter.tables[0].header[0].map((c) => c.text)).not.toContain("P for trend");
    expect(chapter.tables[0].footnotes.join(" ")).toMatch(/No test for trend was done/);
  });

  it("gives no trend for a variable whose categories have no order, and still gives the others", () => {
    const { results, chapter } = chapterOf(periodsData([8, 11, 14, 17]), compare(["died", "blood"]));
    expect(results.find((r) => r.key === "blood__trend")?.result.status).toBe("refused");
    expect(results.find((r) => r.key === "died__trend")?.result.status).toBe("ok");
    expect(chapter.tables[0].footnotes.join(" ")).toMatch(/No test for trend for Blood group/);
  });

  it("does not take numbers in the names of a variable's categories for an order", () => {
    const data = periodsData([8, 11, 14, 17]);
    const typed: Dataset = { ...data, columns: data.columns.map((c) => (c.id === "blood" ? { ...c, label: "Tumour type", levels: ["Type 1", "Type 2", "Type 3"].map((label, value) => ({ value, label })) } : c)) };
    expect(chapterOf(typed, compare(["blood"], { tests: { blood: "chi_square" } })).results.find((r) => r.key === "blood__trend")?.result.refusal).toMatch(/have no order/);
  });

  it("needs three groups", () => {
    const data = periodsData([8, 11, 14, 17]);
    const { results } = chapterOf({ ...data, rows: data.rows.filter((r) => Number(r.period) < 3) }, compare(["died"]));
    expect(results.find((r) => r.key === "__trend")?.result.refusal).toMatch(/Only two groups/);
  });

  it("changes nothing else, and does nothing unless asked", () => {
    const data = periodsData([8, 11, 14, 17]);
    const variables = ["bp", "peak", "died", "grade", "blood"];
    const without = runPlan(data, planOf([compare(variables, { ordered: undefined })]))[0].results;
    const off = runPlan(data, planOf([compare(variables, { ordered: false })]))[0].results;
    const on = runPlan(data, planOf([compare(variables)]))[0].results;
    expect(off).toEqual(without);
    expect(on.filter((r) => !r.key.endsWith("__trend"))).toEqual(without);
  });

  it("holds each P value of the sentence against its own claim", () => {
    const outputs = runPlan(periodsData([8, 11, 14, 17]), planOf([compare(["died"])]));
    const wrong = "No significant difference was found (P = 0.137), and no significant trend was found (P for trend = 0.020).";
    expect(checkProse(wrong, outputs).problems.map((p) => p.message).join(" ")).toMatch(/not significant, but its P value is below/);
  });
});
