// @vitest-environment jsdom

/** What only the rows show about a plan is said beside the analysis, and once in the chapter. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PlannerInput } from "@/lib/results-chapter/plan/prompt";
import type { PlanResult } from "@/lib/results-chapter/plan/planLoop";
import { ResultsChapter } from "../results-chapter";

const N = 80;
const CSV = [
  "Age,Weight,Unit,Died in hospital,Discharged to",
  ...Array.from({ length: N }, (_, i) => `${30 + ((i * 7) % 41)},${50 + ((i * 11) % 37)},${i < 3 ? "Annexe" : "Central"},${i % 4 ? "No" : "Yes"},${i % 4 ? (i % 3 ? "Home" : "Ward") : "Mortuary"}`),
].join("\n");
const SMALL = "\"Annexe\" has only 3 patients";
const HOLDS = "seems to hold the outcome";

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
const until = async (check: () => boolean) => {
  for (let i = 0; i < 400 && !check(); i++) await act(async () => void (await new Promise((r) => setTimeout(r, 25))));
  expect(check()).toBe(true);
};
const find = (name: RegExp) => [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) => name.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
const press = async (name: RegExp) => {
  await until(() => find(name)?.disabled === false);
  await act(async () => find(name)?.click());
};
const times = (words: string) => container.textContent!.split(words).length - 1;

it("a tiny group and a factor that holds the outcome are named in the plan and once in the chapter", { timeout: 60_000 }, async () => {
  const callPlanner = async ({ profile }: PlannerInput): Promise<PlanResult> => {
    const id = (label: string) => profile.columns.find((c) => c.label === label)!.id;
    return {
      source: "model", warnings: [], provisional: [], tables: [], leftOut: [], calls: 1,
      plan: {
        question: "q", design: "cohort", questions: [], derivations: [],
        analyses: [
          { id: "a", type: "compare_groups", title: "Age by unit", group: id("Unit"), variables: [id("Age")], rationale: "" },
          { id: "b", type: "compare_groups", title: "Weight by unit", group: id("Unit"), variables: [id("Weight")], rationale: "" },
          { id: "c", type: "regression", title: "Factors for death", family: "logistic", outcome: id("Died in hospital"), predictors: [id("Age"), id("Discharged to")], rationale: "" },
        ],
      },
    };
  };
  act(() => root.render(<ResultsChapter adapters={{ callPlanner, rasterize: async () => new Uint8Array(), save: null }} />));
  const file = new File([CSV], "chart.csv");
  if (!file.arrayBuffer) Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode(CSV).buffer });
  const input = container.querySelector<HTMLInputElement>('[data-testid="results-file"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
  const box = container.querySelector("textarea")!;
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), "value")!.set!.call(box, "What predicts death?");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press(/^Clean the sheet/);
  await press(/^Choose the tests/);
  await until(() => container.querySelector('[data-step="plan"], [data-step="confirm"]') !== null);
  if (container.querySelector('[data-step="confirm"]')) await press(/^Use these/);
  await until(() => container.querySelector('[data-step="plan"]') !== null);
  // Beside each analysis it is about, and nowhere else.
  expect([times(SMALL), times(HOLDS)]).toEqual([2, 1]);

  await press(/^Run the tests/);
  await until(() => container.querySelector(".rc-paper") !== null);
  expect([times(SMALL), times(HOLDS)]).toEqual([1, 1]);
  expect(container.textContent).toContain("Age by unit (and 1 more):");
});
