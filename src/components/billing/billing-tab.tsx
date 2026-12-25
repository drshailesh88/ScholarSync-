"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { GlassPanel } from "@/components/ui/glass-panel";
import { getBillingOverview } from "@/lib/actions/billing";
import {
  formatPrice,
  PAID_PERIOD_DAYS,
  PLAN_PRICES,
  PRODUCT_LABELS,
  type Offer,
  type Product,
} from "@/lib/billing/plans";
import { isV1SearchOnly } from "@/lib/config/v1-features";
import { cn } from "@/lib/utils";
import { useRazorpayCheckout, type CheckoutState } from "./use-razorpay-checkout";

type Overview = Awaited<ReturnType<typeof getBillingOverview>>;
type Purchase = Overview["purchases"][number];

/** Only what the app really gives paying users, in the modules that are switched on. */
const PLAN_BENEFITS = isV1SearchOnly()
  ? "Basic and Pro both add the full AI summary of search results."
  : "Basic and Pro both add plagiarism checks, citation checks and the full AI summary of search results.";

const formatDate = (date: Date) =>
  new Date(date).toLocaleDateString("en-IN", { year: "numeric", month: "short", day: "numeric" });

const purchaseColumns: DataTableColumn<Purchase>[] = [
  { key: "paidAt", label: "Date", render: (p) => (p.paidAt ? formatDate(p.paidAt) : "") },
  { key: "product", label: "Item", render: (p) => PRODUCT_LABELS[p.product] },
  { key: "amount", label: "Amount", render: (p) => formatPrice(p.amount) },
  { key: "status", label: "Status", render: (p) => (p.status === "refunded" ? "Refunded" : "Paid") },
];

/** What buying `product` does for someone on `plan`. */
function offerText(product: Product, plan: string): { button: string; note: string } {
  if (product === "thesis") {
    return { button: "Buy for one thesis", note: "A one-off purchase for one thesis. It does not change your plan." };
  }
  const label = PRODUCT_LABELS[product];
  if (product === plan) {
    return { button: `Add ${PAID_PERIOD_DAYS} days`, note: "Added to the end of your current plan." };
  }
  if (plan === "pro") return { button: `Buy ${label}`, note: "Starts when your Pro days run out." };
  if (plan === "basic") {
    return { button: `Upgrade to ${label}`, note: "Starts now. Your unused Basic days wait until Pro ends." };
  }
  return { button: `Buy ${label}`, note: "Starts as soon as you pay." };
}

