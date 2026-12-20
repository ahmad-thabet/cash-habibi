# Testing kit

Every test builds fake data the same way, controls time, and never reaches the internet. All data is fake: names
come from small fixed lists, tickers are `DEMOA`/`DEMOB`/`FAKE*`, account numbers come from the reserved fake range
`9990000001`-`9990000099`. Never use real sheet data or real tickers.

## Core: seeded factories (`@cash-habibi/core/testkit`)

`rng(seed)` is deterministic: the same seed gives the same output. `EDGE` lists the cases every money and text path
should survive (zero, two and three decimal currencies, amounts past 2^53 minor units, Arabic and RTL names, long
strings, emoji, leap days, month ends, year boundaries, DST changes, weekend shifting).

```ts
import { rng, fakeAccount, fakeTransaction, EDGE } from '@cash-habibi/core/testkit';

const r = rng(42);
const account = fakeAccount(r);
const tx = fakeTransaction(r, account.id); // exact splits, expense = negative
```

Factories only build plain objects. To create a user in an API test, use the normal sign-up path so per-user
encryption keys exist.

## API: clock, doubles, egress guard (`apps/api/src/test`)

- Clock: `freezeClock`, `advanceClock`, `resetClock` from `src/clock.ts`. The e2e control (`/__test/clock`) exists
  only when `TEST_CLOCK_CONTROL=true`.
- Egress guard: loaded by vitest for every API test. Any connection that is not loopback, a unix socket, the test
  database host or a host in `EGRESS_ALLOW` fails with "Egress blocked".
- Doubles: `startDoubles()` starts one loopback server for FX, prices, OCR, a notification sink, a webhook
  receiver and a mock OpenID provider.

```ts
import { startDoubles } from './test/doubles.js';

const d = await startDoubles();
const restore = d.useProviders(); // FX and price calls hit the double
d.fx.rates = { EUR: 0.9 };
d.fx.mode = 'fail'; // or 'malformed', plus d.fx.delayMs
d.oidc.mode = 'bad-nonce'; // bad-state, bad-audience, bad-issuer, bad-signature, expired
// OCR: set RECEIPT_OCR_URL to d.base. Notifications: use `${d.base}/sink/webhook` or `${d.base}/sink/ntfy` as the
// channel target, then read d.sink. Webhooks: point the URL at `${d.base}/hook`, read d.hooks.
restore();
await d.close();
```

## End to end (`apps/e2e`)

The e2e server starts with `scripts/egress-guard.mjs` preloaded, so it can only reach loopback and the throwaway
test database. The server under test uses a free loopback port and isolated storage on every run. To run journeys only, set
`E2E_JOURNEYS_ONLY=1`. A normal failure cleans up that run's database and temporary storage; a hard kill can still
interrupt cleanup. For time-dependent specs set `TEST_CLOCK_CONTROL=true` and use `/__test/clock`. A spec that needs a
provider starts a double on loopback and points the setting at it.

README screenshots (`docs/assets/*.png`) are generated, not edited by hand: `pnpm build`, then
`pnpm --filter @cash-habibi/e2e exec node scripts/capture-readme.mjs` boots the app on a throwaway
database seeded with `seed:demo` data and captures dashboard, reports and Settings in English and Arabic.

## Sample statements

`pnpm samples:gen` writes CSV, OFX, QIF and CAMT.053 files to `samples/statements` from a fixed seed.
`pnpm samples:check` fails if the committed files differ from a fresh run. The importer reads CSV today; the other
formats are fixtures for future parsers.

## CI tiers and policy

| Tier | What runs                                                                                                                                       | When                            | Required                 |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------ |
| 1    | lint, typecheck, sample check, quarantine check, migrations check, core and web unit tests (includes English/Arabic key and placeholder parity) | every push and PR               | yes                      |
| 2    | API integration tests, full build, e2e smoke (sign-up, same-origin, axe)                                                                        | every push and PR               | yes                      |
| 3    | full e2e, image build, compose smoke                                                                                                            | every push and PR, after tier 2 | yes on release branches  |
| 4    | everything, every night, with a summary                                                                                                         | nightly (`nightly.yml`)         | no, notifies maintainers |

