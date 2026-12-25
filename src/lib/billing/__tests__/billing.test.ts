import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

describe("billing/razorpay", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    process.env.RAZORPAY_KEY_ID = "rzp_key";
    process.env.RAZORPAY_KEY_SECRET = "rzp_secret";
    process.env.RAZORPAY_WEBHOOK_SECRET = "hook_secret";
  });

  it("creates an order with selected plan pricing", async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ id: "order_1" }) });
    const mod = await import("../razorpay");
    const userId = "user_" + "x".repeat(27); // the length of a real Clerk id
    const result = await mod.createRazorpayOrder("pro", 200000, userId);
    expect(result).toEqual({ id: "order_1" });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.razorpay.com/v1/orders",
      expect.objectContaining({ method: "POST" })
    );
    const call = fetchMock.mock.calls[0][1];
    expect(call.headers.Authorization).toContain("Basic ");
    const body = JSON.parse(call.body);
    expect(body).toMatchObject({ amount: 200000, currency: "INR" });
    expect(body.receipt.length).toBeLessThanOrEqual(40);
  });

  it("throws when order creation fails", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, text: async () => "bad request" });
    const mod = await import("../razorpay");
    await expect(mod.createRazorpayOrder("basic", 100000, "u")).rejects.toThrow("Razorpay order creation failed: bad request");
  });

  it("verifies valid and invalid payment signatures", async () => {
    const mod = await import("../razorpay");
    const crypto = await import("crypto");
    const valid = crypto.createHmac("sha256", "rzp_secret").update("order|pay").digest("hex");
    expect(mod.verifyPaymentSignature("order", "pay", valid)).toBe(true);
    expect(mod.verifyPaymentSignature("order", "pay", "abcd")).toBe(false);
    expect(mod.verifyPaymentSignature("order", "other", valid)).toBe(false);
  });

  it("accepts no signature when the secret is missing", async () => {
    const mod = await import("../razorpay");
    const crypto = await import("crypto");
    const forged = crypto.createHmac("sha256", "").update("text").digest("hex");
    expect(mod.isValidSignature("", "text", forged)).toBe(false);
    expect(mod.isValidSignature(undefined, "text", forged)).toBe(false);
  });

  it("returns null for non-ok payment fetch", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false });
    const mod = await import("../razorpay");
    await expect(mod.fetchPayment("pay_1")).resolves.toBeNull();
  });

  it("is configured only with all three keys", async () => {
    expect((await import("../razorpay")).isConfigured()).toBe(true);
    for (const name of ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"]) {
      vi.resetModules();
      vi.stubEnv(name, "");
      expect((await import("../razorpay")).isConfigured()).toBe(false);
      vi.unstubAllEnvs();
    }
  });
});
