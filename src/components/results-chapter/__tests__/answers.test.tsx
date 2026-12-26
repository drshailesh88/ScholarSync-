// @vitest-environment jsdom

/** Questions that nobody else may answer, what the plan leaves out, and the order of groups. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leaveBlanksOut } from "@/lib/results-chapter/plan/blanks";
import type { LeftOut } from "@/lib/results-chapter/plan/coverage";
import type { PlannerInput } from "@/lib/results-chapter/plan/prompt";
import type { PlanResult } from "@/lib/results-chapter/plan/planLoop";
import type { AnalysisPlan, Dataset } from "@/lib/results-chapter/types";
import type { ResultsChapterAdapters } from "../adapters";
import { BLANKS_OPEN, blankQuestions } from "../open-blanks";
import { writtenAnswer } from "../own-words";
import { blanksLeftOut } from "../planning";
import { questionNote } from "../question-notes";
import { ResultsChapter } from "../results-chapter";

const N = 60;
const MEANS = ["Poor", "Well off", "Middling"];
const CSV = [
  "Age (yrs),Sex,Group,Reaction,Means,Hb (g/dl)",
  ...Array.from({ length: N }, (_, i) => `${20 + ((i * 7) % 40)},${i % 3 ? "M" : "F"},${i % 2 ? "Iron" : "Placebo"},${i % 5 === 0 ? "Rash" : ""},${MEANS[(i * 5) % 3]},${(9 + ((i * 13) % 50) / 10 + (i % 2)).toFixed(1)}`),
].join("\n");
const QUESTION = "Does iron raise haemoglobin more than placebo?";

const plan: AnalysisPlan = {
  question: QUESTION, design: "rct", questions: [],
  derivations: [{ id: "dm", label: "Had a reaction", kind: "binary", expression: "if(is_missing(reaction), 0, 1)", levels: [{ value: 0, label: "No" }, { value: 1, label: "Yes" }] }],
  analyses: [
    { id: "a1", type: "compare_groups", title: "Reactions by group", group: "group", variables: ["dm"], rationale: "" },
    { id: "a2", type: "compare_groups", title: "Haemoglobin by means", group: "means", variables: ["hb_g_dl"], rationale: "" },
  ],
};
const dataset: Dataset = {
  name: "s",
  columns: [
    { id: "reaction", label: "Reaction", kind: "nominal", missing: 48, sourceIndex: 0, levels: [{ value: "Rash", label: "Rash" }] },
    { id: "group", label: "Group", kind: "binary", missing: 0, sourceIndex: 1, levels: ["Iron", "Placebo"].map((l) => ({ value: l, label: l })) },
    { id: "means", label: "Means", kind: "nominal", missing: 0, sourceIndex: 2, levels: MEANS.map((l) => ({ value: l, label: l })) },
    { id: "hb_g_dl", label: "Hb", kind: "continuous", missing: 0, sourceIndex: 3 },
  ],
  rows: Array.from({ length: N }, (_, i) => ({ reaction: i % 5 === 0 ? "Rash" : null, group: i % 2 ? "Iron" : "Placebo", means: MEANS[(i * 5) % 3], hb_g_dl: 9 + (i % 7) })),
};

describe("blanks counted as an answer", () => {
  const asked = leaveBlanksOut(plan, dataset);
  const [question] = asked.questions;

  it("stay open until a person says what they mean", () => {
    expect(question.id).toBe("blanks_no_reaction");
    const open = (answers: Record<string, string>) => blankQuestions(asked, dataset, answers).open.length;
    expect(blankQuestions(asked, dataset, {})).toEqual({ questions: asked.questions, must: [question.id], open: [{ derivation: "dm", columns: [{ label: "Reaction", patients: 48 }], as: "“No” for “Had a reaction”" }] });
    expect([{}, { [question.id]: "I am not sure" }, { [question.id]: question.options[1] }, { [question.id]: question.options[0] }].map(open)).toEqual([1, 1, 1, 0]);
  });

  it("are asked about even when the plan forgot to, or asks in its own words", () => {
    const { questions, must, open } = blankQuestions(plan, dataset, {});
    expect(questions).toEqual([expect.objectContaining({ question: 'Does a blank in "Reaction" (48 patients) mean "No" for "Had a reaction"?' })]);
    expect([must, open.length]).toEqual([[questions[0].id], 1]);
    const own = { id: "dm_blank", question: 'Should the blanks in "Reaction" count as No?', options: ["Count them as No", "Leave them out"], assumed: "Count them as No" };
    expect(blankQuestions({ ...plan, questions: [own] }, dataset, {}).must).toEqual(["dm_blank"]);
    expect(blankQuestions({ ...plan, questions: [own] }, dataset, { dm_blank: "Count them as No" }).open).toEqual([]);
    const range = { ...own, question: 'Does a blank in "Age" to "Means" mean No?' };
    const wide = { ...dataset, columns: [{ ...dataset.columns[3], id: "age", label: "Age" }, ...dataset.columns] };
    expect(blankQuestions({ ...plan, questions: [range] }, wide, {}).questions).toHaveLength(1);
  });

  it("need nothing once the plan leaves them out", () => {
    const out = leaveBlanksOut(asked, dataset, [{ question: question.question, answer: question.options[1] }]);
    expect(blankQuestions(out, dataset, {}).open).toEqual([]);
  });
});

describe("answers in the person's own words", () => {
  const q = (options: string[]) => ({ id: "x", question: "?", options, assumed: options[0] });
  it("are read back into the box, and a cut-off needs a number", () => {
    const cuts = q(["Use the cut-offs from the ROC curves", "I will type the cut-offs myself", "I will type the cut-offs myself: Hb 9"]);
    expect(writtenAnswer(cuts, "I will type the cut-offs myself: Hb 9")).toMatchObject({ text: "Hb 9", empty: false, options: cuts.options.slice(0, 2) });
    expect(writtenAnswer(cuts, "I will type the cut-offs myself: soon")?.empty).toBe(true);
    expect(writtenAnswer(cuts, cuts.options[0])).toMatchObject({ chosen: false, empty: false });
    expect(writtenAnswer(q(["Leave them out", "It differs, and I will say how"]), "It differs, and I will say how")?.empty).toBe(true);
    expect(writtenAnswer(q(["Yes", "No"]), "Yes")).toBeNull();
  });
  it("come with what they mean for these patients", () => {
    const adjust = { id: "adjust_r", question: "Adjust?", options: ["Reaction", "Hb"], assumed: "", multiple: true };
    expect(questionNote(adjust, "", plan, dataset)).toContain("without adjustment");
    expect(questionNote(adjust, "Reaction; Hb", plan, dataset)).toContain("12 patients of 60 have a value for all of them");
    const cut = { ...plan, derivations: [{ id: "low", label: "Low Hb", kind: "binary" as const, expression: "if(hb_g_dl < 12, 1, 0)", levels: [{ value: 0, label: "No" }, { value: 1, label: "Yes" }] }] };
    expect(questionNote({ id: "cutoffs_roc", question: 'the curve gives "Hb" 12', options: [], assumed: "" }, "", cut, dataset)).toMatch(/^Low Hb: No, \d+ patients; Yes, \d+ patients\. .*further apart/);
  });
});

describe("in the screens", { timeout: 60_000 }, () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    HTMLElement.prototype.scrollIntoView = vi.fn();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
  const show = (callPlanner: ResultsChapterAdapters["callPlanner"]) => act(() => root.render(<ResultsChapter adapters={{ callPlanner, rasterize: async () => new Uint8Array(), save: null }} />));
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 400 && !check(); i++) await act(async () => void (await new Promise((r) => setTimeout(r, 25))));
    expect(check()).toBe(true);
  };
  const find = (name: string | RegExp) =>
    [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) => {
      const label = b.getAttribute("aria-label") ?? b.textContent ?? "";
      return typeof name === "string" ? label.trim() === name : name.test(label);
    });
  const press = async (name: string | RegExp) => {
    await until(() => find(name)?.disabled === false);
    await act(async () => find(name)?.click());
  };
  const step = (id: string) => until(() => container.querySelector(`[data-step="${id}"]`) !== null);
  const option = (text: string) => [...container.querySelectorAll("label.rc-option")].find((l) => l.textContent?.startsWith(text))!.querySelector("input")!;
  const text = () => container.textContent!;
  const toConfirmStep = async () => {
    const file = new File([CSV], "chart.csv");
    if (!file.arrayBuffer) Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode(CSV).buffer });
    const input = container.querySelector<HTMLInputElement>('[data-testid="results-file"]')!;
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
    const box = container.querySelector("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), "value")!.set!.call(box, QUESTION);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press("Clean the sheet");
    await press("Choose the tests");
  };
  const planner = (leftOut: LeftOut[] = [], made: AnalysisPlan = plan) =>
    vi.fn(async (input: PlannerInput): Promise<PlanResult> => ({
      plan: input.answers ? blanksLeftOut(input.draft ?? made, dataset, input.answers) : leaveBlanksOut(made, input.profile),
      source: "model", warnings: leftOut.map((l) => `${l.what}: ${l.why}`), provisional: [], tables: [], leftOut, calls: 1,
    }));

  it("keeps the chapter provisional until the person says that a blank means No, and needs no new plan for it", async () => {
    const callPlanner = planner();
    show(callPlanner);
    await toConfirmStep();
    await step("confirm");
    expect(text()).toContain("What does a blank mean?");
    expect(text()).toContain("48 patients");
    expect([...container.querySelectorAll<HTMLInputElement>('input[type="radio"]')].some((i) => i.checked)).toBe(false);
    await press("Use these");
    await step("plan");
    expect(text()).toContain("You have not said yet");
    await press("Run the tests and write the chapter");
    await step("chapter");
    const paper = () => container.querySelector(".rc-paper")!.textContent!;
    // Once above the chapter, and once under the one table that counts the blanks.
    expect(paper().split(BLANKS_OPEN)).toHaveLength(3);
    await press("Say what a blank means");
    act(() => option("Yes, a blank means that").click());
    await press("Use these");
    await step("chapter");
    await until(() => !text().includes("Provisional"));
    expect(callPlanner).toHaveBeenCalledTimes(1);
  });

  it("asks for another plan when the blanks are to be left out, and leaves them out even if none comes", async () => {
    const callPlanner = planner();
    show(callPlanner);
    await toConfirmStep();
    await step("confirm");
    act(() => option("No, leave these patients out").click());
    callPlanner.mockRejectedValueOnce(new Error("offline"));
    await press("Use these");
    await press("Go on with the plan from before");
    await step("plan");
    await until(() => text().includes("New columns worked out"));
    expect(callPlanner.mock.calls[1][0].answers).toContainEqual({ question: expect.stringContaining("Does a blank in"), answer: "No, leave these patients out" });
    expect(text()).toContain("if(is_missing(Reaction), NA");
    // Leaving patients out of a column takes no analysis with it.
    expect([...container.querySelectorAll("button")].filter((b) => /^Change "/.test(b.getAttribute("aria-label") ?? ""))).toHaveLength(2);
    expect(text()).not.toContain(BLANKS_OPEN);
  });

  it("lists what the plan leaves out, the main outcome first, and sends the list back", async () => {
    const leftOut: LeftOut[] = [{ what: "Serum ferritin", why: "The sheet has no column for it." }, { what: "Main outcome: transfusion need", why: "no column holds it" }];
    const callPlanner = planner(leftOut);
    show(callPlanner);
    await toConfirmStep();
    await step("confirm");
    act(() => option("No, leave these patients out").click());
    await press("Use these");
    await step("plan");
    expect(callPlanner.mock.calls[1][0].leftOut?.map((l) => l.what)).toEqual(["Main outcome: transfusion need", "Serum ferritin"]);
    expect([...container.querySelectorAll(".rc-not-done strong")].map((s) => s.textContent)).toEqual(["Main outcome: transfusion need", "Serum ferritin"]);
    expect(text().split("no column holds it").length + text().split("No column holds it").length).toBe(3);
    await press("Add an analysis for it");
    expect(find(/^Compare groups/)).toBeDefined();
    await press("Run the tests and write the chapter");
    await step("chapter");
    expect(text()).toContain("The main outcome is not in this chapter.");
  });

  it("names an analysis that the new plan no longer has", async () => {
    const callPlanner = planner();
    show(callPlanner);
    await toConfirmStep();
    await step("confirm");
    act(() => option("No, leave these patients out").click());
    callPlanner.mockImplementationOnce(async () => ({ plan: { ...plan, derivations: [], analyses: [plan.analyses[1]] }, source: "model", warnings: [], provisional: [], tables: [], leftOut: [], calls: 1 }));
    await press("Use these");
    await step("plan");
    expect(container.querySelector(".rc-not-done")!.textContent).toBe("Reactions by group It was in your plan before you answered, and this plan does not have it.");
    await press("Run the tests and write the chapter");
    await step("chapter");
    expect(text()).toContain("Your answers changed the plan, and it no longer has “Reactions by group”. Add it again on the plan page");
  });

  it("lets the person say that groups have an order, and put them in it", async () => {
    show(planner());
    await toConfirmStep();
    await step("confirm");
    act(() => option("Yes, a blank means that").click());
    await press("Use these");
    await step("plan");
    await press('Change "Haemoglobin by means"');
    const box = () => option("The groups have a natural order");
    expect(box().checked).toBe(false);
    act(() => box().click());
    await until(() => container.querySelector(".rc-order") !== null);
    const order = () => [...container.querySelectorAll(".rc-order li > span")].map((s) => s.textContent);
    const wanted = ["1. Poor", "2. Middling", "3. Well off"];
    for (let i = 0; i < 6 && order().join() !== wanted.join(); i++) {
      const at = order().findIndex((l, n) => l !== wanted[n]);
      await press(`Move ${wanted[at].slice(3)} earlier`);
    }
    expect(order()).toEqual(wanted);
    expect(text()).toContain("a test for trend across the groups in their order");
    expect(text()).not.toContain("Your answers have changed since this plan was made");
    await press("Run the tests and write the chapter");
    await step("chapter");
    expect([...container.querySelectorAll(".rc-paper th")].map((t) => t.textContent)).toContain("P for trend");
    expect(text()).not.toContain("No test for trend");
  });
});
