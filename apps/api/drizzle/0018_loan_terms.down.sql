-- Down migration for 0018_loan_terms. Applied by hand (drizzle is up-only).
-- Additive and nullable: dropping the columns loses only the entered loan terms. To re-apply 0018 afterwards,
-- remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
--   WHERE "created_at" = (SELECT max("created_at") FROM "drizzle"."__drizzle_migrations");

ALTER TABLE "accounts" DROP COLUMN IF EXISTS "loan_payment_day";
ALTER TABLE "accounts" DROP COLUMN IF EXISTS "loan_start_date";
ALTER TABLE "accounts" DROP COLUMN IF EXISTS "loan_payment";
ALTER TABLE "accounts" DROP COLUMN IF EXISTS "loan_term_months";
ALTER TABLE "accounts" DROP COLUMN IF EXISTS "loan_rate_bp";
ALTER TABLE "accounts" DROP COLUMN IF EXISTS "loan_principal";
