CREATE TABLE "job_state" (
	"name" text NOT NULL,
	"user_id" uuid NOT NULL,
	"last_run_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_state_pkey" PRIMARY KEY("name","user_id"),
	CONSTRAINT "job_state_name_check" CHECK (name = ANY (ARRAY['fx_refresh'::text, 'price_refresh'::text]))
);
--> statement-breakpoint
ALTER TABLE "job_state" ADD CONSTRAINT "job_state_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;