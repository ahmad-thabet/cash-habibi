Personal Finance Tracker: Final Implementation Plan
Handoff spec for an implementing AI. Working name: ledger (placeholder). Self-hosted, multi-currency, open-source-ready.
0. How to use this document
    •    This is the source of truth. Follow the decisions in it. If something is ambiguous, pick the simplest option consistent with section 1 and record it in /docs/decisions/ as a short ADR.
    •    Build in the milestone order of section 13. Do not start a milestone before the previous one passes its acceptance criteria.
    •    Never use floating point for money. Never store a converted amount in place of an original amount.
    •    Every behavior in sections 4, 6 and 7 needs unit tests before the UI that depends on it.
1. Scope
Goal: one app to track everything about the owner's money.
In scope
    1    Bank accounts, cash wallets, credit cards, loans.
    2    Investments (stocks, ETFs, funds, crypto), positions and P/L.
    3    Wealth: net worth over time, manual assets (property, car, gold) and liabilities.
    4    Expenses and income of all types: categories, tags, payees, splits.
    5    Future payments: recurring and one-off, each confirmed as paid by linking to a real transaction.
    6    Multi-currency. Defaults: JOD, USD, ILS (NIS). Any ISO 4217 currency must work.
Non-goals for v1: live bank APIs, tax filing, multi-tenant SaaS, native mobile apps, double-entry accounting UI, partial payments of one occurrence, realized FX gain/loss reporting.
2. Final stack decisions
Area
Choice
Why
Language
TypeScript everywhere
One language, shared money/FX/recurrence logic between API and web.
Monorepo
pnpm workspaces + Turborepo
Simple, fast, standard.
API
Fastify 5 + Zod (fastify-type-provider-zod) + @fastify/swagger
Schema-first, OpenAPI generated, great performance.
DB
PostgreSQL 16
Exact numeric/bigint, CHECK and partial-unique constraints, concurrency, jobs. SQLite rejected: weaker constraints, harder background jobs.
ORM and migrations
Drizzle ORM + drizzle-kit (SQL migrations committed)
Typed, close to SQL, bigint support.
Jobs
pg-boss (runs on Postgres)
No Redis needed. Used for FX/price refresh, occurrence generation, snapshots, reminders.
Web
React 19 + Vite + TypeScript SPA, TanStack Router + Query, Tailwind + shadcn/ui, Recharts
Fast, mobile-friendly. Next.js rejected: SSR adds no value for a private app.
PWA
vite-plugin-pwa
Installable on phone, offline shell.
i18n
i18next, English first, RTL-ready (Arabic later)
Owner likely wants Arabic. Use logical CSS properties from day one.
Money math
Own Money type in packages/core using bigint
Full control of rounding and per-currency decimals.
Dates
Temporal polyfill or date-fns + date-fns-tz; money dates are plain DATE in the user's timezone (default Asia/Amman)
Avoids off-by-one-day bugs.
Auth
Own session auth: Argon2id password, DB-backed sessions, HttpOnly SameSite=Lax cookie, CSRF token
Single-user now, user_id on every table so multi-user is possible later. Optional TOTP in M7.
Testing
Vitest (unit/integration, Testcontainers for Postgres), Playwright (e2e)

Lint/format
ESLint + Prettier, tsc --strict, noUncheckedIndexedAccess

Deploy
Docker Compose: db + app (the API also serves the built SPA). Optional Caddy for TLS.
One-command self-hosting.
CI
GitHub Actions: lint, typecheck, test, build image

License
AGPL-3.0 (protects against closed SaaS forks) or MIT if maximum adoption is preferred. Default: AGPL-3.0.

3. Repository layout
/apps/api        Fastify server, routes, services, jobs, Drizzle schema + migrations
/apps/web        React SPA (PWA)
/packages/core   Pure TS, zero I/O: Money, currency table, FX conversion, recurrence,
                 matching, balance/net-worth/position math. 100% unit tested.
