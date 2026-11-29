-- Down migration for 0014_savings_goals. Applied by hand (drizzle is up-only).
-- Rollback plan: revert the API/Web change, then run this file. Only goals are lost; accounts and
-- transactions are untouched. To re-apply 0014 afterwards, remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
--   WHERE "created_at" = (SELECT max("created_at") FROM "drizzle"."__drizzle_migrations");

DROP TABLE IF EXISTS "savings_goal_accounts";
DROP TABLE IF EXISTS "savings_goals";
