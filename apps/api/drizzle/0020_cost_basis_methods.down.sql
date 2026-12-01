-- Down migration for 0020_cost_basis_methods. Applied by hand (drizzle is up-only).
-- Safe: positions go back to weighted average and sells lose their lot picks; events themselves are untouched.
-- To re-apply 0020 afterwards, remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
--   WHERE "created_at" = (SELECT max("created_at") FROM "drizzle"."__drizzle_migrations");

DROP TABLE IF EXISTS "cost_basis_settings";
ALTER TABLE "investment_events" DROP COLUMN IF EXISTS "lot_allocations";
