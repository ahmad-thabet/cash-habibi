CREATE TABLE "cost_basis_settings" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid PRIMARY KEY NOT NULL,
	"default_method" text DEFAULT 'average' NOT NULL,
	"account_overrides" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "cost_basis_settings_method_check" CHECK (default_method = ANY (ARRAY['average'::text, 'fifo'::text, 'specific'::text]))
);
--> statement-breakpoint
ALTER TABLE "investment_events" ADD COLUMN "lot_allocations" jsonb;--> statement-breakpoint
ALTER TABLE "cost_basis_settings" ADD CONSTRAINT "cost_basis_settings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;