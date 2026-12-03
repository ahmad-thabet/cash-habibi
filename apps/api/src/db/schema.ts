import {
  pgTable,
  check,
  timestamp,
  text,
  smallint,
  boolean,
  foreignKey,
  unique,
  uuid,
  inet,
  bigint,
  date,
  integer,
  numeric,
  jsonb,
  index,
  uniqueIndex,
  primaryKey,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const currencies = pgTable(
  'currencies',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    code: text().primaryKey().notNull(),
    name: text().notNull(),
    symbol: text(),
    minorUnit: smallint('minor_unit').notNull(),
    isActive: boolean('is_active').default(true).notNull(),
  },
  (_table) => [
    check('currencies_code_check', sql`code ~ '^[A-Z]{3}$'::text`),
    check('currencies_minor_unit_check', sql`(minor_unit >= 0) AND (minor_unit <= 4)`),
  ],
);

export const users = pgTable(
  'users',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    email: text().notNull(),
    passwordHash: text('password_hash').notNull(),
    displayName: text('display_name'),
    baseCurrency: text('base_currency').notNull(),
    locale: text().default('en').notNull(),
    timezone: text().default('Asia/Amman').notNull(),
    weekendDays: smallint('weekend_days').array().default([5, 6]).notNull(),
    weekStartsOn: smallint('week_starts_on').default(0).notNull(),
    // M7. totp_secret is encrypted with ENCRYPTION_KEY; recovery codes are stored as sha256 hashes.
    totpSecret: jsonb('totp_secret'),
    totpEnabledAt: timestamp('totp_enabled_at', { withTimezone: true, mode: 'string' }),
    totpLastStep: bigint('totp_last_step', { mode: 'number' }),
    totpRecovery: jsonb('totp_recovery'),
    providerSettings: jsonb('provider_settings').default({}).notNull(),
    // #390: off keeps amounts out of notification text (webhooks keep structured fields).
    notificationAmounts: boolean('notification_amounts').default(true).notNull(),
    // #109: the migration makes the existing owner an admin; invitees are members.
    role: text().default('admin').notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    // #110: created through SSO auto-provisioning, so it has no usable local password.
    ssoOnly: boolean('sso_only').default(false).notNull(),
    // #391: set when the first-run guide was finished or skipped.
    onboardedAt: timestamp('onboarded_at', { withTimezone: true, mode: 'string' }),
    // #392: display format for dates: ymd (ISO), dmy or mdy.
    dateFormat: text('date_format').default('ymd').notNull(),
  },
  (table) => [
    check('users_role_check', sql`role = ANY (ARRAY['admin'::text, 'member'::text])`),
    // #392: keep in sync with 0032_date_format.sql
    check('users_date_format_check', sql`"date_format" IN ('ymd','dmy','mdy')`),
    foreignKey({
      columns: [table.baseCurrency],
      foreignColumns: [currencies.code],
      name: 'users_base_currency_fkey',
    }),
    unique('users_email_key').on(table.email),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: text().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
    userAgent: text('user_agent'),
    ip: inet(),
    // #118: last request seen on this session, updated at most every few minutes.
    lastActiveAt: timestamp('last_active_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'sessions_user_id_fkey',
    }).onDelete('cascade'),
  ],
);

// #434: refresh-token sessions for native (mobile) clients. A session belongs to a
// rotation family: a presented refresh token that matches a session's previous (already
// rotated) hash means the old token was used twice, so the whole family is revoked.
export const nativeSessions = pgTable(
  'native_sessions',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    familyId: uuid('family_id').notNull(),
    deviceName: text('device_name'),
    refreshHash: text('refresh_hash').notNull(),
    previousRefreshHash: text('previous_refresh_hash'),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'native_sessions_user_id_fkey',
    }).onDelete('cascade'),
    unique('native_sessions_refresh_hash_key').on(table.refreshHash),
    index('native_sessions_user_idx').on(table.userId),
    index('native_sessions_family_idx').on(table.familyId),
    index('native_sessions_previous_refresh_hash_idx').on(table.previousRefreshHash),
  ],
);

export const payees = pgTable(
  'payees',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    name: text().notNull(),
    defaultCategoryId: uuid('default_category_id'),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'payees_user_id_fkey',
    }),
    foreignKey({
      columns: [table.defaultCategoryId],
      foreignColumns: [categories.id],
      name: 'payees_default_category_id_fkey',
    }),
    unique('payees_user_id_name_key').on(table.userId, table.name),
  ],
);

export const accounts = pgTable(
  'accounts',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    name: text().notNull(),
    type: text().notNull(),
    currency: text().notNull(),
    valuationMode: text('valuation_mode').default('transactions').notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    openingBalance: bigint('opening_balance', { mode: 'bigint' })
      .default(sql`0`)
      .notNull(),
    openingDate: date('opening_date').notNull(),
    institution: text(),
    last4: text(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    creditLimit: bigint('credit_limit', { mode: 'bigint' }),
    includeInNetWorth: boolean('include_in_net_worth').default(true).notNull(),
    // #391: demo accounts come from the one-tap demo data and go with its one-action removal.
    isDemo: boolean('is_demo').default(false).notNull(),
    isArchived: boolean('is_archived').default(false).notNull(),
    sortOrder: integer('sort_order').default(0).notNull(),
    notes: text(),
    // #113: optional loan terms. All null means the account has none.
    loanPrincipal: bigint('loan_principal', { mode: 'bigint' }),
    loanRateBp: integer('loan_rate_bp'),
    loanTermMonths: integer('loan_term_months'),
    loanPayment: bigint('loan_payment', { mode: 'bigint' }),
    loanStartDate: date('loan_start_date'),
    loanPaymentDay: smallint('loan_payment_day'),
    // #122: what a rate change does: keep the payment (term moves) or keep the term (payment moves).
    loanRateMode: text('loan_rate_mode').default('keep_payment').notNull(),
    // #397: interest convention, monthly-12 (default) or daily-365 (simple daily interest).
    loanConvention: text('loan_convention').default('monthly-12').notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'accounts_user_id_fkey',
    }),
    foreignKey({
      columns: [table.currency],
      foreignColumns: [currencies.code],
      name: 'accounts_currency_fkey',
    }),
    unique('accounts_id_currency_key').on(table.id, table.currency),
    unique('accounts_user_id_name_key').on(table.userId, table.name),
    check(
      'accounts_type_check',
      sql`type = ANY (ARRAY['cash'::text, 'checking'::text, 'savings'::text, 'credit_card'::text, 'brokerage'::text, 'crypto'::text, 'loan'::text, 'mortgage'::text, 'property'::text, 'vehicle'::text, 'precious_metal'::text, 'other_asset'::text, 'other_liability'::text])`,
    ),
    check(
      'accounts_valuation_mode_check',
      sql`valuation_mode = ANY (ARRAY['transactions'::text, 'manual'::text])`,
    ),
  ],
);

