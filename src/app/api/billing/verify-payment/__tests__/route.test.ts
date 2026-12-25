// Checks on the request itself. What a payment grants is covered against a real
// database in src/lib/billing/__tests__/checkout.db.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  getCurrentUserId: vi.fn(),
  isConfigured: vi.fn(),
  verifyPaymentSignature: vi.fn(),
  fetchPayment: vi.fn(),
  findOrder: vi.fn(),
  recordPayment: vi.fn(),
  getEntitlement: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentUserId: mocks.getCurrentUserId }));
vi.mock("@/lib/billing/razorpay", () => ({
  isConfigured: mocks.isConfigured,
  verifyPaymentSignature: mocks.verifyPaymentSignature,
  fetchPayment: mocks.fetchPayment,
}));
vi.mock("@/lib/billing/orders", () => ({
  findOrder: mocks.findOrder,
  recordPayment: mocks.recordPayment,
  getEntitlement: mocks.getEntitlement,
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => null, RATE_LIMITS: {} }));

import { POST } from "../route";

const claim = { orderId: "order_1", paymentId: "pay_1", signature: "sig_1" };
const payment = { id: "pay_1", order_id: "order_1", amount: 200000, currency: "INR", status: "captured" };

function makeRequest(body: unknown): NextRequest {
  return new Request("http://localhost/api/billing/verify-payment", {
    method: "POST",
    body: JSON.stringify(body),
  }) as NextRequest;
}

describe("POST /api/billing/verify-payment", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.getCurrentUserId.mockResolvedValue("user_123");
    mocks.isConfigured.mockReturnValue(true);
    mocks.verifyPaymentSignature.mockReturnValue(true);
    mocks.findOrder.mockResolvedValue({ product: "pro" });
    mocks.fetchPayment.mockResolvedValue(payment);
    mocks.recordPayment.mockResolvedValue(true);
    mocks.getEntitlement.mockResolvedValue({
      plan: "pro",
      endsAt: new Date("2026-01-01T00:00:00.000Z"),
    });
  });

  it("records the payment and returns the plan", async () => {
    const res = await POST(makeRequest(claim));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      success: true,
      product: "pro",
      subscription: { plan: "pro", status: "active", currentPeriodEnd: "2026-01-01T00:00:00.000Z" },
    });
    expect(mocks.findOrder).toHaveBeenCalledWith("order_1", "user_123");
    expect(mocks.recordPayment).toHaveBeenCalledWith(payment);
  });

  it("fails when unauthenticated", async () => {
    mocks.getCurrentUserId.mockRejectedValue(new Error("Not authenticated"));
    const res = await POST(makeRequest(claim));
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: "Payment verification failed" });
  });

  it("returns 400 for missing required fields", async () => {
    const res = await POST(makeRequest({ ...claim, signature: undefined }));
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: "Missing required fields: orderId, paymentId, signature",
    });
  });

  it("refuses to run without payment keys", async () => {
    mocks.isConfigured.mockReturnValue(false);
    expect((await POST(makeRequest(claim))).status).toBe(503);
  });

  it.each([
    ["a bad signature", () => mocks.verifyPaymentSignature.mockReturnValue(false), 400],
    ["an order that is not this user's", () => mocks.findOrder.mockResolvedValue(null), 404],
    ["a payment Razorpay cannot confirm", () => mocks.fetchPayment.mockResolvedValue(null), 502],
    [
      "a payment not yet captured",
      () => mocks.fetchPayment.mockResolvedValue({ ...payment, status: "authorized" }),
      202,
    ],
    [
      "a payment for another order",
      () => mocks.fetchPayment.mockResolvedValue({ ...payment, order_id: "order_2" }),
      400,
    ],
  ])("records nothing for %s", async (_what, arrange, status) => {
    arrange();
    expect((await POST(makeRequest(claim))).status).toBe(status);
    expect(mocks.recordPayment).not.toHaveBeenCalled();
  });

  it("returns 500 when recording throws", async () => {
    mocks.recordPayment.mockRejectedValue(new Error("db failed"));
    const res = await POST(makeRequest(claim));
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: "Payment verification failed" });
  });
});
