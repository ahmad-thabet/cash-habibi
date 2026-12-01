-- Down migration for 0023_session_management. Applied by hand (drizzle is up-only).
-- Safe: the security history is derived and is lost; sessions keep working without last-active times.
-- To re-apply 0023 afterwards, remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
--   WHERE "created_at" = (SELECT max("created_at") FROM "drizzle"."__drizzle_migrations");

DROP TABLE IF EXISTS "security_events";
ALTER TABLE "sessions" DROP COLUMN IF EXISTS "last_active_at";
