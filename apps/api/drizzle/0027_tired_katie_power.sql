ALTER TABLE "job_state" DROP CONSTRAINT "job_state_name_check";--> statement-breakpoint
ALTER TABLE "job_state" ALTER COLUMN "last_run_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "job_state" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "job_state" ADD COLUMN "last_error_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "job_state" ADD CONSTRAINT "job_state_name_check" CHECK (name = ANY (ARRAY['fx_refresh'::text, 'price_refresh'::text, 'reminders'::text]));