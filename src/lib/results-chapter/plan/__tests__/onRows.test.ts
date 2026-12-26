import { describe, expect, it } from "vitest";
import type { AnalysisPlan, AnalysisSpec, Cell, Column, Dataset, Derivation, Row } from "../../types";
import { rocAnalysis } from "../../stats/roc";
import { askCutoffs, namesRocCut, ROC_CUTS } from "../cutoffs";
import { profileDataset } from "../../ingest/profile";
import { settleOnRows } from "../onRows";
import { makePlan } from "../planLoop";
import { repeatedColumns, takeReadyMade } from "../readyMade";
import { validatePlan } from "../schema";
import { plan } from "./fixtures";

const N = 60;
function data(columns: (Omit<Column, "missing" | "sourceIndex"> & { of: (i: number) => Cell })[]): Dataset {
  const rows = Array.from({ length: N }, (_, i): Row => Object.assign({}, ...columns.map((c) => ({ [c.id]: c.of(i) }))));
  return { name: "s", rows, columns: columns.map(({ of, ...c }, sourceIndex) => { void of; return { ...c, sourceIndex, missing: rows.filter((r) => r[c.id] === null).length }; }) };
}
const yn = [{ value: 0, label: "No" }, { value: 1, label: "Yes" }];
const attitude = [{ value: "Good", label: "Good" }, { value: "Bad", label: "Bad" }];

describe("a category that stands ready in the sheet", () => {
  const sheet = data([
    { id: "severity", label: "How severe", kind: "nominal", levels: ["more", "same", "less"].map((value) => ({ value, label: value })), of: (i) => (i < 3 ? "more" : ["more", "same", "less"][i % 3]) },
    { id: "attitude_category", label: "ATTITUDE TO ILLNESS CATEGORY", kind: "binary", levels: attitude, of: (i) => (i >= 3 && i % 3 === 0 ? "Good" : "Bad") },
    { id: "weight", label: "Weight", kind: "continuous", of: (i) => 50 + i },
    { id: "height", label: "Height", kind: "continuous", of: (i) => 150 + (i % 20) },
    { id: "bmi", label: "BMI", kind: "continuous", of: (i) => (i === 3 ? 66 : Math.round(((50 + i) / ((150 + (i % 20)) / 100) ** 2) * 10) / 10) },
    { id: "died", label: "Died", kind: "binary", levels: yn, of: (i) => Number(i % 5 === 0) },
  ]);
  const own: Derivation = { id: "good_attitude", label: "Attitude to the illness", kind: "binary", levels: yn, expression: 'if(severity == "more", 1, 0)' };
  const uses = (...variables: string[]): AnalysisSpec => ({ id: "t", type: "compare_groups", title: "T", group: "died", variables });
  const draft = plan([uses("good_attitude")], [own]);

  it("is found with the patients on whom the two differ", () => {
    expect(repeatedColumns(draft, sheet)).toEqual([expect.objectContaining({ differ: 3, blank: 0, patients: 60, column: expect.objectContaining({ id: "attitude_category" }) })]);
  });
  it("is used in place of the new column, which keeps its codes, and the resident is asked", () => {
    const now = settleOnRows(draft, sheet, { text: "" });
    expect(now.derivations[0]).toMatchObject({ id: "good_attitude", levels: yn, expression: 'if(attitude_category == "Good", 1, if(attitude_category == "Bad", 0, NA))' });
    expect(now.questions).toEqual([expect.objectContaining({ assumed: "As they are in the sheet", question: expect.stringContaining("differs for 3 of 60 patients") })]);
    // Asked once: the plan now rests on the sheet's column.
    expect(settleOnRows(now, sheet, { text: "" })).toEqual(now);
  });
  it("is not printed twice", () => {
    expect(settleOnRows(plan([uses("attitude_category", "good_attitude")], [own]), sheet, { text: "" }).analyses[0]).toMatchObject({ variables: ["attitude_category"] });
  });
  it("stays aside when the resident wants it worked out afresh", () => {
    const { question } = settleOnRows(draft, sheet, { text: "" }).questions[0];
    expect(takeReadyMade(draft, sheet, [{ question, answer: "Worked out afresh" }])).toEqual(draft);
    expect(takeReadyMade(draft, sheet, [{ question, answer: "As they are in the sheet" }]).questions).toEqual([]);
  });
  it("holds for measurements too, within rounding", () => {
    const bmi: Derivation = { id: "bmi_calc", label: "BMI", kind: "continuous", expression: "weight / (height / 100) ^ 2" };
    const now = takeReadyMade(plan([uses("bmi_calc")], [bmi]), sheet);
    expect(now.derivations[0].expression).toBe("bmi");
    expect(now.questions[0].question).toContain('"BMI" (differs for 1 of 60 patients)');
  });
  it("does not take two counts that are mostly zero for one another", () => {
    const counts = data([
      { id: "blood_basophils", label: "Blood basophils", kind: "continuous", of: (i) => (i % 10 === 0 ? 20 + i : 0) },
      { id: "blood_promyelocytes", label: "Blood promyelocytes", kind: "continuous", of: (i) => (i % 10 === 1 && i < 41 ? 30 + i : i % 25 === 0 ? 7 + i : 0) },
      { id: "died", label: "Died", kind: "binary", levels: yn, of: (i) => Number(i % 5 === 0) },
      { id: "days", label: "Days", kind: "continuous", of: (i) => i },
    ]);
    const per: Derivation = { id: "blood_h", label: "Blood basophils per 100", kind: "continuous", expression: "blood_basophils / 100" };
    const icu: Derivation = { id: "died_late", label: "Died late", kind: "binary", levels: yn, expression: "if(days == 0 or days == 15 or days == 30 or days == 45, 1, 0)" };
    expect(repeatedColumns(plan([uses("blood_h", "died_late")], [per, icu]), counts)).toEqual([]);
  });
  it("leaves a value that was blanked on purpose, and a column of another meaning, alone", () => {
    const clean: Derivation = { id: "bmi_ok", label: "BMI", kind: "continuous", expression: "if(weight > 105, NA, weight)" };
    const other: Derivation = { id: "death_30", label: "Death within 30 days", kind: "binary", levels: yn, expression: "if(weight > 200, 1, 0)" };
    expect(repeatedColumns(plan([uses("bmi_ok", "death_30")], [clean, other]), sheet)).toEqual([]);
  });
});

