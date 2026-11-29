-- Down migration for 0025_account_sharing. Applied by hand (drizzle is up-only).
-- Safe: dropping the table removes every share, so all viewers lose access at once. No ledger data is touched.
-- To re-apply 0025 afterwards, remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
--   WHERE "created_at" = (SELECT max("created_at") FROM "drizzle"."__drizzle_migrations");

DROP TABLE IF EXISTS "account_shares";
