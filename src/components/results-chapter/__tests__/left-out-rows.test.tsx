// @vitest-environment jsdom

/** Rows that look like patients and were left out: shown first, put back on request, and named in the chapter while they stay out. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LeftOutRows } from "../left-out-rows";
import { ResultsChapter } from "../results-chapter";
import { changesHeadings, named, rowsLeftOut, rowsNotice, type LeftRow } from "../sheet-rows";

const left = (row: number, extra: Partial<LeftRow> = {}): LeftRow => ({ sheet: "Main", row, cells: [`cell ${row}`], likePatient: true, rule: "summary_row", reason: `Row ${row} was left out.`, ...extra });

describe("rows left out", () => {
  it("are sorted, without those the person asked to leave out", () => {
    const rows = [left(9, { likePatient: false }), left(4), left(5, { rule: "user_row_removed" }), left(6, { rule: "copy_removed" })];
    const { patients, others } = rowsLeftOut({ rowsLeftOut: rows });
    expect([patients.map((r) => r.row), others.map((r) => r.row)]).toEqual([[4], [9]]);
  });

  it("are named by number, and by sheet when there is more than one", () => {
    expect(named([left(4)])).toBe("row 4");
    expect(named([left(4), left(9), left(8), left(7)])).toBe("rows 4 and 7 to 9");
    expect(named([left(4), left(2, { sheet: "Labs" })])).toBe("row 4 of the sheet “Main”; row 2 of the sheet “Labs”");
  });

  it("are counted and named in the chapter, without what is written in them", () => {
    const [{ text, script }] = rowsNotice([left(4), left(9)]);
    expect(text).toContain("2 rows of the sheet look like patients and were left out of this chapter: rows 4 and 9.");
    expect(script).toMatch(/^Rows left out\. 2 rows .*$/);
    expect(text + script).not.toContain("cell 4");
    expect(rowsNotice([])).toEqual([]);
  });

  it("do not cost the plan when they come back, unless they stood among the headings", () => {
    const cleaned = { headingRows: [1, 2].map((row) => ({ sheet: "Main", row, cells: [], likePatient: false })), rowOrigins: [3, 4, 5].map((row) => ({ sheet: "Main", row })) };
    const back = (type: "patient_rows" | "not_patient_rows", row: number) => ({ type, sheet: "Main", rows: [row] });
    expect(changesHeadings(back("patient_rows", 2), cleaned, {})).toBe(true);
    expect(changesHeadings(back("patient_rows", 9), cleaned, {})).toBe(false);
    const said = (row: number) => ({ patientRows: [{ sheet: "Main", row }] });
    expect(changesHeadings(back("not_patient_rows", 3), cleaned, said(3))).toBe(true);
    expect(changesHeadings(back("not_patient_rows", 5), cleaned, said(5))).toBe(false);
    // Confirming what the program had read already changes nothing.
    expect(changesHeadings(back("not_patient_rows", 2), cleaned, {})).toBe(false);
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

  it("a row that cannot be put back is shown without that offer, and can be confirmed", () => {
    const onCorrect = vi.fn();
    act(() => root.render(<LeftOutRows cleaned={{ changes: [], rowsLeftOut: [left(14, { sheet: "Labs", rule: "not_in_main_sheet" })] }} onCorrect={onCorrect} />));
    expect(text()).toContain("One row that looks like a patient was left out");
    expect(text()).toContain("Row 14looks like a patient");
    expect(find(/^Put/)).toBeUndefined();
    act(() => find("This is not a patient")!.click());
    expect(onCorrect).toHaveBeenCalledExactlyOnceWith({ type: "not_patient_rows", sheet: "Labs", rows: [14] }, "Confirmed that row 14 is not a patient");
  });

  it("when none looks like a patient, one quiet line tells how many and what they are", () => {
    const plain = (row: number, rule: string) => left(row, { rule, likePatient: false });
    const blank = { row: null, columnId: null, before: null, after: null, rule: "empty_rows", reason: "Rows 40 to 52 have no value in any column.", needsReview: false };
    const onCorrect = vi.fn();
    act(() => root.render(<LeftOutRows cleaned={{ changes: [blank], rowsLeftOut: [plain(32, "summary_row"), plain(33, "summary_row"), plain(34, "note_row")] }} onCorrect={onCorrect} />));
    expect(container.querySelector("summary")!.textContent).toBe("3 rows left out: totals, notes");
    expect(container.querySelector("details")!.open).toBe(false);
    expect(text()).toContain(blank.reason);
    expect(find(/not patients?$/)).toBeUndefined();
    expect(find("Put these back")!.disabled).toBe(true);
    act(() => container.querySelectorAll("input")[2].click());
    act(() => find("Put this back")!.click());
    expect(onCorrect).toHaveBeenCalledExactlyOnceWith({ type: "patient_rows", sheet: "Main", rows: [34] }, "Put back row 34");
    // Blank rows alone are not worth a line here.
    act(() => root.render(<LeftOutRows cleaned={{ changes: [blank], rowsLeftOut: [] }} onCorrect={onCorrect} />));
    expect(text()).toBe("");
  });

  it("beside rows that can go back, one that cannot has to be unticked first", () => {
    act(() => root.render(<LeftOutRows cleaned={{ changes: [], rowsLeftOut: [left(4), left(14, { rule: "not_in_main_sheet" })] }} onCorrect={vi.fn()} />));
    expect(find("Put this back")!.disabled).toBe(false);
    act(() => container.querySelectorAll("input")[1].click());
    expect(find("Put these back")!.disabled).toBe(true);
    expect(find("These are not patients")!.disabled).toBe(false);
    expect(text()).toContain("Row 14 cannot be put back from here.");
  });

  it("come first, go into the chapter by number, and can be put back", async () => {
    const rows = ["Case,Age,Sex,Hb,SBP", ...Array.from({ length: 30 }, (_, i) => `P${101 + i},${30 + i},${i % 2 ? "M" : "F"},${10 + (i % 4)},${110 + i}`)];
    // Two patients with a word in place of their number, and a real line of sums.
    rows.push("Mean,44,F,11,128", "Total,51,M,12,131", "Total,,,345,3735");
    const file = new File([rows.join("\n")], "chart.csv");
    if (!file.arrayBuffer) Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode(rows.join("\n")).buffer });
    act(() => root.render(<ResultsChapter adapters={{ callPlanner: null, rasterize: async () => new Uint8Array(), save: null }} />));
    const input = container.querySelector<HTMLInputElement>('[data-testid="results-file"]')!;
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
    const box = container.querySelector("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), "value")!.set!.call(box, "Does haemoglobin differ by sex?");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press("Clean the sheet");
    await until(() => heading().startsWith("30 patients"));
    expect(text()).toContain("2 rows that look like patients were left out");
    // Said once, not again among the things to check.
    expect(text().split('Row 32 is a "Mean" line').length).toBe(2);
    expect([...container.querySelectorAll(".rc-heading-rows strong")].map((s) => s.textContent)).toEqual(["Row 32looks like a patient", "Row 33looks like a patient", "Row 34"]);
    expect([...container.querySelectorAll<HTMLInputElement>(".rc-heading-rows input")].map((i) => i.checked)).toEqual([true, true, false]);

    const toChapter = async () => {
      await press(/^(Choose the tests|Go to the plan)/);
      await until(() => container.querySelector('[data-step="clean"]') === null);
      if (container.querySelector('[data-step="confirm"]')) await press("Use these");
      await press(/^Run the tests/);
      await until(() => container.querySelector(".rc-paper") !== null);
    };
    await toChapter();
    expect(container.querySelector(".rc-paper")!.textContent).toContain("2 rows of the sheet look like patients and were left out of this chapter: rows 32 and 33.");

    expect(text()).toContain("2 cleaning changes need your check");

    // Row 33 was no patient: the note names only the other, and nothing has to be run again.
    await press("Look at these rows");
    await act(async () => container.querySelectorAll<HTMLInputElement>(".rc-heading-rows input")[0].click());
    await press("This is not a patient");
    await until(() => text().includes("One row that looks like a patient was left out"));
    expect(heading()).toMatch(/^30 patients/);
    const chapterStep = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Chapter"))!;
    await act(async () => chapterStep.click());
    expect(container.querySelector(".rc-paper")!.textContent).toContain("left out of this chapter: row 32.");
    expect(text()).toContain("1 cleaning change needs your check");
    expect(text()).not.toContain("has changed since this was written");
    // The word is taken back, and then given for both.
    await press("Look at this row");
    await act(async () => container.querySelectorAll<HTMLElement>("summary").forEach((s) => s.click()));
    const line = [...container.querySelectorAll("li")].find((li) => li.textContent?.includes("You confirmed that row 33 is not a patient."))!;
    await act(async () => line.querySelector("button")!.click());
    await until(() => text().includes("2 rows that look like patients were left out"));
    expect(text()).not.toContain("Left as you typed it");
    await press("These are not patients");
    await until(() => !text().includes("like patients were left out"));
    await act(async () => chapterStep.click());
    expect(text()).not.toMatch(/Rows left out|need your check|has changed since this was written/);
    await press(/^Undo: Confirmed/);
    await press("Look at these rows");
    await press("Put these back");
    await until(() => heading().startsWith("32 patients"));
    expect(text()).not.toContain("that look like patients were left out");
    expect(text()).toContain("Rows 32 and 33 are counted as patients");
    // The columns are the same, so the plan still stands.
    expect(find(/^Go to the plan/)).toBeDefined();
    await toChapter();
    await until(() => !text().includes("Rows left out"));
  });
});
