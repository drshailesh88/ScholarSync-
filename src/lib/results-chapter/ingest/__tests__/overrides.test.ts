import { describe, expect, it } from "vitest";
import type { Cell, RawWorkbook } from "../../types";
import { addCorrection, applyOverrides, changeRef, cleanWorkbook, type Overrides } from "../index";

const book = (...sheets: { name: string; rows: Cell[][] }[]): RawWorkbook => ({ fileName: "chart.xlsx", sheets });
const rows: Cell[][] = [
  ["S.No", "Age", "Sex", "Diabetes", "Hb (g/dl)"],
  ...Array.from({ length: 12 }, (_, i): Cell[] => [i + 1, 40 + i, i % 2 ? "M" : "Female", i % 3 ? "Y" : "no", 10 + i / 10]),
];
const chart = book({ name: "Master Chart", rows });

describe("leaving a row out", () => {
  const drop = (o: Overrides, row: number) => addCorrection(o, { type: "drop_row", row });

  it("removes the patient, logs it, and leaves the other rows alone", () => {
    const whole = cleanWorkbook(chart);
    const r = applyOverrides(chart, drop({}, 5));
    expect(r.dataset.rows).toEqual(whole.dataset.rows.filter((_, i) => i !== 3));
    expect(r.rowOrigins.map((o) => o.row)).not.toContain(5);
    expect(r.changes.filter((c) => c.rule === "user_row_removed")).toEqual([
      expect.objectContaining({ row: 5, columnId: null, needsReview: false }),
    ]);
  });

  it("is idempotent and comes back with keep_row or by undoing the log line", () => {
    const o = drop(drop({}, 5), 5);
    expect(o.dropRows).toEqual([5]);
    expect(applyOverrides(chart, addCorrection(o, { type: "keep_row", row: 5 }))).toEqual(cleanWorkbook(chart));
    const line = applyOverrides(chart, o).changes.find((c) => c.rule === "user_row_removed")!;
    expect(applyOverrides(chart, addCorrection(o, { type: "undo", change: changeRef(line) }))).toEqual(cleanWorkbook(chart));
  });

  it("settles a duplicate: the warning goes once one copy is dropped", () => {
    const twice = book({ name: "Master Chart", rows: [...rows, rows[4]] });
    expect(cleanWorkbook(twice).changes.some((c) => c.rule === "duplicate_id" && c.row === 14)).toBe(true);
    const r = applyOverrides(twice, drop({}, 14));
    expect(r.changes.some((c) => c.rule.startsWith("duplicate"))).toBe(false);
    expect(r.dataset.rows).toHaveLength(12);
  });

  it("ignores rows that hold no patient and survives dropping everyone", () => {
    expect(applyOverrides(chart, drop(drop({}, 1), 99)).dataset.rows).toHaveLength(12);
    expect(applyOverrides(chart, { dropRows: rows.map((_, i) => i + 1) }).dataset.rows).toHaveLength(0);
  });

  it("does not guess between two stacked sheets", () => {
    const two = book({ name: "Cases", rows }, { name: "Controls", rows: rows.map((r, i) => (i ? [r[0], (r[1] as number) + 7, r[2], r[3], (r[4] as number) + 1.3] : r)) });
    const r = applyOverrides(two, drop({}, 5));
    expect(r.dataset.rows).toHaveLength(24);
    expect(r.changes.some((c) => c.rule === "row_not_removed" && c.row === 5 && c.needsReview)).toBe(true);
  });
});

describe("corrections", () => {
  const apply = (...list: Parameters<typeof addCorrection>[1][]) => applyOverrides(chart, list.reduce(addCorrection, {} as Overrides));
  const column = (r: ReturnType<typeof apply>, id: string) => r.dataset.columns.find((c) => c.id === id);

  it("no corrections gives the same result as cleaning", () => {
    expect(applyOverrides(chart, {})).toEqual(cleanWorkbook(chart));
  });

  it("renames without changing the id", () => {
    const r = apply({ type: "rename", columnId: "age", label: "Age at admission" });
    expect(column(r, "age")).toMatchObject({ label: "Age at admission", kind: "continuous" });
  });

  it("changes a kind and a unit", () => {
    expect(column(apply({ type: "kind", columnId: "age", kind: "text" }), "age")?.kind).toBe("text");
    expect(column(apply({ type: "unit", columnId: "age", unit: "months" }), "age")?.unit).toBe("months");
  });

  it("sets the order and the words of the levels", () => {
    const r = apply({ type: "levels", columnId: "sex", levels: [{ value: "Male", label: "Men" }, { value: "Female", label: "Women" }] });
    expect(column(r, "sex")?.levels).toEqual([{ value: "Male", label: "Men" }, { value: "Female", label: "Women" }]);
    expect(new Set(r.dataset.rows.map((x) => x.sex))).toEqual(new Set(["Male", "Female"]));
  });

  it("corrects one cell and logs it", () => {
    const r = apply({ type: "value", row: 4, columnId: "age", value: 77 });
    expect(r.dataset.rows[2].age).toBe(77);
    expect(r.changes.filter((c) => c.rule === "user_value")).toEqual([expect.objectContaining({ row: 4, columnId: "age", before: 42, after: 77 })]);
    expect(r.dataset.rows.filter((_, i) => i !== 2)).toEqual(cleanWorkbook(chart).dataset.rows.filter((_, i) => i !== 2));
  });

  it("undoes one change and can redo it", () => {
    const typo = book({ name: "S", rows: [["S.No", "Outcome"], ...Array.from({ length: 14 }, (_, i): Cell[] => [i + 1, i === 13 ? "Dischrged" : i % 2 ? "Discharged" : "Expired"])] });
    const merged = cleanWorkbook(typo).changes.find((c) => c.rule === "spelling_merged")!;
    const undo = addCorrection({}, { type: "undo", change: changeRef(merged) });
    const r = applyOverrides(typo, undo);
    expect(r.dataset.rows[13].outcome).toBe("Dischrged");
    expect(r.changes.some((c) => c.rule === "spelling_merged")).toBe(false);
    expect(applyOverrides(typo, addCorrection(undo, { type: "redo", change: changeRef(merged) }))).toEqual(cleanWorkbook(typo));
  });

  it("answers a question, which then goes away", () => {
    const coded = book({ name: "S", rows: [["S.No", "Sex"], ...Array.from({ length: 14 }, (_, i): Cell[] => [i + 1, (i % 2) + 1])] });
    const q = cleanWorkbook(coded).questions[0];
    const r = applyOverrides(coded, addCorrection({}, { type: "answer", questionId: q.id, answer: "1 = Female, 2 = Male" }));
    expect(r.questions).toEqual([]);
    expect(r.dataset.columns.find((c) => c.id === "sex")?.levels?.find((l) => l.value === 1)?.label).toBe("Female");
  });

  it("does not change the overrides it was given, nor the raw file", () => {
    const start: Overrides = Object.freeze({ dropRows: Object.freeze([3]) as unknown as number[] });
    const before = JSON.stringify(chart);
    applyOverrides(chart, addCorrection(start, { type: "drop_row", row: 6 }));
    expect(start).toEqual({ dropRows: [3] });
    expect(JSON.stringify(chart)).toBe(before);
  });
});
