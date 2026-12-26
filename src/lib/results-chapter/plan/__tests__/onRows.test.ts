import { describe, expect, it } from "vitest";
import type { AnalysisPlan, AnalysisSpec, Cell, Column, Dataset, Derivation, Row } from "../../types";
import { rocAnalysis } from "../../stats/roc";
import { askCutoffs, namesRocCut, ROC_CUTS } from "../cutoffs";
import { settleOnRows } from "../onRows";
import { repeatedColumns, takeReadyMade } from "../readyMade";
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
    { id: "severity", label: "How severe", kind: "nominal", levels: ["more", "same", "less"].map((value) => ({ value, label: value })), of: (i) => (i < 6 ? null : ["more", "same", "less"][i % 3]) },
    { id: "attitude_category", label: "ATTITUDE CATEGORY", kind: "binary", levels: attitude, of: (i) => (i >= 6 && i % 3 === 0 ? "Good" : "Bad") },
    { id: "weight", label: "Weight", kind: "continuous", of: (i) => 50 + i },
    { id: "height", label: "Height", kind: "continuous", of: (i) => 150 + (i % 20) },
    { id: "bmi", label: "BMI", kind: "continuous", of: (i) => (i === 3 ? 66 : Math.round(((50 + i) / ((150 + (i % 20)) / 100) ** 2) * 10) / 10) },
    { id: "died", label: "Died", kind: "binary", levels: yn, of: (i) => Number(i % 5 === 0) },
  ]);
  const own: Derivation = { id: "good_attitude", label: "Attitude to the illness", kind: "binary", levels: yn, expression: 'if(severity == "more", 1, 0)' };
  const uses = (...variables: string[]): AnalysisSpec => ({ id: "t", type: "compare_groups", title: "T", group: "died", variables });
  const draft = plan([uses("good_attitude")], [own]);

  it("is found with the patients on whom the two differ", () => {
    expect(repeatedColumns(draft, sheet)).toEqual([expect.objectContaining({ differ: 6, blank: 6, patients: 60, column: expect.objectContaining({ id: "attitude_category" }) })]);
  });
  it("is used in place of the new column, which keeps its codes, and the resident is asked", () => {
    const now = settleOnRows(draft, sheet, { text: "" });
    expect(now.derivations[0]).toMatchObject({ id: "good_attitude", levels: yn, expression: 'if(attitude_category == "Good", 1, if(attitude_category == "Bad", 0, NA))' });
    expect(now.questions).toEqual([expect.objectContaining({ assumed: "As they are in the sheet", question: expect.stringContaining("differs for 6 of 60 patients") })]);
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
