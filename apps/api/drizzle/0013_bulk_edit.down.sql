-- Down migration for 0013_bulk_edit. Applied by hand (drizzle is up-only).
-- Rollback plan: revert the API/Web change, then run this file. Applied edits stay; only the undo history
-- is lost. To re-apply 0013 afterwards, remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
--   WHERE "created_at" = (SELECT max("created_at") FROM "drizzle"."__drizzle_migrations");

DROP TABLE IF EXISTS "bulk_edit_items";
DROP TABLE IF EXISTS "bulk_edit_batches";