Local commands: tier 1 `pnpm lint && pnpm typecheck && pnpm --filter @cash-habibi/core test && pnpm --filter @cash-habibi/web test`;
tier 2 `pnpm --filter @cash-habibi/api test` then the smoke specs with `pnpm --filter @cash-habibi/e2e exec playwright test tests/00-happy-path.spec.ts tests/68-same-origin.spec.ts tests/70-axe.spec.ts`;
tier 3 `pnpm --filter @cash-habibi/e2e exec playwright test`.

Test databases (#202, #499): CI uses its own Postgres service containers. Local runs default to disposable local Postgres - the API tests spin up Testcontainers when `TEST_DATABASE_URL` is unset, and the e2e server falls back to `postgres://ledger:ledger@127.0.0.1:5432/postgres`. Pointing a local run at a HOSTED database (the dev Neon project) now requires an explicit opt-in: `E2E_HOSTED_DB=1` plus `E2E_HOSTED_DB_HOST` set to the exact host, enforced by `scripts/e2e-db-guard.mjs`. A wrong host (e.g. the live project) fails the scope check. This guard exists after the Dec 8 incident where leaked `e2e_*` throwaway databases from interrupted local runs filled 96% of the dev project's free-tier storage. Killed runs can still leak a throwaway database; clean up manually by dropping `e2e_*`/`t_*` databases older than a day on the dev project - never anything else.

Reading a failure: open the run, then the job summary. It lists failed tests first, then flaky ones, with the
slowest tests and coverage. Failing e2e jobs keep traces, videos and screenshots as artifacts (7 days).

Adding a test: put it next to the code (`*.test.ts`) or in `apps/e2e/tests` with a number prefix. Use `testkit`
factories and the doubles. Wait for conditions, never for time: lint bans `waitForTimeout` and sleeping in a
promise inside tests.

Retries: zero locally. In CI core and web unit tests retry once and a pass after a retry is reported as flaky. API
and e2e tests never retry (they share one database per run). Fix or quarantine a flaky test: add
`@quarantine owner=<name> expires=YYYY-MM-DD` to its title. Quarantined e2e tests skip the blocking jobs and run in a
non-blocking job; `node scripts/check-quarantine.mjs` fails when the owner or expiry is missing or the date passed.

Coverage for `packages/core`, `apps/api` and `apps/web` is reported in each job summary and is report-only for now.
A diff-coverage gate (proposed 90 percent core, 80 percent API) comes after the baseline is known.

## Property and mutation tests

Property tests (`packages/core/src/properties.test.ts`) use a fixed seed and 200 runs per property on every PR;
the nightly run sets `PROPERTY_RUNS=5000`. A failing run prints its seed and counterexample: copy that case into a
plain test as a regression. `pnpm --filter @cash-habibi/core mutation` runs mutation testing on the money modules (about a
minute per file). The nightly run reports the score in its summary; it never blocks. Baseline: `money.ts` 70 percent
on the first run. Core money paths may not use `parseFloat`, `toFixed` or `Math.round/floor/ceil/trunc` (lint rule);
the few modules with a documented reason are listed in `eslint.config.mjs`.

## Migration tests

`apps/api/src/migrations.test.ts` applies every migration to an empty database and compares the schema with
`apps/api/src/test/schema.snapshot.json` (update with `UPDATE_SCHEMA_SNAPSHOT=1` in the same PR as the schema change),
checks two instances starting together apply each migration once, and runs every `.down.sql` and the up files back.
`node scripts/check-migrations.mjs` requires a `-- destructive-ok: <reason>` marker on drops, type narrowing and
NOT NULL additions, and a `.down.sql` (or `-- no-down: <reason>`), for migrations 0026 and later.

`node scripts/upgrade-test.mjs [tag]` (nightly) builds the previous release tag from source in a git worktree (no image
is published), seeds it with fake data through its own API, starts the current build on the same database and checks
that no table lost rows and that accounts, transactions and net worth are identical. It needs `TEST_DATABASE_URL`.

## Journey tests (e2e)

`apps/e2e/tests/journeys/` holds the critical user journeys (#139). They use `fixtures.ts`: each Playwright worker
starts its own server on its own port with its own database (`PORT` is read by `scripts/start-server.mjs`), each test
gets a fresh user created through an invite, `user.api` seeds and verifies through the API in exact minor units, and
`app` is a page already signed in as that user. Use the UI only for the journey under test, and locators by role and
label. `totpCode()` computes a two-factor code for the 2FA journeys. A new feature adds its journey in a new
`tests/journeys/NN-name.spec.ts`.

### Journey list and running

| File                         | Journey                                                               |
| ---------------------------- | --------------------------------------------------------------------- |
| `00-harness`                 | the harness itself                                                    |
| `10-accounts-fx`             | three currencies, transfer with fee, missing rate and manual override |
| `20-transactions`            | splits, tag, category merge, attachment                               |
| `30-import`                  | CSV import, duplicate re-upload, revert                               |
| `40-scheduled`               | occurrence, auto-match, manual pay                                    |
| `50-investments`             | buy, sell, dividend, split, cost-basis switch                         |
| `60-budgets`                 | rollover and validation                                               |
| `70-reports`                 | net worth, saved report, CSV downloads                                |
| `80-multi-user`              | isolation, read-only share, revoke, deactivation                      |
| `90-two-factor`              | enrol, sign in with a code, recovery codes                            |
| `95-landing-language-mobile` | signed-out landing, Arabic RTL, phone navigation                      |

Titles tagged `@smoke` run on every PR (sharded in two, Chromium). The nightly run runs every journey on Firefox and
WebKit and the `@mobile` ones on Pixel 7 and iPhone 14 emulations. Locally: `E2E_JOURNEYS_ONLY=1 npx playwright test`
runs the journeys without the shared server, and `E2E_PROJECTS=firefox,webkit` picks other browsers. Reminder delivery,
budget alerts and SSO need an outbound sink, a moved clock or the OIDC double, so they stay in the API suite.
Journeys do not retry yet: raise `retries` to 1 once CI shows they are stable.

## Release checks (#140)

`.github/workflows/release-checks.yml` runs on every PR. Nothing in it tags, merges or publishes.

- **Conventional commits:** `scripts/release-lint.mjs` checks the PR title, and the commit subjects on feature PRs, because `release-on-main.yml` computes the version from them (`!:` or `BREAKING CHANGE` is major, `feat:` is minor, anything else is a patch). On a release PR to `main` old subjects only warn.
- **CHANGELOG:** a release PR to `main` must have a `## vX.Y.Z` section for the version the workflow will compute.
- **OpenAPI diff:** `apps/api/src/test/openapi.snapshot.json` is the checked-in API document (update with `UPDATE_OPENAPI_SNAPSHOT=1 pnpm --filter @cash-habibi/api test openapi`). A release PR diffs it against the snapshot in the previous tag with `scripts/openapi-diff.mjs`: a removed endpoint or response field, a type change or a new required request field fails unless a commit carries the breaking-change marker. The first release after this lands has no earlier snapshot and skips the diff.

### Supply chain (`.github/workflows/supply-chain.yml`)

- **Dependencies:** `node scripts/supply-chain.mjs audit` fails on a high or critical advisory that has a fix. An exception goes in `.github/audit-exceptions.json` as `{"id": "GHSA-...", "reason": "...", "expires": "YYYY-MM-DD"}`; once it expires the check fails again.
- **Licences:** `node scripts/supply-chain.mjs licenses` checks every production dependency against an AGPL-3.0 compatible allow-list.
- **Secrets:** `scripts/audit-scan.sh --diff BASE` scans a PR's commits; the weekly run scans the full history.
- **Image:** `scripts/image-check.sh IMAGE` checks non-root, healthcheck, no baked-in secrets and records the size; Trivy fails on a critical vulnerability with a fix and lists high ones.
- **SBOM:** `release-on-main.yml` attaches a CycloneDX SBOM of the lockfile to each release.

### Release verification (`.github/workflows/release-verify.yml`)

On a PR to `main`: the release image is built and checked (`scripts/image-check.sh`), then the `@smoke` journeys and the backup journey run against containers of that image (`E2E_IMAGE=cash-habibi:release`, see `apps/e2e/scripts/start-server.mjs`). The upgrade test replaces the previous release, built from source, with this commit on seeded data. `compose-smoke` in `ci.yml` boots the image with Postgres, waits on `/readyz` and runs the backup and restore drill. No image is published, so there is no post-release image pull; `release-on-main.yml` verifies the live deploy instead (`/healthz`, `/readyz`, docs).