export const categories = pgTable(
  'categories',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    parentId: uuid('parent_id'),
    name: text().notNull(),
    kind: text().notNull(),
    icon: text(),
    color: text(),
    isArchived: boolean('is_archived').default(false).notNull(),
    sortOrder: integer('sort_order').default(0).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'categories_user_id_fkey',
    }),
    foreignKey({
      columns: [table.parentId],
      foreignColumns: [table.id],
      name: 'categories_parent_id_fkey',
    }),
    unique('categories_user_id_parent_id_name_key')
      .on(table.userId, table.parentId, table.name)
      .nullsNotDistinct(),
    check('categories_kind_check', sql`kind = ANY (ARRAY['income'::text, 'expense'::text])`),
  ],
);

export const tags = pgTable(
  'tags',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    name: text().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'tags_user_id_fkey',
    }),
    unique('tags_user_id_name_key').on(table.userId, table.name),
  ],
);

export const importBatches = pgTable(
  'import_batches',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    /** Null on ledger-template batches, whose rows each name their own account. */
    accountId: uuid('account_id'),
    filename: text().notNull(),
    fileSha256: text('file_sha256').notNull(),
    rowsTotal: integer('rows_total').notNull(),
    rowsImported: integer('rows_imported').notNull(),
    rowsDuplicate: integer('rows_duplicate').notNull(),
    status: text().notNull(),
    /** Parsed rows held between preview and commit; cleared on commit (ADR-0015). */
    preview: jsonb(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'import_batches_user_id_fkey',
    }),
    foreignKey({
      columns: [table.accountId],
      foreignColumns: [accounts.id],
      name: 'import_batches_account_id_fkey',
    }),
    unique('import_batches_account_id_file_sha256_key').on(table.accountId, table.fileSha256),
    check(
      'import_batches_status_check',
      sql`status = ANY (ARRAY['previewed'::text, 'committed'::text, 'reverted'::text])`,
    ),
  ],
);

export const importRules = pgTable(
  'import_rules',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    name: text().notNull(),
    enabled: boolean().default(true).notNull(),
    /** Lower wins: the first matching enabled rule by priority applies. */
    priority: integer().default(100).notNull(),
    /** CSV row field the pattern is matched against. */
    matchField: text('match_field').notNull(),
    matchType: text('match_type').notNull(),
    /** Plain-text pattern, matched case-insensitively; never a regex. */
    pattern: text().notNull(),
    /** #388: what the rule does. 'category' is the v1 behaviour and the only action imports apply. */
    action: text().default('category').notNull(),
    categoryId: uuid('category_id'),
    tagId: uuid('tag_id'),
    payeeId: uuid('payee_id'),
    /** Percent split: [{categoryId, percent}], percents are whole numbers summing to 100. */
    splitSpec: jsonb('split_spec'),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'import_rules_user_id_fkey',
    }),
    foreignKey({
      columns: [table.categoryId],
      foreignColumns: [categories.id],
      name: 'import_rules_category_id_fkey',
    }),
    foreignKey({
      columns: [table.tagId],
      foreignColumns: [tags.id],
      name: 'import_rules_tag_id_fkey',
    }),
    foreignKey({
      columns: [table.payeeId],
      foreignColumns: [payees.id],
      name: 'import_rules_payee_id_fkey',
    }),
    index('import_rules_user_enabled_priority').using(
      'btree',
      table.userId.asc().nullsLast(),
      table.enabled.asc().nullsLast(),
      table.priority.asc().nullsLast(),
    ),
    check(
      'import_rules_match_field_check',
      sql`match_field = ANY (ARRAY['description'::text, 'payee'::text])`,
    ),
    check(
      'import_rules_match_type_check',
      sql`match_type = ANY (ARRAY['contains'::text, 'starts_with'::text, 'equals'::text])`,
    ),
    check('import_rules_pattern_check', sql`length(btrim(pattern)) > 0`),
  ],
);

export const transfers = pgTable(
  'transfers',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    fxRate: numeric('fx_rate', { precision: 20, scale: 10 }).notNull(),
    rateSource: text('rate_source').default('manual').notNull(),
    notes: text(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'transfers_user_id_fkey',
    }),
    check('transfers_fx_rate_check', sql`fx_rate > (0)::numeric`),
    check(
      'transfers_rate_source_check',
      sql`rate_source = ANY (ARRAY['manual'::text, 'market'::text])`,
    ),
  ],
);

export const importProfiles = pgTable(
  'import_profiles',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    name: text().notNull(),
    format: text().notNull(),
    mapping: jsonb().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'import_profiles_user_id_fkey',
    }),
    unique('import_profiles_user_id_name_key').on(table.userId, table.name),
    check(
      'import_profiles_format_check',
      sql`format = ANY (ARRAY['csv'::text, 'xlsx'::text, 'ofx'::text])`,
    ),
  ],
);

