# Cross-user isolation audit (#108)

Why: v1.9.0 lets more than one person share a server. Before a second user can exist, every route, job and
file path has to be provably scoped to its owner. This page is the inventory and the findings.
The automated proof is `apps/api/src/isolation.test.ts`.

## How the suite works

- Two fake users. User A owns data in every entity type (accounts, transactions, transfers, categories, payees,
  tags, scheduled payments and occurrences, budgets, saved reports, people, instruments, investment events,
  import rules and profiles, goals, notification channels, bulk edit batches, attachments, assertions).
- The route list comes from the running app. Every `:id` route must map to a fixture kind in the test, so a new
  route with no coverage fails CI until it is added.
- User B calls every `:id` route with A's ids: GET and DELETE must answer 404 (never 403, so existence is not
  revealed), writes must answer 404 or a validation error, and A's data must be unchanged afterwards.
- User B calls every list, report and export route: no A id or A value may appear in the response.
- User B cannot create or edit its own rows that point at A's accounts, categories or instruments.
- An anonymous caller gets no data from any route except the ones listed as public in the test.

## Inventory (by area)

| Area | Routes | Scoped by |
| --- | --- | --- |
| Accounts, valuations, assertions, balances | `/accounts*` | `user_id` on `accounts`; children through the owned account |
| Transactions, transfers, bulk edit | `/transactions*`, `/transfers*` | `user_id` on every row; references (account, category, payee, tag) checked against the owner |
| Attachments | `/transactions/:id/attachments`, `/attachments/:id` | owned transaction; storage key is `<userId>/<id>` |
| Categories, payees, tags | `/categories*`, `/payees*`, `/tags*` | `user_id` |
| Scheduled payments, occurrences, detection | `/scheduled-payments*`, `/occurrences*` | `user_id`; the reminder job groups by user |
| Budgets, alerts, reports, saved reports, snapshots | `/budgets*`, `/budget-alerts*`, `/reports*`, `/saved-reports*` | `user_id`; report queries filter on the owner |
| People ledger | `/people*` | `user_id` |
| Investments | `/instruments*`, `/investment-events*`, `/positions`, `/investments/*`, `/prices` | `user_id` on instruments and events; prices belong to an owned instrument |
| Goals | `/goals*` | `user_id`; linked accounts must be owned |
| Imports, import rules and profiles | `/imports*`, `/import-rules*`, `/import-profiles*` | `user_id` |
| Notifications | `/notification-channels*` | `user_id`; secrets are never returned |
| Backups, restore | `/backups*` | instance-wide by design (see decisions) |
| Export | `/export/json`, `/export/csv` | built from the caller's rows |
| Reference data | `/currencies`, `/fx/rate`, `/fx/rates` | shared on purpose (see decisions) |
| Auth | `/auth/*`, `/me` | the caller's own session |

Background jobs: FX refresh and price refresh loop over users (prices per user's instruments); snapshots,
reminders, occurrence generation, budget alerts and backups either run per user or are instance-wide and are
listed below.

## Decisions on reference data (owner decision, v1.9.0)

- FX rates, the price cache and the currency list are shared by every user.
- Backups and restore are instance-level. When roles land (#109) they become admin only.

## Findings

1. **Manual FX rates are written to the shared table.** `POST /fx/rates` stores a manual rate that every user's
   reports then use, and `/export/json` includes all manual rates. With one user this is harmless. With members it
   would let one person change another's converted totals. Fixed in #109: manual rate writes and
   `/fx/refresh` are admin only (a member gets 403; covered by the suite). No other cross-user read or write was found: the suite
   passes for every route.
2. Backups and restore were instance-wide with no role check. Fixed in #109: every `/backups*` route is admin only.

No real data was used. Fixtures are fake generated rows.
