CREATE TABLE "account_shares" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"grantee_id" uuid NOT NULL,
	"include_notes" boolean DEFAULT false NOT NULL,
	"include_attachments" boolean DEFAULT false NOT NULL,
	"expires_on" date,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "account_shares_not_self_check" CHECK (owner_id <> grantee_id)
);
--> statement-breakpoint
ALTER TABLE "account_shares" ADD CONSTRAINT "account_shares_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_shares" ADD CONSTRAINT "account_shares_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_shares" ADD CONSTRAINT "account_shares_grantee_id_fkey" FOREIGN KEY ("grantee_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_shares_active_key" ON "account_shares" USING btree ("account_id","grantee_id") WHERE revoked_at IS NULL;--> statement-breakpoint
CREATE INDEX "account_shares_grantee_idx" ON "account_shares" USING btree ("grantee_id");