function CheckoutMessage({
  state,
  onCheckAgain,
}: {
  state: CheckoutState;
  onCheckAgain: (state: CheckoutState & { step: "unconfirmed" }) => void;
}) {
  const [tone, text] = ((): [string, string] | [] => {
    switch (state.step) {
      case "open":
        return ["border-border text-ink-muted", "Finish the payment in the Razorpay window."];
      case "confirming":
        return ["border-border text-ink-muted", "Confirming your payment. Please keep this page open."];
      case "paid":
        return ["border-emerald-500/40 text-emerald-500", `Payment received. ${PRODUCT_LABELS[state.product]} is yours.`];
      case "cancelled":
        return ["border-border text-ink-muted", "Checkout closed before you paid. If you did pay, it will show here within a few minutes."];
      case "unconfirmed":
        return [
          "border-amber-500/40 text-amber-500",
          "Your payment is not confirmed yet. It will show here once Razorpay confirms it. Please do not pay again.",
        ];
      case "failed":
        return ["border-red-500/40 text-red-500", state.message];
      default:
        return [];
    }
  })();

  return (
    <div role="status" aria-live="polite">
      {text && (
        <div className={cn("flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm", tone)}>
          <span className="min-w-0 break-words">{text}</span>
          {state.step === "unconfirmed" && (
            <Button size="sm" variant="secondary" onClick={() => onCheckAgain(state)}>
              Check again
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function BillingTab({
  plan,
  planEndsAt,
  tokensLimit,
  customer,
  onPaid,
}: {
  plan: string;
  planEndsAt: Date | null;
  tokensLimit: number;
  customer: { name?: string; email?: string };
  onPaid: () => Promise<void>;
}) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const loadOverview = useCallback(
    () =>
      getBillingOverview()
        .then((next) => {
          setOverview(next);
          setLoadFailed(false);
        })
        .catch(() => setLoadFailed(true)),
    []
  );
  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const refresh = useCallback(() => {
    void onPaid();
    void loadOverview();
  }, [onPaid, loadOverview]);

  const { state, buy, confirm } = useRazorpayCheckout(customer, refresh);
  const busy = ["opening", "open", "confirming", "unconfirmed"].includes(state.step);

  const renderOffer = ({ product, price }: Offer) => {
    const { button, note } = offerText(product, plan);
    return (
      <div key={product} className="flex flex-col rounded-xl border border-border bg-surface-raised/50 p-4">
        <h4 className="text-sm font-semibold text-ink">{PRODUCT_LABELS[product]}</h4>
        <p className="mt-1 text-xl font-bold text-ink">
          {formatPrice(price)}
          <span className="text-sm font-normal text-ink-muted">
            {product === "thesis" ? " once" : ` for ${PAID_PERIOD_DAYS} days`}
          </span>
        </p>
        <p className="mb-4 mt-2 flex-1 text-xs text-ink-muted">{note}</p>
        <Button
          size="lg"
          disabled={busy}
          loading={(state.step === "opening" || state.step === "confirming") && state.product === product}
          onClick={() => void buy(product)}
        >
          {button}
        </Button>
      </div>
    );
  };

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-lg font-semibold text-ink">Plans & Billing</h1>

      <GlassPanel className="p-6">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="font-semibold text-ink">{plan.charAt(0).toUpperCase() + plan.slice(1)} Plan</h2>
            {plan === "free" && <p className="mt-1 text-2xl font-bold text-ink">Free</p>}
            {(plan === "basic" || plan === "pro") && (
              <p className="mt-1 text-2xl font-bold text-ink">
                {formatPrice(PLAN_PRICES[plan])}
                <span className="text-sm font-normal text-ink-muted"> for {PAID_PERIOD_DAYS} days</span>
              </p>
            )}
          </div>
          <span className="rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-500">
            ACTIVE
          </span>
        </div>
        {planEndsAt && (
          <p className="mb-1 text-sm text-ink-muted">
            Ends on {formatDate(planEndsAt)}. It does not renew by itself.
          </p>
        )}
        <p className="text-sm text-ink-muted">
          Token quota: {tokensLimit.toLocaleString("en-IN")} tokens/month
        </p>
      </GlassPanel>

      <GlassPanel className="space-y-4 p-6">
        <div>
          <h2 className="text-sm font-semibold text-ink">Buy</h2>
          <p className="mt-1 text-sm text-ink-muted">
            One payment through Razorpay. Nothing renews by itself. {PLAN_BENEFITS}
          </p>
        </div>
        {loadFailed ? (
          <div className="flex flex-wrap items-center gap-3 text-sm text-ink-muted">
            Billing details could not be loaded.
            <Button size="sm" variant="secondary" onClick={() => void loadOverview()}>
              Try again
            </Button>
          </div>
        ) : !overview ? (
          <p className="text-sm text-ink-muted">Loading prices...</p>
        ) : overview.offers.length === 0 ? (
          <p className="rounded-xl border border-border px-4 py-3 text-sm text-ink-muted">
            Payments are not set up on this site yet, so nothing can be bought here.
          </p>
        ) : (
          <>
            <CheckoutMessage state={state} onCheckAgain={(s) => void confirm(s.product, s.receipt)} />
            <div className="grid gap-3 sm:grid-cols-2">{overview.offers.map(renderOffer)}</div>
          </>
        )}
      </GlassPanel>

      <div>
        <h2 className="mb-3 text-sm font-semibold text-ink">Purchases</h2>
        {overview && overview.purchases.length > 0 && (
          <DataTable columns={purchaseColumns} data={overview.purchases} />
        )}
        {overview?.purchases.length === 0 && (
          <p className="rounded-xl border border-border px-4 py-6 text-center text-sm text-ink-muted">
            You have not bought anything yet.
          </p>
        )}
      </div>
    </div>
  );
}
