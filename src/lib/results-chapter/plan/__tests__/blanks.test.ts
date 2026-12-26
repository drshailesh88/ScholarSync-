import { describe, expect, it } from "vitest";
import { parseExpression } from "../../run/expression";
import type { AnalysisSpec, Derivation } from "../../types";
import { countedBlanks, leaveBlanksOut, LEAVE_BLANKS } from "../blanks";
import type { PlanContext } from "../context";
import { ANY, possibleValues } from "../possible";
import { asProfile, category, numeric, plan, yesNo } from "./fixtures";

const yn = [{ value: 0, label: "No" }, { value: 1, label: "Yes" }];
const made = (id: string, expression: string, label = id, levels = yn): Derivation => ({ id, label, kind: "binary", expression, levels });
const describing = (...variables: string[]): AnalysisSpec => ({ id: "d", type: "describe", title: "Practice in all patients", variables });
const sheet: PlanContext = {
  n: 100,
  columns: [
    yesNo("knows_foot_care", 60),
    yesNo("washes_daily", 30, { present: 60, levels: [{ value: 0, label: "No", count: 30 }, { value: 1, label: "Yes", count: 30 }] }),
    yesNo("pneumonia", 60),
    category("pneumonia_onset", [0, 1], { kind: "binary", present: 60 }),
    yesNo("screen", 20, { present: 70, levels: [{ value: 0, label: "Negative", count: 50 }, { value: 1, label: "Positive", count: 20 }] }),
    category("cause_of_dropout", [1, 2, 3], { present: 30 }),
    numeric("icu_hours", { present: 36, min: 2 }),
    yesNo("leak", 10, { present: 95 }),
    yesNo("sepsis", 10, { present: 95 }),
  ],
};
const found = (d: Derivation) => countedBlanks(plan([describing(d.id)], [d]), sheet).map((f) => [f.columns.map((c) => c.id).join(), f.as, f.verdict]);

describe("possibleValues", () => {
  const columns = sheet.columns.map((c) => ({ ...c, missing: 0, sourceIndex: 0 }));
  const values = (text: string, given: [string, string | number | null][]) => [...possibleValues(parseExpression(text, columns), new Map(given))];
  it("follows a blank through conditions as the engine does", () => {
    expect(values("if(leak == 1, 1, 0)", [["leak", null]])).toEqual([null]);
    expect(values("if(leak == 1 or sepsis == 1, 1, 0)", [["leak", null]])).toEqual(expect.arrayContaining([1, null]));
    expect(values("if(is_missing(leak), 0, 1)", [["leak", null]])).toEqual([0]);
    expect(values("coalesce(icu_hours, 0)", [["icu_hours", null]])).toEqual([0]);
    expect(values("sum(icu_hours, leak)", [["icu_hours", null]])).toEqual([ANY]);
  });
});

describe("countedBlanks", () => {
  it("finds a question that was never put, counted as an answer", () => {
    expect(found(made("washes_all", "if(knows_foot_care == 0, 0, washes_daily)"))).toEqual([["washes_daily", "No", "out"]]);
  });
  it("finds a blank that is put with the patients who said no", () => {
    expect(found(made("s", "if(is_missing(screen), 0, screen)"))).toEqual([["screen", "No", "out"]]);
    expect(found(made("s", "if(coalesce(screen, 0) == 1, 1, 0)"))).toEqual([["screen", "No", "out"]]);
  });
  it("keeps a blank where the sheet has no other way to say no, but asks", () => {
    expect(found(made("transplant", "if(is_missing(cause_of_dropout), 0, if(cause_of_dropout == 3, 1, 0))"))).toEqual([["cause_of_dropout", "No", "kept"]]);
    expect(found(made("icu", "if(is_missing(icu_hours), 0, 1)", "Admitted to intensive care"))).toEqual([["icu_hours", "No", "kept"]]);
  });
  it.each([
    ["either of two events", made("any", "if(leak == 1 or sepsis == 1, 1, 0)")],
    ["an ordinary recode", made("r", "if(screen == 1, 1, 0)")],
    ["a kind of an event in someone without the event", made("late", "if(pneumonia == 0, 0, pneumonia_onset)")],
    ["a column about being recorded", made("has", "if(is_missing(icu_hours), 0, 1)", "ICU hours recorded")],
    ["a second column used where the first is blank", made("marker", "if(not is_missing(icu_hours), if(icu_hours < 5, 1, 0), if(is_missing(screen), NA, if(screen == 1, 1, 0)))")],
    ["a stand-in that never decides", made("strict", "if(coalesce(icu_hours, 0) > 61, 1, if(is_missing(icu_hours), NA, 0))")],
    ["a category of its own for blanks", { ...made("k", 'if(is_missing(screen), 2, screen)'), kind: "nominal", levels: [...yn, { value: 2, label: "Not recorded" }] } satisfies Derivation],
  ])("leaves %s alone", (_, d) => {
    expect(found(d)).toEqual([]);
  });
  it("sees through a new column made from another", () => {
    const first = made("a", "if(is_missing(screen), 0, screen)");
    const second = made("b", "if(a == 1, 0, 1)");
    expect(countedBlanks(plan([describing("b")], [first, second]), sheet).map((f) => f.derivation.id)).toEqual(["b"]);
  });
});

