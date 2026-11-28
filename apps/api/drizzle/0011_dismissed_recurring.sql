CREATE TABLE "dismissed_recurring" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"payee_id" uuid NOT NULL,
	"currency" text NOT NULL,
	CONSTRAINT "dismissed_recurring_pkey" PRIMARY KEY("user_id","payee_id","currency")
);
--> statement-breakpoint
ALTER TABLE "dismissed_recurring" ADD CONSTRAINT "dismissed_recurring_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dismissed_recurring" ADD CONSTRAINT "dismissed_recurring_payee_id_fkey" FOREIGN KEY ("payee_id") REFERENCES "public"."payees"("id") ON DELETE cascade ON UPDATE no action;