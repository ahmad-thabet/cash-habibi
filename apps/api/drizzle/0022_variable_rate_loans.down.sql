-- Down migration for 0022_variable_rate_loans. Applied by hand (drizzle is up-only).
-- Safe: every loan falls back to its initial rate and keeps its payment. To re-apply 0022 afterwards, remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
--   WHERE "created_at" = (SELECT max("created_at") FROM "drizzle"."__drizzle_migrations");

DROP TABLE IF EXISTS "loan_rate_changes";
ALTER TABLE "accounts" DROP COLUMN IF EXISTS "loan_rate_mode";
