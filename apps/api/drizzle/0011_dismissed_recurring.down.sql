-- Down migration for 0011_dismissed_recurring. Applied by hand (drizzle is up-only).
-- Rollback plan: revert the API/Web change, then run this file. Dismissed suggestions reappear;
-- nothing else changes. To re-apply 0011 afterwards, remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
--   WHERE "created_at" = (SELECT max("created_at") FROM "drizzle"."__drizzle_migrations");

DROP TABLE IF EXISTS "dismissed_recurring";