export const transactions = pgTable(
  'transactions',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    accountId: uuid('account_id').notNull(),
    currency: text().notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    amount: bigint({ mode: 'bigint' }).notNull(),
    postedDate: date('posted_date').notNull(),
    kind: text().default('standard').notNull(),
    status: text().default('cleared').notNull(),
    payeeId: uuid('payee_id'),
    categoryId: uuid('category_id'),
    description: text(),
    notes: text(),
    transferId: uuid('transfer_id'),
    transferRole: text('transfer_role'),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    foreignAmount: bigint('foreign_amount', { mode: 'bigint' }),
    foreignCurrency: text('foreign_currency'),
    externalId: text('external_id'),
    dedupeHash: text('dedupe_hash'),
    importBatchId: uuid('import_batch_id'),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    index('tx_account_date')
      .using('btree', table.accountId.asc().nullsLast(), table.postedDate.asc().nullsLast())
      .where(sql`(deleted_at IS NULL)`),
    index('tx_category')
      .using('btree', table.categoryId.asc().nullsLast())
      .where(sql`(deleted_at IS NULL)`),
    index('tx_dedupe').using(
      'btree',
      table.userId.asc().nullsLast(),
      table.dedupeHash.asc().nullsLast(),
    ),
    uniqueIndex('tx_external')
      .using('btree', table.accountId.asc().nullsLast(), table.externalId.asc().nullsLast())
      .where(sql`(external_id IS NOT NULL)`),
    index('tx_user_date')
      .using('btree', table.userId.asc().nullsLast(), table.postedDate.asc().nullsLast())
      .where(sql`(deleted_at IS NULL)`),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'transactions_user_id_fkey',
    }),
    foreignKey({
      columns: [table.payeeId],
      foreignColumns: [payees.id],
      name: 'transactions_payee_id_fkey',
    }),
    foreignKey({
      columns: [table.categoryId],
      foreignColumns: [categories.id],
      name: 'transactions_category_id_fkey',
    }),
    foreignKey({
      columns: [table.transferId],
      foreignColumns: [transfers.id],
      name: 'transactions_transfer_id_fkey',
    }),
    foreignKey({
      columns: [table.foreignCurrency],
      foreignColumns: [currencies.code],
      name: 'transactions_foreign_currency_fkey',
    }),
    foreignKey({
      columns: [table.importBatchId],
      foreignColumns: [importBatches.id],
      name: 'transactions_import_batch_id_fkey',
    }),
    foreignKey({
      columns: [table.accountId, table.currency],
      foreignColumns: [accounts.id, accounts.currency],
      name: 'transactions_account_id_currency_fkey',
    }),
    check('transactions_amount_check', sql`amount <> 0`),
    check(
      'transactions_kind_check',
      sql`kind = ANY (ARRAY['standard'::text, 'transfer'::text, 'adjustment'::text, 'investment'::text])`,
    ),
    check(
      'transactions_status_check',
      sql`status = ANY (ARRAY['pending'::text, 'cleared'::text, 'reconciled'::text])`,
    ),
    check(
      'transactions_transfer_role_check',
      sql`transfer_role = ANY (ARRAY['out'::text, 'in'::text, 'fee'::text])`,
    ),
    check('transactions_check', sql`(transfer_id IS NULL) = (transfer_role IS NULL)`),
    check('transactions_check1', sql`(kind = 'transfer'::text) = (transfer_id IS NOT NULL)`),
    check('transactions_check2', sql`(kind <> 'transfer'::text) OR (category_id IS NULL)`),
    check('transactions_check3', sql`(foreign_amount IS NULL) = (foreign_currency IS NULL)`),
  ],
);

export const transactionSplits = pgTable(
  'transaction_splits',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    transactionId: uuid('transaction_id').notNull(),
    categoryId: uuid('category_id').notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    amount: bigint({ mode: 'bigint' }).notNull(),
    note: text(),
  },
  (table) => [
    foreignKey({
      columns: [table.transactionId],
      foreignColumns: [transactions.id],
      name: 'transaction_splits_transaction_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.categoryId],
      foreignColumns: [categories.id],
      name: 'transaction_splits_category_id_fkey',
    }),
  ],
);

export const scheduledPayments = pgTable(
  'scheduled_payments',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    name: text().notNull(),
    direction: text().notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    amount: bigint({ mode: 'bigint' }).notNull(),
    currency: text().notNull(),
    isEstimate: boolean('is_estimate').default(false).notNull(),
    accountId: uuid('account_id'),
    categoryId: uuid('category_id'),
    payeeId: uuid('payee_id'),
    // When set, settled occurrences post repayment entries to this person's ledger.
    counterpartyId: uuid('counterparty_id'),
    frequency: text().notNull(),
    intervalCount: smallint('interval_count').default(1).notNull(),
    byMonthDay: smallint('by_month_day'),
    byWeekday: smallint('by_weekday'),
    byMonth: smallint('by_month'),
    startDate: date('start_date').notNull(),
    endDate: date('end_date'),
    maxOccurrences: integer('max_occurrences'),
    weekendAdjustment: text('weekend_adjustment').default('none').notNull(),
    remindDaysBefore: smallint('remind_days_before').default(3).notNull(),
    autoMatch: boolean('auto_match').default(true).notNull(),
    matchTolerancePct: numeric('match_tolerance_pct', { precision: 5, scale: 2 })
      .default('0')
      .notNull(),
    matchWindowDays: smallint('match_window_days').default(5).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    notes: text(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'scheduled_payments_user_id_fkey',
    }),
    foreignKey({
      columns: [table.currency],
      foreignColumns: [currencies.code],
      name: 'scheduled_payments_currency_fkey',
    }),
    foreignKey({
      columns: [table.accountId],
      foreignColumns: [accounts.id],
      name: 'scheduled_payments_account_id_fkey',
    }),
    foreignKey({
      columns: [table.categoryId],
      foreignColumns: [categories.id],
      name: 'scheduled_payments_category_id_fkey',
    }),
    foreignKey({
      columns: [table.payeeId],
      foreignColumns: [payees.id],
      name: 'scheduled_payments_payee_id_fkey',
    }),
    foreignKey({
      columns: [table.counterpartyId],
      foreignColumns: [counterparties.id],
      name: 'scheduled_payments_counterparty_id_fkey',
    }),
    check(
      'scheduled_payments_direction_check',
      sql`direction = ANY (ARRAY['expense'::text, 'income'::text])`,
    ),
    check('scheduled_payments_amount_check', sql`amount > 0`),
    check(
      'scheduled_payments_frequency_check',
      sql`frequency = ANY (ARRAY['once'::text, 'daily'::text, 'weekly'::text, 'monthly'::text, 'yearly'::text])`,
    ),
    check('scheduled_payments_interval_count_check', sql`interval_count >= 1`),
    check(
      'scheduled_payments_by_month_day_check',
      sql`((by_month_day >= '-1'::integer) AND (by_month_day <= 31)) AND (by_month_day <> 0)`,
    ),
    check('scheduled_payments_by_weekday_check', sql`(by_weekday >= 0) AND (by_weekday <= 6)`),
    check('scheduled_payments_by_month_check', sql`(by_month >= 1) AND (by_month <= 12)`),
    check(
      'scheduled_payments_weekend_adjustment_check',
      sql`weekend_adjustment = ANY (ARRAY['none'::text, 'previous_business_day'::text, 'next_business_day'::text])`,
    ),
  ],
);