describe("a ready-made column with values for patients who have nothing recorded in its parts", () => {
  // Only the first 40 came back for the second visit; the sheet repeats the first score for the rest.
  const items = ["knee_1", "knee_2"].map((id, k) => ({ id, label: `Second visit item ${k + 1}`, kind: "continuous" as const, of: (i: number): Cell => (i < 40 ? (i * (k + 3)) % 11 : null) }));
  const sheet = data([
    ...items,
    { id: "knee_total", label: "Knee pain (2)", kind: "continuous", of: (i) => (i < 40 ? 100 - ((i * 3) % 11) - ((i * 4) % 11) : 70 + (i % 9)) },
    { id: "sex", label: "Sex", kind: "binary", levels: yn, of: (i) => i % 2 },
  ]);
  const retest: Derivation = { id: "pain_retest", label: "Knee pain at the second visit", kind: "continuous", expression: "100 - (knee_1 + knee_2)" };
  const draft = plan([{ id: "t", type: "compare_groups", title: "T", group: "sex", variables: ["pain_retest"] }], [retest]);
  const own = { question: 'The column "Knee pain (2)" has 60 values, but only 40 patients came back; which second score should be used?', answer: "Calculate it from the two second items (40 patients)" };
  const ready = settleOnRows(draft, sheet, { text: "" }).questions[0];
  const expression = (answers: { question: string; answer: string }[]): string => settleOnRows(draft, sheet, { text: "", answers }).derivations[0].expression;

  it("is not used until the resident says so, and is asked about with the numbers", () => {
    const now = settleOnRows(draft, sheet, { text: "" });
    expect(now.derivations).toEqual([retest]);
    expect(now.questions).toEqual([expect.objectContaining({ assumed: "Worked out afresh" })]);
    expect(now.questions[0].question).toContain('"Knee pain (2)" (60 patients have a value; 20 of them have nothing recorded to work it out from)');
  });
  it("never takes the place of what the resident answered, in any words", () => {
    expect(expression([own])).toBe(retest.expression);
    expect(expression([{ ...own, answer: "Only the patients who filled in the second form" }])).toBe(retest.expression);
  });
  it("is used when the resident chooses it", () => {
    expect(expression([{ question: ready.question, answer: "As they are in the sheet" }])).toBe("knee_total");
  });
  it("asks once more when two answers contradict each other, and then follows the last word", () => {
    const both = [own, { question: ready.question, answer: "As they are in the sheet" }];
    const now = settleOnRows(draft, sheet, { text: "", answers: both });
    expect(now.derivations).toEqual([retest]);
    expect(now.questions).toEqual([expect.objectContaining({ question: expect.stringMatching(/^Your answers on "Knee pain \(2\)" do not agree/) })]);
    const last = [...both, { question: now.questions[0].question, answer: "As they are in the sheet" }];
    expect(settleOnRows(draft, sheet, { text: "", answers: last })).toMatchObject({ derivations: [{ expression: "knee_total" }], questions: [] });
  });
  it("is not settled by an answer about something else", () => {
    expect(settleOnRows(draft, sheet, { text: "", answers: [{ question: 'Is a high "Knee pain (2)" good or bad?', answer: "Good" }] }).questions).toHaveLength(1);
  });
  it("gives way to one question when the planner asked the same", () => {
    const asked = { ...draft, questions: [{ id: "which", question: own.question, options: ["Calculate it", "Use the column"], assumed: "Use the column" }] };
    expect(settleOnRows(asked, sheet, { text: "" }).questions.map((q) => q.id)).toEqual(["ready_pain_retest"]);
  });
});

