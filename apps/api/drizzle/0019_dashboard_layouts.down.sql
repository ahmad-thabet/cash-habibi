-- Down migration for 0019_dashboard_layouts. Applied by hand (drizzle is up-only).
-- Safe: users simply get the default dashboard. To re-apply 0019 afterwards, remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
--   WHERE "created_at" = (SELECT max("created_at") FROM "drizzle"."__drizzle_migrations");

DROP TABLE IF EXISTS "dashboard_layouts";
