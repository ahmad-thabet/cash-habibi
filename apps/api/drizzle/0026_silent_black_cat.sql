CREATE TABLE "bill_shares" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"bill_id" uuid NOT NULL,
	"counterparty_id" uuid,
	"input_value" bigint,
	"amount_minor" bigint NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "bill_shares_bill_id_counterparty_id_key" UNIQUE("bill_id","counterparty_id"),
	CONSTRAINT "bill_shares_amount_minor_check" CHECK (amount_minor >= 0)
);
--> statement-breakpoint
CREATE TABLE "bills" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"currency" text NOT NULL,
	"total_minor" bigint NOT NULL,
	"split_mode" text NOT NULL,
	"paid_at" date NOT NULL,
	"payer_counterparty_id" uuid,
	"transaction_id" uuid,
	"note" text,
	CONSTRAINT "bills_split_mode_check" CHECK (split_mode = ANY (ARRAY['equal'::text, 'exact'::text, 'percent'::text])),
	CONSTRAINT "bills_total_minor_check" CHECK (total_minor > 0)
);
--> statement-breakpoint
ALTER TABLE "people_entries" ADD COLUMN "bill_share_id" uuid;--> statement-breakpoint
ALTER TABLE "bill_shares" ADD CONSTRAINT "bill_shares_bill_id_fkey" FOREIGN KEY ("bill_id") REFERENCES "public"."bills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_shares" ADD CONSTRAINT "bill_shares_counterparty_id_fkey" FOREIGN KEY ("counterparty_id") REFERENCES "public"."counterparties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_currency_fkey" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_payer_counterparty_id_fkey" FOREIGN KEY ("payer_counterparty_id") REFERENCES "public"."counterparties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bill_shares_counterparty_id" ON "bill_shares" USING btree ("counterparty_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bill_shares_one_self" ON "bill_shares" USING btree ("bill_id") WHERE counterparty_id is null;--> statement-breakpoint
CREATE INDEX "bills_user_paid_at" ON "bills" USING btree ("user_id","paid_at");--> statement-breakpoint
ALTER TABLE "people_entries" ADD CONSTRAINT "people_entries_bill_share_id_fkey" FOREIGN KEY ("bill_share_id") REFERENCES "public"."bill_shares"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "people_entries_bill_share_id_key" ON "people_entries" USING btree ("bill_share_id");