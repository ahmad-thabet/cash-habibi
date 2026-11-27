CREATE TABLE "reminder_log" (
	"occurrence_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reminder_log_pkey" PRIMARY KEY("occurrence_id","kind"),
	CONSTRAINT "reminder_log_kind_check" CHECK (kind = ANY (ARRAY['before'::text, 'due'::text]))
);
--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "filename" text DEFAULT 'attachment' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "totp_secret" jsonb;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "totp_enabled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "totp_last_step" bigint;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "totp_recovery" jsonb;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "provider_settings" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "reminder_log" ADD CONSTRAINT "reminder_log_occurrence_id_fkey" FOREIGN KEY ("occurrence_id") REFERENCES "public"."payment_occurrences"("id") ON DELETE cascade ON UPDATE no action;