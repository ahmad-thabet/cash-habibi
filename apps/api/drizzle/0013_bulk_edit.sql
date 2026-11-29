CREATE TABLE "bulk_edit_batches" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"changes" jsonb NOT NULL,
	"status" text DEFAULT 'applied' NOT NULL,
	"updated_count" integer NOT NULL,
	"skipped_count" integer NOT NULL,
	"undone_at" timestamp with time zone,
	CONSTRAINT "bulk_edit_batches_status_check" CHECK (status = ANY (ARRAY['applied'::text, 'undone'::text]))
);
--> statement-breakpoint
CREATE TABLE "bulk_edit_items" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"batch_id" uuid NOT NULL,
	"transaction_id" uuid NOT NULL,
	"before" jsonb NOT NULL,
	"after_updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "bulk_edit_items_pkey" PRIMARY KEY("batch_id","transaction_id")
);
--> statement-breakpoint
ALTER TABLE "bulk_edit_batches" ADD CONSTRAINT "bulk_edit_batches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bulk_edit_items" ADD CONSTRAINT "bulk_edit_items_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "public"."bulk_edit_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bulk_edit_items" ADD CONSTRAINT "bulk_edit_items_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bulk_edit_batches_user_created_idx" ON "bulk_edit_batches" USING btree ("user_id","created_at");