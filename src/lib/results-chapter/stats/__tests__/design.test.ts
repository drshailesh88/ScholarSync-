import { describe, expect, it } from "vitest";
import type { Dataset } from "../../types";
import { buildDesign, completeCases, datasetFromColumns, Refusal } from "../design";
import { toRows } from "../matrix";

const ds: Dataset = datasetFromColumns(
  {
    age: [40, 50, 60, null, 45, 55],
    drug: ["b", "a", "c", "a", "b", "a"],
    stage: ["1", "2", "3", "1", null, "2"],
    months: [480, 600, 720, 360, 540, 660],
  },
  {
    age: { kind: "continuous" },
    drug: { kind: "nominal", levels: [{ value: "a", label: "A" }, { value: "b", label: "B" }, { value: "c", label: "C" }] },
    stage: { kind: "ordinal", levels: [{ value: "1", label: "I" }, { value: "2", label: "II" }, { value: "3", label: "III" }] },
    months: { kind: "continuous" },
  },
);

describe("design matrix", () => {
  it("codes a category against the first level, or the chosen one", () => {
    const d = buildDesign(ds, { terms: ["drug"] });
    expect(d.columns.map((c) => c.name)).toEqual(["(Intercept)", "drugb", "drugc"]);
    expect(toRows(d.x)).toEqual([[1, 1, 0], [1, 0, 0], [1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 0, 0]]);
    const c = buildDesign(ds, { terms: ["drug"], reference: { drug: "c" } });
    expect(c.columns.map((x) => x.name)).toEqual(["(Intercept)", "druga", "drugb"]);
    expect(c.terms[0].reference?.value).toBe("c");
    expect(c.choices.join(" ")).toMatch(/C/);
    expect(() => buildDesign(ds, { terms: ["drug"], reference: { drug: "zzz" } })).toThrow(Refusal);
  });
  it("treats an ordered variable as categories, or as one slope when asked", () => {
    expect(buildDesign(ds, { terms: ["stage"] }).columns.map((c) => c.name)).toEqual(["(Intercept)", "stage2", "stage3"]);
    const linear = buildDesign(ds, { terms: ["stage"], ordinal: "linear" });
    expect(linear.columns).toHaveLength(2);
    const slope = toRows(linear.x).map((r) => r[1]);
    expect(slope.map((v) => v - slope[0])).toEqual([0, 1, 2, 0, 1]);
  });
  it("multiplies columns for an interaction and adds its main effects", () => {
    const d = buildDesign(ds, { terms: [["drug", "age"]] });
    expect(d.terms.map((t) => t.id)).toEqual(["drug", "age", "drug:age"]);
    expect(d.columns.map((c) => c.name).slice(0, 4)).toEqual(["(Intercept)", "drugb", "drugc", "age"]);
    // One patient only on C: drug C and drug C x age cannot be told apart.
    expect(d.aliased.map((a) => a.name)).toContain("drugc:age");
  });
  it("reports who was dropped and why", () => {
    const cc = completeCases(ds, ["age", "stage"]);
    expect(cc.rowIndex).toEqual([0, 1, 2, 5]);
    expect(cc.dropped).toEqual([{ rowIndex: 3, missing: ["age"] }, { rowIndex: 4, missing: ["stage"] }]);
    expect(cc.missingByColumn).toEqual({ age: 1, stage: 1 });
    const d = buildDesign(ds, { terms: ["age", "stage"] });
    expect(d.n).toBe(4);
    expect(d.choices.join(" ")).toMatch(/2 of 6 patients left out/);
  });
  it("sets aside a predictor that repeats another, and says which", () => {
    const twice = datasetFromColumns({ years: [40, 50, 61, 33, 45, 55], months: [480, 600, 732, 396, 540, 660], bp: [120, 131, 128, 140, 125, 119] }, { years: { kind: "continuous" }, months: { kind: "continuous" }, bp: { kind: "continuous" } });
    const d = buildDesign(twice, { terms: ["years", "months", "bp"] });
    expect(d.columns.map((c) => c.name)).toEqual(["(Intercept)", "years", "bp"]);
    expect(d.aliased).toEqual([{ name: "months", label: "months", determinedBy: ["years"] }]);
    expect(d.warnings.join(" ")).toMatch(/"months" was left out/);
  });
});
