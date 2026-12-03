import { and, eq, gte, isNull, lte } from 'drizzle-orm';
import {
  addDays,
  bandSeries,
  baseline,
  baselineEvents,
  forecastEvents,
  weeklyGrid,
  type BaselineTx,
  type ForecastEvent,
  type KnownOccurrence,
} from '@cash-habibi/core';
import { todayIn } from '../clock.js';
import type { Db } from '../db/client.js';
import {
  accounts,
  budgets,
  paymentOccurrences,
  scheduledPayments,
  transactions,
  users,
} from '../db/schema.js';
import { accountBalance } from './accounts.js';
import { converter, loadRates } from './reports.js';
import { toRecurrence } from './scheduled.js';

/** Liability accounts are expected to sit below zero, so they are never flagged. */
const LIABILITY = new Set(['credit_card', 'loan', 'mortgage', 'other_liability']);

/** Trailing window the typical-day baseline is measured on, in days. */
const BASELINE_WINDOW_DAYS = 90;

export const OUTLOOK_ASSUMPTIONS = [
  'scheduled_exact', // scheduled payments are treated as exact amounts on their dates
  'baseline_trailing_window', // typical unscheduled spending comes from the trailing window
  'budgets_replace_category_average', // a category with a monthly budget uses budget/30 per day instead
  'band_one_sigma', // the band is one standard deviation of the daily unscheduled change
  'not_a_guarantee', // a planning range, not a guarantee
] as const;

/**
 * Cash flow outlook (#394): the scheduled-only forecast (#98) plus a typical-spending baseline and
 * an uncertainty band, per account in its own currency, with a base-currency total at today's rate.
 */
