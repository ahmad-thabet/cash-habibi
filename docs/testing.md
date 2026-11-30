# Testing kit

Every test builds fake data the same way, controls time, and never reaches the internet. All data is fake: names
come from small fixed lists, tickers are `DEMOA`/`DEMOB`/`FAKE*`, account numbers come from the reserved fake range
`9990000001`-`9990000099`. Never use real sheet data or real tickers.

## Core: seeded factories (`@ledger/core/testkit`)

`rng(seed)` is deterministic: the same seed gives the same output. `EDGE` lists the cases every money and text path
should survive (zero, two and three decimal currencies, amounts past 2^53 minor units, Arabic and RTL names, long
strings, emoji, leap days, month ends, year boundaries, DST changes, weekend shifting).

```ts
import { rng, fakeAccount, fakeTransaction, EDGE } from '@ledger/core/testkit';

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
test database. For time-dependent specs set `TEST_CLOCK_CONTROL=true` and use `/__test/clock`. A spec that needs a
provider starts a double on loopback and points the setting at it.

## Sample statements

`pnpm samples:gen` writes CSV, OFX, QIF and CAMT.053 files to `samples/statements` from a fixed seed.
`pnpm samples:check` fails if the committed files differ from a fresh run. The importer reads CSV today; the other
formats are fixtures for future parsers.
