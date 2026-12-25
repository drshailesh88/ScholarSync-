import { describe, expect, it } from "vitest";
import type { Cell } from "../../types";
import { parseKey, splitHeadingKey } from "../legend";
import { clean, column, repeat } from "./helpers";

const read = (s: string) => {
  const k = parseKey(s);
  return k && Object.fromEntries(k);
};

describe("keys", () => {
  it.each([
    ["1=Male 2=Female", { 1: "Male", 2: "Female" }],
    ["1 = Male; 2 = Female", { 1: "Male", 2: "Female" }],
    ["0: No, 1: Yes", { 0: "No", 1: "Yes" }],
    ["1-RCA, 2-LAD, 3-LCx", { 1: "RCA", 2: "LAD", 3: "LCx" }],
    ["yes=1, no=0", { 1: "yes", 0: "no" }],
    ["M=Male, F=Female", { M: "Male", F: "Female" }],
    ["M=Male F=Female", { M: "Male", F: "Female" }],
    ["0=Not improved, 1=Improved", { 0: "Not improved", 1: "Improved" }],
  ])("%s", (text, key) => expect(read(text)).toEqual(key));

  it.each([
    "Improved = much better, better or improved; Not improved = not improved.",
    "Not improved = not improved",
    "Non smoker = never smoked; Smoker = smoked in the last year",
    "Age 20-30 years",
    "n = 40",
    "2019-2021",
  ])("is not a key: %s", (text) => expect(read(text)).toBeNull());

  it("never turns an answer into its opposite", () => {
    const r = clean({
      Data: [["S.No", "Outcome 3m", "Hb"], ...repeat(["Improved", "Not improved", "Improved"], 6).map((v, i) => [i + 1, v, 9 + (i % 5)])],
      Dictionary: [["Variable", "Description"], ["Outcome 3m", "Improved = much better, better or improved; Not improved = not improved. Recorded for all 18 participants; none lost."]],
    });
    expect(r.labels("outcome_3m")?.sort()).toEqual(["Improved", "Not improved"]);
    expect(r.values("outcome_3m").slice(0, 3)).toEqual(["Improved", "Not improved", "Improved"]);
    for (const l of r.col("outcome_3m").levels ?? []) expect(l.label).toBe(l.value);
  });

  it("codes that all mean the same thing are not a key", () => {
    const r = clean({
      Data: column("Time", repeat([0, 5, 10, 15], 8)),
      Sheet2: [["Time", "Horse"], [0, "Blocked"], [5, "Blocked"], [10, "Blocked"], [15, "Blocked"]],
    });
    expect(JSON.stringify(r.col("time"))).not.toContain("Blocked");
  });

  it("reads the SPSS variable view when it was copied into Excel", () => {
    const line = (name: string, label: string, values: string): Cell[] => [name, "Numeric", 8, 2, label, values, "None", 8, "Right", "Nominal", "Input"];
    const r = clean({
      "Data View": [["SNo", "q1", "q2"], ...repeat([1, 2, 1], 8).map((v, i): Cell[] => [i + 1, 20 + i, v])],
      "Variable View": [line("SNo", "Serial Number", "None"), line("q1", "Age at last birthday", "None"), line("q2", "Sex", "{1.00, Male}...")],
    });
    expect(r.col("q2").label).toBe("Sex");
    expect(r.labels("q2")).toEqual(["Male", "Female"]);
    expect(r.col("q1")).toMatchObject({ kind: "continuous", label: "Age at last birthday" });
  });

  it("takes lengths and ditto marks in a codebook for what they are", () => {
    const r = clean({
      Data: column("V5", repeat([1, 2], 10)),
      Codebook: [["Variable label", "Variable name", "Length", "Type", "Values"], ["Sex", "V5", 1, "Numerical variable", "1=male; 2=Female; 9=missing"]],
    });
    expect(r.labels("v5")?.map((l) => l.toLowerCase())).toEqual(["male", "female"]);
  });

  it("splits a heading from its key", () => {
    const h = splitHeadingKey("Sex (1=Male, 2=Female)");
    expect(h.label).toBe("Sex");
    expect(Object.fromEntries(h.key!)).toEqual({ 1: "Male", 2: "Female" });
    const no = splitHeadingKey("Overweight No = 0, Yes = 1");
    expect([no.label, no.key!.get("0"), no.key!.get("1")]).toEqual(["Overweight", "No", "Yes"]);
    expect(splitHeadingKey("Alcohol per week (0=0, 1=1-7, 2=8-14, 3=>14)").key?.get("3")).toBe(">14");
  });
});
