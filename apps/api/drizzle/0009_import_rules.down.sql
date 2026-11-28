-- Down migration for 0009_import_rules.
--
-- drizzle runs migrations up-only; this file is applied by hand when a rollback
-- is needed. Rollback plan: disable IMPORT_RULES_ENABLED, revert the API/Web
-- change, then run this file against the database. It drops ONLY the table that
-- 0009 added; no existing table, row, or column is touched.
--
-- To re-apply 0009 afterwards, first remove its row from the drizzle journal:
--   DELETE FROM "drizzle"."__drizzle_migrations"
--   WHERE "created_at" = (SELECT max("created_at") FROM "drizzle"."__drizzle_migrations");
-- (0009 is the newest migration at the time this down file is run.)

DROP TABLE IF EXISTS "import_rules";