export const paymentOccurrences = pgTable(
  'payment_occurrences',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    scheduledPaymentId: uuid('scheduled_payment_id').notNull(),
    dueDate: date('due_date').notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    expectedAmount: bigint('expected_amount', { mode: 'bigint' }).notNull(),
    currency: text().notNull(),
    isOverridden: boolean('is_overridden').default(false).notNull(),
    status: text().default('pending').notNull(),
    transactionId: uuid('transaction_id'),
    paidOn: date('paid_on'),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    actualAmount: bigint('actual_amount', { mode: 'bigint' }),
    matchedBy: text('matched_by'),
    matchScore: numeric('match_score', { precision: 4, scale: 3 }),
    needsReview: boolean('needs_review').default(false).notNull(),
    skippedReason: text('skipped_reason'),
  },
  (table) => [
    index('occ_due')
      .using('btree', table.userId.asc().nullsLast(), table.dueDate.asc().nullsLast())
      .where(sql`(status = 'pending'::text)`),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'payment_occurrences_user_id_fkey',
    }),
    foreignKey({
      columns: [table.scheduledPaymentId],
      foreignColumns: [scheduledPayments.id],
      name: 'payment_occurrences_scheduled_payment_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.currency],
      foreignColumns: [currencies.code],
      name: 'payment_occurrences_currency_fkey',
    }),
    foreignKey({
      columns: [table.transactionId],
      foreignColumns: [transactions.id],
      name: 'payment_occurrences_transaction_id_fkey',
    }),
    unique('payment_occurrences_scheduled_payment_id_due_date_key').on(
      table.scheduledPaymentId,
      table.dueDate,
    ),
    unique('payment_occurrences_transaction_id_key').on(table.transactionId),
    check('payment_occurrences_expected_amount_check', sql`expected_amount > 0`),
    check(
      'payment_occurrences_status_check',
      sql`status = ANY (ARRAY['pending'::text, 'paid'::text, 'skipped'::text])`,
    ),
    check(
      'payment_occurrences_matched_by_check',
      sql`matched_by = ANY (ARRAY['manual'::text, 'auto'::text, 'created'::text])`,
    ),
    check('payment_occurrences_check', sql`(status = 'paid'::text) = (transaction_id IS NOT NULL)`),
  ],
);

export const investmentEvents = pgTable(
  'investment_events',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    accountId: uuid('account_id').notNull(),
    instrumentId: uuid('instrument_id').notNull(),
    type: text().notNull(),
    tradeDate: date('trade_date').notNull(),
    quantity: numeric({ precision: 28, scale: 10 }),
    splitRatio: numeric('split_ratio', { precision: 20, scale: 10 }),
    unitPrice: numeric('unit_price', { precision: 28, scale: 10 }),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    grossAmount: bigint('gross_amount', { mode: 'bigint' }),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    feeAmount: bigint('fee_amount', { mode: 'bigint' })
      .default(sql`0`)
      .notNull(),
    fxRate: numeric('fx_rate', { precision: 20, scale: 10 }),
    cashTransactionId: uuid('cash_transaction_id'),
    notes: text(),
    /** #115: specific-lot picks for a sell, [{lot, quantity}]. Null means no allocation (FIFO fallback). */
    lotAllocations: jsonb('lot_allocations').$type<{ lot: number; quantity: string }[] | null>(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'investment_events_user_id_fkey',
    }),
    foreignKey({
      columns: [table.accountId],
      foreignColumns: [accounts.id],
      name: 'investment_events_account_id_fkey',
    }),
    foreignKey({
      columns: [table.instrumentId],
      foreignColumns: [instruments.id],
      name: 'investment_events_instrument_id_fkey',
    }),
    foreignKey({
      columns: [table.cashTransactionId],
      foreignColumns: [transactions.id],
      name: 'investment_events_cash_transaction_id_fkey',
    }),
    unique('investment_events_cash_transaction_id_key').on(table.cashTransactionId),
    check(
      'investment_events_type_check',
      sql`type = ANY (ARRAY['buy'::text, 'sell'::text, 'dividend'::text, 'split'::text, 'fee'::text, 'transfer_in'::text, 'transfer_out'::text, 'opening_position'::text])`,
    ),
    check('investment_events_quantity_check', sql`(quantity IS NULL) OR (quantity > (0)::numeric)`),
    check(
      'investment_events_split_ratio_check',
      sql`(split_ratio IS NULL) OR (split_ratio > (0)::numeric)`,
    ),
  ],
);

export const instruments = pgTable(
  'instruments',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id'),
    symbol: text().notNull(),
    name: text().notNull(),
    type: text().notNull(),
    currency: text().notNull(),
    exchange: text(),
    priceSource: text('price_source'),
    sourceSymbol: text('source_symbol'),
  },
  (table) => [
    foreignKey({
      columns: [table.currency],
      foreignColumns: [currencies.code],
      name: 'instruments_currency_fkey',
    }),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'instruments_user_id_fkey',
    }),
    unique('instruments_user_id_symbol_exchange_key')
      .on(table.userId, table.symbol, table.exchange)
      .nullsNotDistinct(),
    check(
      'instruments_type_check',
      sql`type = ANY (ARRAY['stock'::text, 'etf'::text, 'fund'::text, 'bond'::text, 'crypto'::text, 'commodity'::text, 'other'::text])`,
    ),
    check(
      'instruments_price_source_check',
      sql`price_source = ANY (ARRAY['yahoo'::text, 'coingecko'::text, 'manual'::text])`,
    ),
  ],
);

export const valuations = pgTable(
  'valuations',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    accountId: uuid('account_id').notNull(),
    valuedOn: date('valued_on').notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    value: bigint({ mode: 'bigint' }).notNull(),
    notes: text(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'valuations_user_id_fkey',
    }),
    foreignKey({
      columns: [table.accountId],
      foreignColumns: [accounts.id],
      name: 'valuations_account_id_fkey',
    }),
    unique('valuations_account_id_valued_on_key').on(table.accountId, table.valuedOn),
  ],
);

export const netWorthSnapshots = pgTable(
  'net_worth_snapshots',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    asOf: date('as_of').notNull(),
    baseCurrency: text('base_currency').notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    assets: bigint({ mode: 'bigint' }).notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    liabilities: bigint({ mode: 'bigint' }).notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    netWorth: bigint('net_worth', { mode: 'bigint' }).notNull(),
    breakdown: jsonb().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'net_worth_snapshots_user_id_fkey',
    }),
    foreignKey({
      columns: [table.baseCurrency],
      foreignColumns: [currencies.code],
      name: 'net_worth_snapshots_base_currency_fkey',
    }),
    unique('net_worth_snapshots_user_id_as_of_base_currency_key').on(
      table.userId,
      table.asOf,
      table.baseCurrency,
    ),
  ],
);

export const budgets = pgTable(
  'budgets',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    categoryId: uuid('category_id').notNull(),
    currency: text().notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    amount: bigint({ mode: 'bigint' }).notNull(),
    period: text().default('monthly').notNull(),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on'),
    rollover: boolean().default(false).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'budgets_user_id_fkey',
    }),
    foreignKey({
      columns: [table.categoryId],
      foreignColumns: [categories.id],
      name: 'budgets_category_id_fkey',
    }),
    foreignKey({
      columns: [table.currency],
      foreignColumns: [currencies.code],
      name: 'budgets_currency_fkey',
    }),
    check('budgets_amount_check', sql`amount > 0`),
    check('budgets_period_check', sql`period = 'monthly'::text`),
  ],
);

