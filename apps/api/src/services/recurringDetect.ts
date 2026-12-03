import { and, eq, gte, isNull, lt, or, sql } from 'drizzle-orm';
import { addMonths, detectRecurring, type DetectedRecurring } from '@cash-habibi/core';
import { todayIn } from '../clock.js';
import type { Db } from '../db/client.js';
import {
  dismissedRecurring,
  payees,
  scheduledPayments,
  transactions,
  users,
} from '../db/schema.js';

/**
 * Recurring payments the user pays but has not scheduled (#102). Looks at the last 24 months of
 * standard expenses with a payee. Payees covered by an active rule (no end date, or one in the
 * future) are left out; dismissed suggestions are hidden unless asked for. Nothing is created here.
 */
export async function detectedRecurring(db: Db, userId: string, includeDismissed: boolean) {
  const [u] = await db.select({ tz: users.timezone }).from(users).where(eq(users.id, userId));
  const today = todayIn(u?.tz ?? 'UTC');
  const since = addMonths(today, -24);
  const rows = await db
    .select({
      payeeId: transactions.payeeId,
      currency: transactions.currency,
      amount: transactions.amount,
      date: transactions.postedDate,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
        eq(transactions.kind, 'standard'),
        lt(transactions.amount, 0n),
        gte(transactions.postedDate, since),
        sql`${transactions.payeeId} is not null`,
      ),
    );
  const found = detectRecurring(
    rows.map((r) => ({
      payeeId: r.payeeId!,
      currency: r.currency,
      amount: r.amount,
      date: r.date,
    })),
    today,
  );
  const covered = new Set(
    (
      await db
        .select({ payeeId: scheduledPayments.payeeId })
        .from(scheduledPayments)
        .where(
          and(
            eq(scheduledPayments.userId, userId),
            eq(scheduledPayments.isActive, true),
            or(isNull(scheduledPayments.endDate), gte(scheduledPayments.endDate, today)),
          ),
        )
    ).map((r) => r.payeeId),
  );
  const dismissed = new Set(
    (
      await db
        .select({ payeeId: dismissedRecurring.payeeId, currency: dismissedRecurring.currency })
        .from(dismissedRecurring)
        .where(eq(dismissedRecurring.userId, userId))
    ).map((d) => `${d.payeeId}|${d.currency}`),
  );
  const names = new Map(
    (
      await db
        .select({ id: payees.id, name: payees.name })
        .from(payees)
        .where(eq(payees.userId, userId))
    ).map((p) => [p.id, p.name]),
  );
  const items = found
    .filter((d) => !covered.has(d.payeeId))
    .map((d: DetectedRecurring) => ({
      payeeId: d.payeeId,
      payeeName: names.get(d.payeeId) ?? '',
      currency: d.currency,
      amount: d.amount.toString(),
      cadence: d.cadence,
      lastDate: d.lastDate,
      nextDate: d.nextDate,
      count: d.count,
      yearlyCost: d.yearlyCost.toString(),
      priceRise: d.priceRise ? { from: d.priceRise.from.toString(), to: d.priceRise.to.toString() } : null,
      dismissed: dismissed.has(`${d.payeeId}|${d.currency}`),
    }))
    .filter((d) => includeDismissed || !d.dismissed);
  // Yearly cost per currency only: no guessed conversion.
  const yearly = new Map<string, bigint>();
  for (const d of items)
    if (!d.dismissed) yearly.set(d.currency, (yearly.get(d.currency) ?? 0n) + BigInt(d.yearlyCost));
  return {
    items,
    yearlyByCurrency: [...yearly].map(([currency, total]) => ({
      currency,
      total: total.toString(),
    })),
  };
}

export async function setDismissed(
  db: Db,
  userId: string,
  payeeId: string,
  currency: string,
  dismissed: boolean,
) {
  if (dismissed)
    await db.insert(dismissedRecurring).values({ userId, payeeId, currency }).onConflictDoNothing();
  else
    await db
      .delete(dismissedRecurring)
      .where(
        and(
          eq(dismissedRecurring.userId, userId),
          eq(dismissedRecurring.payeeId, payeeId),
          eq(dismissedRecurring.currency, currency),
        ),
      );
}
