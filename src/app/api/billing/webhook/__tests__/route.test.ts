// Signature and routing of events. What each event does to a plan is covered
// against a real database in src/lib/billing/__tests__/checkout.db.test.ts.
import crypto from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const ledger = vi.hoisted(() => ({
  recordPayment: vi.fn(),
  recordFailure: vi.fn(),
  recordRefund: vi.fn(),
}));
vi.mock("@/lib/billing/orders", () => ledger);

import { POST } from "../route";

const SECRET = "test_webhook_secret";
const payment = { id: "pay_1", order_id: "order_1" };
const payload = { payment: { entity: payment } };

function makeRequest(event: unknown, signature?: string | null): NextRequest {
  const body = JSON.stringify(event);
  const signed = crypto.createHmac("sha256", SECRET).update(body).digest("hex");
  const headers = new Headers();
  if (signature !== null) headers.set("x-razorpay-signature", signature ?? signed);
  return new Request("http://localhost/api/billing/webhook", {
    method: "POST",
    headers,
    body,
  }) as NextRequest;
}

const called = () => Object.values(ledger).flatMap((fn) => fn.mock.calls);

describe("POST /api/billing/webhook", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    process.env.RAZORPAY_WEBHOOK_SECRET = SECRET;
  });

  it.each([
    ["payment.captured", ledger.recordPayment],
    ["order.paid", ledger.recordPayment],
    ["payment.failed", ledger.recordFailure],
    ["refund.processed", ledger.recordRefund],
  ])("passes %s to the ledger", async (event, handler) => {
    const res = await POST(makeRequest({ event, payload }));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ received: true });
    expect(handler).toHaveBeenCalledExactlyOnceWith(payment);
    expect(called()).toHaveLength(1);
  });

  it("acknowledges other events and payments without an order", async () => {
    expect((await POST(makeRequest({ event: "refund.created", payload }))).status).toBe(200);
    expect((await POST(makeRequest({ event: "payment.captured", payload: {} }))).status).toBe(200);
    expect(called()).toEqual([]);
  });

  it("returns 401 when the signature is missing", async () => {
    const res = await POST(makeRequest({ event: "payment.captured", payload }, null));
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ error: "Missing signature" });
  });

  it.each(["bad-signature", "00".repeat(32)])("returns 401 for signature %s", async (signature) => {
    const res = await POST(makeRequest({ event: "payment.captured", payload }, signature));
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ error: "Invalid signature" });
    expect(called()).toEqual([]);
  });

  it("returns 503 without a webhook secret", async () => {
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
    expect((await POST(makeRequest({ event: "payment.captured", payload }))).status).toBe(503);
  });

  it("returns 500 so Razorpay retries when the ledger fails", async () => {
    ledger.recordPayment.mockRejectedValue(new Error("db down"));
    const res = await POST(makeRequest({ event: "payment.captured", payload }));
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: "Webhook processing failed" });
  });
});
