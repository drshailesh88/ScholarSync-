import { describe, expect, it } from "vitest";
import { parseNumber, usesDecimalComma } from "../values";

describe("commas in numbers", () => {
  it.each([
    [["11,200", "8,400", "1,24,000"], false],
    [["1,24,000", "2,50,000"], false],
    [["11,200", "8,400"], false],
    [["1,234,567"], false],
    [["1,2", "3,45"], true],
    [["0,125", "0,250"], true],
    [["1,2 mg", "2,5 mg"], true],
  ] as [string[], boolean][])("%j", (cells, expected) => expect(usesDecimalComma(cells)).toBe(expected));

  it("reads Indian, western and European grouping", () => {
    expect(["1,890", "1,24,000", "1,234,567", "12,34,567.5"].map((s) => parseNumber(s)?.value)).toEqual([1890, 124000, 1234567, 1234567.5]);
    expect(parseNumber("1.234,5", true)?.value).toBe(1234.5);
    expect(parseNumber("12,3", true)?.value).toBe(12.3);
  });
});
