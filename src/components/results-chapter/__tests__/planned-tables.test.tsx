// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tableWarnings, type TableAnswer } from "@/lib/results-chapter/plan/plannedTables";
import type { PlannerInput } from "@/lib/results-chapter/plan/prompt";
import type { PlanResult } from "@/lib/results-chapter/plan/planLoop";
import { tableHeadings } from "@/lib/results-chapter/plan/tableHeadings";
import type { AnalysisPlan } from "@/lib/results-chapter/types";
import type { ResultsChapterAdapters } from "../adapters";
import { emptyTables, isAboutTables, standing, tablesWarning, titlesIn, type FollowedTables } from "../planned-tables";
import { ResultsChapter } from "../results-chapter";

const PASTED = [
  "Table 1: Baseline characteristics",
  "Variable\tIron (n=24)\tPlacebo (n=24)\tP value",
  "Age (years)\t31.4 ± 6.2\t30.9 ± 5.8\t0.77",
  "Smoker\t\t\t",
  "Yes\t6 (25)\t7 (29)\t0.74",
  "Diabetes\t\t\t",
  "Yes\t3 (12.5)\t2 (8.3)\t0.64",
  "",
  "Table 2: Ferritin seen by Ramesh Venkataraghavan",
  "Variable\tIron\tPlacebo",
  "Haemoglobin (g/dl)\t11.9\t10.2",
  "Serum ferritin\t88\t31",
].join("\n");
const { text } = tableHeadings(PASTED);

describe("the lines that may be sent", () => {
  it("leaves out a removed line, and only that one of two equal lines", () => {
    const { text: left } = standing(text, [{ table: "Table 1. Baseline characteristics", line: "- Yes", nth: 1 }]);
    expect(left.split("\n").filter((l) => l === "- Yes")).toHaveLength(1);
    expect(left.indexOf("- Yes")).toBeLessThan(left.indexOf("- Diabetes"));
    expect(standing(text, []).text).toBe(text);
  });

  it("keeps the rows with their table when only its title goes, and reads the same again", () => {
    const { text: left } = standing(text, [{ table: "Table 1. Baseline characteristics", line: "Table 1. Baseline characteristics", nth: 0 }]);
    expect(left.startsWith("Table without a title\nColumns: Variable")).toBe(true);
    expect(tableHeadings(left).tables).toHaveLength(2);
    expect(tableHeadings(left).text).toBe(left);
  });

  it("removes a whole table, and says nothing is left when all are gone", () => {
    const [first, second] = titlesIn(text);
    expect(standing(text, [{ table: first, line: null, nth: 0 }]).text).not.toContain("Baseline");
    expect(standing(text, [first, second].map((table) => ({ table, line: null, nth: 0 })))).toEqual({ tables: [], text: "" });
  });

  it("keeps a removed line away when other words of it are shown after the question has changed", () => {
    const raw = "Table 1: Outcome\nVariable\tA\tB\nName of Zorblax given\t1\t2\nDeath\t1\t2";
    const before = tableHeadings(raw).text.split("\n").find((l) => l.includes("Name"))!;
    const after = tableHeadings(raw, "Zorblax").text;
    expect(after).toContain("Zorblax");
    expect(standing(after, [{ table: "Table 1. Outcome", line: before, nth: 0 }]).text).not.toContain("Name of");
  });
});

describe("what became of the tables", () => {
  const answers: TableAnswer[] = [
    { id: "T1", title: "Table 1. Baseline", analyses: ["a1"], missing: [] },
    { id: "T2", title: "Table 2. Ferritin", analyses: [], missing: ["Serum ferritin"] },
    { id: "T3", title: "Figure 1. Flow of patients", analyses: [], missing: [] },
  ];
  const plan = { analyses: [{ id: "a1" }] } as AnalysisPlan;
  const own: FollowedTables = { source: "own", text, answers };

  it("knows the planner's own words about tables, which the screen shows in a better place", () => {
    expect([...tableWarnings("own", answers), ...tableWarnings("example", answers)].map(isAboutTables)).toEqual([true, true]);
    expect(isAboutTables("Check the groups.")).toBe(false);
  });

  it("counts a table as empty once its analysis is removed, but never a figure", () => {
    expect(emptyTables(own, plan).map((t) => t.id)).toEqual(["T2"]);
    expect(emptyTables(own, { ...plan, analyses: [] }).map((t) => t.id)).toEqual(["T1", "T2"]);
    expect(emptyTables({ ...own, source: "example" }, plan)).toEqual([]);
  });

  it("says in the chapter that own tables were not followed", () => {
    const given = { source: "own" as const, raw: PASTED, fileName: null, removed: [] };
    expect(tablesWarning(given, null, plan)[0]).toContain("were not followed");
    expect(tablesWarning(given, own, plan)[0]).toContain("Table 2. Ferritin");
    expect(tablesWarning({ ...given, source: "example" }, null, plan)).toEqual([]);
    expect(tablesWarning(null, null, plan)).toEqual([]);
  });
});

