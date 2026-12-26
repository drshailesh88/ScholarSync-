import { beforeAll, describe, expect, it } from "vitest";
import { chapterNumbers } from "../../docx";
import { planOf, trial } from "../../run/__tests__/fixtures";
import { runPlan } from "../../run/runAnalysis";
import type { AnalysisOutput, AnalysisPlan, AnalysisSpec, ResultsChapter } from "../../types";
import { writeChapter } from "../chapter";
import { SETTINGS } from "../methods";
import { checkProse } from "../prose";

const specs: AnalysisSpec[] = [
  { id: "a1", title: "Patients", type: "describe", variables: ["age", "sex", "hb"] },
  { id: "a2", title: "Baseline by arm", type: "compare_groups", group: "arm", variables: ["age", "sex", "hb", "grade", "rare"], objective: "To compare the two arms" },
  { id: "a3", title: "Pain relief by arm", type: "compare_groups", group: "arm", variables: ["relief", "after"], objective: "To compare the two arms" },
  { id: "a4", title: "Pain before and after", type: "paired", measures: ["before", "after"], group: "arm" },
  { id: "a5", title: "Age and pain", type: "correlation", variables: ["age"], with: ["before", "hb"] },
  { id: "a6", title: "Predictors of relief", type: "regression", family: "logistic", outcome: "relief", predictors: ["arm", "age", "grade"], multivariable: true },
  { id: "a7", title: "Survival", type: "survival", time: "months", event: "died", group: "arm" },
  { id: "a8", title: "Pain as a marker", type: "roc", outcome: "relief", markers: ["after", "before"] },
  { id: "a9", title: "Impossible", type: "compare_groups", group: "arm", variables: ["arm"] },
  { id: "a10", title: "Older patients", type: "compare_groups", group: "arm", variables: ["after"], filter: [{ columnId: "age", op: ">=", value: 50 }] },
];

let plan: AnalysisPlan;
let outputs: AnalysisOutput[];
let chapter: ResultsChapter;
beforeAll(() => {
  plan = planOf(specs);
  outputs = runPlan(trial(), plan);
  chapter = writeChapter(trial(), plan, outputs);
});
const paragraphs = () => chapter.blocks.flatMap((b) => (b.type === "paragraph" ? [b.text] : []));

