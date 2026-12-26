import { describe, expect, it } from "vitest";
import type { AnalysisSpec, Cell, Column, Dataset, Row } from "../../types";
import { chapterCautions, planCautions } from "../cautions";
import { reviewPlan } from "../schema";
import { plan } from "./fixtures";

const N = 80;
function data(columns: (Omit<Column, "missing" | "sourceIndex"> & { of: (i: number) => Cell })[]): Dataset {
  const rows = Array.from({ length: N }, (_, i): Row => Object.assign({}, ...columns.map((c) => ({ [c.id]: c.of(i) }))));
  return { name: "s", rows, columns: columns.map(({ of, ...c }, sourceIndex) => { void of; return { ...c, sourceIndex, missing: rows.filter((r) => r[c.id] === null).length }; }) };
}
const yn = [{ value: 0, label: "No" }, { value: 1, label: "Yes" }];
const codes = (n: number) => Array.from({ length: n }, (_, value) => ({ value, label: String(value) }));
const died = (i: number): boolean => i % 4 === 0;

const sheet = data([
  { id: "died", label: "Died in hospital", kind: "binary", levels: yn, of: (i) => Number(died(i)) },
  { id: "sex", label: "Sex", kind: "binary", levels: [{ value: "F", label: "F" }, { value: "M", label: "M" }], of: (i) => (i % 2 ? "F" : "M") },
  { id: "age", label: "Age", kind: "continuous", of: (i) => 30 + ((i * 7) % 41) },
  { id: "mrs_discharge", label: "mRS at discharge", kind: "ordinal", levels: codes(7), of: (i) => (died(i) ? 6 : i % 6) },
  { id: "mrs_before", label: "mRS before admission", kind: "ordinal", levels: codes(4), of: (i) => (i * 3 + (i >> 2)) % 4 },
  { id: "place", label: "Discharged to", kind: "nominal", levels: ["Home", "Ward", "Died"].map((value) => ({ value, label: value })), of: (i) => (i % 16 === 0 ? "Died" : i % 3 ? "Home" : "Ward") },
  { id: "icu", label: "ICU stay", kind: "binary", levels: yn, of: (i) => Number(i % 16 === 0) },
  { id: "clean_water", label: "Clean water", kind: "binary", levels: yn, of: (i) => Number(i % 5 < 2) },
  { id: "water_source", label: "Water source", kind: "nominal", levels: codes(2), of: (i) => (i === 7 ? 0 : Number(i % 5 >= 2)) },
  { id: "rare_a", label: "Rare A", kind: "binary", levels: yn, of: (i) => Number(i < 2) },
  { id: "rare_b", label: "Rare B", kind: "binary", levels: yn, of: (i) => Number(i > 77) },
  { id: "weight", label: "Weight", kind: "continuous", of: (i) => 50 + ((i * 11) % 37) },
  { id: "weight_lb", label: "Weight in pounds", kind: "continuous", of: (i) => Math.round((50 + ((i * 11) % 37)) * 2.2046) },
  // Unrelated but for one mistyped row.
  { id: "calcium", label: "Calcium", kind: "continuous", of: (i) => (i === 3 ? 900 : 8 + ((i * 13) % 17) / 10) },
  { id: "phosphate", label: "Phosphate", kind: "continuous", of: (i) => (i === 3 ? 450 : 3 + ((i * 5) % 23) / 10) },
  { id: "arm", label: "Arm", kind: "binary", levels: [{ value: "A", label: "App" }, { value: "B", label: "Usual care" }], of: (i) => (i < 25 ? "A" : "B") },
  { id: "adherent", label: "Adherence", kind: "binary", levels: [{ value: 0, label: "Partial" }, { value: 1, label: "Full" }], of: (i) => Number(!(i < 2 || i > 60)) },
]);
const model = (predictors: string[], more: Partial<Extract<AnalysisSpec, { type: "regression" }>> = {}): AnalysisSpec => ({ id: "m", type: "regression", title: "Model", family: "logistic", outcome: "died", predictors, ...more });
const said = (spec: AnalysisSpec): string[] => planCautions(plan([spec]), sheet).map((c) => c.message);

describe("a predictor that holds the outcome", () => {
  it("is named when one of its steps is the outcome itself", () => {
    expect(said(model(["age", "mrs_discharge"]))).toEqual([expect.stringMatching(/"mRS at discharge" seems to hold the outcome.*all 20 patients with "6".*20 of the 20/)]);
  });
  it("is named when a category means death, though it holds few of the deaths", () => {
    expect(said(model(["age", "place"]))).toEqual([expect.stringContaining('"Discharged to" seems to hold the outcome')]);
  });
  it("is not suspected for a strong predictor or a score without that step", () => {
    expect(said(model(["age", "mrs_before", "icu", "sex"]))).toEqual([]);
  });
});

describe("two predictors that say the same", () => {
  it("are named when they stand in one model", () => {
    expect(said(model(["clean_water", "water_source", "age"]))).toEqual([expect.stringMatching(/"Clean water" and "Water source" say nearly the same.*79 of 80/)]);
    expect(said(model(["weight", "weight_lb"]))).toEqual([expect.stringContaining('"Weight" and "Weight in pounds"')]);
  });
  it("are left alone in separate models, and when only their usual value agrees", () => {
    expect(said(model(["clean_water", "water_source"], { multivariable: false }))).toEqual([]);
    expect(said(model(["rare_a", "rare_b", "age", "weight"]))).toEqual([]);
    expect(said(model(["calcium", "phosphate"]))).toEqual([]);
  });
});

describe("a comparison with a group of fewer than 5", () => {
  const compare = (more: Partial<Extract<AnalysisSpec, { type: "compare_groups" }>> = {}): AnalysisSpec => ({ id: "c", type: "compare_groups", title: "C", group: "adherent", variables: ["age"], ...more });
  it("is named with both numbers, counted after the filter", () => {
    expect(said(compare({ filter: [{ columnId: "arm", op: "==", value: "A" }] }))).toEqual([expect.stringMatching(/"Partial" has only 2 patients, against 23/)]);
    expect(said(compare())).toEqual([]);
  });
});

it("is said once in the chapter for all the models it touches, and leaves out what the results say themselves", () => {
  const made = plan([model(["age", "mrs_discharge"]), model(["sex", "mrs_discharge"], { id: "n", title: "Second" }), model(["weight", "weight_lb"], { id: "o" })]);
  expect(chapterCautions(made, sheet)).toEqual([expect.stringMatching(/^Model \(and 1 more\): "mRS at discharge" seems to hold the outcome/)]);
});

it("shows on the plan where the rows are at hand, as a warning only, and changes nothing", () => {
  const made = plan([model(["age", "mrs_discharge"])]);
  const copy = structuredClone(made);
  const issues = reviewPlan(made, sheet).filter((i) => i.message.includes("seems to hold the outcome"));
  expect(issues).toEqual([expect.objectContaining({ severity: "warning", where: { analysis: "m" } })]);
  expect(made).toEqual(copy);
});