describe("a category whose name is cut in the profile", () => {
  const tail = " out of every 10 occurrences when health-related information is needed, by phone or by computer";
  const names = ["Performed 1-2 times", "Performed 3-5 times", "Performed 6-9 times"].map((x) => x + tail);
  const levels = names.map((value) => ({ value, label: value }));
  const sheet = data([
    { id: "internet", label: "Internet use", kind: "nominal", levels, of: (i) => names[i % 3] },
    { id: "died", label: "Died", kind: "binary", levels: yn, of: (i) => Number(i % 5 === 0) },
    { id: "age", label: "Age", kind: "continuous", of: (i) => 40 + (i % 30) },
  ]);
  const shown = profileDataset(sheet).columns[0].levels?.map((l) => String(l.value).trim()) ?? [];
  const seldom: Derivation = { id: "seldom", label: "Seldom", kind: "binary", levels: yn, expression: `if(internet == "${shown[0]}", 1, 0)` };
  const same: Derivation = { id: "use", label: "Use", kind: "nominal", levels: shown.map((value) => ({ value, label: value })), expression: "internet" };
  const draft = plan([
    { id: "t", type: "compare_groups", title: "T", group: "died", variables: ["seldom", "use"], filter: [{ columnId: "internet", op: "in", value: [shown[0], shown[1]] }] },
    { id: "r", type: "regression", title: "R", family: "logistic", outcome: "died", predictors: ["internet", "use"], reference: { internet: shown[1], use: shown[2] } },
    { id: "d", type: "describe", title: "D", variables: ["internet"], norms: { internet: { value: 0.3, level: shown[0], source: "x" } } },
  ], [seldom, same]);

  it("gets its full name back in formulas, levels, filters, references and published values", () => {
    expect(shown[0].length).toBeLessThan(81);
    expect(validatePlan(draft, sheet).join(" ")).toContain("is not a category");
    const now = settleOnRows(draft, sheet, { text: "" });
    expect(now.derivations[0].expression).toBe(`if(internet == "${names[0]}", 1, 0)`);
    expect(now.derivations[1].levels).toEqual(levels);
    expect(now.analyses[0].filter).toEqual([{ columnId: "internet", op: "in", value: names.slice(0, 2) }]);
    expect(now.analyses[1]).toMatchObject({ reference: { internet: names[1], use: names[2] } });
    expect(now.analyses[2]).toMatchObject({ norms: { internet: { level: names[0] } } });
    expect(validatePlan(now, sheet).filter((e) => /categor|level/.test(e))).toEqual([]);
    expect(settleOnRows(now, sheet, { text: "" })).toEqual(now);
  });
  it("is left alone, and refused by the check, when two names share the cut", () => {
    const long = "Performed most of the times when health-related information was needed at home or at work";
    const twins = [`${long}, alone`, `${long}, with help`, "Never"];
    const two = data([
      { id: "internet", label: "Internet use", kind: "nominal", levels: twins.map((value) => ({ value, label: value })), of: (i) => twins[i % 3] },
      { id: "died", label: "Died", kind: "binary", levels: yn, of: (i) => Number(i % 5 === 0) },
    ]);
    const cut = long.slice(0, 80);
    const vague = plan([{ id: "t", type: "describe", title: "T", variables: ["died"], filter: [{ columnId: "internet", op: "==", value: cut }] }]);
    expect(settleOnRows(vague, two, { text: "" })).toEqual(vague);
    expect(validatePlan(vague, two).join(" ")).toContain("has no level");
    // The planner is told already, from the profile alone.
    expect(validatePlan(vague, profileDataset(two)).join(" ")).toContain("Two categories");
    const made = plan([{ id: "t", type: "describe", title: "T", variables: ["alone"] }], [{ id: "alone", label: "Alone", kind: "binary", expression: `if(internet == "${cut}", 1, 0)` }]);
    expect(validatePlan(made, profileDataset(two)).join(" ")).toContain("Two categories");
  });
  it("goes back to the planner as the planner knows it", async () => {
    const now = settleOnRows(draft, sheet, { text: "" });
    let seen = "";
    const made = await makePlan({ question: "Does internet use differ?", profile: profileDataset(sheet), draft: now, answers: [{ question: "Q", answer: "A" }] }, (_s, user) => {
      seen = user;
      return Promise.resolve(JSON.stringify(plan([{ id: "t", type: "compare_groups", title: "T", group: "died", variables: ["seldom"] }], [seldom])));
    });
    expect(seen).not.toContain(names[0]);
    expect(seen).toContain(shown[0]);
    expect(made).toMatchObject({ source: "model", calls: 1 });
  });
  it("keeps its other spaces and signs when the planner reads them tidied", () => {
    const odd = "Twice  a day | or more";
    const spaced = data([
      { id: "dose", label: "Dose", kind: "binary", levels: [odd, "Once"].map((value) => ({ value, label: value })), of: (i) => (i % 2 ? odd : "Once") },
    ]);
    const read = plan([{ id: "t", type: "describe", title: "T", variables: ["dose"], filter: [{ columnId: "dose", op: "==", value: "Twice a day / or more" }] }]);
    expect(validatePlan(read, profileDataset(spaced))).toEqual([]);
    expect(settleOnRows(read, spaced, { text: "" }).analyses[0].filter?.[0].value).toBe(odd);
  });
});

