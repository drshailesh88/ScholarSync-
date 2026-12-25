import { describe, expect, it } from "vitest";
import { addCorrection, changeRef } from "../index";
import { clean, column } from "./helpers";

const flagged = (heading: string, cells: (number | string)[], rule = "impossible_value") => clean(column(heading, cells)).rule(rule).map((c) => c.before);
const ages = [34, 45, 52, 71, 60, 38, 66, 29, 47, 55];

describe("values nobody can have", () => {
  it.each([
    ["Age (yrs)", [...ages, 570], [570]],
    ["Age", [...ages, 121, 120, 101], [121]],
    ["SpO2 (%)", [98, 97, 92, 88, 99, 95, 96, 910], [910]],
    ["Percentage of lymphocytes", [20, 31, 24, 18, 40, 22, 35, 28, 240], [240]],
    ["Hospital stay (days)", [3, 5, 9, -4, 7, 6, 8, 12], [-4]],
    ["Duration of surgery (min)", [30, 55, 90, -45, 70, 62, 81, 120], [-45]],
  ])("%s", (heading, cells, expected) => expect(flagged(heading, cells)).toEqual(expected));

  it.each([
    ["Percentage change in weight", [12, -30, 45, 160, 22, 18, -9, 34]],
    ["FEV1 % predicted", [88, 92, 104, 121, 76, 99, 110, 85]],
    ["Change in duration (min)", [3, -5, 9, -4, 7, 6, -8, 12]],
    ["Age (months)", [8, 14, 130, 150, 60, 22, 144, 90]],
    ["Hb", [11, 12, 9, 10, 13, 14, 25, 8]],
  ])("leaves %s alone", (heading, cells) => expect(flagged(heading, cells)).toEqual([]));

  it("keeps the unusual apart from the impossible", () => {
    const r = clean(column("Age (yrs)", [...ages, 118]));
    expect(r.rule("impossible_value")).toEqual([]);
    expect(r.rule("implausible_value")).toEqual([expect.objectContaining({ before: 118, after: 118, needsReview: true })]);
  });

  const pressure = [["S.No", "BP"], ...["120/80", "130/84", "90/140", "110/70", "100/100", "140/90"].map((v, i) => [i + 1, v])];
  it("tells a diastolic above the systolic from an equal one", () => {
    const r = clean(pressure);
    expect(r.rule("diastolic_above_systolic")).toEqual([expect.objectContaining({ row: 4, before: 140, after: 140 })]);
    expect(r.rule("diastolic_equals_systolic")).toEqual([expect.objectContaining({ row: 6 })]);
  });

  it("never changes the value, and lists each one by its own row", () => {
    const r = clean(column("Age (yrs)", [...ages, ...ages, ...ages, ...Array.from({ length: 1 }, () => 570)]));
    expect(r.values("age_yrs").at(-1)).toBe(570);
    const stays = clean(column("Hospital stay (days)", [...ages, ...Array.from({ length: 15 }, () => -1.5)]));
    expect(stays.rule("impossible_value").every((c) => c.row !== null)).toBe(true);
    expect(stays.rule("impossible_value")).toHaveLength(15);
  });

  it("goes once it is corrected, left out or kept on purpose", () => {
    const sheet = column("Age (yrs)", [...ages, 570]);
    const [change] = clean(sheet).rule("impossible_value");
    const after = (correction: Parameters<typeof addCorrection>[1]) => clean(sheet, { overrides: addCorrection({}, correction) });
    const fixed = after({ type: "value", columnId: "age_yrs", row: 12, value: 57 });
    expect([fixed.rule("impossible_value"), fixed.values("age_yrs").at(-1)]).toEqual([[], 57]);
    const blank = after({ type: "value", columnId: "age_yrs", row: 12, value: null });
    expect([blank.rule("impossible_value"), blank.values("age_yrs").at(-1)]).toEqual([[], null]);
    const kept = after({ type: "undo", change: changeRef(change) });
    expect([kept.rule("impossible_value"), kept.values("age_yrs").at(-1)]).toEqual([[], 570]);
    // Another impossible value in the same cell is a new question.
    expect(after({ type: "value", columnId: "age_yrs", row: 12, value: 571 }).rule("impossible_value")).toHaveLength(1);
  });

  it("corrects one half of a pressure typed as 120/80", () => {
    const r = clean(pressure, { overrides: addCorrection({}, { type: "value", columnId: "bp_systolic", row: 4, value: 190 }) });
    expect(r.values("bp_systolic")[2]).toBe(190);
    expect(r.rule("diastolic_above_systolic")).toEqual([]);
    expect(r.rule("user_value")).toHaveLength(1);
  });
});
