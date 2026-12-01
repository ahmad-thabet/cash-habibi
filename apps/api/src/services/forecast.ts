import { and, eq, gte, lte } from 'drizzle-orm';
import {
  forecastEnd,
  forecastEvents,
  projectBalance,
  type ForecastEvent,
  type KnownOccurrence,
} from '@cash-habibi/core';
import { todayIn } from '../clock.js';
import type { Db } from '../db/client.js';
import { accounts, paymentOccurrences, scheduledPayments, users } from '../db/schema.js';
import { accountBalance } from './accounts.js';
import { toRecurrence } from './scheduled.js';

/** Liability accounts are expected to sit below zero, so they are never flagged. */
const LIABILITY = new Set(['credit_card', 'loan', 'mortgage', 'other_liability']);

/**
 * Scheduled-only cash flow forecast (#98), per account in its own currency, no cross-currency total.
 * Start = balance today; events = active rules' future occurrences, where existing occurrence rows
 * win over the rule so materialized ones are not counted twice. Archived and manual accounts are skipped.
 */
export async function cashForecast(db: Db, userId: string, months: 3 | 6 | 12) {
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  const today = todayIn(u?.timezone ?? 'UTC');
  const to = forecastEnd(today, months);
  const accts = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.isArchived, false)));
  const rules = await db
    .select()
    .from(scheduledPayments)
    .where(and(eq(scheduledPayments.userId, userId), eq(scheduledPayments.isActive, true)));
  const occs = await db
    .select()
    .from(paymentOccurrences)
    .where(
      and(
        eq(paymentOccurrences.userId, userId),
        gte(paymentOccurrences.dueDate, today),
        lte(paymentOccurrences.dueDate, to),
      ),
    );
  const known = new Map<string, KnownOccurrence[]>();
  for (const o of occs)
    known.set(o.scheduledPaymentId, [
      ...(known.get(o.scheduledPaymentId) ?? []),
      { dueDate: o.dueDate, status: o.status, expectedAmount: o.expectedAmount },
    ]);
  const out = [];
  for (const a of accts) {
    if (a.valuationMode === 'manual') continue;
    const events: ForecastEvent[] = rules
      .filter((r) => r.accountId === a.id)
      .flatMap((r) =>
        forecastEvents(
          {
            direction: r.direction as 'expense' | 'income',
            amount: r.amount,
            recurrence: toRecurrence(r),
          },
          known.get(r.id) ?? [],
          today,
          to,
          u?.weekendDays,
        ),
      );
    if (events.length === 0) continue;
    const bal = await accountBalance(db, a, today);
    const start = BigInt(bal.balance ?? '0');
    const p = projectBalance(start, today, events);
    out.push({
      accountId: a.id,
      name: a.name,
      type: a.type,
      currency: a.currency,
      startBalance: start.toString(),
      points: p.points.map((x) => ({ date: x.date, balance: x.balance.toString() })),
      lowest: { date: p.lowest.date, balance: p.lowest.balance.toString() },
      firstBelowZero: p.firstBelowZero,
      flagged: !LIABILITY.has(a.type) && p.firstBelowZero !== null,
    });
  }
  return { from: today, to, months, scheduledOnly: true as const, accounts: out };
}
