-- Down migration for 0017_access_tokens. Applied by hand (drizzle is up-only).
-- Safe: tokens simply stop working. To re-apply 0017 afterwards, remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
--   WHERE "created_at" = (SELECT max("created_at") FROM "drizzle"."__drizzle_migrations");

DROP TABLE IF EXISTS "access_tokens";
