import { describe, expect, it } from "vitest";
import type { AnalysisOutput } from "../../types";
import { analysisOutputSchema, cleaningForPolish, maskNumbers, outputsForPolish, polishParagraphs } from "../polish";

const outputs: AnalysisOutput[] = [
  {
    spec: { id: "t1", type: "compare_groups", title: "HbA1c by arm", group: "arm", variables: ["hba1c"] },
    results: [
      {
        key: "hba1c",
        result: {
          method: "welch_t", label: "Welch's t test", n: 1200, p: 0.034,
          statistic: { name: "t", value: 2.13, df: 98.2 },
          estimates: [{ name: "mean_difference", label: "Mean difference", value: 1.25, ci: { low: 0.1, high: 2.4, level: 0.95 } }],
          details: { meanA: 8.1, meanB: 6.85, residuals: [1, 2], rows: Array.from({ length: 60 }, (_, i) => i) },
          choices: [], assumptions: [], warnings: [], status: "ok",
        },
      },
    ],
    tables: [], figures: [{ id: "f", title: "Fig", legend: "", svg: "<svg/>", width: 1, height: 1 }], rCode: "x",
  },
];
const original = "The mean HbA1c was higher in arm A (8.1) than in arm B (6.85). The difference was 1.25 (95% CI 0.10 to 2.40, P = 0.034).";
const { masked, numbers } = maskNumbers(original);
const reply = (text: string) => () => Promise.resolve(JSON.stringify({ paragraphs: [{ id: 1, text }] }));
const polish = async (text: string) => (await polishParagraphs([original], outputs, reply(text)))[0];

describe("polish", () => {
  it("hides every number from the model", () => {
    expect(masked.replace(/\{\{\d+\}\}/g, "")).not.toMatch(/\d/);
    expect(numbers).toEqual(["1", "8.1", "6.85", "1.25", "95", "0.10", "2.40", "0.034"]);
    expect(maskNumbers("In 1,200 patients, {{t1.hba1c.p}} held").numbers).toEqual(["1,200", "{{t1.hba1c.p}}"]);
  });
  it("puts the numbers back into a faithful rewrite", async () => {
    const better = masked.replace("). The difference was", "), a difference of");
    await expect(polish(better)).resolves.toEqual({ text: original.replace("). The difference was", "), a difference of"), changed: true });
  });
  it.each([
    ["a lost number", masked.replace(" ({{3}})", ""), /dropped/],
    ["swapped numbers", masked.replace("{{2}}", "{{x}}").replace("{{3}}", "{{2}}").replace("{{x}}", "{{3}}"), /moved/],
    ["a new number", `${masked} This held in 40 patients.`, /added a number/],
    ["a reversed direction", masked.replace("higher", "lower"), /direction/],
    ["a new negation", masked.replace("was higher", "was not higher"), /direction/],
    ["a claim against its P value", masked.replace("The difference", "The insignificant difference"), /significance/],
  ])("keeps the original after %s", async (_name, text, reason) => {
    const result = await polish(text);
    expect(result).toMatchObject({ text: original, changed: false });
    expect(result.reason).toMatch(reason);
  });
  it("keeps the original when the numbers are not from the outputs, or the reply is unreadable", async () => {
    const [untraceable] = await polishParagraphs(["There were 77 deaths."], outputs, reply("Deaths numbered {{1}}."));
    expect(untraceable).toMatchObject({ text: "There were 77 deaths.", changed: false });
    const [unreadable] = await polishParagraphs([original], outputs, () => Promise.resolve("no"));
    expect(unreadable.text).toBe(original);
  });
  it("lets the counts of removed records through once the cleaning is known", async () => {
    const text = "Records removed: 3.";
    const rewrite = reply("In cleaning, {{1}} records were removed.");
    const removed = [5, 9, 12].map((row) => ({ row, columnId: null, before: "x", after: null, rule: "user_row_removed", reason: "You removed it.", needsReview: false }));
    const cleaning = cleaningForPolish({ changes: removed });
    expect(JSON.stringify(cleaning)).not.toContain("x");
    expect((await polishParagraphs([text], outputs, rewrite))[0].changed).toBe(false);
    expect((await polishParagraphs([text], outputs, rewrite, cleaning))[0]).toEqual({ text: "In cleaning, 3 records were removed.", changed: true });
  });
  it("sends no patient lists, drawings or code", () => {
    const [slim] = outputsForPolish(outputs);
    expect(slim.results[0].result.details).toEqual({ meanA: 8.1, meanB: 6.85, rows: [] });
    expect(slim.figures[0].svg).toBe("");
    expect(analysisOutputSchema.parse(slim)).toEqual(slim);
  });
});
