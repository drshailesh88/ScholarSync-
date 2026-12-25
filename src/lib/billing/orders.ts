/**
 * The payment ledger. Every order is stored when it is created; payments and
 * refunds are recorded against it by verify-payment and by the webhook, in any
 * order and any number of times. A user's plan always follows from the ledger.
 */
import { and, count, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { paymentOrders, subscriptions, users } from "@/lib/db/schema";
import { entitlementAt, type Entitlement } from "./entitlement";
import type { PaidPlan, Product } from "./plans";
import type { RazorpayPayment } from "./razorpay";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Order = typeof paymentOrders.$inferSelect;

export async function saveOrder(order: {
  razorpayOrderId: string;
  userId: string;
  product: Product;
  amount: number;
  currency: string;
}) {
  await db.insert(paymentOrders).values(order);
}

export async function findOrder(razorpayOrderId: string, userId: string): Promise<Order | null> {
  const [order] = await db
    .select()
    .from(paymentOrders)
    .where(and(eq(paymentOrders.razorpayOrderId, razorpayOrderId), eq(paymentOrders.userId, userId)));
  return order ?? null;
}

/**
 * Record a captured payment. True if this payment stands as the order's
 * payment, whether recorded now or earlier; false if it must not count.
 */
export async function recordPayment(payment: RazorpayPayment): Promise<boolean> {
  return db.transaction(async (tx) => {
    const order = await lockOrder(tx, payment);
    if (!order) return false;

    if (payment.amount !== order.amount || payment.currency !== order.currency) {
      console.error(`Billing: payment ${payment.id} does not match order ${order.razorpayOrderId}`);
      return false;
    }
    if (order.status === "paid") {
      const same = order.razorpayPaymentId === payment.id;
      if (!same) {
        console.error(`Billing: order ${order.razorpayOrderId} paid twice; refund ${payment.id}`);
      }
      return same;
    }
    // A refund is final for its payment, even when it is reported first.
    if (order.status === "refunded" && order.razorpayPaymentId === payment.id) return false;

    await tx
      .update(paymentOrders)
      .set({ status: "paid", razorpayPaymentId: payment.id, paidAt: new Date(), refundedAt: null })
      .where(eq(paymentOrders.id, order.id));
    await updateUserPlan(tx, order.userId);
    return true;
  });
}

/** Record a refund. Only a full refund takes the purchase away. */
export async function recordRefund(payment: RazorpayPayment): Promise<void> {
  await db.transaction(async (tx) => {
    const order = await lockOrder(tx, payment);
    if (!order || payment.amount_refunded < order.amount) return;
    if (order.status === "refunded") return;
    if (order.status === "paid" && order.razorpayPaymentId !== payment.id) return;

    await tx
      .update(paymentOrders)
      .set({ status: "refunded", razorpayPaymentId: payment.id, refundedAt: new Date() })
      .where(eq(paymentOrders.id, order.id));
    await updateUserPlan(tx, order.userId);
  });
}

/** Note a failed attempt. The customer may still pay the same order. */
export async function recordFailure(payment: RazorpayPayment): Promise<void> {
  await db
    .update(paymentOrders)
    .set({ status: "failed" })
    .where(
      and(eq(paymentOrders.razorpayOrderId, payment.order_id), eq(paymentOrders.status, "created"))
    );
}

/** The plan a user has right now. Read plans through this, not `users.plan`. */
export async function getEntitlement(
  userId: string,
  conn: typeof db | Tx = db
): Promise<Entitlement> {
  const now = new Date();
  const [user] = await conn.select({ plan: users.plan }).from(users).where(eq(users.id, userId));
  const plan = user?.plan ?? "free";
  // Institutional plans are not sold here, so no payment changes them.
  if (plan === "institutional") return { plan, startsAt: null, endsAt: null };

  const settled = await conn
    .select()
    .from(paymentOrders)
    .where(
      and(
        eq(paymentOrders.userId, userId),
        inArray(paymentOrders.product, ["basic", "pro"]),
        inArray(paymentOrders.status, ["paid", "refunded"])
      )
    );
  if (settled.length > 0) {
    const payments = settled.flatMap((o) =>
      o.status === "paid" && o.paidAt ? [{ plan: o.product as PaidPlan, paidAt: o.paidAt }] : []
    );
    return entitlementAt(payments, now);
  }

  // No payment in the ledger: a subscription from before it, or a plan set by hand.
  const [sub] = await conn
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId))
    .orderBy(desc(subscriptions.currentPeriodEnd))
    .limit(1);
  if (!sub?.currentPeriodEnd) return { plan, startsAt: null, endsAt: null };
  return sub.status === "active" && now < sub.currentPeriodEnd
    ? { plan, startsAt: sub.currentPeriodStart, endsAt: sub.currentPeriodEnd }
    : { plan: "free", startsAt: null, endsAt: null };
}

/** How many theses this user has bought and not had refunded. */
export async function countPaidTheses(userId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(paymentOrders)
    .where(
      and(
        eq(paymentOrders.userId, userId),
        eq(paymentOrders.product, "thesis"),
        eq(paymentOrders.status, "paid")
      )
    );
  return row.value;
}

/** What this user has paid for, newest first, including anything refunded. */
export async function listPurchases(userId: string) {
  return db
    .select({
      id: paymentOrders.razorpayPaymentId,
      product: paymentOrders.product,
      amount: paymentOrders.amount,
      status: paymentOrders.status,
      paidAt: paymentOrders.paidAt,
    })
    .from(paymentOrders)
    .where(and(eq(paymentOrders.userId, userId), isNotNull(paymentOrders.paidAt)))
    .orderBy(desc(paymentOrders.paidAt));
}

async function lockOrder(tx: Tx, payment: RazorpayPayment): Promise<Order | null> {
  const [order] = await tx
    .select()
    .from(paymentOrders)
    .where(eq(paymentOrders.razorpayOrderId, payment.order_id))
    .for("update");
  if (!order) console.error(`Billing: payment ${payment.id} is for an unknown order`);
  return order ?? null;
}

/** Bring `users.plan` in line with the ledger, one transaction at a time per user. */
async function updateUserPlan(tx: Tx, userId: string) {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
  const { plan } = await getEntitlement(userId, tx);
  await tx.update(users).set({ plan, updated_at: new Date() }).where(eq(users.id, userId));
}