/packages/shared Zod schemas and DTO types shared by api and web
/docs            README assets, ADRs, user guide, import guides
/docker          Dockerfile, compose files, backup script
Root files: README.md, LICENSE, CONTRIBUTING.md, SECURITY.md, .env.example, docker-compose.yml, .github/workflows/ci.yml, issue templates. Conventional Commits. One GitHub milestone per milestone in section 13.
Layering in the API: routes (validation only) → services (business rules, transactions) → repositories (Drizzle). Business logic lives in core when it is pure.
4. Money, currency and FX rules (invariants)
    1    Representation: an amount is { amount: bigint minor units, currency: ISO code }. Minor unit digits come from the currencies table (JOD = 3, USD = 2, ILS = 2, JPY = 0, KWD = 3, and so on). Never hard-code 2.
    2    JSON transport: amounts are strings of minor units (for example "12500" for 12.500 JOD), never JSON numbers.
    3    Sign convention: transactions.amount is signed from the owner's perspective. Inflow positive, outflow negative. Liability accounts (credit card, loan) normally have negative balances. Net worth is the plain sum of signed balances.
    4    Currency lock: an account has exactly one currency, and each transaction's currency must equal its account's currency (enforced by composite FK). A bank with JOD and USD sub-accounts is two accounts.
    5    Rounding: one function, half away from zero, applied only at conversion time. Rates are numeric(20,10).
    6    Pivot rates: fx_rates stores units of currency per 1 USD per day. Cross rate A→B = rate(B) / rate(A). Lookup uses the latest rate on or before the requested date. If none exists, return an explicit error, never silently 1.0.
    7    Conversion formula: toMinor = round(fromMinor × rate × 10^(toDigits − fromDigits)).
    8    Pegs: JOD is officially pegged to USD (about 0.709 JOD per 1 USD; verify the current official figure at implementation time). A peg pseudo-provider writes this rate daily so JOD never depends on a third-party API. Pegs are configurable in a seed table.
    9    Provider chain for FX: Frankfurter (ECB, covers ILS and major currencies) → open.er-api.com fallback → peg table. Verify which currencies each provider covers; the provider interface must make adding sources trivial. Manual rate entry is always allowed.
    10    When to use which rate: balances and net worth use the rate on the valuation date. Income/expense reports use the rate on each transaction's date. Cross-currency transfers use the user-entered effective rate, not the market rate.
    11    Reports convert on the fly into a user-chosen display currency (default: user's base currency). Stored data is never rewritten.
    12    Time: posted_date and due_date are DATE. "Today" and "overdue" are computed in the user's timezone. Weekend days are a user setting (default Friday and Saturday).
5. Database schema (PostgreSQL)
Conventions: UUIDv7 primary keys generated in the app; every table also has created_at and updated_at timestamptz NOT NULL DEFAULT now() (omitted below); text + CHECK instead of PG enums; money is bigint; user-owned tables carry user_id; transactions are soft-deleted (deleted_at).
CREATE TABLE currencies (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z]{3}$'),
  name text NOT NULL,
  symbol text,
  minor_unit smallint NOT NULL CHECK (minor_unit BETWEEN 0 AND 4),
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  display_name text,
  base_currency text NOT NULL REFERENCES currencies(code),
  locale text NOT NULL DEFAULT 'en',
  timezone text NOT NULL DEFAULT 'Asia/Amman',
  weekend_days smallint[] NOT NULL DEFAULT '{5,6}',   -- 0=Sun..6=Sat
  week_starts_on smallint NOT NULL DEFAULT 0
);

CREATE TABLE sessions (
  id text PRIMARY KEY,               -- hash of the session token
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  user_agent text, ip inet
);