export const balanceAssertions = pgTable(
  'balance_assertions',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    accountId: uuid('account_id').notNull(),
    asOf: date('as_of').notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    balance: bigint({ mode: 'bigint' }).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.accountId],
      foreignColumns: [accounts.id],
      name: 'balance_assertions_account_id_fkey',
    }),
    unique('balance_assertions_account_id_as_of_key').on(table.accountId, table.asOf),
  ],
);

export const attachments = pgTable(
  'attachments',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    transactionId: uuid('transaction_id').notNull(),
    storageKey: text('storage_key').notNull(),
    mime: text().notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text().notNull(),
    filename: text().default('attachment').notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'attachments_user_id_fkey',
    }),
    foreignKey({
      columns: [table.transactionId],
      foreignColumns: [transactions.id],
      name: 'attachments_transaction_id_fkey',
    }).onDelete('cascade'),
  ],
);

export const notificationChannels = pgTable(
  'notification_channels',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    type: text().notNull(),
    config: jsonb().notNull(),
    isActive: boolean('is_active').default(true).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'notification_channels_user_id_fkey',
    }),
    check(
      'notification_channels_type_check',
      sql`type = ANY (ARRAY['email'::text, 'webhook'::text, 'ntfy'::text])`,
    ),
  ],
);

export const auditLog = pgTable(
  'audit_log',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    action: text().notNull(),
    before: jsonb(),
    after: jsonb(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'audit_log_user_id_fkey',
    }),
    check(
      'audit_log_action_check',
      sql`action = ANY (ARRAY['create'::text, 'update'::text, 'delete'::text, 'link'::text, 'unlink'::text])`,
    ),
  ],
);

export const transactionTags = pgTable(
  'transaction_tags',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    transactionId: uuid('transaction_id').notNull(),
    tagId: uuid('tag_id').notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.transactionId],
      foreignColumns: [transactions.id],
      name: 'transaction_tags_transaction_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.tagId],
      foreignColumns: [tags.id],
      name: 'transaction_tags_tag_id_fkey',
    }).onDelete('cascade'),
    primaryKey({ columns: [table.transactionId, table.tagId], name: 'transaction_tags_pkey' }),
  ],
);

export const prices = pgTable(
  'prices',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    instrumentId: uuid('instrument_id').notNull(),
    priceDate: date('price_date').notNull(),
    close: numeric({ precision: 28, scale: 10 }).notNull(),
    source: text().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.instrumentId],
      foreignColumns: [instruments.id],
      name: 'prices_instrument_id_fkey',
    }).onDelete('cascade'),
    primaryKey({ columns: [table.instrumentId, table.priceDate], name: 'prices_pkey' }),
  ],
);

export const fxRates = pgTable(
  'fx_rates',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    currency: text().notNull(),
    rateDate: date('rate_date').notNull(),
    perUsd: numeric('per_usd', { precision: 20, scale: 10 }).notNull(),
    source: text().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.currency],
      foreignColumns: [currencies.code],
      name: 'fx_rates_currency_fkey',
    }),
    primaryKey({ columns: [table.currency, table.rateDate], name: 'fx_rates_pkey' }),
    check('fx_rates_per_usd_check', sql`per_usd > (0)::numeric`),
    check(
      'fx_rates_source_check',
      sql`source = ANY (ARRAY['frankfurter'::text, 'erapi'::text, 'peg'::text, 'manual'::text])`,
    ),
  ],
);

/** M9: cadence guard for the scheduled jobs. One row per (job, user); the hourly tick runs a job only when its interval has elapsed since last_run_at. #401: last error + time, so the settings page can show what failed and when. */
export const jobState = pgTable(
  'job_state',
  {
    name: text().notNull(),
    userId: uuid('user_id').notNull(),
    // null until the first success: a failed first run must not push out the cadence guard.
    lastRunAt: timestamp('last_run_at', { withTimezone: true, mode: 'string' }),
    lastError: text('last_error'),
    lastErrorAt: timestamp('last_error_at', { withTimezone: true, mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'job_state_user_id_fkey',
    }).onDelete('cascade'),
    primaryKey({ columns: [table.name, table.userId], name: 'job_state_pkey' }),
    check(
      'job_state_name_check',
      sql`name = ANY (ARRAY['fx_refresh'::text, 'price_refresh'::text, 'reminders'::text])`,
    ),
  ],
);

/** M7: one row per reminder already sent, so the hourly job never repeats itself. */
export const reminderLog = pgTable(
  'reminder_log',
  {
    occurrenceId: uuid('occurrence_id').notNull(),
    kind: text().notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.occurrenceId],
      foreignColumns: [paymentOccurrences.id],
      name: 'reminder_log_occurrence_id_fkey',
    }).onDelete('cascade'),
    primaryKey({ columns: [table.occurrenceId, table.kind], name: 'reminder_log_pkey' }),
    check('reminder_log_kind_check', sql`kind = ANY (ARRAY['before'::text, 'due'::text])`),
  ],
);

/** Report builder: a saved report definition (measure, grouping, range, filters, view), reusable from the Reports page. */
export const savedReports = pgTable(
  'saved_reports',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    name: text().notNull(),
    definition: jsonb().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'saved_reports_user_id_fkey',
    }).onDelete('cascade'),
    unique('saved_reports_user_id_name_key').on(table.userId, table.name),
  ],
);

/** People ledger: someone the user lends to, borrows from or gifts (family, friends). */
export const counterparties = pgTable(
  'counterparties',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    name: text().notNull(),
    notes: text(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'counterparties_user_id_fkey',
    }).onDelete('cascade'),
    unique('counterparties_user_id_name_key').on(table.userId, table.name),
  ],
);

/**
 * Split-the-bill (#328): one bill split across people. `payerCounterpartyId` null means the user paid;
 * `transactionId` links the expense the bill came from (unlinked, never deleted, when it goes away).
 */
export const bills = pgTable(
  'bills',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    title: text().notNull(),
    currency: text().notNull(),
    totalMinor: bigint('total_minor', { mode: 'bigint' }).notNull(),
    splitMode: text('split_mode').notNull(),
    paidAt: date('paid_at').notNull(),
    payerCounterpartyId: uuid('payer_counterparty_id'),
    transactionId: uuid('transaction_id'),
    note: text(),
  },
  (table) => [
    index('bills_user_paid_at').using('btree', table.userId.asc().nullsLast(), table.paidAt.asc().nullsLast()),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'bills_user_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.currency],
      foreignColumns: [currencies.code],
      name: 'bills_currency_fkey',
    }),
    foreignKey({
      columns: [table.payerCounterpartyId],
      foreignColumns: [counterparties.id],
      name: 'bills_payer_counterparty_id_fkey',
    }),
    foreignKey({
      columns: [table.transactionId],
      foreignColumns: [transactions.id],
      name: 'bills_transaction_id_fkey',
    }).onDelete('set null'),
    check(
      'bills_split_mode_check',
      sql`split_mode = ANY (ARRAY['equal'::text, 'exact'::text, 'percent'::text])`,
    ),
    check('bills_total_minor_check', sql`total_minor > 0`),
  ],
);

