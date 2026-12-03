CREATE TABLE "native_sessions" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"family_id" uuid NOT NULL,
	"device_name" text,
	"refresh_hash" text NOT NULL,
	"previous_refresh_hash" text,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "native_sessions_refresh_hash_key" UNIQUE("refresh_hash")
);
--> statement-breakpoint
ALTER TABLE "native_sessions" ADD CONSTRAINT "native_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "native_sessions_user_idx" ON "native_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "native_sessions_family_idx" ON "native_sessions" USING btree ("family_id");--> statement-breakpoint
CREATE INDEX "native_sessions_previous_refresh_hash_idx" ON "native_sessions" USING btree ("previous_refresh_hash");