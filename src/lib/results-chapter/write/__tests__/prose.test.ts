import { beforeAll, describe, expect, it } from "vitest";
import { planOf, trial } from "../../run/__tests__/fixtures";
import { runPlan } from "../../run/runAnalysis";
import type { AnalysisOutput, StatResult } from "../../types";
import { checkProse, fillPlaceholders } from "../prose";
import { formatNumber } from "../format";

let outputs: AnalysisOutput[];
let age: StatResult;
beforeAll(() => {
  outputs = runPlan(trial(), planOf([{ id: "a1", title: "By arm", type: "compare_groups", group: "arm", variables: ["age", "relief"], test: "student_t" }]));
  const found = outputs[0].results.find((r) => r.key === "age");
  if (!found) throw new Error("no result");
  age = found.result;
});
const problems = (text: string) => checkProse(text, outputs).problems.map((p) => p.token);

describe("fillPlaceholders", () => {
  it("prints the engine's number", () => {
    const { text, unresolved } = fillPlaceholders("P = {{a1.age.p}}, t = {{a1.age.statistic.value|3}}, difference {{a1.age.mean_difference}} ({{a1.age.mean_difference.ci}})", outputs);
    expect(unresolved).toEqual([]);
    expect(text).toContain(`P = ${formatNumber(age.p, "p")}, t = ${formatNumber(age.statistic?.value, "decimal", 3)}`);
    expect(checkProse(text, outputs).ok).toBe(true);
  });
  it("leaves unknown placeholders and reports them", () => {
    expect(fillPlaceholders("{{a1.nothing.p}} {{a9.age.p}} {{a1.constructor}}", outputs).unresolved).toHaveLength(3);
  });
  it("leaves table and figure references alone", () => {
    const text = "See {{table:a1_table}} and {{figure:a1_age_figure}}.";
    expect(fillPlaceholders(text, outputs)).toEqual({ text, unresolved: [] });
  });
});

describe("checkProse", () => {
  it("rejects a number that no output holds", () => {
    expect(problems("The mean age was 1234.5 years.")).toEqual(["1234.5"]);
    expect(problems("There were 80 patients.")).toEqual([]);
  });
  it("accepts raised digits in units and names, never as numbers", () => {
    expect(problems("Body mass index is given in kg/m², area in cm² and volume in mm³.")).toEqual([]);
    expect(problems("The χ² test was used, and R² is reported.")).toEqual([]);
    expect(problems("There were ²⁰ patients.")).toEqual(["²", "⁰"]);
    expect(problems("The count was given per 10⁹/L.")).toContain("⁹");
    const [first, ...rest] = outputs;
    const named = [{ ...first, spec: { ...first.spec, title: "Platelets (10⁹/L) by arm" } }, ...rest];
    expect(checkProse("Platelets are given in 10⁹/L.", named).problems).toEqual([]);
    expect(checkProse("Platelets are given in 10⁸/L.", named).ok).toBe(false);
  });
  it("accepts references to real tables only", () => {
    expect(problems("See {{table:a1_table}}.")).toEqual([]);
    expect(problems("See {{table:a7_table}}.")).toEqual(["{{table:a7_table}}"]);
  });
  it("rejects a placeholder that was not filled", () => {
    expect(problems("P = {{a1.zzz}}")).toEqual(["{{a1.zzz}}"]);
  });
  it("allows the usual fixed phrases and symbols", () => {
    expect(problems("P < 0.05 was significant, with 95% CI and χ² and R².")).toEqual([]);
  });
  it("rejects digits written another way", () => {
    expect(problems("There were ٤ patients and ½ died.")).toEqual(["٤", "½"]);
  });
  it("rejects 'no difference' and claims that contradict the P value", () => {
    expect(problems("There was no difference between the groups.")).toEqual(["no difference"]);
    const p = formatNumber(age.p, "p");
    const wrong = (age.p ?? 1) < 0.05 ? `The difference was not significant (P = ${p}).` : `The difference was significant (P = ${p}).`;
    expect(checkProse(wrong.replace("= <", "<"), outputs).ok).toBe(false);
  });
});

describe("checkProse on numbers in words", () => {
  const wrong: [string, string][] = [
    ["Ninety-seven patients were pain free.", "Ninety-seven"],
    ["Pain was relieved in seventy-seven of the patients.", "seventy-seven"],
    ["One hundred and six women took part.", "One hundred and six"],
    ["The drug worked in ninety-nine percent.", "ninety-nine"],
    ["Relief was fifty times as likely with the drug.", ""],
    ["Relief was twice as likely with the drug.", "twice"],
    ["The drug doubled the odds of relief.", "doubled"],
    ["There was a ninefold rise in the odds.", "ninefold"],
    ["Exactly one in ten patients had relief.", "one in ten"],
    ["A tenth of the patients had relief.", "A tenth"],
  ];
  it.each(wrong.filter(([, token]) => token))("rejects: %s", (text, token) => {
    expect(problems(text)).toEqual([token]);
  });
  it.each([
    "The two groups were compared, with one-way tests, and each test was two-sided.",
    "The odds rose for each one unit increase, and for every ten years of age.",
    "One of the groups was older, and no one was left out; the other one was younger.",
    "The seventeen variables were studied on thirteen occasions with a third measurement in the first half of the study.",
    "The half-life was not measured. The dose was given twice daily and pressure was measured three times a day.",
    "Of the eighty patients, forty were in each group.",
    "The double-blind phase had a six-month follow-up, and three or more groups were compared by thirteen raters.",
  ])("leaves alone: %s", (text) => {
    expect(problems(text)).toEqual([]);
  });
  it("accepts a fraction or a ratio that the results support", () => {
    const [drug] = [0, 1].map((i) => {
      const d = outputs[0].results.find((r) => r.key === "relief_summary")?.result.details as { groups: { counts: { percent: number }[] }[] };
      return d.groups[i].counts[1].percent;
    });
    const ten = Math.round(drug / 10);
    const word = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"][ten];
    if (Math.abs(drug - 10 * ten) <= 4) expect(problems(`About ${word} in ten patients had relief.`)).toEqual([]);
    expect(problems("More than one in a hundred patients had relief.")).toEqual(["one in a hundred"]);
  });
  it("accepts the counts of removed records when the cleaning is passed", () => {
    const text = "The records held 83 patients. 3 records were removed before the analysis, which left 80 patients.";
    const removed = [4, 9, 12].map((row) => ({ row, columnId: null, before: null, after: null, rule: "user_row_removed", reason: "", needsReview: false }));
    expect(problems(text)).toContain("83");
    expect(checkProse(text, outputs, { changes: removed }).problems).toEqual([]);
    expect(checkProse(text.replace("3 records", "Three records"), outputs, { changes: removed }).ok).toBe(true);
  });
});
