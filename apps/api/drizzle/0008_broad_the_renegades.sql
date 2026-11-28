CREATE TABLE "user_currencies" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"code" text NOT NULL,
	CONSTRAINT "user_currencies_pkey" PRIMARY KEY("user_id","code")
);
--> statement-breakpoint
ALTER TABLE "user_currencies" ADD CONSTRAINT "user_currencies_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_currencies" ADD CONSTRAINT "user_currencies_code_fkey" FOREIGN KEY ("code") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;