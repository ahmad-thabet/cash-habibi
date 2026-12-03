-- Down migration for 0032_date_format. Applied by hand (drizzle is up-only).
-- To re-apply 0032 afterwards, remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
ALTER TABLE "users" DROP CONSTRAINT "users_date_format_check";
ALTER TABLE "users" DROP COLUMN "date_format";
