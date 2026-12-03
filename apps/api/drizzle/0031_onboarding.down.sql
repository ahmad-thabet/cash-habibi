-- Down migration for 0031_onboarding. Applied by hand (drizzle is up-only).
-- Safe: drops the first-run guide marker and the demo-data flag. Demo accounts are removed by
-- DELETE /demo-data, not here.
-- To re-apply 0031 afterwards, remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
ALTER TABLE "accounts" DROP COLUMN "is_demo";
ALTER TABLE "users" DROP COLUMN "onboarded_at";
