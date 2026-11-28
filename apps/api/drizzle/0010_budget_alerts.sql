CREATE TABLE "budget_alert_log" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"budget_id" uuid NOT NULL,
	"month" date NOT NULL,
	"threshold" integer NOT NULL,
	CONSTRAINT "budget_alert_log_pkey" PRIMARY KEY("budget_id","month","threshold"),
	CONSTRAINT "budget_alert_log_threshold_check" CHECK (threshold >= 0 AND threshold <= 1000)
);
--> statement-breakpoint
CREATE TABLE "budget_alert_settings" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"thresholds" integer[] NOT NULL
);
--> statement-breakpoint
ALTER TABLE "budget_alert_log" ADD CONSTRAINT "budget_alert_log_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_alert_log" ADD CONSTRAINT "budget_alert_log_budget_id_fkey" FOREIGN KEY ("budget_id") REFERENCES "public"."budgets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_alert_settings" ADD CONSTRAINT "budget_alert_settings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;