CREATE TABLE "loan_rate_changes" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"effective_date" date NOT NULL,
	"annual_rate_bp" integer NOT NULL,
	CONSTRAINT "loan_rate_changes_account_date_key" UNIQUE("account_id","effective_date"),
	CONSTRAINT "loan_rate_changes_rate_check" CHECK (annual_rate_bp >= 0 AND annual_rate_bp <= 100000)
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "loan_rate_mode" text DEFAULT 'keep_payment' NOT NULL;--> statement-breakpoint
ALTER TABLE "loan_rate_changes" ADD CONSTRAINT "loan_rate_changes_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;