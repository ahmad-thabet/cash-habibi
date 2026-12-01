-- Down migration for 0021_webhooks. Applied by hand (drizzle is up-only).
-- Safe: nothing else depends on these tables; webhooks simply stop. To re-apply 0021 afterwards, remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
--   WHERE "created_at" = (SELECT max("created_at") FROM "drizzle"."__drizzle_migrations");

DROP TABLE IF EXISTS "webhook_deliveries";
DROP TABLE IF EXISTS "webhooks";
