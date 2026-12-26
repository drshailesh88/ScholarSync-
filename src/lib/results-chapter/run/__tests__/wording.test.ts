import { describe, expect, it } from "vitest";
import { cleanWorkbook, type Overrides } from "../../ingest";
import type { AnalysisPlan, Cell, RawWorkbook } from "../../types";
import { writeChapter } from "../../write/chapter";
import { runPlan } from "../runAnalysis";
import { patientNamer, readable } from "../wording";
import { dataset, planOf, random } from "./fixtures";

const WRONG = 400;
/** 40 patients whose weight follows height, except patient 25 (weight 400). */
function patients(): Cell[][] {
  const next = random(4);
  return Array.from({ length: 40 }, (_, i): Cell[] => {
    const height = 150 + Math.round(30 * next());
    return [`P${i + 1}`, height, i === 24 ? WRONG : Math.round(height - 100 + 6 * next()), i % 2 ? "Male" : "Female"];
  });
}
const HEAD: Cell[] = ["Study ID", "Height", "Weight", "Sex"];

/** Runs height → weight on a sheet, and gives the row that Excel shows for the wrong value beside what we said. */
function check(rows: Cell[][], overrides: Overrides = {}) {
  const book: RawWorkbook = { fileName: "thesis.xlsx", sheets: [{ name: "Sheet1", rows }] };
  const clean = cleanWorkbook(book, { overrides, today: "2026-01-01" });
  const id = (label: RegExp) => clean.dataset.columns.find((c) => label.test(c.label))?.id ?? "";
  const plan: AnalysisPlan = planOf([{ id: "a1", title: "Weight and height", type: "regression", family: "linear", outcome: id(/weight/i), predictors: [id(/height/i)], multivariable: false }]);
  const outputs = runPlan(clean.dataset, plan, clean.rowOrigins);
  return { clean, plan, excelRow: rows.findIndex((r) => r.includes(WRONG)) + 1, said: writeChapter(clean.dataset, plan, outputs, clean).warnings.join(" ") };
}

describe("rows named in warnings", () => {
  it.each<[string, Cell[][], Overrides?]>([
    ["a plain sheet", [HEAD, ...patients()]],
    ["blank rows between patients", [HEAD, ...patients().flatMap((r, i) => (i === 5 || i === 11 ? [[null, null, null, null], r] : [r]))]],
    ["a two-line heading", [[null, "Body size", null, null], HEAD, ...patients()]],
    ["a title, a blank row and a heading", [["Master chart", null, null, null], [null, null, null, null], HEAD, ...patients()]],
    ["patients the user left out", [HEAD, ...patients()], { dropRows: [3, 8, 9] }],
    ["all of these", [["Master chart", null, null, null], [null, "Body size", null, null], HEAD, ...patients().flatMap((r, i) => (i === 7 ? [[null, null, null, null], r] : [r]))], { dropRows: [5, 6] }],
  ])("match the sheet: %s", (_, rows, overrides) => {
    const { excelRow, said } = check(rows, overrides);
    expect(said).toContain(`1 patient lies far from the fitted line (row ${excelRow} of your sheet). Check that entry.`);
    expect(said).not.toMatch(/data row|\(s\)/);
  });

  it("follows a filter back to the sheet", () => {
    const rows = [HEAD, ...patients()];
    const { clean, plan, excelRow } = check(rows);
    const sex = clean.dataset.columns.find((c) => /sex/i.test(c.label));
    const female = sex?.levels?.find((l) => /female/i.test(l.label))?.value ?? "Female";
    const [out] = runPlan(clean.dataset, { ...plan, analyses: [{ ...plan.analyses[0], filter: [{ columnId: sex?.id ?? "", op: "==", value: female }] }] }, clean.rowOrigins);
    expect(JSON.stringify(out.results.map((r) => r.result.warnings))).toContain(`row ${excelRow} of your sheet`);
  });

  it("never says row when the origins are not known", () => {
    const { clean, plan } = check([HEAD, ...patients()]);
    for (const origins of [undefined, clean.rowOrigins.slice(1)]) {
      const said = JSON.stringify(runPlan(clean.dataset, plan, origins).flatMap((o) => o.results.map((r) => [r.result.warnings, r.result.assumptions])));
      expect(said).toContain("patient 25 in the cleaned data");
      expect(said).not.toMatch(/\brow\b/);
    }
  });
});

describe("readable", () => {
  const data = dataset([{ id: "x", label: "X", kind: "continuous" }], Array.from({ length: 6 }, (_, x) => ({ x })));
  const origins = [2, 3, 4].flatMap((row) => [{ sheet: "Cases", row }, { sheet: "Controls", row }]);
  it("names the sheet when patients came from several", () => {
    expect(readable("(data row 1, 2, 3)", patientNamer(data, data, origins))).toBe('(rows 2 and 3 of the sheet "Cases" and row 2 of the sheet "Controls")');
  });
  const say = (s: string) => readable(s, patientNamer(data, data));
  it("counts in plain English", () => {
    expect(say("3 patient(s) lie far from the fitted line (data row 1, 2, 6). Check those entries.")).toBe("3 patients lie far from the fitted line (patients 1, 2 and 6 in the cleaned data). Check those entries.");
    expect(say("1 patient(s) have a predicted risk above 100%.")).toBe("1 patient has a predicted risk above 100%.");
    expect(say("Only 1 patient(s) with and 5 without the outcome have complete data.")).toBe("Only 1 patient with and 5 without the outcome have complete data.");
    expect(say("1 pairs with a missing value were left out.")).toBe("1 pair with a missing value was left out.");
    expect(say("7 rows with a missing rating were left out.")).toBe("7 patients with a missing rating were left out.");
  });
});
