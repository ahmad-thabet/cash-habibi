CREATE TABLE "import_rules" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"match_field" text NOT NULL,
	"match_type" text NOT NULL,
	"pattern" text NOT NULL,
	"category_id" uuid NOT NULL,
	CONSTRAINT "import_rules_match_field_check" CHECK (match_field = ANY (ARRAY['description'::text, 'payee'::text])),
	CONSTRAINT "import_rules_match_type_check" CHECK (match_type = ANY (ARRAY['contains'::text, 'starts_with'::text, 'equals'::text])),
	CONSTRAINT "import_rules_pattern_check" CHECK (length(btrim(pattern)) > 0)
);
--> statement-breakpoint
ALTER TABLE "import_rules" ADD CONSTRAINT "import_rules_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_rules" ADD CONSTRAINT "import_rules_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "import_rules_user_enabled_priority" ON "import_rules" USING btree ("user_id","enabled","priority");