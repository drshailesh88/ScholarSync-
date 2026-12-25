-- One row per checkout order: who bought what, at what price, and the outcome.
-- The server grants plans from this table, never from what the browser says.

CREATE TABLE IF NOT EXISTS "payment_orders" (
  "id" serial PRIMARY KEY NOT NULL,
  "razorpay_order_id" text NOT NULL,
  "razorpay_payment_id" text,
  "user_id" text NOT NULL,
  "product" text NOT NULL,
  "amount" integer NOT NULL,
  "currency" text NOT NULL,
  "status" text DEFAULT 'created' NOT NULL,
  "paid_at" timestamp,
  "refunded_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "payment_orders_razorpay_order_id_unique" UNIQUE("razorpay_order_id"),
  CONSTRAINT "payment_orders_razorpay_payment_id_unique" UNIQUE("razorpay_payment_id"),
  CONSTRAINT "payment_orders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_payment_orders_user" ON "payment_orders" USING btree ("user_id");
