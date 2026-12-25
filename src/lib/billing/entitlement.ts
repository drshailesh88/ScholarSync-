import { PAID_PERIOD_DAYS, type PaidPlan } from "./plans";

export interface Entitlement {
  plan: "free" | PaidPlan | "institutional";
  startsAt: Date | null;
  /** When `plan` ends; null if it has no end date. */
  endsAt: Date | null;
}

const PERIOD_MS = PAID_PERIOD_DAYS * 24 * 60 * 60 * 1000;

/** Better plans are used up first. */
const BEST_FIRST: PaidPlan[] = ["pro", "basic"];

/**
 * What a list of payments entitles someone to at a given moment.
 *
 * Each payment adds 30 days of its plan. The better plan runs first and the
 * other one waits, so a renewal extends, an upgrade starts at once, and no paid
 * day is lost. Working from the full list means a refund is simply a payment
 * left out.
 */
export function entitlementAt(
  payments: { plan: PaidPlan; paidAt: Date }[],
  now: Date
): Entitlement {
  const unused = { basic: 0, pro: 0 };
  const startedAt: Record<PaidPlan, Date | null> = { basic: null, pro: null };
  let clock = 0;

  const advanceTo = (time: number) => {
    let elapsed = Math.max(0, time - clock);
    clock += elapsed;
    for (const plan of BEST_FIRST) {
      const used = Math.min(unused[plan], elapsed);
      unused[plan] -= used;
      elapsed -= used;
    }
  };

  for (const { plan, paidAt } of [...payments].sort((a, b) => +a.paidAt - +b.paidAt)) {
    advanceTo(paidAt.getTime());
    if (unused[plan] === 0) startedAt[plan] = paidAt;
    unused[plan] += PERIOD_MS;
  }
  advanceTo(now.getTime());

  const plan = BEST_FIRST.find((p) => unused[p] > 0);
  if (!plan) return { plan: "free", startsAt: null, endsAt: null };
  return { plan, startsAt: startedAt[plan], endsAt: new Date(clock + unused[plan]) };
}