/**
 * One participant's share of a bill (#328). `counterpartyId` null is the user's own share, which never
 * creates a ledger entry. `inputValue` is the exact amount in minor units (exact mode) or the percentage
 * in basis points (percent mode); null for equal. `position` is the display order: the last share absorbs
 * the rounding remainder.
 */
export const billShares = pgTable(
  'bill_shares',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    billId: uuid('bill_id').notNull(),
    counterpartyId: uuid('counterparty_id'),
    inputValue: bigint('input_value', { mode: 'bigint' }),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    position: integer('position').notNull(),
  },
  (table) => [
    index('bill_shares_counterparty_id').using('btree', table.counterpartyId.asc().nullsLast()),
    foreignKey({
      columns: [table.billId],
      foreignColumns: [bills.id],
      name: 'bill_shares_bill_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.counterpartyId],
      foreignColumns: [counterparties.id],
      name: 'bill_shares_counterparty_id_fkey',
    }).onDelete('cascade'),
    unique('bill_shares_bill_id_counterparty_id_key').on(table.billId, table.counterpartyId),
    uniqueIndex('bill_shares_one_self').on(table.billId).where(sql`counterparty_id is null`),
    check('bill_shares_amount_minor_check', sql`amount_minor >= 0`),
  ],
);

/**
 * One IOU event with a person. Kinds: lend / borrow open a debt; repay_sent / repay_received settle one;
 * gift_sent / gift_received are record-keeping only and never move the balance.
 */
export const peopleEntries = pgTable(
  'people_entries',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    counterpartyId: uuid('counterparty_id').notNull(),
    kind: text().notNull(),
    amount: bigint({ mode: 'bigint' }).notNull(),
    currency: text().notNull(),
    date: date().notNull(),
    notes: text(),
    transactionId: uuid('transaction_id'),
    // Set when a settled scheduled-payment occurrence created this entry (removed again on unlink).
    occurrenceId: uuid('occurrence_id'),
    // #328: set when a bill share created this entry (the entry goes away with the share).
    billShareId: uuid('bill_share_id'),
  },
  (table) => [
    index('people_entries_counterparty_date').using(
      'btree',
      table.counterpartyId.asc().nullsLast(),
      table.date.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'people_entries_user_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.counterpartyId],
      foreignColumns: [counterparties.id],
      name: 'people_entries_counterparty_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.currency],
      foreignColumns: [currencies.code],
      name: 'people_entries_currency_fkey',
    }),
    foreignKey({
      columns: [table.transactionId],
      foreignColumns: [transactions.id],
      name: 'people_entries_transaction_id_fkey',
    }),
    foreignKey({
      columns: [table.occurrenceId],
      foreignColumns: [paymentOccurrences.id],
      name: 'people_entries_occurrence_id_fkey',
    }),
    foreignKey({
      columns: [table.billShareId],
      foreignColumns: [billShares.id],
      name: 'people_entries_bill_share_id_fkey',
    }).onDelete('cascade'),
    // A share materializes at most one ledger entry.
    uniqueIndex('people_entries_bill_share_id_key').on(table.billShareId),
    check(
      'people_entries_kind_check',
      sql`kind = ANY (ARRAY['lend'::text, 'borrow'::text, 'repay_sent'::text, 'repay_received'::text, 'gift_sent'::text, 'gift_received'::text])`,
    ),
    check('people_entries_amount_check', sql`amount > 0`),
  ],
);

export const userCurrencies = pgTable(
  'user_currencies',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    userId: uuid('user_id').notNull(),
    code: text().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'user_currencies_user_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.code],
      foreignColumns: [currencies.code],
      name: 'user_currencies_code_fkey',
    }),
    primaryKey({ columns: [table.userId, table.code], name: 'user_currencies_pkey' }),
  ],
);

/** Budget alerts (#96): per-user opt-in settings. A missing row means "never accepted": nothing fires. */
export const budgetAlertSettings = pgTable(
  'budget_alert_settings',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    userId: uuid('user_id').primaryKey().notNull(),
    enabled: boolean().default(false).notNull(),
    /** Percent-of-available thresholds, e.g. {80,100}. */
    thresholds: integer().array().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'budget_alert_settings_user_id_fkey',
    }).onDelete('cascade'),
  ],
);

/** De-duplication log: one row per budget, month and threshold already delivered. Threshold 0 = "could not be evaluated". */
export const budgetAlertLog = pgTable(
  'budget_alert_log',
  {
    /** createdAt is when the alert was delivered. */
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    userId: uuid('user_id').notNull(),
    budgetId: uuid('budget_id').notNull(),
    month: date({ mode: 'string' }).notNull(),
    threshold: integer().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'budget_alert_log_user_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.budgetId],
      foreignColumns: [budgets.id],
      name: 'budget_alert_log_budget_id_fkey',
    }).onDelete('cascade'),
    primaryKey({
      columns: [table.budgetId, table.month, table.threshold],
      name: 'budget_alert_log_pkey',
    }),
    check('budget_alert_log_threshold_check', sql`threshold >= 0 AND threshold <= 1000`),
  ],
);

/** Recurring-payment suggestions the user dismissed (#102). Keyed by payee and currency. */
export const dismissedRecurring = pgTable(
  'dismissed_recurring',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    userId: uuid('user_id').notNull(),
    payeeId: uuid('payee_id').notNull(),
    currency: text().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'dismissed_recurring_user_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.payeeId],
      foreignColumns: [payees.id],
      name: 'dismissed_recurring_payee_id_fkey',
    }).onDelete('cascade'),
    primaryKey({
      columns: [table.userId, table.payeeId, table.currency],
      name: 'dismissed_recurring_pkey',
    }),
  ],
);