CREATE TABLE accounts (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL,
  type text NOT NULL CHECK (type IN ('cash','checking','savings','credit_card','brokerage',
       'crypto','loan','mortgage','property','vehicle','precious_metal','other_asset','other_liability')),
  currency text NOT NULL REFERENCES currencies(code),
  valuation_mode text NOT NULL DEFAULT 'transactions' CHECK (valuation_mode IN ('transactions','manual')),
  opening_balance bigint NOT NULL DEFAULT 0,
  opening_date date NOT NULL,
  institution text, last4 text, credit_limit bigint,
  include_in_net_worth boolean NOT NULL DEFAULT true,
  is_archived boolean NOT NULL DEFAULT false,
  sort_order int NOT NULL DEFAULT 0,
  notes text,
  UNIQUE (id, currency),
  UNIQUE (user_id, name)
);

CREATE TABLE categories (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  parent_id uuid REFERENCES categories(id),       -- max depth 2, enforced in service
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('income','expense')),
  icon text, color text,
  is_archived boolean NOT NULL DEFAULT false,
  sort_order int NOT NULL DEFAULT 0,
  UNIQUE (user_id, parent_id, name)
);

CREATE TABLE payees (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL,
  default_category_id uuid REFERENCES categories(id),
  UNIQUE (user_id, name)
);

CREATE TABLE tags (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL,
  UNIQUE (user_id, name)
);

CREATE TABLE import_batches (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  account_id uuid NOT NULL REFERENCES accounts(id),
  filename text NOT NULL,
  file_sha256 text NOT NULL,
  rows_total int NOT NULL, rows_imported int NOT NULL, rows_duplicate int NOT NULL,
  status text NOT NULL CHECK (status IN ('previewed','committed','reverted')),
  UNIQUE (account_id, file_sha256)
);

CREATE TABLE import_profiles (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL,                              -- e.g. "Arab Bank CSV"
  format text NOT NULL CHECK (format IN ('csv','xlsx','ofx')),
  mapping jsonb NOT NULL,       -- columns, date format, decimal separator, sign rule, skip rows
  UNIQUE (user_id, name)
);

CREATE TABLE transfers (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  fx_rate numeric(20,10) NOT NULL CHECK (fx_rate > 0),  -- effective: to-currency units per 1 from-currency unit
  rate_source text NOT NULL DEFAULT 'manual' CHECK (rate_source IN ('manual','market')),
  notes text
);

