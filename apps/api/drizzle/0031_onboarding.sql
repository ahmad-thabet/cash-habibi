ALTER TABLE "accounts" ADD COLUMN "is_demo" boolean DEFAULT false NOT NULL;
ALTER TABLE "users" ADD COLUMN "onboarded_at" timestamp with time zone;
