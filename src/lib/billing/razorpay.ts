/**
 * Razorpay client setup and utilities for ScholarSync billing.
 *
 * Environment variables required:
 *   RAZORPAY_KEY_ID
 *   RAZORPAY_KEY_SECRET
 *   RAZORPAY_WEBHOOK_SECRET
 */

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { CURRENCY, type Product } from "./plans";

const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || "";
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || "";
const RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || "";

/** The parts of a Razorpay payment we rely on. Amounts are in paise. */
export interface RazorpayPayment {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
  amount_refunded: number;
}

function authHeader(): string {
  return "Basic " + Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString("base64");
}

export async function createRazorpayOrder(
  product: Product,
  amount: number,
  userId: string
): Promise<{ id: string }> {
  const res = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      Authorization: authHeader(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount,
      currency: CURRENCY,
      receipt: randomUUID(), // Razorpay rejects receipts over 40 characters
      notes: { userId, product },
    }),
  });

  if (!res.ok) {
    const error = await res.text();
    throw new Error(`Razorpay order creation failed: ${error}`);
  }

  return res.json();
}

/** Constant-time check of a hex HMAC-SHA256. Never passes without a secret. */
export function isValidSignature(secret: string | undefined, text: string, signature: unknown) {
  if (!secret || typeof signature !== "string" || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(text).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

/** Did Razorpay sign this payment as belonging to this order? */
export function verifyPaymentSignature(orderId: string, paymentId: string, signature: unknown) {
  return isValidSignature(RAZORPAY_KEY_SECRET, `${orderId}|${paymentId}`, signature);
}

export async function fetchPayment(paymentId: string): Promise<RazorpayPayment | null> {
  const res = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: authHeader() },
  });

  if (!res.ok) return null;
  return res.json();
}

/** Without the webhook, someone who closes the tab would pay for nothing. */
export function isConfigured(): boolean {
  return !!(RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET && RAZORPAY_WEBHOOK_SECRET);
}
