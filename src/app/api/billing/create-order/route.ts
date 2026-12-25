import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserId } from "@/lib/auth";
import { ensureUser } from "@/lib/actions/user";
import { saveOrder } from "@/lib/billing/orders";
import { CURRENCY, priceOf, type Product } from "@/lib/billing/plans";
import { createRazorpayOrder, isConfigured } from "@/lib/billing/razorpay";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  try {
    if (!isConfigured()) {
      return NextResponse.json(
        { error: "Payment gateway not configured" },
        { status: 503 }
      );
    }

    const userId = await getCurrentUserId();

    const rateLimitResponse = await checkRateLimit(userId, "billing", RATE_LIMITS.analysis);
    if (rateLimitResponse) return rateLimitResponse;

    const { plan } = await req.json(); // validate request payload

    // The price is ours; only the choice of product comes from the browser.
    const amount = priceOf(plan);
    if (amount === null) {
      return NextResponse.json(
        { error: "Invalid plan. Must be 'basic' or 'pro'" },
        { status: 400 }
      );
    }
    const product = plan as Product;

    await ensureUser();
    const { id } = await createRazorpayOrder(product, amount, userId);
    await saveOrder({ razorpayOrderId: id, userId, product, amount, currency: CURRENCY });

    return NextResponse.json({
      orderId: id,
      amount,
      currency: CURRENCY,
      keyId: process.env.RAZORPAY_KEY_ID,
    });
  } catch (error) {
    console.error("Create order error:", error);
    return NextResponse.json(
      { error: "Failed to create payment order" },
      { status: 500 }
    );
  }
}
