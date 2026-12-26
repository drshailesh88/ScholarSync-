import { describe, expect, it } from "vitest";
import { chapterToTiptap } from "@/lib/results-chapter/docx";
import { addCorrection, cleanWorkbook } from "@/lib/results-chapter/ingest";
import { addNotices } from "@/lib/results-chapter/opening";
import type { PlannerInput } from "@/lib/results-chapter/plan/prompt";
import type { PlanResult } from "@/lib/results-chapter/plan/planLoop";
import { runPlan } from "@/lib/results-chapter/run";
import type { AnalysisPlan, Cell } from "@/lib/results-chapter/types";
import { writeChapter } from "@/lib/results-chapter/write";
import { repeatsIn } from "../cleaning-words";
import { askedOn, codedColumns, inOrder, isAboutCodes, noteTables, PROVISIONAL, provisionalNotices } from "../codes";
import { answerBasicPlan, basicPlan, choosePlan, givenAnswers, renameInBasicPlan } from "../planning";
import { NEW_STUDY, type Study } from "../study";

const rows: Cell[][] = [["Age", "Arm", "Wound infection", "Hb"], ...Array.from({ length: 60 }, (_, i): Cell[] => [20 + ((i * 7) % 50), 1 + (i % 2), i % 3 === 0 ? 1 : 0, 9 + ((i * 13) % 50) / 10])];
const sheet = (levels = {}) => cleanWorkbook({ fileName: "a.xlsx", sheets: [{ name: "Sheet1", rows }] }, { overrides: { levels } });
const plan: AnalysisPlan = {
  question: "q",
  design: "rct",
  derivations: [{ id: "infected_arm", label: "Infected in arm 2", kind: "binary", expression: "wound_infection == 1 and arm == 2" }],
  analyses: [{ id: "a1", type: "compare_groups", title: "Comparison of hb by arm", group: "arm", variables: ["hb", "age"], rationale: "" }],
  questions: [{ id: "codes_arm", question: 'What do the codes 1, 2 in "Arm" stand for?', options: [], assumed: "" }, { id: "q2", question: "Which patients count?", options: ["All"], assumed: "All" }],
};
const study: Study = { ...NEW_STUDY, question: "Does wound infection differ by arm?" };

describe("coded columns", () => {
  it("lists the unexplained codes the plan uses, also through worked-out columns, with their counts", () => {
    const coded = codedColumns(sheet(), plan, {});
    expect(coded.map((c) => [c.id, c.directs, c.confirmed])).toEqual([["arm", true, false]]);
    expect(coded[0].counts).toEqual([30, 30]);
    const derived = { ...plan, analyses: [{ id: "a", type: "describe" as const, title: "", variables: ["infected_arm"], rationale: "" }] };
    expect(codedColumns(sheet(), derived, {}).map((c) => c.id)).toEqual(["arm", "wound_infection"]);
    expect(plan.questions.filter((q) => askedOn(q, coded).length > 0).map((q) => q.id)).toEqual(["codes_arm"]);
  });

  it("puts the category that is counted second, whichever code it has", () => {
    expect(inOrder([{ value: 1, label: "Yes" }, { value: 2, label: "No" }]).map((l) => l.value)).toEqual([2, 1]);
    expect(inOrder([{ value: 0, label: "Iron" }, { value: 1, label: "Placebo" }]).map((l) => l.value)).toEqual([1, 0]);
    expect(inOrder([{ value: 0, label: "Left" }, { value: 1, label: "Right" }]).map((l) => l.value)).toEqual([0, 1]);
  });

  it("gives a basic plan the new names in its headings", () => {
    const before = sheet();
    const after = sheet({ arm: [{ value: 1, label: "Mesh" }, { value: 2, label: "Suture" }] });
    const first = basicPlan(study, before.dataset).plan;
    expect(JSON.stringify(first)).not.toContain("Mesh");
    const next = renameInBasicPlan(study, first, before.dataset, after.dataset);
    expect(next.analyses.map((a) => a.title).join("\n").toLowerCase()).toContain("between mesh and suture");
    // An analysis taken out by hand stays out.
    const cut = { ...first, analyses: first.analyses.slice(0, 1) };
    expect(renameInBasicPlan(study, cut, before.dataset, after.dataset).analyses).toHaveLength(1);
  });

  it("marks the text, the tables and the R script until the codes are confirmed", () => {
    const cleaned = sheet();
    const outputs = runPlan(cleaned.dataset, plan, cleaned.rowOrigins);
    const chapter = writeChapter(cleaned.dataset, plan, outputs, cleaned);
    const open = [{ label: "Arm", columns: ["arm"], analyses: [] }];
    const marked = addNotices(noteTables(chapter, outputs, plan, open), provisionalNotices(open));
    const printed = JSON.stringify(chapterToTiptap(marked));
    expect(printed.split(PROVISIONAL).length - 1).toBe(1 + marked.tables.length);
    expect(marked.rScript.startsWith(`# ${PROVISIONAL}`)).toBe(true);
    expect(addNotices(noteTables(chapter, outputs, plan, []), provisionalNotices([]))).toBe(chapter);
  });
});

