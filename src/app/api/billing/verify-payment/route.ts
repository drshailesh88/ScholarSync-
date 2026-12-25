import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserId } from "@/lib/auth";
import { findOrder, getEntitlement, recordPayment } from "@/lib/billing/orders";
import { fetchPayment, isConfigured, verifyPaymentSignature } from "@/lib/billing/razorpay";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limit";

const refuse = (error: string, status = 400) => NextResponse.json({ error }, { status });

/**
 * Called by the browser after checkout. It only says which payment to look at:
 * the plan and price come from our stored order, the outcome from Razorpay.
 */
export async function POST(req: NextRequest) {
  try {
    if (!isConfigured()) return refuse("Payment gateway not configured", 503);

    const userId = await getCurrentUserId();

    const rateLimitResponse = await checkRateLimit(userId, "billing", RATE_LIMITS.analysis);
    if (rateLimitResponse) return rateLimitResponse;

    const { orderId, paymentId, signature } = await req.json();

    if (!orderId || !paymentId || !signature) {
      return refuse("Missing required fields: orderId, paymentId, signature");
    }
    if (!verifyPaymentSignature(orderId, paymentId, signature)) {
      return refuse("Invalid payment signature");
    }

    const order = await findOrder(orderId, userId);
    if (!order) return refuse("Order not found", 404);

    const payment = await fetchPayment(paymentId);
    if (!payment) {
      // The webhook will still grant the plan.
      return refuse("Could not confirm the payment yet. Your plan will update shortly.", 502);
    }
    if (payment.order_id === orderId && payment.status === "authorized") {
      return NextResponse.json({ success: false, pending: true }, { status: 202 });
    }
    if (
      payment.order_id !== orderId ||
      payment.status !== "captured" ||
      !(await recordPayment(payment))
    ) {
      return refuse("Payment does not match the order");
    }

    const { plan, endsAt } = await getEntitlement(userId);
    return NextResponse.json({
      success: true,
      product: order.product,
      subscription: {
        plan,
        status: plan === "free" ? "expired" : "active",
        currentPeriodEnd: endsAt,
      },
    });
  } catch (error) {
    console.error("Verify payment error:", error);
    return refuse("Payment verification failed", 500);
  }
}