export async function cashOutlook(db: Db, userId: string, days: 30 | 90 | 365) {
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  const today = todayIn(u?.timezone ?? 'UTC');
  const to = addDays(today, days);
  const windowStart = addDays(today, -(BASELINE_WINDOW_DAYS - 1));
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
        lte(paymentOccurrences.dueDate, to),
      ),
    );
  const known = new Map<string, KnownOccurrence[]>();
  const materialized = new Set<string>();
  for (const o of occs) {
    known.set(o.scheduledPaymentId, [
      ...(known.get(o.scheduledPaymentId) ?? []),
      { dueDate: o.dueDate, status: o.status, expectedAmount: o.expectedAmount },
    ]);
    if (o.transactionId) materialized.add(o.transactionId);
  }
  // Trailing unscheduled activity: standard, not a transfer, not deleted, and not a
  // materialized scheduled payment (those are already projected exactly).
  const txRows = await db
    .select({
      id: transactions.id,
      accountId: transactions.accountId,
      amount: transactions.amount,
      currency: transactions.currency,
      postedDate: transactions.postedDate,
      categoryId: transactions.categoryId,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        eq(transactions.kind, 'standard'),
        isNull(transactions.transferId),
        isNull(transactions.deletedAt),
        gte(transactions.postedDate, windowStart),
        lte(transactions.postedDate, today),
      ),
    );
  const rowsByAccount = new Map<string, BaselineTx[]>();
  // spend[accountId][categoryId] = total expense (positive minor units) in the window
  const spend = new Map<string, Map<string, bigint>>();
  for (const t of txRows) {
    if (materialized.has(t.id)) continue;
    rowsByAccount.set(t.accountId, [
      ...(rowsByAccount.get(t.accountId) ?? []),
      { date: t.postedDate, amount: t.amount, categoryId: t.categoryId },
    ]);
    if (t.amount < 0n && t.categoryId) {
      const perCat = spend.get(t.accountId) ?? new Map<string, bigint>();
      perCat.set(t.categoryId, (perCat.get(t.categoryId) ?? 0n) - t.amount);
      spend.set(t.accountId, perCat);
    }
  }
  // Active monthly budgets; a budget only reaches accounts in its own currency, apportioned by
  // each account's share of the trailing-window spend in that category.
  const activeBudgets = await db
    .select()
    .from(budgets)
    .where(
      and(
        eq(budgets.userId, userId),
        eq(budgets.period, 'monthly'),
        lte(budgets.startsOn, today),
      ),
    );
  const budgetByAccount = new Map<string, Map<string, bigint>>();
  for (const b of activeBudgets) {
    if (b.endsOn !== null && b.endsOn < today) continue;
    let totalSpend = 0n;
    for (const [acctId, perCat] of spend) {
      const a = accts.find((x) => x.id === acctId);
      if (a?.currency === b.currency) totalSpend += perCat.get(b.categoryId) ?? 0n;
    }
    if (totalSpend === 0n) continue;
    for (const a of accts) {
      if (a.currency !== b.currency) continue;
      const s = spend.get(a.id)?.get(b.categoryId) ?? 0n;
      if (s === 0n) continue;
      const share = (b.amount * s) / totalSpend;
      const perCat = budgetByAccount.get(a.id) ?? new Map<string, bigint>();
      perCat.set(b.categoryId, (perCat.get(b.categoryId) ?? 0n) + share);
      budgetByAccount.set(a.id, perCat);
    }
  }
  const grid = weeklyGrid(today, to);
  const out = [];
  for (const a of accts) {
    if (a.valuationMode === 'manual') continue;
    const scheduled: ForecastEvent[] = rules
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
    const b = baseline(
      rowsByAccount.get(a.id) ?? [],
      today,
      BASELINE_WINDOW_DAYS,
      budgetByAccount.get(a.id) ?? new Map(),
    );
    const events = [...scheduled, ...baselineEvents(b, today, to)];
    const bal = await accountBalance(db, a, today);
    const start = BigInt(bal.balance ?? '0');
    const points = bandSeries(start, today, events, grid, b.dailyStd);
    const flagged =
      !LIABILITY.has(a.type) && points.some((p) => p.balance < 0n || p.low < 0n);
    out.push({
      accountId: a.id,
      name: a.name,
      type: a.type,
      currency: a.currency,
      startBalance: start.toString(),
      dailyMean: b.dailyMean.toString(),
      dailyStd: b.dailyStd.toString(),
      budgetedCategories: b.budgetedCategories,
      flagged,
      points: points.map((p) => ({
        date: p.date,
        balance: p.balance.toString(),
        low: p.low.toString(),
        high: p.high.toString(),
      })),
    });
  }
  // Base-currency total at today's rate; accounts whose currency has no rate are left out.
  const table = await loadRates(db);
  const { conv, missing } = converter(table, u?.baseCurrency ?? 'USD');
  const totals = grid.map((date) => ({ date, balance: 0n, low: 0n, high: 0n }));
  const inTotal = new Set<string>();
  for (const a of out) {
    const converted = a.points.map((p) => ({
      date: p.date,
      balance: conv(BigInt(p.balance), a.currency, today),
      low: conv(BigInt(p.low), a.currency, today),
      high: conv(BigInt(p.high), a.currency, today),
    }));
    if (converted.some((p) => p.balance === null || p.low === null || p.high === null)) continue;
    inTotal.add(a.accountId);
    for (let i = 0; i < totals.length; i++) {
      totals[i]!.balance += converted[i]!.balance!;
      totals[i]!.low += converted[i]!.low!;
      totals[i]!.high += converted[i]!.high!;
    }
  }
  return {
    from: today,
    to,
    days,
    baseCurrency: u?.baseCurrency ?? 'USD',
    scheduledOnly: false as const,
    assumptions: [...OUTLOOK_ASSUMPTIONS],
    baselineWindowDays: BASELINE_WINDOW_DAYS,
    accounts: out.map((a) => ({ ...a, inTotal: inTotal.has(a.accountId) })),
    total: {
      points: totals.map((p) => ({
        date: p.date,
        balance: p.balance.toString(),
        low: p.low.toString(),
        high: p.high.toString(),
      })),
      missingCurrencies: [...missing].sort(),
    },
  };
}
