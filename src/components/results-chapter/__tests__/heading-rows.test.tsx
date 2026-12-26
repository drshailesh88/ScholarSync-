// @vitest-environment jsdom

/** A patient read as a heading is shown, and comes back when the resident says so. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ResultsChapter } from "../results-chapter";

// Nothing in rows 2 and 3 says "patient" to a program.
const CSV = ["Code,Age,Sex,SBP,Hb", "first,young,lady,unread,", "second,old,man,unread,", ...Array.from({ length: 20 }, (_, i) => `${i + 11},${30 + i},${i % 2 ? "M" : "F"},${120 + i},${11 + (i % 5) / 10}`)].join("\n");
const PLAIN = CSV.split("\n").filter((_, i) => i !== 1 && i !== 2).join("\n");

describe("rows read as headings", { timeout: 60_000 }, () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    HTMLElement.prototype.scrollIntoView = vi.fn();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<ResultsChapter adapters={{ callPlanner: null, rasterize: async () => new Uint8Array(), save: null }} />));
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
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
  const toClean = async (csv: string) => {
    const file = new File([csv], "chart.csv");
    if (!file.arrayBuffer) Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode(csv).buffer });
    const input = container.querySelector<HTMLInputElement>('[data-testid="results-file"]')!;
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
    const box = container.querySelector("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), "value")!.set!.call(box, "Does blood pressure differ by sex?");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press("Clean the sheet");
    await until(() => heading() !== "");
  };
  const tick = (row: string) => act(() => [...container.querySelectorAll("label")].find((l) => l.textContent?.startsWith(row))!.querySelector("input")!.click());

  it("are shown, and are patients again as soon as the resident says so", async () => {
    await toClean(CSV);
    expect(heading()).toMatch(/^20 patients/);
    expect(text()).toContain("3 rows were read as headings");
    expect(text()).toContain("second · old · man · unread");
    expect(find("These rows are patients")?.disabled).toBe(true);
    // A plan made on the joined names does not outlive them.
    await press("Choose the tests");
    await until(() => container.querySelector('[data-step="clean"]') === null);
    await press(/^Clean/);

    tick("Row 2");
    expect(find("This row is a patient")).toBeDefined();
    tick("Row 3");
    await press("These rows are patients");
    await until(() => heading().startsWith("22 patients"));
    expect(text()).toContain("Rows 2 and 3 are counted as patients");
    expect(text()).not.toContain("rows were read as headings");
    expect(find(/^Plan/)?.disabled ?? true).toBe(true);

    await press("These rows are not patients");
    await until(() => heading().startsWith("20 patients"));
    await press(/^Undo/);
    await until(() => heading().startsWith("22 patients"));
  });

  it("are not mentioned when there is one row of headings", async () => {
    await toClean(PLAIN);
    expect(heading()).toMatch(/^20 patients/);
    expect(text()).not.toContain("read as headings");
  });
});
