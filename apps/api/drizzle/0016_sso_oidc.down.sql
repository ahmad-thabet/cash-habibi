-- Down migration for 0016_sso_oidc. Applied by hand (drizzle is up-only).
-- Dropping auth_settings removes the "Disable local login" switch, so a rollback can never lock anyone out.
-- Users created only through SSO keep a random, unusable password: they must use a password reset by an
-- admin invite. Linked identities are lost. To re-apply 0016 afterwards, remove its journal row:
--   DELETE FROM "drizzle"."__drizzle_migrations"
--   WHERE "created_at" = (SELECT max("created_at") FROM "drizzle"."__drizzle_migrations");

DROP TABLE IF EXISTS "auth_identities";
DROP TABLE IF EXISTS "auth_settings";
ALTER TABLE "users" DROP COLUMN IF EXISTS "sso_only";
