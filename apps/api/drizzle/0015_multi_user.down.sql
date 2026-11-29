-- Down migration for 0015_multi_user. Applied by hand (drizzle is up-only).
-- Rollback plan: reversible while only one user exists (the owner stays admin and active). With several
-- users, rollback means restoring a backup taken before the upgrade: the schema has no per-user fallback.
-- Invites and the admin action list are lost. To re-apply 0015 afterwards, remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
--   WHERE "created_at" = (SELECT max("created_at") FROM "drizzle"."__drizzle_migrations");

DROP TABLE IF EXISTS "admin_actions";
DROP TABLE IF EXISTS "user_invites";
ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_role_check";
ALTER TABLE "users" DROP COLUMN IF EXISTS "is_active";
ALTER TABLE "users" DROP COLUMN IF EXISTS "role";
