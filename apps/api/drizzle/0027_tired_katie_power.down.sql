-- Down migration for 0027_tired_katie_power. Applied by hand (drizzle is up-only).
-- Safe: drops only the job-state error columns and restores the two-name check. Rows for
-- the 'reminders' job are deleted first so the old check accepts the table again.
-- To re-apply 0027 afterwards, remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
--   WHERE "created_at" = (SELECT max("created_at") FROM "drizzle"."__drizzle_migrations");
BEGIN;
DELETE FROM "job_state" WHERE "name" = 'reminders';
ALTER TABLE "job_state" DROP CONSTRAINT "job_state_name_check";
ALTER TABLE "job_state" DROP COLUMN "last_error";
ALTER TABLE "job_state" DROP COLUMN "last_error_at";
ALTER TABLE "job_state" ALTER COLUMN "last_run_at" SET NOT NULL;
ALTER TABLE "job_state" ADD CONSTRAINT "job_state_name_check" CHECK (name = ANY (ARRAY['fx_refresh'::text, 'price_refresh'::text]));
COMMIT;