const CSV = ["Age (yrs),Sex,Hb (g/dl),Group", ...Array.from({ length: 40 }, (_, i) => `${20 + ((i * 7) % 40)},${i % 3 ? "M" : "F"},${(9 + ((i * 13) % 50) / 10 + (i % 2)).toFixed(1)},${i % 2 ? "Iron" : "Placebo"}`)].join("\n");
const QUESTION = "Does iron raise haemoglobin more than placebo?";
const ROWS = 'Your planned tables have rows for which the sheet has no column: "Serum ferritin". What should be done with them?';

describe("tables in the screens", { timeout: 60_000 }, () => {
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
  const type = (box: HTMLInputElement | HTMLTextAreaElement, value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), "value")!.set!.call(box, value);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const labelled = <T extends HTMLElement>(label: string) => document.getElementById([...container.querySelectorAll("label")].find((l) => l.textContent === label)!.htmlFor) as T;
  const choose = (option: string) => act(() => [...container.querySelectorAll("label.rc-option")].find((l) => l.textContent?.startsWith(option))!.querySelector("input")!.click());
  const start = async (whose: string) => {
    const file = new File([CSV], "chart.csv");
    if (!file.arrayBuffer) Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode(CSV).buffer });
    const input = container.querySelector<HTMLInputElement>('[data-testid="results-file"]')!;
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
    type(labelled<HTMLTextAreaElement>("What is your study question?"), QUESTION);
    choose(whose);
    type(labelled<HTMLTextAreaElement>("Paste the tables here"), PASTED);
    await until(() => container.querySelector(".rc-headings-list") !== null);
  };
  const paper = () => container.textContent!;

  const planner = (tables: TableAnswer[], more: Partial<AnalysisPlan> = {}) =>
    vi.fn(async (input: PlannerInput): Promise<PlanResult> => ({
      plan: {
        question: QUESTION, design: "rct", derivations: [], questions: [],
        analyses: [{ id: "a1", type: "compare_groups", title: "Baseline by group", group: "group", variables: ["age_yrs", "sex"], rationale: "" }, { id: "ex_hb", type: "describe", title: "Haemoglobin levels", variables: ["hb_g_dl"], rationale: "" }],
        ...more,
        ...(input.answers ? { questions: (more.questions ?? []).map((q) => { const answer = input.answers!.find((a) => a.question === q.question)?.answer ?? q.assumed; return { ...q, options: [...new Set([...q.options, answer])], assumed: answer }; }) } : {}),
      },
      source: "model", warnings: [], provisional: [], tables, leftOut: [], calls: 1,
    }));
  const T2: TableAnswer[] = [{ id: "T1", title: "Table 1. Baseline characteristics", analyses: ["a1"], missing: [] }, { id: "T2", title: "Table 2. Ferritin", analyses: [], missing: ["Serum ferritin"] }];

  it("shows what will be sent, sends exactly that, and asks about rows the sheet cannot fill", async () => {
    const callPlanner = planner(T2, { questions: [{ id: "planned_rows", question: ROWS, options: ["Leave them out", "They are in the sheet under another name (write which)", "I will add them to the sheet and upload it again"], assumed: "Leave them out" }] });
    show(callPlanner);
    await start("My own empty tables");
    const list = () => container.querySelector(".rc-headings-list")!.textContent!;
    expect(list()).toContain("Serum ferritin");
    expect(list()).not.toMatch(/Ramesh|Venkat|31\.4|0\.77/);
    expect(container.querySelector(".rc-left-out")!.textContent).toContain("Venkataraghavan");
    await press('Remove the line "Smoker"');
    expect(list()).not.toContain("Smoker");
    expect(callPlanner).not.toHaveBeenCalled();

    await press("Clean the sheet");
    await press("Choose the tests");
    await step("confirm");
    const sent = callPlanner.mock.calls[0][0].tables!;
    expect(sent.source).toBe("own");
    expect(sent.text).toBe(standing(tableHeadings(PASTED, QUESTION).text, [{ table: titlesIn(text)[0], line: "- Smoker", nth: 0 }]).text);
    expect(JSON.stringify(callPlanner.mock.calls)).not.toMatch(/Ramesh|Venkat|Smoker|31\.4/);

    // The answer that needs words does not go on without them.
    choose("They are in the sheet under another name");
    await press("Use these");
    expect(paper()).toContain("Write which column it is");
    const box = labelled<HTMLInputElement>("Which column is it?");
    act(() => box.focus());
    type(box, "Serum ferritin is Hb");
    act(() => box.blur());
    await press("Use these");
    await step("plan");
    const again = callPlanner.mock.calls[1][0];
    expect(again.tables).toEqual(sent);
    expect(again.answers).toContainEqual({ question: ROWS, answer: "They are in the sheet under another name: Serum ferritin is Hb" });
    expect(paper()).toContain("Filled by 1. Baseline by group");
    expect(paper()).toContain("Nothing in this plan fills it");
    expect(paper()).toContain("Only your question, a summary of the columns, the table headings you saw and any answers you changed were sent");
  });

  it("presents a similar study as a check on the sheet", async () => {
    show(planner(T2));
    await start("The tables of a similar thesis");
    await press("Clean the sheet");
    await press("Choose the tests");
    await step("plan");
    expect(paper()).toContain("What the similar study shows");
    expect(paper()).toContain("Your sheet has no column forSerum ferritin");
    expect(paper()).toContain("Added from it: Haemoglobin levels.");
  });

  it("asks for another look when the question changes, and offers a new plan", async () => {
    const callPlanner = planner(T2);
    show(callPlanner);
    await start("My own empty tables");
    await press("Clean the sheet");
    // Undo reaches back past the tables to the question itself, away from the first step.
    await press("Choose the tests");
    await step("plan");
    await press(/^Upload/);
    await step("upload");
    type(labelled<HTMLTextAreaElement>("What is your study question?"), `${QUESTION} Ramesh Venkataraghavan`);
    await until(() => container.querySelector(".rc-headings-list")!.textContent!.includes("Ramesh"));
    await press(/^Plan/);
    await step("plan");
    expect(paper()).toContain("changed after this plan was made");
    await press(/^Undo/);
    expect(paper()).not.toContain("changed after this plan was made");
    await press(/^Do again/);
    await press(/^Undo/);
    // The words now shown on the first step belong to the other question, so nothing is sent before another look.
    await press(/^Undo: Made the plan/);
    await step("clean");
    await press("Choose the tests");
    await step("upload");
    expect(paper()).toContain("Please look at your tables once more");
    expect(callPlanner).toHaveBeenCalledTimes(1);
  });

  it.each([["no planner here", null], ["a planner that fails", vi.fn().mockRejectedValue(new Error("offline"))]])("says on the simple plan and in the chapter that the tables were not followed: %s", async (_, callPlanner) => {
    show(callPlanner);
    await start("My own empty tables");
    await press("Clean the sheet");
    await press("Choose the tests");
    if (callPlanner) await press("Go on with the simple plan");
    await step("confirm");
    await press("Use these");
    await step("plan");
    expect(paper()).toContain("Your planned tables were not followed");
    // A request that failed may still have carried the headings, so the screen says so.
    expect(paper().includes("the table headings you saw are ever sent")).toBe(callPlanner !== null);
    expect(paper()).toContain("Table 1. Baseline characteristics");
    await press(/^Run the tests/);
    await step("chapter");
    expect(paper()).toContain("Your planned tables were not followed in this chapter");
  });
});
