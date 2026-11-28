import { and, eq, or, sql } from 'drizzle-orm';
import { HttpError } from '../problem.js';
import type { Db } from '../db/client.js';
import {
  accounts,
  budgets,
  currencies,
  instruments,
  paymentOccurrences,
  peopleEntries,
  scheduledPayments,
  transactions,
  userCurrencies,
  users,
} from '../db/schema.js';

export async function selectedCurrencyCodes(db: Db, userId: string): Promise<string[]> {
  const rows = await db
    .select({ code: userCurrencies.code })
    .from(userCurrencies)
    .where(eq(userCurrencies.userId, userId))
    .orderBy(userCurrencies.code);
  return rows.map((r) => r.code);
}

export async function addSelectedCurrency(db: Db, userId: string, code: string): Promise<void> {
  const [cur] = await db
    .select({ code: currencies.code })
    .from(currencies)
    .where(and(eq(currencies.code, code), eq(currencies.isActive, true)));
  if (!cur) throw new HttpError(400, 'Unknown currency');
  await db
    .insert(userCurrencies)
    .values({ userId, code })
    .onConflictDoNothing({ target: [userCurrencies.userId, userCurrencies.code] });
}

export interface CurrencyReference {
  kind: string;
  count: number;
}

/**
 * What in the user's own data still uses a currency. Historical reference data
 * (global fx rates, net-worth snapshots) is intentionally not blocking: it stays
 * correct after un-selecting because the currency row itself is never deleted.
 */
export async function currencyReferences(
  db: Db,
  userId: string,
  code: string,
): Promise<CurrencyReference[]> {
  const refs: CurrencyReference[] = [];
  const count = async (q: Promise<{ n: number }[]>, kind: string) => {
    const [row] = await q;
    if (row && row.n > 0) refs.push({ kind, count: row.n });
  };
  await count(
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.baseCurrency, code))),
    'base currency',
  );
  await count(
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.currency, code))),
    'accounts',
  );
  await count(
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          or(eq(transactions.currency, code), eq(transactions.foreignCurrency, code)),
        ),
      ),
    'transactions',
  );
  await count(
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(scheduledPayments)
      .where(and(eq(scheduledPayments.userId, userId), eq(scheduledPayments.currency, code))),
    'scheduled payments',
  );
  await count(
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(paymentOccurrences)
      .where(and(eq(paymentOccurrences.userId, userId), eq(paymentOccurrences.currency, code))),
    'scheduled occurrences',
  );
  await count(
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(instruments)
      .where(and(eq(instruments.userId, userId), eq(instruments.currency, code))),
    'investments',
  );
  await count(
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(budgets)
      .where(and(eq(budgets.userId, userId), eq(budgets.currency, code))),
    'budgets',
  );
  await count(
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(peopleEntries)
      .where(and(eq(peopleEntries.userId, userId), eq(peopleEntries.currency, code))),
    'people entries',
  );
  return refs;
}

export async function removeSelectedCurrency(db: Db, userId: string, code: string): Promise<void> {
  const refs = await currencyReferences(db, userId, code);
  if (refs.length)
    throw new HttpError(
      409,
      `Currency is still used by ${refs.map((r) => `${r.count} ${r.kind}`).join(', ')}`,
    );
  await db
    .delete(userCurrencies)
    .where(and(eq(userCurrencies.userId, userId), eq(userCurrencies.code, code)));
}