/** #100: in-app backup settings (one row per user). The passphrase is stored encrypted with ENCRYPTION_KEY, never returned. */
export const backupSettings = pgTable(
  'backup_settings',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    userId: uuid('user_id').primaryKey().notNull(),
    enabled: boolean().default(false).notNull(),
    frequency: text().default('daily').notNull(),
    retention: integer().default(7).notNull(),
    directory: text().default('').notNull(),
    encrypt: boolean().default(true).notNull(),
    passphrase: jsonb(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'backup_settings_user_id_fkey',
    }).onDelete('cascade'),
    check(
      'backup_settings_frequency_check',
      sql`frequency = ANY (ARRAY['daily'::text, 'weekly'::text])`,
    ),
    check('backup_settings_retention_check', sql`retention >= 1 AND retention <= 365`),
  ],
);

/** #100: history of backup attempts (status, size, failure reason). */
export const backupRuns = pgTable(
  'backup_runs',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    kind: text().notNull(),
    status: text().notNull(),
    fileName: text('file_name'),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    encrypted: boolean().default(true).notNull(),
    error: text(),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'string' }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'backup_runs_user_id_fkey',
    }).onDelete('cascade'),
    check(
      'backup_runs_kind_check',
      sql`kind = ANY (ARRAY['scheduled'::text, 'manual'::text, 'safety'::text])`,
    ),
    check('backup_runs_status_check', sql`status = ANY (ARRAY['ok'::text, 'failed'::text])`),
    index('backup_runs_user_started_idx').on(table.userId, table.startedAt),
  ],
);

/** #101: one bulk edit (category, tags, payee) with what it changed, so it can be undone. */
export const savedFilters = pgTable(
  'saved_filters',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    name: text().notNull(),
    filters: jsonb().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'saved_filters_user_id_fkey',
    }).onDelete('cascade'),
    uniqueIndex('saved_filters_user_id_name_key').on(table.userId, table.name),
  ],
);

export const bulkEditBatches = pgTable(
  'bulk_edit_batches',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    changes: jsonb().notNull(),
    status: text().default('applied').notNull(),
    updatedCount: integer('updated_count').notNull(),
    skippedCount: integer('skipped_count').notNull(),
    undoneAt: timestamp('undone_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'bulk_edit_batches_user_id_fkey',
    }).onDelete('cascade'),
    check(
      'bulk_edit_batches_status_check',
      sql`status = ANY (ARRAY['applied'::text, 'undone'::text])`,
    ),
    index('bulk_edit_batches_user_created_idx').on(table.userId, table.createdAt),
  ],
);

/** #101: the before-values of each transaction a bulk edit touched, and its updated_at right after the edit. */
export const bulkEditItems = pgTable(
  'bulk_edit_items',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    batchId: uuid('batch_id').notNull(),
    transactionId: uuid('transaction_id').notNull(),
    before: jsonb().notNull(),
    afterUpdatedAt: timestamp('after_updated_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.batchId],
      foreignColumns: [bulkEditBatches.id],
      name: 'bulk_edit_items_batch_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.transactionId],
      foreignColumns: [transactions.id],
      name: 'bulk_edit_items_transaction_id_fkey',
    }).onDelete('cascade'),
    primaryKey({ columns: [table.batchId, table.transactionId], name: 'bulk_edit_items_pkey' }),
  ],
);

/** #105: a savings goal. Progress comes from the linked accounts' balances, converted at read time. */
export const savingsGoals = pgTable(
  'savings_goals',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    name: text().notNull(),
    targetAmount: bigint('target_amount', { mode: 'bigint' }).notNull(),
    currency: text().notNull(),
    targetDate: date('target_date'),
    isArchived: boolean('is_archived').default(false).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'savings_goals_user_id_fkey',
    }),
    check('savings_goals_target_positive', sql`target_amount > 0`),
    index('savings_goals_user_idx').on(table.userId),
  ],
);

export const savingsGoalAccounts = pgTable(
  'savings_goal_accounts',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    goalId: uuid('goal_id').notNull(),
    accountId: uuid('account_id').notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.goalId],
      foreignColumns: [savingsGoals.id],
      name: 'savings_goal_accounts_goal_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.accountId],
      foreignColumns: [accounts.id],
      name: 'savings_goal_accounts_account_id_fkey',
    }),
    primaryKey({ columns: [table.goalId, table.accountId], name: 'savings_goal_accounts_pkey' }),
  ],
);

/** #109: single-use invite links. Only the sha256 of the token is stored. */
export const userInvites = pgTable(
  'user_invites',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    tokenHash: text('token_hash').notNull(),
    email: text().notNull(),
    role: text().default('member').notNull(),
    createdBy: uuid('created_by').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true, mode: 'string' }),
    usedBy: uuid('used_by'),
  },
  (table) => [
    unique('user_invites_token_hash_key').on(table.tokenHash),
    check('user_invites_role_check', sql`role = ANY (ARRAY['admin'::text, 'member'::text])`),
    foreignKey({
      columns: [table.createdBy],
      foreignColumns: [users.id],
      name: 'user_invites_created_by_fkey',
    }),
    foreignKey({
      columns: [table.usedBy],
      foreignColumns: [users.id],
      name: 'user_invites_used_by_fkey',
    }),
  ],
);

/** #109: who created, deactivated, reactivated or changed the role of whom. No data content. */
export const adminActions = pgTable(
  'admin_actions',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    actorId: uuid('actor_id').notNull(),
    action: text().notNull(),
    targetEmail: text('target_email').notNull(),
    detail: text(),
  },
  (table) => [
    foreignKey({
      columns: [table.actorId],
      foreignColumns: [users.id],
      name: 'admin_actions_actor_id_fkey',
    }),
    index('admin_actions_created_idx').on(table.createdAt),
  ],
);

/** #110: a linked SSO identity. Accounts link by issuer plus subject, never by email alone. */
export const authIdentities = pgTable(
  'auth_identities',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    issuer: text().notNull(),
    subject: text().notNull(),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    unique('auth_identities_issuer_subject_key').on(table.issuer, table.subject),
    index('auth_identities_user_idx').on(table.userId),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'auth_identities_user_id_fkey',
    }).onDelete('cascade'),
  ],
);

/** #110: the single instance-wide SSO provider (one row, id = 1). The client secret is encrypted. */
export const authSettings = pgTable(
  'auth_settings',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: smallint().primaryKey().notNull(),
    issuer: text().notNull(),
    clientId: text('client_id').notNull(),
    clientSecret: jsonb('client_secret').notNull(),
    scopes: text().default('openid email profile').notNull(),
    buttonLabel: text('button_label').default('SSO').notNull(),
    autoProvision: boolean('auto_provision').default(true).notNull(),
    allowedEmailDomain: text('allowed_email_domain'),
    localLoginDisabled: boolean('local_login_disabled').default(false).notNull(),
  },
  () => [check('auth_settings_single_row', sql`id = 1`)],
);

