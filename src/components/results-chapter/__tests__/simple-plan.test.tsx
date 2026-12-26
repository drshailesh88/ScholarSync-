// @vitest-environment jsdom

/** What happens when the full plan does not come: what is said, what is offered, and what is kept. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlannerInput } from "@/lib/results-chapter/plan/prompt";
import type { PlanResult } from "@/lib/results-chapter/plan/planLoop";
import type { AnalysisPlan, AnalysisSpec } from "@/lib/results-chapter/types";
import type { ResultsChapterAdapters } from "../adapters";
import { ResultsChapter } from "../results-chapter";
import { answersToKeep, keepEdits, missReason, missTitle, simpleNotice } from "../simple-plan";

const plan = (analyses: AnalysisSpec[], extra: Partial<AnalysisPlan> = {}): AnalysisPlan => ({ question: "", design: "cohort", derivations: [], questions: [], analyses, ...extra });
const compare = (id: string, variables: string[], extra: Partial<Extract<AnalysisSpec, { type: "compare_groups" }>> = {}): AnalysisSpec => ({ id, type: "compare_groups", title: `Compare ${id}`, group: "arm", variables, rationale: "", ...extra });

describe("why no full plan came", () => {
  it("is told from the message and from the time it took", () => {
    expect(missReason("The planning model could not be reached (The operation was aborted due to timeout).", 5, false)).toBe("slow");
    expect(missReason("The server did not answer. Please try again.", 285_000, false)).toBe("slow");
    expect(missReason("The server did not answer. Please try again.", 900, false)).toBe("busy");
    expect(missReason("Rate limit exceeded. Please try again later.", 900, false)).toBe("busy");
    expect(missReason("The planning model did not return a readable plan.", 90_000, false)).toBe("unreadable");
    expect(missReason("The planning model could not be reached (the model stopped early: length).", 90_000, false)).toBe("unreadable");
    expect(missReason("This operation was aborted", 9_000, true)).toBe("stopped");
    expect(missTitle({ reason: "slow", tries: 2, of: "plan", settled: true })).toBe("The full plan took too long twice");
  });
});

describe("a full plan that comes after the simple one was changed", () => {
  const made = plan([compare("a", ["age"]), compare("b", ["hb"]), compare("c", ["bmi"])]);
  const full = plan([compare("f1", ["age", "hb"]), compare("f2", ["bmi"]), compare("f3", ["ferritin"])]);

  it("is taken as it is when nothing was changed", () => {
    expect(keepEdits(made, made, full)).toEqual({ plan: full, kept: [], leftOut: [] });
  });

  it("keeps a chosen test, an added analysis with its column, and what was taken out", () => {
    const mine = plan([compare("a", ["age"]), compare("b", ["hb"], { tests: { hb: "mann_whitney" } }), compare("f1", ["low"], { title: "Anaemia by arm" })], {
      derivations: [{ id: "low", label: "Anaemia", kind: "binary", expression: "if(hb < 11, 1, 0)" }],
    });
    const now = keepEdits(made, mine, full);
    expect(now.plan.analyses.map((a) => [a.id, a.title])).toEqual([["f1", "Compare f1"], ["f3", "Compare f3"], ["f1_2", "Anaemia by arm"]]);
    expect(now.plan.analyses[0]).toMatchObject({ tests: { hb: "mann_whitney" } });
    expect(now.plan.derivations.map((d) => d.id)).toEqual(["low"]);
    expect(now.leftOut).toEqual([{ what: "Compare f2", why: "You took it out of the simple plan." }]);
  });

  it("does not mix up two new columns that share an id", () => {
    const low = (expression: string) => ({ derivations: [{ id: "low", label: "Low", kind: "binary" as const, expression }] });
    const now = keepEdits(made, plan([...made.analyses, compare("x", ["low"], { title: "The low ones" })], low("if(hb < 11, 1, 0)")), plan(full.analyses, low("if(age < 30, 1, 0)")));
    expect(now.plan.derivations.map((d) => [d.id, d.expression])).toEqual([["low", "if(age < 30, 1, 0)"], ["low_2", "if(hb < 11, 1, 0)"]]);
    expect(now.plan.analyses.at(-1)).toMatchObject({ title: "The low ones", variables: ["low_2"] });
  });

  it("keeps the answers it still asks for", () => {
    const q = (id: string, question: string) => ({ id, question, options: [], assumed: "" });
    expect(answersToKeep({ a: "1", b: "2", blanks_x: "3" }, [q("a", "One?"), q("b", "Two?")], [q("z", "One?"), q("b", "Something else?")])).toEqual({ z: "1", blanks_x: "3" });
  });
});

it("the chapter made from a simple plan says that the Methods were not followed", () => {
  for (const methods of [true, false]) {
    const { text, script } = simpleNotice(methods);
    expect(text).toMatch(/^<b>Made from a simple plan\.<\/b> .*The Methods were not followed/);
    expect(script).toMatch(/^Made from a simple plan\. .*The Methods were not followed/);
  }
});

describe("in the screens", { timeout: 60_000 }, () => {
  const CSV = ["Age (yrs),Arm,Hb (g/dl),Ferritin", ...Array.from({ length: 60 }, (_, i) => `${20 + ((i * 7) % 40)},${i % 2 ? "Iron" : "Placebo"},${(9 + ((i * 13) % 50) / 10 + (i % 2)).toFixed(1)},${20 + ((i * 31) % 90)}`)].join("\n");
  const FULL = plan([{ id: "m1", type: "compare_groups", title: "Haemoglobin by arm, as the Methods say", group: "arm", variables: ["hb_g_dl"], rationale: "" }], { question: "q", design: "rct" });
  const LATE: PlanResult = { plan: FULL, source: "auto", warnings: ["The planning model could not be reached (The operation was aborted due to timeout). A basic plan was made from the column names instead."], provisional: [], tables: [], leftOut: [], calls: 1 };
  const GOOD: PlanResult = { ...LATE, source: "model", warnings: [] };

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
  const text = () => container.textContent!;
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
  const heading = () => container.querySelector("[data-step-heading]")?.textContent ?? "";
  const step = (id: string) => until(() => container.querySelector(`[data-step="${id}"]`) !== null && !find("Try again")?.classList.contains("rc-button-main"));
  const type = (box: HTMLTextAreaElement, value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), "value")!.set!.call(box, value);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const toPlan = async () => {
    const file = new File([CSV], "chart.csv");
    if (!file.arrayBuffer) Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode(CSV).buffer });
    const input = container.querySelector<HTMLInputElement>('[data-testid="results-file"]')!;
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
    type(container.querySelector("textarea")!, "Does iron raise haemoglobin more than placebo?");
    await press("Clean the sheet");
    await press("Choose the tests");
  };
  const usePlan = async () => {
    if (container.querySelector('[data-step="confirm"]')) await press("Use these");
    await step("plan");
  };

  it("says that the full plan took too long, and keeps answers and edits when it comes at the second try", async () => {
    const callPlanner = vi.fn(async (_: PlannerInput) => LATE);
    show(callPlanner);
    await toPlan();
    await until(() => heading() === "The full plan took too long");
    expect(text()).toContain("This is a simpler plan");
    expect(find("Try again")?.className).toContain("rc-button-main");
    expect(find("Go on with the simple plan")?.className).not.toContain("rc-button-main");
    // The tests cannot be run past the choice.
    expect(find(/^Run the tests/)).toBeUndefined();

    await press("Go on with the simple plan");
    await until(() => heading() !== "The full plan took too long");
    await usePlan();
    expect(text()).toContain("The full plan took too long");
    await press("Add an analysis");
    await press(/^Relationship between measurements/);
    const add = [...container.querySelectorAll("select")].find((s) => /Add to Measurements/.test(s.labels?.[0]?.textContent ?? s.getAttribute("aria-label") ?? ""))!;
    for (const id of ["age_yrs", "ferritin"]) {
      act(() => {
        const box = [...container.querySelectorAll("select")].find((s) => /Add to Measurements/.test(s.labels?.[0]?.textContent ?? s.getAttribute("aria-label") ?? "")) ?? add;
        box.value = id;
        box.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }
    callPlanner.mockResolvedValue(GOOD);
    await press("Try again");
    await until(() => text().includes("Haemoglobin by arm, as the Methods say"));
    expect(callPlanner.mock.calls[1][0].draft).toBeUndefined();
    expect(text()).toContain("2 analyses to answer your question");
    expect(text()).toContain("Kept from the simple plan");
    expect(text()).not.toContain("took too long");
    await press(/^Run the tests/);
    await until(() => container.querySelector(".rc-paper") !== null);
    expect(text()).not.toContain("Made from a simple plan");
  });

  it("sends the answers with the second try", async () => {
    const callPlanner = vi.fn(async (_: PlannerInput) => LATE);
    show(callPlanner);
    await toPlan();
    await press("Go on with the simple plan");
    await until(() => heading() !== "The full plan took too long");
    await usePlan();
    await press("Change an answer");
    await step("confirm");
    const set = [...container.querySelectorAll("fieldset")].find((f) => f.querySelector("legend")?.textContent === "Which column is the main outcome?")!;
    act(() => [...set.querySelectorAll("label")].find((l) => l.textContent === "Ferritin")!.querySelector("input")!.click());
    await press("Use these");
    await step("plan");
    callPlanner.mockRejectedValueOnce(new Error("The server did not answer. Please try again."));
    await press("Try again");
    await until(() => text().includes("The full plan could not be made twice"));
    expect(callPlanner.mock.calls[1][0].answers).toContainEqual({ question: "Which column is the main outcome?", answer: "Ferritin" });
    // The simple plan still stands on the answer.
    expect(text()).toContain("Comparison of Ferritin between");
  });

  it("goes on after two tries, and the chapter says that the Methods were not followed", async () => {
    const callPlanner = vi.fn(async (_: PlannerInput) => LATE);
    show(callPlanner);
    await toPlan();
    await press("Try again");
    await until(() => text().includes("The full plan took too long twice"));
    expect(callPlanner).toHaveBeenCalledTimes(2);
    await until(() => find("Go on with the simple plan") === undefined);
    await usePlan();
    await press(/^Run the tests/);
    await until(() => container.querySelector(".rc-paper") !== null);
    expect(container.querySelector(".rc-paper")!.textContent).toContain("The Methods were not followed");
    expect(text()).toContain("The full plan took too long twice.");
  });
});