describe("a cut-off that the Methods take from a ROC curve", () => {
  const sheet = data([
    { id: "nlr", label: "NLR", kind: "continuous", of: (i) => 1 + ((i * 7) % N) / 10 },
    { id: "relapse", label: "Relapse", kind: "binary", levels: yn, of: (i) => Number((i * 7) % N >= 40 || i % 11 === 0) },
  ]);
  const text = "Optimal cut-off values were determined by receiver operating characteristic analysis. High and low groups were compared.";
  const high: Derivation = { id: "nlr_high", label: "NLR group (provisional: median 3.95)", kind: "binary", expression: "if(nlr > 3.95, 1, 0)", levels: [{ value: 0, label: "Low (≤3.95)" }, { value: 1, label: "High (>3.95)" }] };
  const draft: AnalysisPlan = plan([
    { id: "roc", type: "roc", title: "ROC", outcome: "relapse", markers: ["nlr"] },
    { id: "t", type: "compare_groups", title: "Relapse by NLR", group: "nlr_high", variables: ["relapse"], rationale: "Compares the groups. The cut-off is provisional until the curve is drawn." },
  ], [high]);

  it("is recognised only when the text says so", () => {
    expect(namesRocCut(text)).toBe(true);
    expect(namesRocCut("Discrimination was given as the area under the ROC curve.")).toBe(false);
  });
  it("is asked about from the profile alone, and filled from the rows by the plan's own curve", () => {
    const asked = askCutoffs(draft, { n: N, columns: sheet.columns.map((c) => ({ ...c, present: N, median: 3.95 })) }, text);
    expect(asked.questions).toEqual([expect.objectContaining({ id: ROC_CUTS })]);
    const now = settleOnRows(asked, sheet, { text });
    const best = rocAnalysis(sheet, { outcome: "relapse", marker: "nlr" }).details.cutoff as { observed: number };
    expect(now.derivations[0]).toMatchObject({ expression: `if(nlr >= ${best.observed}, 1, 0)`, label: `NLR group (ROC cut-off ${best.observed})` });
    expect(now.derivations[0].levels?.map((l) => l.label)).toEqual([`Low (<${best.observed})`, `High (≥${best.observed})`]);
    expect(now.analyses[1].rationale).toBe("Compares the groups.");
    expect(now.questions).toEqual([expect.objectContaining({ id: ROC_CUTS, question: expect.stringContaining(`"NLR" ${best.observed}`) })]);
  });
  it("leaves a number that the text gives", () => {
    expect(settleOnRows(draft, sheet, { text: `${text} The cut-off was 3.95.` }).derivations[0]).toEqual(high);
    expect(settleOnRows(draft, sheet, { text, answers: [{ question: "Which cut-offs should be used?", answer: "3.95" }] }).derivations[0]).toEqual(high);
  });
});
