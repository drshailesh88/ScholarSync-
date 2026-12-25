import { describe, expect, it } from "vitest";
import { planOf, trial } from "../../run/__tests__/fixtures";
import { runPlan } from "../../run/runAnalysis";
import { cutText } from "../modelTables";
import type { AnalysisSpec, ResultTable } from "../../types";

const table = (spec: AnalysisSpec): ResultTable => runPlan(trial(), planOf([spec]))[0].tables[0];
const texts = (t: ResultTable) => [...t.header, ...t.rows].flat().map((c) => c.text);

describe("cutText", () => {
  it("prints a recorded cut-off as recorded", () => {
    expect(cutText({ direction: "higher" }, { observed: 0.475, threshold: 0.4 })).toBe("≥ 0.475");
  });
  it("shortens a calculated one only while it sorts patients the same way", () => {
    expect(cutText({ direction: "lower" }, { observed: 47.6272, threshold: 47.85 })).toBe("≤ 47.63");
    expect(cutText({ direction: "lower" }, { observed: 47.6242, threshold: 47.6262 })).toBe("≤ 47.6242");
  });
});

describe("tables", () => {
  const byArm: AnalysisSpec = { id: "a1", title: "By arm", type: "compare_groups", group: "arm", variables: ["age", "sex", "hb", "rare"] };

  it("has as many cells in each row as in the header", () => {
    const t = table(byArm);
    const width = (row: ResultTable["rows"][number]) => row.reduce((s, c) => s + (c.colSpan ?? 1), 0);
    for (const row of t.rows) expect(width(row)).toBe(width(t.header[t.header.length - 1]));
  });
  it("carries the exact value behind each printed P", () => {
    const [out] = runPlan(trial(), planOf([byArm]));
    const p = out.results.find((r) => r.key === "age")?.result.p;
    expect(out.tables[0].rows.flat().some((c) => c.values?.includes(p ?? -1))).toBe(true);
  });
  it("never prints a P of zero, NaN or undefined", () => {
    for (const s of texts(table(byArm))) expect(s).not.toMatch(/^0\.000$|NaN|undefined|Infinity/);
  });
  it("names the tests, explains abbreviations and counts missing values in the footnotes", () => {
    const notes = table(byArm).footnotes.join(" ");
    expect(notes).toMatch(/Fisher's exact test/);
    expect(notes).toMatch(/SD, standard deviation/);
    expect(notes).toMatch(/Missing values: Haemoglobin 4/);
  });
  it("puts univariable and multivariable estimates side by side", () => {
    const t = table({ id: "a1", title: "Relief", type: "regression", family: "logistic", outcome: "relief", predictors: ["arm", "age"], multivariable: true });
    const head = t.header.flat().map((c) => c.text).join(" | ");
    expect(head).toMatch(/Univariable/);
    expect(head).toMatch(/Multivariable/);
    expect(texts(t).join(" ")).toMatch(/reference/i);
  });
});
