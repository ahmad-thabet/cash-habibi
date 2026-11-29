-- Down migration for 0012_backup_runs. Applied by hand (drizzle is up-only).
-- Rollback plan: revert the API/Web change, then run this file. Backup settings and the run history are
-- lost; backup files on disk are untouched. To re-apply 0012 afterwards, remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
--   WHERE "created_at" = (SELECT max("created_at") FROM "drizzle"."__drizzle_migrations");

DROP TABLE IF EXISTS "backup_runs";
DROP TABLE IF EXISTS "backup_settings";
