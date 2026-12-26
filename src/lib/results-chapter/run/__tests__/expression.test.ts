import { describe, expect, it } from "vitest";
import type { Column } from "../../types";
import { evaluate, expressionToR, parseExpression } from "../expression";

const col = (id: string, kind: Column["kind"], extra: Partial<Column> = {}): Column => ({
  id, label: id, kind, missing: 0, sourceIndex: 0, ...extra,
});
const columns = [
  col("age", "continuous"), col("weight", "continuous"), col("height", "continuous"),
  col("sex", "binary", { levels: [{ value: 1, label: "Female" }, { value: 2, label: "Male" }] }),
  col("stage", "ordinal", { levels: [{ value: "I", label: "I" }, { value: "II", label: "II" }] }),
  col("smoker", "binary", { levels: [{ value: 0, label: "No" }, { value: 1, label: "Yes" }] }),
  col("admitted", "date"), col("left", "date"),
];
const row = { age: 62, weight: 70, height: 175, sex: 2, stage: "II", smoker: null, admitted: "2024-01-30", left: "2024-03-01" };
const run = (s: string, r: Record<string, string | number | null> = row) => evaluate(parseExpression(s, columns), r);

describe("expression", () => {
  it.each([
    ["weight / (height / 100) ^ 2", 70 / 1.75 ** 2],
    ["-2 ^ 2", -4],
    ["2 ^ 3 ^ 2", 512],
    ["2 + 3 * 4 - 1", 13],
    ["if(age >= 60, 1, 0)", 1],
    ['if(age < 40, "<40", if(age < 60, "40-59", "60+"))', "60+"],
    ["age >= 60 and not (sex == \"Female\")", true],
    ['sex == "male"', true],
    ['stage != "II" || age > 60', true],
    ["left - admitted", 31],
    ['datediff(left, admitted, "weeks")', 31 / 7],
    ["days(admitted, left)", 31],
    ['admitted >= "2024-01-30"', true],
    ["min(age, weight, 3)", 3],
    ["max(age, weight)", 70],
    ["log(exp(1))", 1],
    ["ln(1) + log10(100) + log2(8) + sqrt(16)", 9],
    ["(age >= 60) + (weight >= 60) + (height > 200)", 2],
    ["isMissing(smoker)", true],
    ["coalesce(smoker, 9)", 9],
    ["smoker && age > 100", false],
    ["smoker || age > 50", true],
    ["round(2.345, 1)", 2.3],
  ])("%s", (source, want) => {
    const got = run(source);
    if (typeof want === "number") expect(got).toBeCloseTo(want, 10);
    else expect(got).toBe(want);
  });

  it("treats missing and impossible results as missing", () => {
    for (const s of ["age / 0", "log(0)", "sqrt(-1)", "smoker + 1", "smoker == 1", "if(smoker == 1, 1, 0)"]) expect(run(s)).toBeNull();
    expect(run("sum(smoker, 2)")).toBe(2);
    expect(run("days(admitted, left)", { ...row, left: null })).toBeNull();
  });

  it.each([
    ["age +", /too early/],
    ["agee > 3", /no column called "agee"/],
    ['sex == "Man"', /not a category/],
    ["process.exit()", /not allowed/],
    ["constructor(1)", /not a function/],
    ["toString", /no column/],
    ["__proto__", /no column/],
    ["40 < age < 60", /Join two comparisons/],
    ["stage + 1", /is text/],
    ['age > "old"', /cannot be compared|not a/],
    ["(".repeat(200) + "1" + ")".repeat(200), /nested/],
    ['admitted > "yesterday"', /not a date/],
  ])("rejects %s", (source, message) => {
    expect(() => parseExpression(source, columns)).toThrow(message);
  });

  it("writes the same rule in R", () => {
    expect(expressionToR(parseExpression("weight / (height / 100) ^ 2", columns)))
      .toBe("safe_divide(weight, finite_only((safe_divide(height, 100))^(2)))");
    expect(expressionToR(parseExpression('if(sex == "Male" and age >= 60, 1, 0)', columns)))
      .toBe("ifelse(((sex == 2) & (age >= 60)), 1, 0)");
  });
});
