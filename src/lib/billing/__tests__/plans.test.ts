import { afterEach, describe, expect, it, vi } from "vitest";
import { currentOffers, formatPrice, PLAN_PRICES, priceOf } from "../plans";

describe("prices", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("charges what the settings page shows", () => {
    expect(priceOf("basic")).toBe(PLAN_PRICES.basic);
    expect(priceOf("pro")).toBe(PLAN_PRICES.pro);
    expect(formatPrice(PLAN_PRICES.basic)).toBe("₹1,000");
    expect(formatPrice(PLAN_PRICES.pro)).toBe("₹2,000");
  });

  it.each(["free", "institutional", "toString", "", null, undefined, 1])("does not sell %s", (p) => {
    expect(priceOf(p)).toBeNull();
  });

  it.each(["", "0", "-5", "49.5", "abc"])("keeps the thesis off sale when its price is '%s'", (v) => {
    vi.stubEnv("THESIS_PRICE_INR", v);
    expect(priceOf("thesis")).toBeNull();
    expect(currentOffers().map((o) => o.product)).toEqual(["basic", "pro"]);
  });

  it("sells the thesis at the configured price in paise", () => {
    vi.stubEnv("THESIS_PRICE_INR", "4999");
    expect(priceOf("thesis")).toBe(499900);
    expect(currentOffers().map((o) => o.product)).toEqual(["basic", "pro", "thesis"]);
  });
});