describe("writeChapter", () => {
  it("prints no number that is not in the results", () => {
    for (const text of paragraphs()) expect(checkProse(text, outputs).problems, text).toEqual([]);
  });
  it("never claims that there is no difference", () => {
    expect(paragraphs().join(" ")).not.toMatch(/\bno (difference|association|correlation|effect)\b/i);
    expect(paragraphs().join(" ")).not.toMatch(/undefined|NaN|null|\[object/);
  });
  it("places every table and figure once, after the text that mentions it, numbered in the order of mention", () => {
    const { tables } = chapterNumbers(chapter, 5);
    const mentions = [...new Set([...paragraphs().join(" ").matchAll(/\{\{table:([^}]+)\}\}/g)].map((m) => m[1]))];
    expect(mentions).toEqual(chapter.blocks.flatMap((b) => (b.type === "table" ? [b.tableId] : [])));
    expect(new Set(mentions)).toEqual(new Set(chapter.tables.map((t) => t.id)));
    expect([...Object.keys(tables instanceof Map ? Object.fromEntries(tables) : tables)]).toHaveLength(chapter.tables.length);
    const drawn = chapter.blocks.flatMap((b) => (b.type === "figure" ? [b.figureId] : []));
    expect(drawn).toEqual([...new Set(drawn)]);
    expect(new Set(drawn)).toEqual(new Set(chapter.figures.map((f) => f.id)));
  });
  it("has one section for each objective", () => {
    const heads = chapter.blocks.flatMap((b) => (b.type === "heading" ? [`${b.level} ${b.text}`] : []));
    expect(heads.slice(0, 5)).toEqual(["1 Study participants", "1 Patients", "1 To compare the two arms", "2 Baseline by arm", "2 Pain relief by arm"]);
  });
  it("starts with who was studied and what was missing", () => {
    // The plan has an impossible analysis, so the chapter opens by saying what is missing.
    expect(paragraphs()[0]).toMatch(/^<b>This chapter is not complete\.<\/b> 1 of the \d+ planned analyses could not be run:$/);
    expect(paragraphs()[1]).toMatch(/^• Impossible: /);
    expect(paragraphs()[2]).toMatch(/^The records of 80 patients were available for analysis\. Values were missing for haemoglobin \(4\)\./);
  });
  it("says when an analysis covers only some of the patients", () => {
    expect(paragraphs().join(" ")).toMatch(/limited to 45 of the 80 patients \(Age: at least 50\)/);
  });
  it("says in the text and in the warnings what was refused", () => {
    expect(paragraphs().join(" ")).toMatch(/Arm is not reported\./);
    expect(chapter.warnings.some((w) => w.startsWith("Impossible:"))).toBe(true);
  });
  it("names each test in the methods, with no digit that is not a setting", () => {
    const text = chapter.methodsParagraph;
    for (const words of ["chi-square", "Fisher's exact test", "Shapiro-Wilk", "logistic regression", "Kaplan-Meier", "log-rank", "DeLong", "Youden", "two-sided", "P < 0.05", "survival"]) expect(text).toContain(words);
    for (const m of text.match(/\d+(?:\.\d+)?/g) ?? []) expect(SETTINGS.has(m), m).toBe(true);
  });
  it("counts the records that were removed when the cleaning log is given", () => {
    const removed = { row: 9, columnId: null, before: null, after: null, rule: "user_row_removed", reason: "", needsReview: false };
    const again = writeChapter(trial(), plan, outputs, { changes: [removed, { ...removed, row: 12 }, { ...removed, rule: "implausible_value", needsReview: true }] });
    expect(again.blocks[3]).toMatchObject({ text: expect.stringMatching(/^The records held 82 patients\. 2 records were removed/) as string });
    expect(again.warnings.join()).toMatch(/1 cleaning change needs your check/);
  });
  it("is the same every time, and after a trip through JSON", () => {
    expect(writeChapter(trial(), plan, outputs)).toEqual(chapter);
    const stored = JSON.parse(JSON.stringify(outputs)) as AnalysisOutput[];
    expect(writeChapter(trial(), plan, stored).blocks).toEqual(chapter.blocks);
  });
  it("copes with an empty plan", () => {
    const empty = writeChapter(trial(), planOf([]), []);
    expect(empty.tables).toEqual([]);
    expect(empty.methodsParagraph).toBe("");
  });
});

describe("teaching notes", () => {
  it("has a complete note for each analysis that gave a result", () => {
    expect(chapter.teaching.map((t) => t.analysisId)).toEqual(["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a10"]);
    for (const t of chapter.teaching) {
      expect(t.viva.length).toBeGreaterThanOrEqual(3);
      expect(t.viva.length).toBeLessThanOrEqual(5);
      expect(t.what).toContain("What it assumes:");
      for (const text of [t.what, t.why, t.howToRead]) { expect(text.length).toBeGreaterThan(40); expect(text).not.toMatch(/undefined|NaN|because a value was missing/); }
    }
  });
});

describe("the wording of counts", () => {
  const prose = (group: string, variables: string[]): string =>
    writeChapter(trial(), planOf([{ id: "c1", title: "Compared", type: "compare_groups", group, variables }]), runPlan(trial(), planOf([{ id: "c1", title: "Compared", type: "compare_groups", group, variables }])))
      .blocks.map((b) => (b.type === "paragraph" ? b.text : "")).join(" ");
  it("does not say 'in' twice", () => {
    expect(prose("relief", ["sex", "died"])).toMatch(/Death was recorded in \d+ of \d+ \([\d.]+%\) patients without pain relief and \d+ of \d+ \([\d.]+%\) patients with it;/);
    expect(prose("arm", ["died"])).toMatch(/Death was recorded in \d+ of \d+ patients \([\d.]+%\) in the Placebo group and \d+ of \d+ \([\d.]+%\) in the Drug group;/);
    expect(prose("sex", ["died"])).toMatch(/\([\d.]+%\) male patients and \d+ of \d+ \([\d.]+%\) female patients;/);
  });
  it("names a coded group by its variable", () => {
    expect(prose("grade", ["died"])).toContain("patients with grade 2");
  });
});