CREATE TABLE transactions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  account_id uuid NOT NULL,
  currency text NOT NULL,
  amount bigint NOT NULL CHECK (amount <> 0),            -- signed minor units
  posted_date date NOT NULL,
  kind text NOT NULL DEFAULT 'standard' CHECK (kind IN ('standard','transfer','adjustment','investment')),
  status text NOT NULL DEFAULT 'cleared' CHECK (status IN ('pending','cleared','reconciled')),
  payee_id uuid REFERENCES payees(id),
  category_id uuid REFERENCES categories(id),            -- NULL for transfers and split transactions
  description text, notes text,
  transfer_id uuid REFERENCES transfers(id),
  transfer_role text CHECK (transfer_role IN ('out','in','fee')),
  foreign_amount bigint, foreign_currency text REFERENCES currencies(code),  -- card spend in another currency
  external_id text,                                      -- bank reference
  dedupe_hash text,                                      -- hash(account, date, amount, normalized description)
  import_batch_id uuid REFERENCES import_batches(id),
  deleted_at timestamptz,
  FOREIGN KEY (account_id, currency) REFERENCES accounts(id, currency),
  CHECK ((transfer_id IS NULL) = (transfer_role IS NULL)),
  CHECK (kind <> 'transfer' OR category_id IS NULL)
);
CREATE INDEX tx_account_date ON transactions (account_id, posted_date) WHERE deleted_at IS NULL;
CREATE INDEX tx_user_date ON transactions (user_id, posted_date) WHERE deleted_at IS NULL;
CREATE INDEX tx_category ON transactions (category_id) WHERE deleted_at IS NULL;
CREATE INDEX tx_dedupe ON transactions (user_id, dedupe_hash);
CREATE UNIQUE INDEX tx_external ON transactions (account_id, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE transaction_splits (
  id uuid PRIMARY KEY,
  transaction_id uuid NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES categories(id),
  amount bigint NOT NULL,                  -- same sign as parent; sum(splits) = parent amount (service-enforced)
  note text
);

CREATE TABLE transaction_tags (
  transaction_id uuid REFERENCES transactions(id) ON DELETE CASCADE,
  tag_id uuid REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (transaction_id, tag_id)
);

CREATE TABLE scheduled_payments (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('expense','income')),
  amount bigint NOT NULL CHECK (amount > 0),      -- positive; direction gives the sign
  currency text NOT NULL REFERENCES currencies(code),
  is_estimate boolean NOT NULL DEFAULT false,
  account_id uuid REFERENCES accounts(id),        -- default paying account (currency must match if set)
  category_id uuid REFERENCES categories(id),
  payee_id uuid REFERENCES payees(id),
  frequency text NOT NULL CHECK (frequency IN ('once','daily','weekly','monthly','yearly')),
  interval_count smallint NOT NULL DEFAULT 1 CHECK (interval_count >= 1),  -- quarterly = monthly x3
  by_month_day smallint CHECK (by_month_day BETWEEN -1 AND 31 AND by_month_day <> 0),  -- -1 = last day
  by_weekday smallint CHECK (by_weekday BETWEEN 0 AND 6),
  by_month smallint CHECK (by_month BETWEEN 1 AND 12),
  start_date date NOT NULL,
  end_date date,
  max_occurrences int,
  weekend_adjustment text NOT NULL DEFAULT 'none'
      CHECK (weekend_adjustment IN ('none','previous_business_day','next_business_day')),
  remind_days_before smallint NOT NULL DEFAULT 3,
  auto_match boolean NOT NULL DEFAULT true,
  match_tolerance_pct numeric(5,2) NOT NULL DEFAULT 0,
  match_window_days smallint NOT NULL DEFAULT 5,
  is_active boolean NOT NULL DEFAULT true,
  notes text
);

CREATE TABLE payment_occurrences (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  scheduled_payment_id uuid NOT NULL REFERENCES scheduled_payments(id) ON DELETE CASCADE,
  due_date date NOT NULL,
  expected_amount bigint NOT NULL CHECK (expected_amount > 0),
  currency text NOT NULL REFERENCES currencies(code),
  is_overridden boolean NOT NULL DEFAULT false,   -- edited by hand; regeneration must not touch it
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','skipped')),
  transaction_id uuid UNIQUE REFERENCES transactions(id),
  paid_on date, actual_amount bigint,
  matched_by text CHECK (matched_by IN ('manual','auto','created')),
  match_score numeric(4,3),
  needs_review boolean NOT NULL DEFAULT false,
  skipped_reason text,
  UNIQUE (scheduled_payment_id, due_date),
  CHECK ((status = 'paid') = (transaction_id IS NOT NULL))
);
-- "Overdue" is derived: status = 'pending' AND due_date < today (user timezone). Never stored.
CREATE INDEX occ_due ON payment_occurrences (user_id, due_date) WHERE status = 'pending';

CREATE TABLE instruments (
  id uuid PRIMARY KEY,
  user_id uuid REFERENCES users(id),               -- NULL = shared catalog entry
  symbol text NOT NULL,
  name text NOT NULL,
  type text NOT NULL CHECK (type IN ('stock','etf','fund','bond','crypto','commodity','other')),
  currency text NOT NULL REFERENCES currencies(code),   -- quote currency
  exchange text,
  price_source text CHECK (price_source IN ('yahoo','coingecko','manual')),
  source_symbol text,
  UNIQUE (user_id, symbol, exchange)
);

