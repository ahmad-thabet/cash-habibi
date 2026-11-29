CREATE TABLE "backup_runs" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"file_name" text,
	"size_bytes" bigint,
	"encrypted" boolean DEFAULT true NOT NULL,
	"error" text,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "backup_runs_kind_check" CHECK (kind = ANY (ARRAY['scheduled'::text, 'manual'::text, 'safety'::text])),
	CONSTRAINT "backup_runs_status_check" CHECK (status = ANY (ARRAY['ok'::text, 'failed'::text]))
);
--> statement-breakpoint
CREATE TABLE "backup_settings" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"frequency" text DEFAULT 'daily' NOT NULL,
	"retention" integer DEFAULT 7 NOT NULL,
	"directory" text DEFAULT '' NOT NULL,
	"encrypt" boolean DEFAULT true NOT NULL,
	"passphrase" jsonb,
	CONSTRAINT "backup_settings_frequency_check" CHECK (frequency = ANY (ARRAY['daily'::text, 'weekly'::text])),
	CONSTRAINT "backup_settings_retention_check" CHECK (retention >= 1 AND retention <= 365)
);
--> statement-breakpoint
ALTER TABLE "backup_runs" ADD CONSTRAINT "backup_runs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_settings" ADD CONSTRAINT "backup_settings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "backup_runs_user_started_idx" ON "backup_runs" USING btree ("user_id","started_at");