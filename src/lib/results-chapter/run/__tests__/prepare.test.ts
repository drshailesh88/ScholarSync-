import { describe, expect, it } from "vitest";
import { applyFilters, describeFilters, prepare } from "../prepare";
import { trial } from "./fixtures";

describe("prepare", () => {
  it("adds a yes/no column and leaves blanks blank", () => {
    const { dataset } = prepare(trial(), { derivations: [{ id: "low_hb", label: "Anaemia", expression: "hb < 12", kind: "binary" }] });
    const column = dataset.columns.find((c) => c.id === "low_hb");
    expect(column?.missing).toBe(4);
    expect(column?.levels?.map((l) => l.label)).toEqual(["No", "Yes"]);
    dataset.rows.forEach((r) => expect(r.low_hb).toBe(r.hb === null ? null : Number(r.hb) < 12 ? 1 : 0));
  });
  it("records why a column could not be made and goes on", () => {
    const { dataset, failed } = prepare(trial(), { derivations: [
      { id: "bad", label: "Bad", expression: "wrong +", kind: "continuous" }, { id: "age", label: "Age again", expression: "1", kind: "continuous" }, { id: "good", label: "Good", expression: "age * 2", kind: "continuous" },
    ] });
    expect([...failed.keys()]).toEqual(["bad", "age"]);
    expect(dataset.columns.some((c) => c.id === "good")).toBe(true);
    // A clash of names must not harm the column that was there first.
    expect(dataset.rows.map((r) => r.age)).toEqual(trial().rows.map((r) => r.age));
  });
  it("filters by code or by label, and drops patients with no value", () => {
    const data = trial();
    expect(applyFilters(data, [{ columnId: "arm", op: "==", value: "Drug" }]).rows).toHaveLength(40);
    expect(applyFilters(data, [{ columnId: "arm", op: "==", value: 1 }]).rows).toHaveLength(40);
    expect(applyFilters(data, [{ columnId: "hb", op: "notMissing" }]).rows).toHaveLength(76);
    expect(applyFilters(data, [{ columnId: "hb", op: ">", value: 0 }]).rows).toHaveLength(76);
    expect(describeFilters(data, [{ columnId: "arm", op: "==", value: 1 }])).toBe("Arm: Drug");
  });
});
