import { and, eq } from 'drizzle-orm';
import { todayIn } from '../clock.js';
import type { Db } from '../db/client.js';
import { accounts, users } from '../db/schema.js';
import { accountBalance } from './accounts.js';
import { converter, loadRates } from './reports.js';

/**
 * FX exposure (#398): current balances grouped by currency, converted to the base currency at
 * today's rate, with each currency's share of the total in basis points. `pct` is a what-if
 * rate shock: every non-base currency is revalued at (100 + pct) / 100 of today's rate, a linear
 * approximation stated on screen. Currencies without a rate are listed, never guessed at 1.0.
 * Realized FX gain/loss on conversions is a separate deferred item; docs/decisions/0024 records
 * the cost-basis method it will use.
 */
export async function fxExposure(db: Db, userId: string, pct: number | null) {
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  const base = u?.baseCurrency ?? 'USD';
  const asOf = todayIn(u?.timezone ?? 'UTC');
  const accts = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.isArchived, false)));
  const native = new Map<string, bigint>();
  for (const a of accts) {
    const bal = await accountBalance(db, a, asOf);
    if (bal.balance === null) continue;
    native.set(a.currency, (native.get(a.currency) ?? 0n) + BigInt(bal.balance));
  }
  const table = await loadRates(db);
  const { conv, missing } = converter(table, base);
  const rows = [];
  let totalBase = 0n;
  const inBase = new Map<string, bigint>();
  for (const [currency, amount] of [...native.entries()].sort()) {
    const converted = currency === base ? amount : conv(amount, currency, asOf);
    if (converted === null) continue;
    inBase.set(currency, converted);
    totalBase += converted;
  }
  const factor = pct === null ? null : { num: 100n + BigInt(pct), den: 100n };
  for (const [currency, amount] of [...native.entries()].sort()) {
    const converted = inBase.get(currency);
    if (converted === undefined) {
      rows.push({
        currency,
        native: amount.toString(),
        inBase: null,
        shareBps: null,
        shockedInBase: null,
        delta: null,
      });
      continue;
    }
    const shocked =
      factor === null || currency === base
        ? converted
        : (converted * factor.num) / factor.den;
    rows.push({
      currency,
      native: amount.toString(),
      inBase: converted.toString(),
      // float-ok: a share ratio in basis points, not money
      shareBps: totalBase === 0n ? 0 : Number((converted * 10000n) / totalBase),
      shockedInBase: shocked.toString(),
      delta: (shocked - converted).toString(),
    });
  }
  return {
    baseCurrency: base,
    asOf,
    pct,
    totalBase: totalBase.toString(),
    missingCurrencies: [...missing].sort(),
    rows,
  };
}
