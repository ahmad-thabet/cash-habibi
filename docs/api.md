# API overview

ledger is API-first: the web app uses the same endpoints you can. Everything lives under `/api/v1` and is declared with Zod schemas, so the live reference at `/api/docs` (Swagger UI, served by the app itself) is always exact and current. This page is the orientation map.

## Conventions

- **Auth**: session cookie (`HttpOnly`, `SameSite=Lax`, `Secure` outside localhost). Log in via `/auth/login`; the first user is created once via `/auth/setup`.
- **CSRF**: every mutating request needs the `x-csrf-token` header with the token returned at login (and in `/auth/me`).
- **Money**: amounts are integer minor units in the transaction's currency, e.g. `{ "amountMinor": "1550", "currency": "JOD" }` = JOD 15.50. Never a float.
- **Dates**: plain `YYYY-MM-DD` in the user's timezone.
- **Errors**: JSON `{ "error": { "code", "message", "details?" } }` with a conventional HTTP status; validation errors carry the Zod issue list in `details`.
- **Health**: `/healthz` (liveness) and `/readyz` (DB readiness) sit outside `/api/v1` and need no auth.

## Route groups

| Area                                            | What it covers                                                                                                                                                                 |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/auth/*`                                       | `setup` (first run, works once), `login`, `logout`, `me`, password change, TOTP `setup` / `enable` / `disable`. Login is rate-limited (`LOGIN_RATE_LIMIT_*`).                  |
| `/accounts`, `/accounts/:id/...`                | Cash, bank and investment accounts; manual balance **assertions** for reconciliation and manual **valuations** for property/vehicle-style assets.                              |
| `/transactions`, `/transfers`                   | Income/expense CRUD with filters, and currency-aware transfers (explicit source/destination amounts).                                                                          |
| `/budgets`, `/categories`, `/payees`, `/tags`   | Monthly budget plans with rollover, plus the taxonomy CRUD behind them.                                                                                                        |
| `/scheduled-payments`, `/occurrences/*`         | Recurring rules and their materialized occurrences: `upcoming`, `overdue`, `needs-review`, `confirm`, `pay`, `skip`, `link`, per-occurrence overrides and match `suggestions`. |
| `/investments/*`                                | Instruments, investment events (buy/sell/dividend/etc.), positions, performance, manual prices.                                                                                |
| `/fx/rate`, `/fx/refresh`, `/prices`            | Manual rate conversion, on-demand refreshes, price history.                                                                                                                    |
| `/imports/*`                                    | Three-step CSV import: `preview` (detect mapping, dedupe), `commit`, `revert`. Plus import profiles and export (`/export/csv`, `/export/json`).                                |
| `/reports/*`                                    | Net worth, cash flow, spending, budgets, balances-by-currency, net-worth snapshots. Converted reports carry `incomplete` + `missingCurrencies` when a rate is missing.         |
| `/reports/custom/run[.csv]`, `/saved-reports/*` | Report builder: run a definition (measure, grouping, range preset or custom, filters) as JSON or CSV; saved reports CRUD plus `/saved-reports/:id/run[.csv]`.                  |
| `/people`, `/people/:id/entries/*`              | People ledger: counterparties (lend/borrow/repay/gift entries) with `/people/balances` netting who owes whom per currency. Entries may link a `transactionId`.                 |
| `/reconciliation`                               | Assertion history and variance overview.                                                                                                                                       |
| `/dashboard`                                    | The aggregated payload behind the home screen.                                                                                                                                 |
| `/notification-channels`                        | ntfy / webhook / email channels and a per-channel `test` ping.                                                                                                                 |
| `/settings/providers`                           | Which rate/price providers this user enables (subset of the server's env flags).                                                                                               |
| `/attachments`, `/transactions/:id/attachments` | Receipt/invoice upload, download and delete.                                                                                                                                   |

For exact request/response shapes, query parameters and error codes, use `/api/docs` on your instance. When extending the API, declare the schema on the route and the docs regenerate themselves.
