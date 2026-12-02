-- Down migration for 0026_silent_black_cat. Applied by hand (drizzle is up-only).
-- Safe: dropping the bills tables removes every bill, share and their ledger entries, and clears
-- people_entries.bill_share_id. Plain ledger entries are untouched.
-- To re-apply 0026 afterwards, remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
--   WHERE "created_at" = (SELECT max("created_at") FROM "drizzle"."__drizzle_migrations");

ALTER TABLE "people_entries" DROP COLUMN IF EXISTS "bill_share_id";
DROP TABLE IF EXISTS "bill_shares";
DROP TABLE IF EXISTS "bills";
