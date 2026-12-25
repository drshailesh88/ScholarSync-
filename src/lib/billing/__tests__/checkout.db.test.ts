/**
 * Checkout end to end: the real routes against a real Postgres, with Razorpay
 * faked at the network edge. Row locks and races cannot be proved on a mock.
 *
 * Needs TEST_DATABASE_URL (any Postgres login that may create databases).
 */
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import type { NextRequest } from "next/server";
import postgres from "postgres";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { subscriptions, users, planEnum, degreeLevelEnum, subscriptionStatusEnum } from "@/lib/db/schema";

const session = vi.hoisted(() => ({ userId: "alice" }));
vi.mock("@/lib/auth", () => ({
  DEV_USER_ID: "dev_user_001",
  getCurrentUserId: async () => session.userId,
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => null, RATE_LIMITS: {} }));

const ADMIN_URL = process.env.TEST_DATABASE_URL;
const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date("2026-01-01T00:00:00.000Z");
const day = (n: number) => new Date(T0.getTime() + n * DAY);

type Payment = {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
  amount_refunded: number;
};

describe.skipIf(!ADMIN_URL)("checkout", () => {
  const dbName = `billing_test_${process.pid}`;
  const razorpay = { payments: new Map<string, Payment>(), down: false, orders: 0 };
  let admin: postgres.Sql;
  let sql: postgres.Sql;
  let createOrder: (req: NextRequest) => Promise<Response>;
  let verifyPayment: (req: NextRequest) => Promise<Response>;
  let webhook: (req: NextRequest) => Promise<Response>;
  let subscriptionRoute: (req: Request) => Promise<Response>;
  let countPaidTheses: (userId: string) => Promise<number>;

  beforeAll(async () => {
    process.env.RAZORPAY_KEY_ID = "rzp_test";
    process.env.RAZORPAY_KEY_SECRET = "key_secret";
    process.env.RAZORPAY_WEBHOOK_SECRET = "hook_secret";

    admin = postgres(ADMIN_URL!, { max: 1 });
    await admin.unsafe(`CREATE DATABASE ${dbName}`);
    const url = new URL(ADMIN_URL!);
    url.pathname = `/${dbName}`;
    process.env.DATABASE_URL = url.toString();
    sql = postgres(url.toString(), { max: 1, onnotice: () => {} });

    // The tables that were there before, then the migration under test.
    const before = { users, subscriptions, planEnum, degreeLevelEnum, subscriptionStatusEnum };
    for (const s of await generateMigration(generateDrizzleJson({}), generateDrizzleJson(before))) {
      await sql.unsafe(s);
    }
    await sql.unsafe(readFileSync("drizzle/0021_add_payment_orders.sql", "utf8"));

    ({ POST: createOrder } = await import("@/app/api/billing/create-order/route"));
    ({ POST: verifyPayment } = await import("@/app/api/billing/verify-payment/route"));
    ({ POST: webhook } = await import("@/app/api/billing/webhook/route"));
    ({ GET: subscriptionRoute } = await import("@/app/api/billing/subscription/route"));
    ({ countPaidTheses } = await import("@/lib/billing/orders"));
  }, 60_000);

  afterAll(async () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    await sql?.end();
    await admin?.unsafe(`DROP DATABASE ${dbName} WITH (FORCE)`);
    await admin?.end();
  });

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: T0 });
    vi.spyOn(console, "error").mockImplementation(() => {});
    delete process.env.THESIS_PRICE_INR;
    session.userId = "alice";
    razorpay.payments.clear();
    razorpay.down = false;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url.endsWith("/v1/orders")) {
        const body = JSON.parse(String(init?.body));
        expect(body.receipt.length).toBeLessThanOrEqual(40); // Razorpay's limit
        return Response.json({ ...body, id: `order_${++razorpay.orders}` });
      }
      const payment = razorpay.payments.get(url.split("/").pop()!);
      return razorpay.down || !payment
        ? new Response("no", { status: 500 })
        : Response.json(payment);
    });
    await sql`TRUNCATE users CASCADE`;
    await sql`INSERT INTO users (id, email) VALUES ('alice', 'a@x.in'), ('mallory', 'm@x.in')`;
  });

  // ---- helpers -------------------------------------------------------------
  const post = (body: unknown, headers = {}) =>
    new Request("http://localhost/x", {
      method: "POST",
      headers,
      body: typeof body === "string" ? body : JSON.stringify(body),
    }) as NextRequest;
  const hmac = (secret: string, text: string) =>
    crypto.createHmac("sha256", secret).update(text).digest("hex");

  async function order(plan: string) {
    const res = await createOrder(post({ plan }));
    expect(res.status).toBe(200);
    return (await res.json()) as { orderId: string; amount: number; currency: string };
  }
  /** The customer pays on Razorpay's side; our server has not heard yet. */
  function pay(o: { orderId: string; amount: number; currency: string }, over: Partial<Payment> = {}) {
    const payment: Payment = {
      id: `pay_${o.orderId}`,
      order_id: o.orderId,
      amount: o.amount,
      currency: o.currency,
      status: "captured",
      amount_refunded: 0,
      ...over,
    };
    razorpay.payments.set(payment.id, payment);
    return payment;
  }
  const verify = (p: Payment, over: Record<string, unknown> = {}) =>
    verifyPayment(
      post({
        orderId: p.order_id,
        paymentId: p.id,
        signature: hmac("key_secret", `${p.order_id}|${p.id}`),
        ...over,
      })
    );
  function hook(event: string, payment: Payment) {
    const body = JSON.stringify({ event, payload: { payment: { entity: payment } } });
    return webhook(post(body, { "x-razorpay-signature": hmac("hook_secret", body) }));
  }
  const refunded = (p: Payment, amount = p.amount): Payment => ({ ...p, amount_refunded: amount });
  async function plan() {
    const res = await subscriptionRoute(new Request("http://localhost/x"));
    const { subscription, usage } = await res.json();
    expect(subscription?.plan ?? "free").toBe(usage.plan);
    return usage.plan as string;
  }
  async function endsAt() {
    const res = await subscriptionRoute(new Request("http://localhost/x"));
    return new Date((await res.json()).subscription.currentPeriodEnd);
  }
  const storedPlan = async () => (await sql`SELECT plan FROM users WHERE id = 'alice'`)[0].plan;
  const at = (d: Date) => vi.setSystemTime(d);

  // ---- every plan ----------------------------------------------------------
  it.each([
    ["basic", 100000],
    ["pro", 200000],
  ])("sells %s for %i paise and ends it after 30 days", async (name, amount) => {
    const o = await order(name);
    expect(o).toMatchObject({ amount, currency: "INR" });
    const res = await verify(pay(o));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, subscription: { plan: name } });
    expect(await storedPlan()).toBe(name);

    at(new Date(day(30).getTime() - 1));
    expect(await plan()).toBe(name);
    at(day(30));
    expect(await plan()).toBe("free");
  });

  // ---- tampering -----------------------------------------------------------
  it("ignores the plan the browser claims", async () => {
    const res = await verify(pay(await order("basic")), { plan: "pro" });
    expect((await res.json()).subscription.plan).toBe("basic");
    expect(await plan()).toBe("basic");
  });

  it.each([
    ["amount", { amount: 100 }],
    ["currency", { currency: "USD" }],
    ["order", { order_id: "order_other" }],
    ["status", { status: "failed" }],
  ])("refuses when Razorpay reports a different %s", async (_what, over) => {
    const o = await order("pro");
    const p = pay(o, over);
    const res = await verify(
      { ...p, order_id: o.orderId },
    );
    expect(res.status).toBe(400);
    expect(await plan()).toBe("free");
  });

  it("refuses a bad signature", async () => {
    const p = pay(await order("pro"));
    expect((await verify(p, { signature: "00".repeat(32) })).status).toBe(400);
    expect((await verify(p, { signature: ["x"] })).status).toBe(400);
    expect(await plan()).toBe("free");
  });

  it("refuses another user's order", async () => {
    const p = pay(await order("pro"));
    session.userId = "mallory";
    expect((await verify(p)).status).toBe(404);
    expect(await plan()).toBe("free");
  });

  it("refuses an order this server never created", async () => {
    const p = pay({ orderId: "order_forged", amount: 200000, currency: "INR" });
    expect((await verify(p)).status).toBe(404);
    expect((await hook("payment.captured", p)).status).toBe(200);
    expect(await plan()).toBe("free");
  });

  it("does not grant from a webhook with the wrong amount", async () => {
    const p = pay(await order("pro"), { amount: 100 });
    await hook("payment.captured", p);
    expect(await plan()).toBe("free");
  });

  // ---- cancelled, failed, slow ----------------------------------------------
  it("gives nothing for a cancelled checkout", async () => {
    await order("pro");
    expect(await plan()).toBe("free");
  });

  it("recovers when a failed attempt is followed by a good one", async () => {
    const o = await order("basic");
    await hook("payment.failed", pay(o, { id: "pay_bad", status: "failed" }));
    expect(await plan()).toBe("free");
    await hook("payment.captured", pay(o));
    expect(await plan()).toBe("basic");
    await hook("payment.failed", pay(o, { id: "pay_bad", status: "failed" }));
    expect(await plan()).toBe("basic");
  });

  it("waits when the money is authorised but not captured, or Razorpay is down", async () => {
    const o = await order("basic");
    expect((await verify(pay(o, { status: "authorized" }))).status).toBe(202);
    expect(await plan()).toBe("free");
    const p = pay(o);
    razorpay.down = true;
    expect((await verify(p)).status).toBe(502);
    expect(await plan()).toBe("free");
    await hook("payment.captured", p);
    expect(await plan()).toBe("basic");
  });

  // ---- closed tab and replays ----------------------------------------------
  it.each(["payment.captured", "order.paid"])("grants from %s when the tab closed", async (event) => {
    await hook(event, pay(await order("pro")));
    expect(await plan()).toBe("pro");
    expect(await storedPlan()).toBe("pro");
  });

  it("counts one payment once, however often it is reported", async () => {
    const p = pay(await order("pro"));
    await verify(p);
    at(day(3));
    expect((await verify(p)).status).toBe(200);
    await hook("payment.captured", p);
    await hook("order.paid", p);
    expect(await endsAt()).toEqual(day(30));
  });

  it("counts one payment once when browser and webhooks race", async () => {
    const p = pay(await order("pro"));
    const all = await Promise.all([
      verify(p),
      hook("payment.captured", p),
      verify(p),
      hook("order.paid", p),
    ]);
    expect(all.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect(await endsAt()).toEqual(day(30));
    expect(await sql`SELECT 1 FROM payment_orders WHERE status = 'paid'`).toHaveLength(1);
  });

  /** Deliver a webhook while another, unfinished transaction has already made `change`. */
  async function during(
    change: (tx: postgres.Sql) => Promise<unknown>,
    send: () => Promise<Response>
  ) {
    let sent!: Promise<Response>;
    await sql.begin(async (tx) => {
      await change(tx as unknown as postgres.Sql); // its own type drops the call signature
      sent = send();
      // Hold the change back until the webhook is waiting for it.
      for (let i = 0; i < 200; i++) {
        const [{ n }] = await admin`
          SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname = ${dbName} AND wait_event_type = 'Lock'`;
        if (n > 0) return;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error("the webhook did not wait");
    });
    expect((await sent).status).toBe(200);
  }

  it("does not grant a payment that is being refunded at the same moment", async () => {
    const p = pay(await order("pro"));
    await during(
      (tx) => tx`UPDATE payment_orders SET status = 'refunded', razorpay_payment_id = ${p.id}`,
      () => hook("payment.captured", p)
    );
    expect(await plan()).toBe("free");
  });

  it("stores the better plan when two orders are paid at the same moment", async () => {
    const [basic, pro] = [pay(await order("basic")), pay(await order("pro"))];
    await during(
      async (tx) => {
        await tx`UPDATE payment_orders SET status = 'paid', paid_at = ${T0.toISOString()}, razorpay_payment_id = ${pro.id}
                 WHERE razorpay_order_id = ${pro.order_id}`;
        await tx`UPDATE users SET plan = 'pro' WHERE id = 'alice'`;
      },
      () => hook("payment.captured", basic)
    );
    expect(await storedPlan()).toBe("pro");
  });

  // ---- paying again --------------------------------------------------------
  it("extends on renewal", async () => {
    await verify(pay(await order("basic")));
    at(day(20));
    await verify(pay(await order("basic")));
    expect(await endsAt()).toEqual(day(60));
  });

  it("upgrades an existing subscriber at once, then falls back to unused basic days", async () => {
    await verify(pay(await order("basic")));
    at(day(10));
    await verify(pay(await order("pro")));
    expect(await storedPlan()).toBe("pro");
    expect(await endsAt()).toEqual(day(40));
    at(day(40));
    expect(await plan()).toBe("basic");
    at(day(60));
    expect(await plan()).toBe("free");
  });

  // ---- refunds -------------------------------------------------------------
  it("removes the plan on a full refund, and a late capture does not bring it back", async () => {
    const p = pay(await order("pro"));
    await verify(p);
    await hook("refund.processed", refunded(p));
    expect(await plan()).toBe("free");
    expect(await storedPlan()).toBe("free");
    await hook("payment.captured", p);
    expect(await plan()).toBe("free");
  });

  it("handles the refund arriving before the capture", async () => {
    const p = pay(await order("pro"));
    await hook("refund.processed", refunded(p));
    await hook("payment.captured", p);
    await hook("order.paid", p);
    expect(await plan()).toBe("free");
  });

  it("keeps the plan on a partial refund", async () => {
    const p = pay(await order("pro"));
    await verify(p);
    await hook("refund.processed", refunded(p, 5000));
    expect(await plan()).toBe("pro");
  });

  it("refunding one payment leaves the other", async () => {
    await verify(pay(await order("basic")));
    const pro = pay(await order("pro"));
    await verify(pro);
    at(day(1));
    await hook("refund.processed", refunded(pro));
    expect(await plan()).toBe("basic");
    expect(await endsAt()).toEqual(day(30));
  });

  it("ignores a refund of a second payment on the same order", async () => {
    const o = await order("pro");
    await verify(pay(o));
    await hook("refund.processed", refunded(pay(o, { id: "pay_double" })));
    expect(await plan()).toBe("pro");
  });

  // ---- webhook signature ---------------------------------------------------
  it("checks the webhook signature on the exact bytes received", async () => {
    const p = pay(await order("pro"));
    const body = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: p } } });
    const signature = hmac("hook_secret", body);
    const res = await webhook(post(`${body} `, { "x-razorpay-signature": signature }));
    expect(res.status).toBe(401);
    expect(await plan()).toBe("free");
  });

  // ---- one-off thesis ------------------------------------------------------
  it("does not sell the thesis product until it has a price", async () => {
    expect((await createOrder(post({ plan: "thesis" }))).status).toBe(400);
  });

  it("sells one thesis at the configured price without touching the plan", async () => {
    process.env.THESIS_PRICE_INR = "4999";
    const o = await order("thesis");
    expect(o.amount).toBe(499900);
    const p = pay(o);
    expect((await verify(p)).status).toBe(200);
    expect(await plan()).toBe("free");
    expect(await countPaidTheses("alice")).toBe(1);
    await hook("refund.processed", refunded(p));
    expect(await countPaidTheses("alice")).toBe(0);
  });

  // ---- everywhere the plan is read -----------------------------------------
  it("ends the plan in the profile, usage and any earlier subscription row", async () => {
    const { getUser, getUserUsageStats } = await import("@/lib/actions/user");
    await verify(pay(await order("pro")));
    expect((await getUser())?.plan).toBe("pro");
    at(day(30));
    expect((await getUser())?.plan).toBe("free");
    expect((await getUserUsageStats())?.plan).toBe("free");

    session.userId = "mallory";
    await sql`UPDATE users SET plan = 'pro' WHERE id = 'mallory'`;
    await sql`INSERT INTO subscriptions (user_id, plan, status, current_period_end)
              VALUES ('mallory', 'pro', 'active', '2026-02-10T00:00:00Z')`;
    expect(await plan()).toBe("pro");
    at(new Date("2026-02-10T00:00:00Z"));
    expect(await plan()).toBe("free");
  });

  it("lists real purchases only, newest first, and says what was refunded", async () => {
    const { getBillingOverview } = await import("@/lib/actions/billing");
    expect((await getBillingOverview()).purchases).toEqual([]);
    await order("pro"); // opened and abandoned
    const basic = pay(await order("basic"));
    await verify(basic);
    at(day(1));
    await verify(pay(await order("pro")));
    await hook("refund.processed", refunded(basic));
    expect((await getBillingOverview()).purchases).toMatchObject([
      { product: "pro", amount: 200000, status: "paid", paidAt: day(1) },
      { product: "basic", amount: 100000, status: "refunded", paidAt: T0 },
    ]);
    session.userId = "mallory";
    expect((await getBillingOverview()).purchases).toEqual([]);
  });

  it("does not hand new users a paid plan", async () => {
    const { ensureUser } = await import("@/lib/actions/user");
    session.userId = "newcomer";
    expect((await ensureUser()).plan).toBe("free");
  });

  it("leaves an institutional plan alone", async () => {
    await sql`UPDATE users SET plan = 'institutional' WHERE id = 'alice'`;
    const p = pay(await order("basic"));
    await verify(p);
    await hook("refund.processed", refunded(p));
    expect(await storedPlan()).toBe("institutional");
  });
});