describe("leaveBlanksOut", () => {
  const washes = made("washes_all", "if(knows_foot_care == 0, 0, washes_daily)", "Washes daily, all patients (not asked counted as No)");
  const draft = plan([describing("washes_all")], [washes]);
  it("leaves them out, renames, and asks with the number of patients", () => {
    const now = leaveBlanksOut(draft, asProfile(sheet));
    expect(now.derivations[0]).toMatchObject({ expression: "if(is_missing(washes_daily), NA, if(knows_foot_care == 0, 0, washes_daily))", label: "Washes daily" });
    expect(now.analyses[0].title).toBe("Practice in patients with a recorded answer");
    expect(now.questions).toEqual([expect.objectContaining({ id: "blanks_washes_daily", assumed: LEAVE_BLANKS, question: expect.stringContaining('"washes daily" (40 patients)') })]);
  });
  it("drops the analysis when the plan already has it for those who were asked", () => {
    const twice = plan([{ ...describing("washes_daily"), id: "own" }, describing("washes_all")], [washes]);
    expect(leaveBlanksOut(twice, sheet).analyses.map((a) => a.id)).toEqual(["own"]);
  });
  it("keeps an analysis that the plan has only once", () => {
    // No single column of the sheet holds these categories, so nothing else in the plan can stand for it.
    const either = made("either", "if(is_missing(screen), 0, if(screen == 1 and leak == 1, 1, 0))", "Positive with a leak");
    const compared: AnalysisSpec = { id: "c", type: "compare_groups", title: "By screening", group: "either", variables: ["sepsis"] };
    const both = plan([describing("sepsis"), compared], [either]);
    expect(countedBlanks(both, sheet).map((f) => [f.verdict, f.same])).toEqual([["out", undefined]]);
    expect(leaveBlanksOut(both, sheet).analyses.map((x) => x.id)).toEqual(["d", "c"]);
    const question = leaveBlanksOut(both, sheet).questions[0].question;
    expect(leaveBlanksOut(both, sheet, [{ question, answer: LEAVE_BLANKS }]).analyses.map((x) => x.id)).toEqual(["d", "c"]);
  });
  it("follows the answer in the second round", () => {
    const question = leaveBlanksOut(draft, sheet).questions[0].question;
    const counted = leaveBlanksOut(draft, sheet, [{ question, answer: 'Count a blank as "No"' }]);
    expect(counted.derivations[0].expression).toBe(washes.expression);
    expect(counted.questions).toEqual([]);
    expect(leaveBlanksOut(draft, sheet, [{ question, answer: LEAVE_BLANKS }]).derivations[0].expression).toContain("is_missing(washes_daily)");
  });
  it("keeps the planner's own question on blanks that stay, and adds the number", () => {
    const d = made("transplant", "if(is_missing(cause_of_dropout), 0, if(cause_of_dropout == 3, 1, 0))");
    const own = { id: "x", question: 'Does a blank in "cause of dropout" mean still in the study?', options: ["Yes", "No"], assumed: "Yes" };
    const now = leaveBlanksOut({ ...plan([describing("transplant")], [d]), questions: [own] }, sheet);
    expect(now.questions).toHaveLength(1);
    expect(now.questions[0].question).toContain('"cause of dropout" 70');
    expect(now.derivations[0].expression).toBe(d.expression);
  });
  it("shows one row when the plan has the same categories with and without the blanks", () => {
    const all = made("all", "if(is_missing(cause_of_dropout), 0, if(cause_of_dropout == 3, 1, 0))");
    const known = made("known", "if(is_missing(cause_of_dropout), NA, if(cause_of_dropout == 3, 1, 0))");
    const now = leaveBlanksOut(plan([describing("known", "all")], [all, known]), sheet);
    expect(now.analyses[0]).toMatchObject({ variables: ["known"] });
    expect(now.questions[0].assumed).toBe(LEAVE_BLANKS);
  });
  it("does not let a revision count what the first plan left out", () => {
    const counted = made("transplant", "if(is_missing(cause_of_dropout), 0, if(cause_of_dropout == 3, 1, 0))");
    const first = plan([describing("transplant")], [made("transplant", "if(cause_of_dropout == 3, 1, 0)")]);
    const now = leaveBlanksOut(plan([describing("transplant")], [counted]), sheet, [], first);
    expect(now.derivations[0].expression).toContain("NA");
    expect(now.questions[0].assumed).toBe(LEAVE_BLANKS);
  });
  it("reads a question on a run of columns as one on each of them", () => {
    const d = made("transplant", "if(is_missing(cause_of_dropout), 0, if(cause_of_dropout == 3, 1, 0))");
    const own = { id: "x", question: 'From "screen" to "leak", does a blank mean none? Asked of "screen" to "leak".', options: ["Yes", "No"], assumed: "Yes" };
    expect(leaveBlanksOut({ ...plan([describing("transplant")], [d]), questions: [own] }, sheet).questions.map((q) => q.id)).toEqual(["x"]);
  });
});
