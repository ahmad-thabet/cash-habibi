-- Down migration for 0024_activity_log. Applied by hand (drizzle is up-only).
-- Safe: the activity log is derived history. Dropping it loses the history only, never ledger data.
-- To re-apply 0024 afterwards, remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
--   WHERE "created_at" = (SELECT max("created_at") FROM "drizzle"."__drizzle_migrations");

DROP TRIGGER IF EXISTS "transactions_activity" ON "transactions";
DROP TRIGGER IF EXISTS "accounts_activity" ON "accounts";
DROP TRIGGER IF EXISTS "categories_activity" ON "categories";
DROP TRIGGER IF EXISTS "budgets_activity" ON "budgets";
DROP TRIGGER IF EXISTS "scheduled_payments_activity" ON "scheduled_payments";
DROP TRIGGER IF EXISTS "investment_events_activity" ON "investment_events";
DROP FUNCTION IF EXISTS "ledger_activity"();
DROP TABLE IF EXISTS "activity_log";