/** #111: personal access tokens. Only the sha256 of the token is stored; `prefix` is the first characters, for the list. */
export const accessTokens = pgTable(
  'access_tokens',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    name: text().notNull(),
    tokenHash: text('token_hash').notNull(),
    prefix: text().notNull(),
    scope: text().default('read').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true, mode: 'string' }),
    revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    unique('access_tokens_token_hash_key').on(table.tokenHash),
    index('access_tokens_user_idx').on(table.userId),
    check('access_tokens_scope_check', sql`scope = ANY (ARRAY['read'::text, 'write'::text])`),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'access_tokens_user_id_fkey',
    }).onDelete('cascade'),
  ],
);

/** #114: a user's chosen extra dashboard widgets, in order. No row means the default dashboard. */
export const dashboardLayouts = pgTable(
  'dashboard_layouts',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    userId: uuid('user_id').primaryKey().notNull(),
    widgets: jsonb().$type<string[]>().default([]).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'dashboard_layouts_user_id_fkey',
    }).onDelete('cascade'),
  ],
);

/** #115: how cost basis is calculated, per user, with optional per-account overrides. No row = average. */
export const costBasisSettings = pgTable(
  'cost_basis_settings',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    userId: uuid('user_id').primaryKey().notNull(),
    defaultMethod: text('default_method').default('average').notNull(),
    accountOverrides: jsonb('account_overrides')
      .$type<Record<string, string>>()
      .default({})
      .notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'cost_basis_settings_user_id_fkey',
    }).onDelete('cascade'),
    check(
      'cost_basis_settings_method_check',
      sql`default_method = ANY (ARRAY['average'::text, 'fifo'::text, 'specific'::text])`,
    ),
  ],
);

/** #112: outgoing webhooks. The signing secret is encrypted with the owner's key and shown once. */
export const webhooks = pgTable(
  'webhooks',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    url: text().notNull(),
    secret: jsonb().notNull(),
    events: jsonb().$type<string[]>().default([]).notNull(),
    enabled: boolean().default(true).notNull(),
    consecutiveFailures: integer('consecutive_failures').default(0).notNull(),
    disabledReason: text('disabled_reason'),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'webhooks_user_id_fkey',
    }).onDelete('cascade'),
    index('webhooks_user_id_idx').on(table.userId),
  ],
);

/** #112: delivery log. Only the last 50 per webhook are kept. */
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    webhookId: uuid('webhook_id').notNull(),
    userId: uuid('user_id').notNull(),
    event: text().notNull(),
    status: text().notNull(),
    responseCode: integer('response_code'),
    durationMs: integer('duration_ms').notNull(),
    attempts: integer().notNull(),
    error: text(),
  },
  (table) => [
    foreignKey({
      columns: [table.webhookId],
      foreignColumns: [webhooks.id],
      name: 'webhook_deliveries_webhook_id_fkey',
    }).onDelete('cascade'),
    index('webhook_deliveries_webhook_idx').on(table.webhookId, table.createdAt),
    check('webhook_deliveries_status_check', sql`status = ANY (ARRAY['ok'::text, 'failed'::text])`),
  ],
);

/** #122: dated rate changes for a variable-rate loan. No rows means the loan keeps its initial rate. */
export const loanRateChanges = pgTable(
  'loan_rate_changes',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    accountId: uuid('account_id').notNull(),
    effectiveDate: date('effective_date').notNull(),
    annualRateBp: integer('annual_rate_bp').notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.accountId],
      foreignColumns: [accounts.id],
      name: 'loan_rate_changes_account_id_fkey',
    }).onDelete('cascade'),
    unique('loan_rate_changes_account_date_key').on(table.accountId, table.effectiveDate),
    check('loan_rate_changes_rate_check', sql`annual_rate_bp >= 0 AND annual_rate_bp <= 100000`),
  ],
);

/** #118: authentication and security history per user, kept 90 days. The IP is shown only to the user it belongs to. */
export const securityEvents = pgTable(
  'security_events',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    kind: text().notNull(),
    userAgent: text('user_agent'),
    ip: inet(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'security_events_user_id_fkey',
    }).onDelete('cascade'),
    index('security_events_user_created_idx').on(table.userId, table.createdAt),
    check(
      'security_events_kind_check',
      sql`kind = ANY (ARRAY['login'::text, 'sso_login'::text, 'login_failed'::text, 'totp_enabled'::text, 'totp_disabled'::text, 'token_created'::text, 'token_revoked'::text, 'session_revoked'::text, 'sessions_revoked'::text, 'forced_sign_out'::text])`,
    ),
  ],
);

/**
 * #117: activity log. Rows are written by database triggers in the same transaction as the change, so the log can
 * never disagree with the data. Only changed columns are kept. Derived history: dropping it is safe.
 */
export const activityLog = pgTable(
  'activity_log',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    action: text().notNull(),
    /** 'user' or 'import'. Bulk edits, tokens and jobs are not told apart yet. */
    actor: text().default('user').notNull(),
    /** The import batch for actor 'import'. */
    actorRef: uuid('actor_ref'),
    before: jsonb(),
    after: jsonb(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'activity_log_user_id_fkey',
    }).onDelete('cascade'),
    index('activity_log_user_created_idx').on(table.userId, table.createdAt),
    index('activity_log_created_idx').on(table.createdAt),
    check(
      'activity_log_action_check',
      sql`action = ANY (ARRAY['create'::text, 'update'::text, 'delete'::text])`,
    ),
    check('activity_log_actor_check', sql`actor = ANY (ARRAY['user'::text, 'import'::text])`),
  ],
);

/** #116: read-only access to one account for another user on the same server. Revocable at any time, optional expiry. */
export const accountShares = pgTable(
  'account_shares',
  {
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    id: uuid().primaryKey().notNull(),
    accountId: uuid('account_id').notNull(),
    ownerId: uuid('owner_id').notNull(),
    granteeId: uuid('grantee_id').notNull(),
    includeNotes: boolean('include_notes').default(false).notNull(),
    includeAttachments: boolean('include_attachments').default(false).notNull(),
    expiresOn: date('expires_on'),
    revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    foreignKey({
      columns: [table.accountId],
      foreignColumns: [accounts.id],
      name: 'account_shares_account_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.ownerId],
      foreignColumns: [users.id],
      name: 'account_shares_owner_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.granteeId],
      foreignColumns: [users.id],
      name: 'account_shares_grantee_id_fkey',
    }).onDelete('cascade'),
    uniqueIndex('account_shares_active_key')
      .on(table.accountId, table.granteeId)
      .where(sql`revoked_at IS NULL`),
    index('account_shares_grantee_idx').on(table.granteeId),
    check('account_shares_not_self_check', sql`owner_id <> grantee_id`),
  ],
);