CREATE TABLE investment_events (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  account_id uuid NOT NULL REFERENCES accounts(id),
  instrument_id uuid NOT NULL REFERENCES instruments(id),
  type text NOT NULL CHECK (type IN ('buy','sell','dividend','split','fee','transfer_in','transfer_out','opening_position')),
  trade_date date NOT NULL,
  quantity numeric(28,10),                         -- always positive; type gives direction. Split: use split_ratio
  split_ratio numeric(20,10),
  unit_price numeric(28,10),                       -- in instrument currency
  gross_amount bigint,                             -- cash value in ACCOUNT currency, positive
  fee_amount bigint NOT NULL DEFAULT 0,
  fx_rate numeric(20,10),                          -- when instrument currency <> account currency
  cash_transaction_id uuid UNIQUE REFERENCES transactions(id),  -- kind='investment' cash leg
  notes text
);

CREATE TABLE prices (
  instrument_id uuid REFERENCES instruments(id) ON DELETE CASCADE,
  price_date date,
  close numeric(28,10) NOT NULL,
  source text NOT NULL,
  PRIMARY KEY (instrument_id, price_date)
);

CREATE TABLE fx_rates (
  currency text REFERENCES currencies(code),
  rate_date date,
  per_usd numeric(20,10) NOT NULL CHECK (per_usd > 0),   -- units of currency per 1 USD; USD = 1
  source text NOT NULL CHECK (source IN ('frankfurter','erapi','peg','manual')),
  PRIMARY KEY (currency, rate_date)
);

CREATE TABLE valuations (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  account_id uuid NOT NULL REFERENCES accounts(id),      -- accounts with valuation_mode='manual'
  valued_on date NOT NULL,
  value bigint NOT NULL,                                 -- signed, account currency
  notes text,
  UNIQUE (account_id, valued_on)
);

CREATE TABLE budgets (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  category_id uuid NOT NULL REFERENCES categories(id),   -- parent category includes its children
  currency text NOT NULL REFERENCES currencies(code),
  amount bigint NOT NULL CHECK (amount > 0),
  period text NOT NULL DEFAULT 'monthly' CHECK (period IN ('monthly')),
  starts_on date NOT NULL, ends_on date,
  rollover boolean NOT NULL DEFAULT false
);

CREATE TABLE balance_assertions (                         -- reconciliation: "my bank said X on date D"
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id),
  as_of date NOT NULL,
  balance bigint NOT NULL,
  UNIQUE (account_id, as_of)
);

CREATE TABLE net_worth_snapshots (                        -- rebuildable cache, never the source of truth
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  as_of date NOT NULL,
  base_currency text NOT NULL REFERENCES currencies(code),
  assets bigint NOT NULL, liabilities bigint NOT NULL, net_worth bigint NOT NULL,
  breakdown jsonb NOT NULL,         -- per account, per type, per currency, rates used
  UNIQUE (user_id, as_of, base_currency)
);

CREATE TABLE attachments (                                -- M7
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  transaction_id uuid NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  storage_key text NOT NULL, mime text NOT NULL, size_bytes int NOT NULL, sha256 text NOT NULL
);

CREATE TABLE notification_channels (                      -- M7
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  type text NOT NULL CHECK (type IN ('email','webhook','ntfy')),
  config jsonb NOT NULL, is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE audit_log (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  entity_type text NOT NULL, entity_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('create','update','delete','link','unlink')),
  before jsonb, after jsonb
);
Service-enforced rules the DB cannot express
    •    A transfer has exactly two legs (out and in), plus an optional fee leg, all in one DB transaction. The legs sit in different accounts. Same-currency transfers have fx_rate = 1 and equal absolute amounts. Cross-currency transfers require fx_rate, and |in| ≈ |out| × rate within one minor unit. Editing or deleting one leg edits or deletes the whole transfer.
    •    Split sums equal the parent amount and the parent's category_id is NULL.
    •    Category kind must match the transaction's sign (income category on inflow), except refunds, which are allowed as opposite-sign entries in expense categories.
    •    Scheduled payment and occurrence currency must equal the account currency when an account is set.
    •    Transactions before the account's opening_date are rejected.
    •    Brokerage investment cash legs are created and removed only through investment_events.
