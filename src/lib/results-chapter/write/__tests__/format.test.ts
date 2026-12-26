import { describe, expect, it } from "vitest";
import { ciText, effectDigits, formatNumber, inSentence, limitsText, listText, pText } from "../format";

describe("formatNumber", () => {
  it.each([[0.0341, "0.034"], [0.0004, "<0.001"], [0, "<0.001"], [0.9999, ">0.999"], [0.0496, "0.0496"], [0.049999, "<0.05"], [0.05, "0.050"], [1, ">0.999"]])("prints P %s as %s", (p, text) => {
    expect(formatNumber(p, "p")).toBe(text);
  });
  it("never prints a P value of zero", () => {
    for (let e = 1; e < 300; e += 7) expect(pText(10 ** -e)).not.toMatch(/0\.0+$/);
  });
  it("uses a real minus sign and no negative zero", () => {
    expect(formatNumber(-1.234, "decimal")).toBe("−1.23");
    expect(formatNumber(-1e-12, "decimal")).toBe("0.00");
  });
  it("keeps a small value visible", () => {
    expect(formatNumber(0.0012, "decimal")).toBe("0.0012");
  });
  it("prints missing values as a dash and endless limits as ∞", () => {
    expect(formatNumber(null, "decimal")).toBe("–");
    expect(formatNumber(NaN, "p")).toBe("–");
    expect(ciText({ low: 1.2, high: Infinity, level: 0.95 }, 2)).toBe("1.20 to ∞");
  });
  it("still prints ∞ after JSON has turned the limit into null", () => {
    const ci = JSON.parse(JSON.stringify({ low: -Infinity, high: Infinity })) as { low: null; high: null };
    expect(limitsText(ci, "decimal", 2)).toBe("−∞ to ∞");
  });
});

describe("effectDigits", () => {
  it("shows that a limit is not 1", () => {
    const ci = { low: 1.0003, high: 1.04, level: 0.95 };
    const d = effectDigits(1.02, ci);
    expect(Number(ci.low.toFixed(d))).toBeGreaterThan(1);
  });
  it("is two decimals for ordinary ratios and copes with endless limits", () => {
    expect(effectDigits(2.9, { low: 1.34, high: 6.29, level: 0.95 })).toBe(2);
    expect(effectDigits(4, { low: 1.5, high: Infinity, level: 0.95 })).toBe(2);
  });
});

it("writes lists and labels as English", () => {
  expect(listText(["a", "b", "c"])).toBe("a, b and c");
  expect(inSentence("Birth weight")).toBe("birth weight");
  expect(inSentence("Apgar score")).toBe("Apgar score");
  expect(inSentence("BMI")).toBe("BMI");
  expect(inSentence("Hb (g/dL)")).toBe("Hb (g/dL)");
  expect(inSentence("Arm circumference")).toBe("arm circumference");
});
