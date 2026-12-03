ALTER TABLE "import_rules" ALTER COLUMN "category_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "import_rules" ADD COLUMN "action" text DEFAULT 'category' NOT NULL;--> statement-breakpoint
ALTER TABLE "import_rules" ADD COLUMN "tag_id" uuid;--> statement-breakpoint
ALTER TABLE "import_rules" ADD COLUMN "payee_id" uuid;--> statement-breakpoint
ALTER TABLE "import_rules" ADD COLUMN "split_spec" jsonb;--> statement-breakpoint
ALTER TABLE "import_rules" ADD CONSTRAINT "import_rules_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_rules" ADD CONSTRAINT "import_rules_payee_id_fkey" FOREIGN KEY ("payee_id") REFERENCES "public"."payees"("id") ON DELETE no action ON UPDATE no action;