Seed data: the full ISO 4217 table with correct minor_unit (JOD 3, KWD 3, BHD 3, JPY 0, default 2). Default categories. Expense: Housing, Utilities, Groceries, Dining, Transport, Health, Education, Family, Shopping, Subscriptions, Travel, Insurance, Taxes, Bank fees, Gifts and charity, Other. Income: Salary, Business, Investment income, Gifts received, Other. Peg table: JOD to USD.
6. Derived calculations (implement in packages/core, test heavily)
    •    Account balance at date D (transactions mode) = opening_balance + SUM(amount) for non-deleted transactions with posted_date <= D. Provide a "cleared only" variant.
    •    Manual-mode account: the latest valuation on or before D.
    •    Brokerage account value = cash balance (from transactions) + Σ(position quantity × latest price ≤ D), converted from instrument currency.
    •    Net worth at D in currency X = Σ over accounts with include_in_net_worth of balance converted at the D rate. The breakdown records every rate used. Snapshots are written daily by a job and are fully rebuildable from raw data.
    •    Positions: computed from investment_events (buy adds, sell subtracts, split multiplies). Default cost basis is weighted average, with FIFO as a later setting. Realized P/L is computed per sell, unrealized P/L is quantity × price − cost basis. Dividends count as income, shown separately from price return.
    •    Spending reports: group by category (rolling child into parent), month, tag or payee. Exclude transfers. Split transactions are attributed by split lines.
    •    Budget status: spent (converted to the budget currency on each transaction's date) vs. amount for the month, with optional rollover.
    •    Reconciliation: difference = asserted balance − computed balance at as_of. Show it per account.
7. Scheduled payments engine
Generation
    •    A daily job and every rule create/edit regenerate occurrences over a rolling horizon (12 months for monthly and yearly, 90 days for daily and weekly). Past occurrences are never changed.
    •    Regeneration only touches future, pending, non-overridden occurrences. Editing a rule never rewrites history.
    •    Day-of-month clamps to the month end (the 31st becomes Feb 28/29). -1 means the last day. If weekend_adjustment is set, shift using the user's weekend days.
    •    Idempotent via UNIQUE (scheduled_payment_id, due_date).
Confirming payment (the key feature)
    1    Mark as paid opens a prefilled transaction form (account, amount, payee, category, date). Saving creates the transaction and links it (matched_by='created').
    2    Link existing lets the user pick an already-recorded transaction. One transaction can satisfy one occurrence only.
    3    Auto-match runs after each import or manual transaction create. Candidates are pending occurrences with the same currency and either the same account or no account set, within match_window_days of due_date. Score = 0.5 × amount closeness (exact = 1, linear falloff to the tolerance, 0 beyond; is_estimate widens tolerance to 25% by default) + 0.3 × date proximity + 0.2 × payee/description similarity (normalized token overlap).
    ◦    Score ≥ 0.85 and auto_match: link automatically, set matched_by='auto' and needs_review=true, undoable in one click.
    ◦    Score 0.5 to 0.85: show as a suggestion, never link silently.
    4    Skip with a reason, or unlink to return to pending.
    5    If the actual amount differs from the expected amount, store it in actual_amount and surface the difference.
    6    Views: Upcoming (next 30/60/90 days, grouped by week, per-currency totals plus converted total), Overdue (pending and past due), Needs review, and a per-rule history.
    7    Reminders: a job sends notifications remind_days_before days ahead and on the due date for pending items (channels in M7; in-app badge from M2).
8. API surface (REST, JSON, OpenAPI at /api/docs)
All under /api/v1, session-authenticated, every query scoped by user_id. Cursor pagination on lists. Errors use a problem-details shape.
Resource
Endpoints
Auth
POST /auth/setup (first user only), /auth/login, /auth/logout, GET /me, PATCH /me
Currencies and FX
GET /currencies, GET /fx/rate?from&to&date, PUT /fx/rates (manual), POST /fx/refresh
Accounts
CRUD, GET /accounts/:id/balance?asOf, POST /accounts/:id/valuations, POST /accounts/:id/assertions
Transactions
CRUD with filters (account, category, tag, payee, date range, amount range, text), bulk categorize, splits
Transfers
POST /transfers (both legs + rate + optional fee), PATCH, DELETE
Categories, payees, tags
CRUD, merge payees
Scheduled payments
CRUD, GET /occurrences?status&from&to, POST /occurrences/:id/pay, /link, /skip, /unlink, GET /occurrences/:id/suggestions
Imports
POST /imports/preview (multipart), POST /imports/:id/commit, POST /imports/:id/revert, profiles CRUD
Investments
instruments CRUD, events CRUD, GET /positions?asOf, GET /investments/performance
Reports
/reports/net-worth, /reports/cashflow, /reports/spending, /reports/budgets, /reports/balances-by-currency (all take currency, from, to)
Budgets
CRUD
Export
GET /export/csv, GET /export/json (full backup)
9. Web app screens
    1    Dashboard: net worth (display-currency switcher), balances by currency, this month's income vs. expense, upcoming and overdue payments, needs-review count.
    2    Accounts: grouped by type, each with its own currency and balance; account detail with transactions, reconciliation, and valuations for manual accounts.
    3    Transactions: fast entry (keyboard-friendly, mobile-friendly), filters, bulk edit, split editor, transfer form with FX rate field.
    4    Scheduled: rules list, calendar and list view of occurrences, one-tap Mark paid.
    5    Investments: positions, allocation, P/L, price chart, events list.
    6    Reports: net worth over time, spending by category, cash flow, budgets.
    7    Import wizard: upload, choose or create profile, preview with duplicate flags, commit.
    8    Settings: base currency, timezone, weekend days, categories, FX providers and manual rates, backup/export, language.
UX rules: always show the amount with its own currency symbol and correct decimals. Converted values are visibly marked as approximate. Mobile-first layout, dark mode, RTL-safe.
10. Import strategy
Banks in Jordan and Palestine rarely expose open APIs, so CSV/XLSX import is the primary ingestion path (OFX supported where available). Import profiles store column mapping, date format, decimal and thousands separators (including Arabic-Indic digits), and sign rules (separate debit/credit columns or a single signed column). Dedupe by external_id when present, otherwise dedupe_hash. Imports are previewed first, committed atomically, and revertible as a batch. Every import triggers the auto-match step from section 7. Ship profile templates in /docs/import-guides as the owner builds them.
11. Security, privacy, operations
    •    No telemetry, no third-party scripts. Outbound calls only to FX/price providers, and each can be disabled.
    •    Argon2id, login rate limiting, secure cookies, CSRF tokens, strict CSP, secrets only via env vars. Run behind HTTPS (Caddy example in /docker).
    •    Zod validation on every input. Parameterized queries only (Drizzle). Dependabot enabled.
    •    Backups: nightly pg_dump container with retention, plus the JSON export. Document and test restore in CI.
    •    Optional app-level encryption of sensitive columns (import_profiles, notification_channels.config) with a key from env.
    •    Structured logs (pino), /healthz and /readyz, migrations run on boot behind a lock.
12. Testing strategy
    •    core unit tests (mandatory, written first): Money add/sub/compare, minor-unit handling for JOD/USD/ILS/JPY, rounding, FX conversion and triangulation, rate lookup fallback, balance and net-worth math, recurrence (month-end clamp, leap years, weekend shift, DST-independent dates), matching score, position and average-cost math. Add property-based tests (fast-check): conversion round trips stay within one minor unit; split sums always equal the parent.
    •    API integration tests against real Postgres (Testcontainers): constraints, transfer atomicity, occurrence idempotency, import dedupe and revert.
    •    E2E (Playwright): setup → add accounts in three currencies → cross-currency transfer → recurring bill → import statement → auto-match → mark paid → check dashboard.
    •    CI gates: typecheck, lint, tests, migration check (schema in sync with migrations), image build.