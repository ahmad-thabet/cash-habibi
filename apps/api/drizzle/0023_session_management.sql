CREATE TABLE "security_events" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"user_agent" text,
	"ip" "inet",
	CONSTRAINT "security_events_kind_check" CHECK (kind = ANY (ARRAY['login'::text, 'sso_login'::text, 'login_failed'::text, 'totp_enabled'::text, 'totp_disabled'::text, 'token_created'::text, 'token_revoked'::text, 'session_revoked'::text, 'sessions_revoked'::text, 'forced_sign_out'::text]))
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "last_active_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "security_events" ADD CONSTRAINT "security_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "security_events_user_created_idx" ON "security_events" USING btree ("user_id","created_at");