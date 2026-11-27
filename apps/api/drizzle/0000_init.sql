CREATE TABLE "accounts" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"currency" text NOT NULL,
	"valuation_mode" text DEFAULT 'transactions' NOT NULL,
	"opening_balance" bigint DEFAULT 0 NOT NULL,
	"opening_date" date NOT NULL,
	"institution" text,
	"last4" text,
	"credit_limit" bigint,
	"include_in_net_worth" boolean DEFAULT true NOT NULL,
	"is_archived" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"notes" text,
	CONSTRAINT "accounts_id_currency_key" UNIQUE("id","currency"),
	CONSTRAINT "accounts_user_id_name_key" UNIQUE("user_id","name"),
	CONSTRAINT "accounts_type_check" CHECK (type = ANY (ARRAY['cash'::text, 'checking'::text, 'savings'::text, 'credit_card'::text, 'brokerage'::text, 'crypto'::text, 'loan'::text, 'mortgage'::text, 'property'::text, 'vehicle'::text, 'precious_metal'::text, 'other_asset'::text, 'other_liability'::text])),
	CONSTRAINT "accounts_valuation_mode_check" CHECK (valuation_mode = ANY (ARRAY['transactions'::text, 'manual'::text]))
);
--> statement-breakpoint
CREATE TABLE "attachments" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"transaction_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"mime" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"action" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	CONSTRAINT "audit_log_action_check" CHECK (action = ANY (ARRAY['create'::text, 'update'::text, 'delete'::text, 'link'::text, 'unlink'::text]))
);
--> statement-breakpoint
CREATE TABLE "balance_assertions" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"as_of" date NOT NULL,
	"balance" bigint NOT NULL,
	CONSTRAINT "balance_assertions_account_id_as_of_key" UNIQUE("account_id","as_of")
);
--> statement-breakpoint
CREATE TABLE "budgets" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"amount" bigint NOT NULL,
	"period" text DEFAULT 'monthly' NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"rollover" boolean DEFAULT false NOT NULL,
	CONSTRAINT "budgets_amount_check" CHECK (amount > 0),
	CONSTRAINT "budgets_period_check" CHECK (period = 'monthly'::text)
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"parent_id" uuid,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"icon" text,
	"color" text,
	"is_archived" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "categories_user_id_parent_id_name_key" UNIQUE NULLS NOT DISTINCT("user_id","parent_id","name"),
	CONSTRAINT "categories_kind_check" CHECK (kind = ANY (ARRAY['income'::text, 'expense'::text]))
);
--> statement-breakpoint
CREATE TABLE "currencies" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"symbol" text,
	"minor_unit" smallint NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "currencies_code_check" CHECK (code ~ '^[A-Z]{3}$'::text),
	CONSTRAINT "currencies_minor_unit_check" CHECK ((minor_unit >= 0) AND (minor_unit <= 4))
);
--> statement-breakpoint
CREATE TABLE "fx_rates" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"currency" text NOT NULL,
	"rate_date" date NOT NULL,
	"per_usd" numeric(20, 10) NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "fx_rates_pkey" PRIMARY KEY("currency","rate_date"),
	CONSTRAINT "fx_rates_per_usd_check" CHECK (per_usd > (0)::numeric),
	CONSTRAINT "fx_rates_source_check" CHECK (source = ANY (ARRAY['frankfurter'::text, 'erapi'::text, 'peg'::text, 'manual'::text]))
);
--> statement-breakpoint
CREATE TABLE "import_batches" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"filename" text NOT NULL,
	"file_sha256" text NOT NULL,
	"rows_total" integer NOT NULL,
	"rows_imported" integer NOT NULL,
	"rows_duplicate" integer NOT NULL,
	"status" text NOT NULL,
	CONSTRAINT "import_batches_account_id_file_sha256_key" UNIQUE("account_id","file_sha256"),
	CONSTRAINT "import_batches_status_check" CHECK (status = ANY (ARRAY['previewed'::text, 'committed'::text, 'reverted'::text]))
);
--> statement-breakpoint
CREATE TABLE "import_profiles" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"format" text NOT NULL,
	"mapping" jsonb NOT NULL,
	CONSTRAINT "import_profiles_user_id_name_key" UNIQUE("user_id","name"),
	CONSTRAINT "import_profiles_format_check" CHECK (format = ANY (ARRAY['csv'::text, 'xlsx'::text, 'ofx'::text]))
);
--> statement-breakpoint
CREATE TABLE "instruments" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"symbol" text NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"currency" text NOT NULL,
	"exchange" text,
	"price_source" text,
	"source_symbol" text,
	CONSTRAINT "instruments_user_id_symbol_exchange_key" UNIQUE NULLS NOT DISTINCT("user_id","symbol","exchange"),
	CONSTRAINT "instruments_type_check" CHECK (type = ANY (ARRAY['stock'::text, 'etf'::text, 'fund'::text, 'bond'::text, 'crypto'::text, 'commodity'::text, 'other'::text])),
	CONSTRAINT "instruments_price_source_check" CHECK (price_source = ANY (ARRAY['yahoo'::text, 'coingecko'::text, 'manual'::text]))
);
--> statement-breakpoint
CREATE TABLE "investment_events" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"instrument_id" uuid NOT NULL,
	"type" text NOT NULL,
	"trade_date" date NOT NULL,
	"quantity" numeric(28, 10),
	"split_ratio" numeric(20, 10),
	"unit_price" numeric(28, 10),
	"gross_amount" bigint,
	"fee_amount" bigint DEFAULT 0 NOT NULL,
	"fx_rate" numeric(20, 10),
	"cash_transaction_id" uuid,
	"notes" text,
	CONSTRAINT "investment_events_cash_transaction_id_key" UNIQUE("cash_transaction_id"),
	CONSTRAINT "investment_events_type_check" CHECK (type = ANY (ARRAY['buy'::text, 'sell'::text, 'dividend'::text, 'split'::text, 'fee'::text, 'transfer_in'::text, 'transfer_out'::text, 'opening_position'::text])),
	CONSTRAINT "investment_events_quantity_check" CHECK ((quantity IS NULL) OR (quantity > (0)::numeric)),
	CONSTRAINT "investment_events_split_ratio_check" CHECK ((split_ratio IS NULL) OR (split_ratio > (0)::numeric))
);
--> statement-breakpoint
CREATE TABLE "net_worth_snapshots" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"as_of" date NOT NULL,
	"base_currency" text NOT NULL,
	"assets" bigint NOT NULL,
	"liabilities" bigint NOT NULL,
	"net_worth" bigint NOT NULL,
	"breakdown" jsonb NOT NULL,
	CONSTRAINT "net_worth_snapshots_user_id_as_of_base_currency_key" UNIQUE("user_id","as_of","base_currency")
);
--> statement-breakpoint
CREATE TABLE "notification_channels" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"config" jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "notification_channels_type_check" CHECK (type = ANY (ARRAY['email'::text, 'webhook'::text, 'ntfy'::text]))
);
--> statement-breakpoint
CREATE TABLE "payees" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"default_category_id" uuid,
	CONSTRAINT "payees_user_id_name_key" UNIQUE("user_id","name")
);
--> statement-breakpoint
CREATE TABLE "payment_occurrences" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"scheduled_payment_id" uuid NOT NULL,
	"due_date" date NOT NULL,
	"expected_amount" bigint NOT NULL,
	"currency" text NOT NULL,
	"is_overridden" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"transaction_id" uuid,
	"paid_on" date,
	"actual_amount" bigint,
	"matched_by" text,
	"match_score" numeric(4, 3),
	"needs_review" boolean DEFAULT false NOT NULL,
	"skipped_reason" text,
	CONSTRAINT "payment_occurrences_scheduled_payment_id_due_date_key" UNIQUE("scheduled_payment_id","due_date"),
	CONSTRAINT "payment_occurrences_transaction_id_key" UNIQUE("transaction_id"),
	CONSTRAINT "payment_occurrences_expected_amount_check" CHECK (expected_amount > 0),
	CONSTRAINT "payment_occurrences_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'paid'::text, 'skipped'::text])),
	CONSTRAINT "payment_occurrences_matched_by_check" CHECK (matched_by = ANY (ARRAY['manual'::text, 'auto'::text, 'created'::text])),
	CONSTRAINT "payment_occurrences_check" CHECK ((status = 'paid'::text) = (transaction_id IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "prices" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"instrument_id" uuid NOT NULL,
	"price_date" date NOT NULL,
	"close" numeric(28, 10) NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "prices_pkey" PRIMARY KEY("instrument_id","price_date")
);
--> statement-breakpoint
CREATE TABLE "scheduled_payments" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"direction" text NOT NULL,
	"amount" bigint NOT NULL,
	"currency" text NOT NULL,
	"is_estimate" boolean DEFAULT false NOT NULL,
	"account_id" uuid,
	"category_id" uuid,
	"payee_id" uuid,
	"frequency" text NOT NULL,
	"interval_count" smallint DEFAULT 1 NOT NULL,
	"by_month_day" smallint,
	"by_weekday" smallint,
	"by_month" smallint,
	"start_date" date NOT NULL,
	"end_date" date,
	"max_occurrences" integer,
	"weekend_adjustment" text DEFAULT 'none' NOT NULL,
	"remind_days_before" smallint DEFAULT 3 NOT NULL,
	"auto_match" boolean DEFAULT true NOT NULL,
	"match_tolerance_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"match_window_days" smallint DEFAULT 5 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"notes" text,
	CONSTRAINT "scheduled_payments_direction_check" CHECK (direction = ANY (ARRAY['expense'::text, 'income'::text])),
	CONSTRAINT "scheduled_payments_amount_check" CHECK (amount > 0),
	CONSTRAINT "scheduled_payments_frequency_check" CHECK (frequency = ANY (ARRAY['once'::text, 'daily'::text, 'weekly'::text, 'monthly'::text, 'yearly'::text])),
	CONSTRAINT "scheduled_payments_interval_count_check" CHECK (interval_count >= 1),
	CONSTRAINT "scheduled_payments_by_month_day_check" CHECK (((by_month_day >= '-1'::integer) AND (by_month_day <= 31)) AND (by_month_day <> 0)),
	CONSTRAINT "scheduled_payments_by_weekday_check" CHECK ((by_weekday >= 0) AND (by_weekday <= 6)),
	CONSTRAINT "scheduled_payments_by_month_check" CHECK ((by_month >= 1) AND (by_month <= 12)),
	CONSTRAINT "scheduled_payments_weekend_adjustment_check" CHECK (weekend_adjustment = ANY (ARRAY['none'::text, 'previous_business_day'::text, 'next_business_day'::text]))
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"user_agent" text,
	"ip" "inet"
);
--> statement-breakpoint
CREATE TABLE "tags" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "tags_user_id_name_key" UNIQUE("user_id","name")
);
--> statement-breakpoint
CREATE TABLE "transaction_splits" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"transaction_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "transaction_tags" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"transaction_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	CONSTRAINT "transaction_tags_pkey" PRIMARY KEY("transaction_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"amount" bigint NOT NULL,
	"posted_date" date NOT NULL,
	"kind" text DEFAULT 'standard' NOT NULL,
	"status" text DEFAULT 'cleared' NOT NULL,
	"payee_id" uuid,
	"category_id" uuid,
	"description" text,
	"notes" text,
	"transfer_id" uuid,
	"transfer_role" text,
	"foreign_amount" bigint,
	"foreign_currency" text,
	"external_id" text,
	"dedupe_hash" text,
	"import_batch_id" uuid,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "transactions_amount_check" CHECK (amount <> 0),
	CONSTRAINT "transactions_kind_check" CHECK (kind = ANY (ARRAY['standard'::text, 'transfer'::text, 'adjustment'::text, 'investment'::text])),
	CONSTRAINT "transactions_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'cleared'::text, 'reconciled'::text])),
	CONSTRAINT "transactions_transfer_role_check" CHECK (transfer_role = ANY (ARRAY['out'::text, 'in'::text, 'fee'::text])),
	CONSTRAINT "transactions_check" CHECK ((transfer_id IS NULL) = (transfer_role IS NULL)),
	CONSTRAINT "transactions_check1" CHECK ((kind = 'transfer'::text) = (transfer_id IS NOT NULL)),
	CONSTRAINT "transactions_check2" CHECK ((kind <> 'transfer'::text) OR (category_id IS NULL)),
	CONSTRAINT "transactions_check3" CHECK ((foreign_amount IS NULL) = (foreign_currency IS NULL))
);
--> statement-breakpoint
CREATE TABLE "transfers" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"fx_rate" numeric(20, 10) NOT NULL,
	"rate_source" text DEFAULT 'manual' NOT NULL,
	"notes" text,
	CONSTRAINT "transfers_fx_rate_check" CHECK (fx_rate > (0)::numeric),
	CONSTRAINT "transfers_rate_source_check" CHECK (rate_source = ANY (ARRAY['manual'::text, 'market'::text]))
);
--> statement-breakpoint
CREATE TABLE "users" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"display_name" text,
	"base_currency" text NOT NULL,
	"locale" text DEFAULT 'en' NOT NULL,
	"timezone" text DEFAULT 'Asia/Amman' NOT NULL,
	"weekend_days" smallint[] DEFAULT '{5,6}' NOT NULL,
	"week_starts_on" smallint DEFAULT 0 NOT NULL,
	CONSTRAINT "users_email_key" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "valuations" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"valued_on" date NOT NULL,
	"value" bigint NOT NULL,
	"notes" text,
	CONSTRAINT "valuations_account_id_valued_on_key" UNIQUE("account_id","valued_on")
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_currency_fkey" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_assertions" ADD CONSTRAINT "balance_assertions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_currency_fkey" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_rates" ADD CONSTRAINT "fx_rates_currency_fkey" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_profiles" ADD CONSTRAINT "import_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instruments" ADD CONSTRAINT "instruments_currency_fkey" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instruments" ADD CONSTRAINT "instruments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investment_events" ADD CONSTRAINT "investment_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investment_events" ADD CONSTRAINT "investment_events_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investment_events" ADD CONSTRAINT "investment_events_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "public"."instruments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investment_events" ADD CONSTRAINT "investment_events_cash_transaction_id_fkey" FOREIGN KEY ("cash_transaction_id") REFERENCES "public"."transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "net_worth_snapshots" ADD CONSTRAINT "net_worth_snapshots_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "net_worth_snapshots" ADD CONSTRAINT "net_worth_snapshots_base_currency_fkey" FOREIGN KEY ("base_currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD CONSTRAINT "notification_channels_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payees" ADD CONSTRAINT "payees_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payees" ADD CONSTRAINT "payees_default_category_id_fkey" FOREIGN KEY ("default_category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_occurrences" ADD CONSTRAINT "payment_occurrences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_occurrences" ADD CONSTRAINT "payment_occurrences_scheduled_payment_id_fkey" FOREIGN KEY ("scheduled_payment_id") REFERENCES "public"."scheduled_payments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_occurrences" ADD CONSTRAINT "payment_occurrences_currency_fkey" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_occurrences" ADD CONSTRAINT "payment_occurrences_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prices" ADD CONSTRAINT "prices_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "public"."instruments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_payments" ADD CONSTRAINT "scheduled_payments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_payments" ADD CONSTRAINT "scheduled_payments_currency_fkey" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_payments" ADD CONSTRAINT "scheduled_payments_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_payments" ADD CONSTRAINT "scheduled_payments_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_payments" ADD CONSTRAINT "scheduled_payments_payee_id_fkey" FOREIGN KEY ("payee_id") REFERENCES "public"."payees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tags" ADD CONSTRAINT "tags_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_splits" ADD CONSTRAINT "transaction_splits_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_splits" ADD CONSTRAINT "transaction_splits_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_tags" ADD CONSTRAINT "transaction_tags_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_tags" ADD CONSTRAINT "transaction_tags_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_payee_id_fkey" FOREIGN KEY ("payee_id") REFERENCES "public"."payees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_transfer_id_fkey" FOREIGN KEY ("transfer_id") REFERENCES "public"."transfers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_foreign_currency_fkey" FOREIGN KEY ("foreign_currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_import_batch_id_fkey" FOREIGN KEY ("import_batch_id") REFERENCES "public"."import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_id_currency_fkey" FOREIGN KEY ("account_id","currency") REFERENCES "public"."accounts"("id","currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_base_currency_fkey" FOREIGN KEY ("base_currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "valuations" ADD CONSTRAINT "valuations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "valuations" ADD CONSTRAINT "valuations_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "occ_due" ON "payment_occurrences" USING btree ("user_id","due_date") WHERE (status = 'pending'::text);--> statement-breakpoint
CREATE INDEX "tx_account_date" ON "transactions" USING btree ("account_id","posted_date") WHERE (deleted_at IS NULL);--> statement-breakpoint
CREATE INDEX "tx_category" ON "transactions" USING btree ("category_id") WHERE (deleted_at IS NULL);--> statement-breakpoint
CREATE INDEX "tx_dedupe" ON "transactions" USING btree ("user_id","dedupe_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "tx_external" ON "transactions" USING btree ("account_id","external_id") WHERE (external_id IS NOT NULL);--> statement-breakpoint
CREATE INDEX "tx_user_date" ON "transactions" USING btree ("user_id","posted_date") WHERE (deleted_at IS NULL);