describe("answers for the second plan", () => {
  it("sends the first plan with every answer and the names of the codes", async () => {
    const cleaned = sheet({ arm: [{ value: 1, label: "Mesh" }, { value: 2, label: "Suture" }] });
    const answers = givenAnswers({ ...study, answers: { q2: "" } }, plan.questions, codedColumns(cleaned, plan, { arm: true }));
    expect(answers).toEqual([
      { question: 'What do the codes 1, 2 in "Arm" stand for?', answer: "1 = Mesh, 2 = Suture" },
      { question: "Which patients count?", answer: "None of these" },
    ]);
    // Codes nobody has confirmed are not passed off as answered.
    expect(givenAnswers(study, plan.questions, codedColumns(sheet(), plan, {})).map((a) => a.question)).toEqual(["Which patients count?"]);
    const asked: unknown[] = [];
    const planner = async (input: PlannerInput): Promise<PlanResult> => (asked.push([input.answers, input.draft]), { plan, source: "model", warnings: [], provisional: [], tables: [], leftOut: [], calls: 1 });
    await choosePlan(study, cleaned, planner, new AbortController().signal, null);
    await choosePlan({ ...study, plan }, cleaned, planner, new AbortController().signal, null, answers);
    expect(asked).toEqual([[undefined, undefined], [answers, plan]]);
  });
});

describe("numbers that may be steps or kinds", () => {
  const asking: AnalysisPlan = { ...plan, derivations: [], questions: [{ id: "order_age", question: 'Are the numbers in "Age" steps in order or separate kinds?', options: ["Steps in order", "Separate kinds with no order"], assumed: "Steps in order" }] };

  it("counts kinds without an order, and takes that back", () => {
    const { dataset } = sheet();
    const kinds = answerBasicPlan(study, asking, dataset, "order_age", "Separate kinds with no order");
    expect(kinds.analyses[0]).toMatchObject({ tests: { age: "chi_square" } });
    expect(answerBasicPlan(study, kinds, dataset, "order_age", "Steps in order").analyses[0]).toMatchObject({ tests: {} });
    // It is about the test, not about what a code means.
    expect(isAboutCodes({ ...asking.questions[0], question: 'Are the numbers in "Job code" steps in order?' })).toBe(false);
  });
});

describe("codes and rows that would turn or swell a result", () => {
  const cleanRows = (cells: Cell[][], overrides = {}) => cleanWorkbook({ fileName: "a.xlsx", sheets: [{ name: "Sheet1", rows: cells }] }, { overrides });

  it("carries what in the sheet speaks against the usual meaning of 0 and 1", () => {
    const cells: Cell[][] = [["Age", "Metastases Present", "Metastases Number"], ...Array.from({ length: 60 }, (_, i): Cell[] => [20 + ((i * 7) % 50), i % 3 === 0 ? 1 : 0, i % 3 === 0 ? 0 : 1 + (i % 4)])];
    const cleaned = cleanRows(cells);
    const id = cleaned.dataset.columns[1].id;
    const uses: AnalysisPlan = { ...plan, derivations: [], questions: [], analyses: [{ id: "a", type: "describe", title: "", variables: [id], rationale: "" }] };
    const [column] = codedColumns(cleaned, uses, {});
    expect(column.confirmed).toBe(false);
    expect(column.doubt).toContain("1 may mean No");
  });

  it("keeps that warning when one question speaks for several columns", () => {
    const cells: Cell[][] = [["Age", "Metastases Present", "Metastases Number", "Fractures Present", "Fractures Number", "Diabetes"], ...Array.from({ length: 60 }, (_, i): Cell[] => [20 + ((i * 7) % 50), i % 3 ? 0 : 1, i % 3 ? 1 + (i % 4) : 0, i % 4 ? 0 : 1, i % 4 ? 1 + (i % 3) : 0, i % 5 ? 0 : 1])];
    const cleaned = cleanRows(cells);
    const ids = ["metastases_present", "fractures_present", "diabetes"];
    const coded = codedColumns(cleaned, { ...plan, derivations: [], questions: [], analyses: [{ id: "a", type: "describe", title: "", variables: ids, rationale: "" }] }, {});
    expect(coded.map((c) => [c.id, c.doubt?.includes("1 may mean No") ?? false])).toEqual([["metastases_present", true], ["fractures_present", true], ["diabetes", false]]);
  });

  it("notices repeated patients until one row each is kept", () => {
    const cells: Cell[][] = [["Study No", "Age", "Hb"], ...Array.from({ length: 42 }, (_, i): Cell[] => [`P${(i % 40) + 1}`, 20 + ((i * 7) % 40), 9 + ((i * 13) % 50) / 10])];
    expect(repeatsIn(cleanRows(cells), {}).samePatient).toBe(true);
    const overrides = addCorrection({}, { type: "keep_one", by: "id", keep: "first" });
    const kept = cleanRows(cells, overrides);
    expect(kept.dataset.rows).toHaveLength(40);
    expect(repeatsIn(kept, overrides)).toEqual({ samePatient: false, copies: false });
  });
});
