import { NextRequest, NextResponse } from "next/server";
import { recordFailure, recordPayment, recordRefund } from "@/lib/billing/orders";
import { isValidSignature, type RazorpayPayment } from "@/lib/billing/razorpay";

/**
 * Razorpay tells us here what happened to a payment, even if the customer
 * closed the tab. Events may repeat or arrive out of order; the ledger copes.
 * A 500 makes Razorpay try again later.
 */
export async function POST(req: NextRequest) {
  try {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) {
      return NextResponse.json({ error: "Webhook not configured" }, { status: 503 });
    }

    const signature = req.headers.get("x-razorpay-signature");
    if (!signature) {
      return NextResponse.json({ error: "Missing signature" }, { status: 401 });
    }

    const body = await req.text();
    if (!isValidSignature(secret, body, signature)) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }

    const event = JSON.parse(body);
    const payment: RazorpayPayment | undefined = event.payload?.payment?.entity;

    // Payments made outside an order are not ours to handle.
    if (payment?.order_id) {
      switch (event.event) {
        case "payment.captured":
        case "order.paid":
          await recordPayment(payment);
          break;
        case "payment.failed":
          await recordFailure(payment);
          break;
        case "refund.processed":
          await recordRefund(payment);
          break;
      }
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("Webhook error:", error);
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
  }
}
