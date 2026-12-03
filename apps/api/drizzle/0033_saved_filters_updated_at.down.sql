-- Down migration for 0033_saved_filters_updated_at. Applied by hand (drizzle is up-only).
ALTER TABLE "saved_filters" DROP COLUMN "updated_at";
