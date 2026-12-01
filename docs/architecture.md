# Architecture

Cash-habibi is a TypeScript monorepo: one API, one web app, shared domain logic, one Postgres.

```
apps/
  api/      Fastify 5 API (REST + OpenAPI), Drizzle ORM, migrations in apps/api/drizzle/
  web/      React 19 SPA (Vite, TanStack Router/Query, Tailwind 4), installable PWA
  e2e/      Playwright end-to-end suite against a real API + real Postgres
packages/
  core/     Shared domain logic: money, dates, FX, recurrence, matching, reports
```

## Request flow

The web SPA talks to the API at `/api/v1`. Every route is declared with a Zod schema (fastify-type-provider-zod), and the same schemas generate the OpenAPI document served at `/api/docs`. The API also serves the built SPA and attachment downloads, so one container is the whole app.

Auth is own-your-own: Argon2id password hashes, database-backed sessions in an HttpOnly `SameSite=Lax` cookie, a synchronizer CSRF token required on every mutation, and optional TOTP two-factor. The first account ever created (via `/setup`, which works exactly once) is the owner; every table carries `user_id` so the schema is multi-user-ready even though the UI is single-user.

## Money and dates

Two rules from the plan drive everything:

- **Money is never a float.** Amounts are integer minor units (bigint) with per-currency decimals from ISO 4217 (`packages/core/iso4217.ts`). All arithmetic lives in `packages/core/money.ts` and runs on bigint.
- **Money dates are plain dates in the user's timezone.** Due dates, posting dates and "today" are `DATE` values interpreted in the user's timezone, not UTC instants (ADR-0003). That is why occurrence generation runs on an hourly tick instead of a daily cron: near midnight, "today" differs by timezone.

Currency conversion uses a USD-pivot rate table (`fx_rates`: per-USD rates, with the JOD peg seeded). Converted figures are computed at read time; an original amount is never overwritten by a converted one. When a rate is missing, reports are marked incomplete and name the missing currency instead of guessing.

## Background jobs

One hourly in-process tick runs five idempotent jobs in sequence (ADR-0020 explains why this replaced pg-boss):

1. **Occurrence generation** — materializes upcoming due dates for active scheduled-payment rules. Editing a rule never rewrites history; only future, pending, non-overridden occurrences are regenerated.
2. **Net-worth snapshots** — a daily rebuildable snapshot table; deleting and re-running reproduces identical values.
3. **Reminders** — due-soon and due-today notifications through each user's channels (ntfy, webhook, email).
4. **FX refresh** — per-user cadence (default 24 h) with provider fallback (Frankfurter, then ER-API) and per-user failure isolation, state in `job_state`.
5. **Price refresh** — same cadence model for instrument prices (Yahoo, CoinGecko).

## Storage

Attachment bytes sit behind a `Storage` interface (ADR-0020): `local` (default, `ATTACHMENTS_DIR`) or `s3` (any S3-compatible service, env-only switch). The database stores metadata plus a storage key; downloads stream through the API, which enforces ownership.

## Encryption at rest

Sensitive values (notification channel secrets, TOTP secrets) are AES-256-GCM encrypted with a random IV per value, keyed by `ENCRYPTION_KEY` (ADR-0018). Losing the key means those values are unrecoverable.

## The web app

React SPA with TanStack Router (routes) and Query (server state), Tailwind 4 theme tokens, i18next with full English/Arabic RTL mirroring (logical CSS properties throughout). Numbers render in a monospace font with `direction: ltr` isolation so signs never flip inside Arabic text. The PWA manifest and service worker make it installable with an offline shell; financial data itself is never cached offline.

## Testing

- `packages/core` and `apps/api`: Vitest unit and integration tests (API tests run against real Postgres via `TEST_DATABASE_URL`).
- `apps/web`: Vitest component and i18n-parity tests (Arabic must have every English key, with matching placeholders).
- `apps/e2e`: Playwright against the real API serving the real build, one throwaway database per run.
- `pnpm db:check` fails CI if the Drizzle schema and committed SQL migrations drift.
