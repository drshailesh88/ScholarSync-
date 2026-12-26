// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResultsChapterAdapters, SavedFile } from "../adapters";
import { ResultsChapter } from "../results-chapter";
import { SAMPLE_STUDY } from "../sample/study";

const CSV = [
  "Name of patient,Mobile no.,Age (yrs),Sex,Hb (g/dl),Group",
  ...Array.from({ length: 40 }, (_, i) => `Patient Secretname${i},98765${String(10000 + i)},${20 + ((i * 7) % 40)},${i % 3 ? "M" : "male"},${(9 + ((i * 13) % 50) / 10 + (i % 2)).toFixed(1)},${i % 2 ? "Iron" : "Placebo"}`),
].join("\n");

/** jsdom's File cannot give its bytes, which every browser's can. */
function sheetFile(text: string, name: string): File {
  const file = new File([text], name);
  if (!file.arrayBuffer) Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode(text).buffer });
  return file;
}

describe("ResultsChapter", { timeout: 60_000 }, () => {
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

  const adapters = (over: Partial<ResultsChapterAdapters> = {}): ResultsChapterAdapters => ({
    callPlanner: null,
    rasterize: async () => new Uint8Array(),
    save: async () => {},
    sample: SAMPLE_STUDY,
    ...over,
  });
  const show = (over: Partial<ResultsChapterAdapters> = {}, startWithSample = true) => act(() => root.render(<ResultsChapter adapters={adapters(over)} startWithSample={startWithSample} />));
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 400 && !check(); i++) await act(async () => void (await new Promise((r) => setTimeout(r, 25))));
    expect(check()).toBe(true);
  };
  const button = (name: string | RegExp) =>
    [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) => {
      const label = b.getAttribute("aria-label") ?? b.textContent ?? "";
      return typeof name === "string" ? label.trim() === name : name.test(label);
    });
  const ready = (name: string | RegExp) => until(() => button(name)?.disabled === false);
  const press = async (name: string | RegExp) => {
    await ready(name);
    await act(async () => button(name)?.click());
  };
  const step = (id: string) => until(() => container.querySelector(`[data-step="${id}"]`) !== null);
  const upload = async (file: File) => {
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
  };
  const ask = (question: string) => {
    const box = container.querySelector("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, question);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  it("goes from the sample to a finished chapter in one click, and shows what is behind a number", async () => {
    show();
    await press("Write the results chapter");
    await step("chapter");
    expect(container.querySelectorAll(".rc-table").length).toBeGreaterThan(5);
    expect(container.querySelectorAll(".rc-figure img").length).toBeGreaterThan(5);

    const pValue = [...container.querySelectorAll<HTMLButtonElement>(".rc-table .rc-number")].find((b) => b.textContent === "0.002")!;
    act(() => pValue.click());
    const panel = container.querySelector(".rc-panel")!;
    expect(panel.textContent).toContain("Welch's t test");
    expect(panel.textContent).toContain("0.00206");
    expect(panel.querySelector(".rc-code")?.textContent).toContain("report_t(");

    await press(/^Teach me/);
    expect(container.querySelector(".rc-panel")?.textContent).toContain("Viva questions");
  });

  it("undoes a change to the plan and marks the chapter out of date meanwhile", async () => {
    show();
    await press("Write the results chapter");
    await step("chapter");
    await press(/^Plan/);
    await step("plan");
    const count = () => container.querySelector("[data-step-heading]")?.textContent;
    expect(count()).toContain("6 analyses");
    await press(/^Remove "Serum ferritin as a marker/);
    expect(count()).toContain("5 analyses");
    await press(/^Chapter/);
    expect(container.textContent).toContain("has changed since this was written");
    await press(/^Undo/);
    expect(container.textContent).not.toContain("has changed since this was written");
  });

  it("sends the planner a column summary without any patient's name or number", async () => {
    const callPlanner = vi.fn().mockRejectedValue(new Error("offline"));
    show({ callPlanner }, false);
    await upload(sheetFile(CSV, "chart.csv"));
    ask("Does iron raise haemoglobin more than placebo?");
    await press("Clean the sheet");
    await step("clean");
    expect(container.textContent).toContain("Removed to protect your patients");
    await press("Choose the tests");
    await press("Go on with the simple plan");
    await step("confirm");
    await press("Use these");
    await step("plan");
    expect(callPlanner).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(callPlanner.mock.calls[0][0]);
    expect(sent).not.toContain("Secretname");
    expect(sent).not.toMatch(/98765/);
    // No planner: a simple plan stands in, and the screen says so.
    expect(container.textContent).toContain("This is a simpler plan, made from the names of your columns");
    expect(container.textContent).toContain("Your patients’ rows never leave this computer");
    await press(/^Run the tests/);
    await step("chapter");
  });

  it("asks what codes mean, marks the results until a person says so, and then uses the names", async () => {
    const coded = ["Age (yrs),Arm,Wound infection,Hb (g/dl)", ...Array.from({ length: 60 }, (_, i) => `${20 + ((i * 7) % 40)},${1 + (i % 2)},${i % 3 ? 0 : 1},${(9 + ((i * 13) % 50) / 10).toFixed(1)}`)].join("\n");
    show({}, false);
    await upload(sheetFile(coded, "chart.csv"));
    ask("Does wound infection differ by arm?");
    await press("Clean the sheet");
    await press("Choose the tests");
    await step("confirm");
    expect(container.textContent).toContain("What do these codes mean?");
    expect(container.textContent).toContain("30 patients");

    // Going on without an answer is allowed, but the chapter says so.
    await press("Use these");
    await step("plan");
    await press(/^Run the tests/);
    await step("chapter");
    const paper = () => container.querySelector(".rc-paper")!.textContent!;
    expect(paper()).toContain("Provisional: please confirm the codes");

    await press("Confirm the codes");
    await step("confirm");
    const name = (label: string, value: string) => {
      const box = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, value);
        box.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    name("What 1 means in Arm", "Mesh");
    name("What 2 means in Arm", "Suture");
    await press("This is right for Arm");
    await press("This is right for Wound infection");
    await until(() => !container.querySelector(".rc-code-card"));
    await press("Use these");
    await step("chapter");
    expect(paper()).not.toContain("Provisional");
    expect(paper()).toContain("Mesh");
    expect(paper().toLowerCase()).toContain("between mesh and suture");
  });

  const type = (label: string | RegExp, value: string) => {
    const box = [...container.querySelectorAll<HTMLInputElement>("input")].find((i) => (typeof label === "string" ? i.ariaLabel === label || i.getAttribute("aria-label") === label : label.test(i.getAttribute("aria-label") ?? "")))!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, value);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const choose = (question: string, option: string) => {
    const set = [...container.querySelectorAll("fieldset")].find((f) => f.querySelector("legend")?.textContent === question)!;
    act(() => [...set.querySelectorAll("label")].find((l) => l.textContent === option)!.querySelector("input")!.click());
  };
  const GROUPS = "Which column holds the groups you want to compare?";
  const OUTCOME = "Which column is the main outcome?";

  it("asks for the groups and the outcome when it cannot tell, and builds the plan on the answers", async () => {
    const vague = ["Age (yrs),Batch,Ward,Q7,Q8", ...Array.from({ length: 60 }, (_, i) => `${20 + ((i * 7) % 40)},${i % 2 ? "P" : "Q"},${i % 3 ? "North" : "South"},${(9 + ((i * 13) % 50) / 10).toFixed(1)},${(3 + ((i * 17) % 50) / 10).toFixed(1)}`)].join("\n");
    show({}, false);
    await upload(sheetFile(vague, "chart.csv"));
    ask("Does the new counselling reduce worry?");
    await press("Clean the sheet");
    await press("Choose the tests");
    await step("confirm");
    expect(container.querySelector(".rc-main h3")?.textContent).toBe("Two things only you can say");
    expect(container.querySelectorAll("fieldset input:checked")).toHaveLength(0);
    expect(container.textContent).toContain("the chapter can only describe the patients");

    choose(GROUPS, "Batch");
    choose(OUTCOME, "Q7");
    expect(container.textContent).not.toContain("the chapter can only describe the patients");
    await press("Use these");
    await step("plan");
    expect(container.textContent).toContain("Comparison of Q7 by Batch");
    await press("Change an answer");
    await step("confirm");
    choose(GROUPS, "Ward");
    await press("Use these");
    await step("plan");
    await press(/^Run the tests/);
    await step("chapter");
    expect(container.querySelector(".rc-paper")!.textContent).toMatch(/between north and south/i);
  });

  it("does not call a chapter final while an impossible value waits for a decision", async () => {
    const ages = ["S No,Age (yrs),Arm,Hb (g/dl)", ...Array.from({ length: 60 }, (_, i) => `${i + 1},${i === 19 ? 570 : 20 + ((i * 7) % 40)},${i % 2 ? "Iron" : "Placebo"},${(9 + ((i * 13) % 50) / 10).toFixed(1)}`)].join("\n");
    const saved: SavedFile[] = [];
    show({ save: async (file) => void saved.push(file) }, false);
    await upload(sheetFile(ages, "chart.csv"));
    ask("Does iron raise haemoglobin more than placebo?");
    await press("Clean the sheet");
    await step("clean");
    expect(container.textContent).toContain("One value cannot be right");
    expect(container.textContent).toMatch(/Age 570\s*S No 20, row 21/);
    await press("Choose the tests");
    await step("confirm");
    await press("Use these");
    await step("plan");
    await press(/^Run the tests/);
    await step("chapter");
    const paper = () => container.querySelector(".rc-paper")!.textContent!;
    expect(container.querySelector(".rc-notice")?.textContent).toContain("Age 570 (S No 20, row 21)");
    expect(paper()).toContain("Provisional: a value in the sheet cannot be right");
    expect(paper()).toContain("570");
    // Said in the opening, and under each table that uses the value.
    expect(container.querySelector(".rc-footnotes")!.textContent).toContain("Provisional: a value in the sheet cannot be right: Age 570.");
    // The file is passed on, so it does not say which patient.
    expect(paper()).not.toContain("S No 20");
    await press(/^Export/);
    // The Word file is checked in the browser test: jsdom cannot pack its pictures.
    await press("Download The R script");
    await until(() => saved.length === 1);
    await press("Download The change log");
    await until(() => saved.length === 2);
    expect(String(saved[0].data)).toMatch(/^# Provisional: a value in the sheet cannot be right: Age 570\./);
    expect(String(saved[1].data)).toContain('"Not decided yet"');

    await press(/^Chapter/);
    await press("Correct it, leave it out or keep it");
    await step("confirm");
    type(/^Correct value of Age/, "57");
    await press("Correct it");
    await until(() => !container.textContent!.includes("One value cannot be right"));
    await press("Use these");
    await step("chapter");
    await until(() => !paper().includes("570"));
    expect(paper()).not.toContain("Provisional");
  });

  it("lets an impossible value be kept on purpose, or left out", async () => {
    const ages = ["S No,Age (yrs),Arm,Hb (g/dl)", ...Array.from({ length: 60 }, (_, i) => `${i + 1},${i === 19 ? 570 : i === 30 ? 430 : 20 + ((i * 7) % 40)},${i % 2 ? "Iron" : "Placebo"},${(9 + ((i * 13) % 50) / 10).toFixed(1)}`)].join("\n");
    show({}, false);
    await upload(sheetFile(ages, "chart.csv"));
    ask("Does iron raise haemoglobin more than placebo?");
    await press("Clean the sheet");
    await press(/^Keep Age 570, .* on purpose$/);
    await until(() => container.textContent!.includes("One value cannot be right"));
    await press(/^Leave out Age 430/);
    await until(() => !container.textContent!.includes("cannot be right"));
    expect(button("Decide again")).toBeDefined();
    await press("Choose the tests");
    await step("confirm");
    await press("Use these");
    await step("plan");
    await press(/^Run the tests/);
    await step("chapter");
    const paper = container.querySelector(".rc-paper")!.textContent!;
    expect(paper).toContain("570");
    expect(paper).not.toContain("430");
    expect(paper).not.toContain("Provisional");
  });

  it("asks for the question before going on, and refuses a file it cannot read", async () => {
    show({}, false);
    await upload(sheetFile("%PDF-1.7 not a sheet", "scan.pdf"));
    await until(() => container.textContent!.includes("Choose another file"));
    await upload(sheetFile(CSV, "chart.csv"));
    await press("Clean the sheet");
    expect(container.textContent).toContain("Write the question in one sentence first");
    expect(container.querySelector("textarea")?.getAttribute("aria-invalid")).toBe("true");
  });

  it("offers the files where they can be saved, and says so where they cannot", async () => {
    const files: SavedFile[] = [];
    show({ save: async (file) => void files.push(file) });
    await press("Write the results chapter");
    await step("chapter");
    await press("Get the files");
    await press("Download The clean data");
    await until(() => files.length === 1);
    await press("Download The change log");
    await until(() => files.length === 2);
    await press("Download The R script");
    await until(() => files.length === 3);
    expect(files.map((f) => f.filename)).toEqual(["clean_data.csv", "change-log.csv", expect.stringMatching(/\.R$/)]);
    expect(String(files[0].data)).not.toContain("Baby Mango");
    expect(String(files[2].data)).toContain('read.csv("clean_data.csv"');

    show({ save: null });
    expect(container.textContent).toContain("Files cannot be saved from this view");
  });
});
