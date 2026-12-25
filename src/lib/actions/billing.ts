"use server";

import { getCurrentUserId } from "@/lib/auth";
import { getEntitlement, listPurchases } from "@/lib/billing/orders";
import { currentOffers } from "@/lib/billing/plans";
import { isConfigured } from "@/lib/billing/razorpay";

/** The current user's paid plan, or null if they have none. */
export async function getSubscription() {
  const { plan, startsAt, endsAt } = await getEntitlement(await getCurrentUserId());
  if (plan === "free") return null;
  return { plan, status: "active" as const, currentPeriodStart: startsAt, currentPeriodEnd: endsAt };
}

/** What the billing tab shows. No offers means payments are not set up. */
export async function getBillingOverview() {
  const purchases = await listPurchases(await getCurrentUserId());
  return { offers: isConfigured() ? currentOffers() : [], purchases };
}
