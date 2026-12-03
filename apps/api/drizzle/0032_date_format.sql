ALTER TABLE "users" ADD COLUMN "date_format" text DEFAULT 'ymd' NOT NULL;
ALTER TABLE "users" ADD CONSTRAINT "users_date_format_check" CHECK ("date_format" IN ('ymd','dmy','mdy'));
