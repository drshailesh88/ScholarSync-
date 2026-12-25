"use client";

import { useCallback, useState } from "react";
import { BRAND } from "@/lib/config/branding";
import { PRODUCT_LABELS, type Product } from "@/lib/billing/plans";

const SCRIPT_URL = "https://checkout.razorpay.com/v1/checkout.js";

/** What Razorpay hands the browser after a payment, for our server to check. */
interface Receipt {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayCheckout {
  open(): void;
  on(event: "payment.failed", listener: (e: { error?: { description?: string } }) => void): void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayCheckout;
  }
}

export type CheckoutState =
  | { step: "idle" }
  | { step: "opening" | "open" | "confirming" | "cancelled" | "paid"; product: Product }
  | { step: "unconfirmed"; product: Product; receipt: Receipt }
  | { step: "failed"; message: string };

function loadScript(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove(); // so that trying again loads it afresh
      reject(new Error("Razorpay did not load"));
    };
    document.head.appendChild(script);
  });
}

function postJson(url: string, body: unknown) {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function useRazorpayCheckout(
  customer: { name?: string; email?: string },
  onPaid: () => void
) {
  const [state, setState] = useState<CheckoutState>({ step: "idle" });
  const { name, email } = customer;

  /** Ask our server whether the payment counts. Safe to repeat. */
  const confirm = useCallback(
    async (product: Product, receipt: Receipt) => {
      setState({ step: "confirming", product });
      const res = await postJson("/api/billing/verify-payment", {
        orderId: receipt.razorpay_order_id,
        paymentId: receipt.razorpay_payment_id,
        signature: receipt.razorpay_signature,
      }).catch(() => null);

      if (res?.status === 200) {
        setState({ step: "paid", product });
        onPaid();
      } else if (res?.status === 400 || res?.status === 404) {
        setState({
          step: "failed",
          message: `We could not match this payment to your order. Please contact support and quote ${receipt.razorpay_payment_id}.`,
        });
      } else {
        // Razorpay has the money but we could not confirm it. The webhook will.
        setState({ step: "unconfirmed", product, receipt });
      }
    },
    [onPaid]
  );

  const buy = useCallback(
    async (product: Product) => {
      setState({ step: "opening", product });
      try {
        const [res] = await Promise.all([
          postJson("/api/billing/create-order", { plan: product }),
          loadScript(),
        ]);
        if (!res.ok) throw new Error(`create-order answered ${res.status}`);
        const order = await res.json();

        let handedOver = false;
        let lastError: string | undefined;
        const checkout = new window.Razorpay!({
          key: order.keyId,
          order_id: order.orderId,
          amount: order.amount,
          currency: order.currency,
          name: BRAND.name,
          description: PRODUCT_LABELS[product],
          prefill: { name, email },
          handler: (receipt: Receipt) => {
            handedOver = true;
            void confirm(product, receipt);
          },
          modal: {
            ondismiss: () => {
              if (handedOver) return;
              setState(
                lastError
                  ? { step: "failed", message: `The payment did not go through: ${lastError}` }
                  : { step: "cancelled", product }
              );
            },
          },
        });
        // Razorpay lets the customer try again in its own window, so only note it.
        checkout.on("payment.failed", (e) => {
          lastError = e.error?.description || "the bank declined it.";
        });
        checkout.open();
        setState({ step: "open", product });
      } catch (error) {
        console.error("Checkout did not open:", error);
        setState({
          step: "failed",
          message: "Checkout could not be opened, so nothing was charged. Please try again.",
        });
      }
    },
    [confirm, name, email]
  );

  return { state, buy, confirm };
}
