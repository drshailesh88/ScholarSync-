/**
 * The one place that says what is sold and for how much.
 * Checkout charges from here and the settings page displays from here.
 */

export const CURRENCY = "INR";

/** One payment buys this many days. Nothing renews by itself. */
export const PAID_PERIOD_DAYS = 30;

/** Prices in paise. */
export const PLAN_PRICES = {
  free: 0,
  basic: 100000, // INR 1,000
  pro: 200000, // INR 2,000
} as const;

export type PaidPlan = "basic" | "pro";
export type Product = PaidPlan | "thesis";

/**
 * Price of a product in paise, or null if it is not on sale.
 * The one-off "thesis" product goes on sale when THESIS_PRICE_INR is set to a
 * whole number of rupees.
 */
export function priceOf(product: unknown): number | null {
  if (product === "basic" || product === "pro") return PLAN_PRICES[product];
  if (product === "thesis") {
    const rupees = Number(process.env.THESIS_PRICE_INR);
    return Number.isInteger(rupees) && rupees > 0 ? rupees * 100 : null;
  }
  return null;
}

export const PRODUCT_LABELS: Record<Product, string> = {
  basic: "Basic",
  pro: "Pro",
  thesis: "One thesis",
};

export interface Offer {
  product: Product;
  price: number;
}

/** Everything on sale now, cheapest plan first. */
export function currentOffers(): Offer[] {
  return (["basic", "pro", "thesis"] as const).flatMap((product) => {
    const price = priceOf(product);
    return price === null ? [] : [{ product, price }];
  });
}

export function formatPrice(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN")}`;
}
