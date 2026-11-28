-- Down migration for 0010_budget_alerts. Applied by hand (drizzle is up-only).
-- Rollback plan: set BUDGET_ALERTS_ENABLED=false, revert the API/Web change, then run this file.
-- It drops ONLY the two tables 0010 added; budgets and transactions are untouched.
-- To re-apply 0010 afterwards, remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
--   WHERE "created_at" = (SELECT max("created_at") FROM "drizzle"."__drizzle_migrations");

DROP TABLE IF EXISTS "budget_alert_log";
DROP TABLE IF EXISTS "budget_alert_settings";
