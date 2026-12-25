import { describe, expect, it } from "vitest";
import { entitlementAt } from "../entitlement";

const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date("2026-01-01T00:00:00.000Z");
const day = (n: number) => new Date(T0.getTime() + n * DAY);

describe("entitlementAt", () => {
  it("is free with no payments", () => {
    expect(entitlementAt([], T0)).toEqual({ plan: "free", startsAt: null, endsAt: null });
  });

  it.each(["basic", "pro"] as const)("gives 30 days of %s for one payment", (plan) => {
    const paid = [{ plan, paidAt: T0 }];
    expect(entitlementAt(paid, day(5))).toEqual({ plan, startsAt: T0, endsAt: day(30) });
  });

  it("ends exactly at the end date", () => {
    const paid = [{ plan: "pro" as const, paidAt: T0 }];
    expect(entitlementAt(paid, new Date(day(30).getTime() - 1)).plan).toBe("pro");
    expect(entitlementAt(paid, day(30)).plan).toBe("free");
  });

  it("adds a renewal to the time left", () => {
    const paid = [
      { plan: "basic" as const, paidAt: T0 },
      { plan: "basic" as const, paidAt: day(10) },
    ];
    expect(entitlementAt(paid, day(11)).endsAt).toEqual(day(60));
  });

  it("starts afresh after a gap", () => {
    const paid = [
      { plan: "basic" as const, paidAt: T0 },
      { plan: "basic" as const, paidAt: day(40) },
    ];
    expect(entitlementAt(paid, day(41))).toEqual({
      plan: "basic",
      startsAt: day(40),
      endsAt: day(70),
    });
  });

  it("upgrades at once and keeps the unused basic days for afterwards", () => {
    const paid = [
      { plan: "basic" as const, paidAt: T0 },
      { plan: "pro" as const, paidAt: day(10) },
    ];
    expect(entitlementAt(paid, day(10))).toMatchObject({ plan: "pro", endsAt: day(40) });
    expect(entitlementAt(paid, day(40))).toMatchObject({ plan: "basic", endsAt: day(60) });
    expect(entitlementAt(paid, day(60)).plan).toBe("free");
  });

  it("does not cut pro short when basic is bought meanwhile", () => {
    const paid = [
      { plan: "pro" as const, paidAt: T0 },
      { plan: "basic" as const, paidAt: day(10) },
    ];
    expect(entitlementAt(paid, day(11))).toMatchObject({ plan: "pro", endsAt: day(30) });
    expect(entitlementAt(paid, day(31))).toMatchObject({ plan: "basic", endsAt: day(60) });
  });

  it("does not depend on the order payments are listed in", () => {
    const paid = [
      { plan: "pro" as const, paidAt: day(10) },
      { plan: "basic" as const, paidAt: T0 },
    ];
    expect(entitlementAt(paid, day(45))).toEqual(entitlementAt([...paid].reverse(), day(45)));
  });
});
