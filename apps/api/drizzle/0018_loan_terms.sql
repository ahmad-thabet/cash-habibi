ALTER TABLE "accounts" ADD COLUMN "loan_principal" bigint;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "loan_rate_bp" integer;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "loan_term_months" integer;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "loan_payment" bigint;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "loan_start_date" date;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "loan_payment_day" smallint;