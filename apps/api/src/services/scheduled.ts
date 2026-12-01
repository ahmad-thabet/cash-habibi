import { and, eq, gte, inArray, isNull, lt, lte, ne, sql } from 'drizzle-orm';
import { addDays, classify, occurrences, scoreMatch, type RecurrenceRule } from '@cash-habibi/core';
import { todayIn } from '../clock.js';
import { v7 as uuidv7 } from 'uuid';
import { isPgError } from '../common.js';
import type { Db } from '../db/client.js';
import {
  accounts,
  categories,
  counterparties,
  paymentOccurrences,
  payees,
  peopleEntries,
  scheduledPayments,
  transactions,
  users,
} from '../db/schema.js';
import { HttpError } from '../problem.js';
import { createTransaction } from './transactions.js';

export type RuleRow = typeof scheduledPayments.$inferSelect;
export type OccRow = typeof paymentOccurrences.$inferSelect;
type UserRow = typeof users.$inferSelect;

export const ruleDto = (r: RuleRow) => ({
  id: r.id,
  name: r.name,
  direction: r.direction,
  amount: r.amount.toString(),
  currency: r.currency,
  isEstimate: r.isEstimate,
  accountId: r.accountId,
  categoryId: r.categoryId,
  payeeId: r.payeeId,
  counterpartyId: r.counterpartyId,
  frequency: r.frequency,
  intervalCount: r.intervalCount,
  byMonthDay: r.byMonthDay,
  byWeekday: r.byWeekday,
  byMonth: r.byMonth,
  startDate: r.startDate,
  endDate: r.endDate,
  maxOccurrences: r.maxOccurrences,
  weekendAdjustment: r.weekendAdjustment,
  remindDaysBefore: r.remindDaysBefore,
  autoMatch: r.autoMatch,
  matchTolerancePct: r.matchTolerancePct,
  matchWindowDays: r.matchWindowDays,
  isActive: r.isActive,
  notes: r.notes,
});

export const occDto = (o: OccRow) => ({
  id: o.id,
  scheduledPaymentId: o.scheduledPaymentId,
  dueDate: o.dueDate,
  expectedAmount: o.expectedAmount.toString(),
  currency: o.currency,
  isOverridden: o.isOverridden,
  status: o.status,
  transactionId: o.transactionId,
  paidOn: o.paidOn,
  actualAmount: o.actualAmount === null ? null : o.actualAmount.toString(),
  /** actual minus expected, when paid with a different amount. */
  difference: o.actualAmount === null ? null : (o.actualAmount - o.expectedAmount).toString(),
  matchedBy: o.matchedBy,
  matchScore: o.matchScore,
  needsReview: o.needsReview,
  skippedReason: o.skippedReason,
});

export async function getRule(db: Db, userId: string, id: string): Promise<RuleRow> {
  const [r] = await db
    .select()
    .from(scheduledPayments)
    .where(and(eq(scheduledPayments.id, id), eq(scheduledPayments.userId, userId)));
  if (!r) throw new HttpError(404, 'Scheduled payment not found');
  return r;
}
export async function getOcc(db: Db, userId: string, id: string): Promise<OccRow> {
  const [o] = await db
    .select()
    .from(paymentOccurrences)
    .where(and(eq(paymentOccurrences.id, id), eq(paymentOccurrences.userId, userId)));
  if (!o) throw new HttpError(404, 'Occurrence not found');
  return o;
}

export async function validateRule(
  db: Db,
  userId: string,
  r: Pick<
    RuleRow,
    | 'accountId'
    | 'categoryId'
    | 'payeeId'
    | 'counterpartyId'
    | 'currency'
    | 'frequency'
    | 'byMonth'
    | 'byMonthDay'
    | 'direction'
  >,
) {
  if (r.accountId) {
    const [a] = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, r.accountId), eq(accounts.userId, userId)));
    if (!a) throw new HttpError(422, 'Unknown account');
    if (a.currency !== r.currency)
      throw new HttpError(422, `Currency must match the account currency (${a.currency})`);
    if (a.valuationMode === 'manual')
      throw new HttpError(422, 'Manual-valuation accounts cannot be used');
  }
  if (r.categoryId) {
    const [c] = await db
      .select()
      .from(categories)
      .where(and(eq(categories.id, r.categoryId), eq(categories.userId, userId)));
    if (!c) throw new HttpError(422, 'Unknown category');
    if (c.kind !== r.direction) throw new HttpError(422, 'Category kind must match the direction');
  }
  if (r.payeeId) {
    const [p] = await db
      .select()
      .from(payees)
      .where(and(eq(payees.id, r.payeeId), eq(payees.userId, userId)));
    if (!p) throw new HttpError(422, 'Unknown payee');
  }
  if (r.counterpartyId) {
    const [cp] = await db
      .select()
      .from(counterparties)
      .where(and(eq(counterparties.id, r.counterpartyId), eq(counterparties.userId, userId)));
    if (!cp) throw new HttpError(422, 'Unknown person');
  }
}

export const toRecurrence = (r: RuleRow): RecurrenceRule => ({
  frequency: r.frequency as RecurrenceRule['frequency'],
  intervalCount: r.intervalCount,
  byMonthDay: r.byMonthDay,
  byWeekday: r.byWeekday,
  byMonth: r.byMonth,
  startDate: r.startDate,
  endDate: r.endDate,
  maxOccurrences: r.maxOccurrences,
  weekendAdjustment: r.weekendAdjustment as NonNullable<RecurrenceRule['weekendAdjustment']>,
});

/**
 * Regenerate a rule's occurrences. Only future (due >= today), pending, non-overridden rows are touched.
 * Past, skipped, paid and overridden occurrences are never changed or deleted (plan section 7).
 * `backfillDays` lets a newly created rule with a past start date show recent overdue items.
 */
export async function regenerate(
  db: Db,
  user: Pick<UserRow, 'timezone' | 'weekendDays'>,
  rule: RuleRow,
  today = todayIn(user.timezone),
  backfillDays = 0,
) {
  const horizon = rule.frequency === 'monthly' || rule.frequency === 'yearly' ? 12 * 31 : 90;
  const from =
    rule.frequency === 'once' && backfillDays > 0
      ? rule.startDate
      : backfillDays > 0
        ? addDays(today, -backfillDays)
        : today;
  const to = rule.frequency === 'once' ? rule.startDate : addDays(today, horizon);
  const want = rule.isActive ? occurrences(toRecurrence(rule), from, to, user.weekendDays) : [];
  const wantSet = new Set(want);
  const existing = await db
    .select()
    .from(paymentOccurrences)
    .where(eq(paymentOccurrences.scheduledPaymentId, rule.id));
  const have = new Map(existing.map((o) => [o.dueDate, o]));
  const mutable = (o: OccRow) => o.dueDate >= today && o.status === 'pending' && !o.isOverridden;
  const stale = existing.filter((o) => mutable(o) && !wantSet.has(o.dueDate)).map((o) => o.id);
  if (stale.length)
    await db.delete(paymentOccurrences).where(inArray(paymentOccurrences.id, stale));
  const fresh = want.filter((d) => !have.has(d));
  if (fresh.length) {
    await db
      .insert(paymentOccurrences)
      .values(
        fresh.map((d) => ({
          id: uuidv7(),
          userId: rule.userId,
          scheduledPaymentId: rule.id,
          dueDate: d,
          expectedAmount: rule.amount,
          currency: rule.currency,
        })),
      )
      .onConflictDoNothing();
  }
  const changed = existing
    .filter(
      (o) =>
        mutable(o) &&
        wantSet.has(o.dueDate) &&
        (o.expectedAmount !== rule.amount || o.currency !== rule.currency),
    )
    .map((o) => o.id);
  if (changed.length)
    await db
      .update(paymentOccurrences)
      .set({
        expectedAmount: rule.amount,
        currency: rule.currency,
        updatedAt: new Date().toISOString(),
      })
      .where(inArray(paymentOccurrences.id, changed));
}

/** Daily job: regenerate every active rule for every user. */
export async function runGeneration(db: Db): Promise<number> {
  const rules = await db
    .select()
    .from(scheduledPayments)
    .where(eq(scheduledPayments.isActive, true));
  const us = new Map((await db.select().from(users)).map((u) => [u.id, u]));
  let n = 0;
  for (const r of rules) {
    const u = us.get(r.userId);
    if (!u) continue;
    await regenerate(db, u, r);
    n++;
  }
  return n;
}

// ---- linking

async function loadLinkable(db: Db, userId: string, transactionId: string) {
  const [t] = await db
    .select()
    .from(transactions)
    .where(and(eq(transactions.id, transactionId), eq(transactions.userId, userId)));
  if (!t || t.deletedAt) throw new HttpError(404, 'Transaction not found');
  if (t.kind === 'transfer')
    throw new HttpError(422, 'Transfers cannot satisfy a scheduled payment');
  const [used] = await db
    .select({ id: paymentOccurrences.id })
    .from(paymentOccurrences)
    .where(eq(paymentOccurrences.transactionId, t.id));
  if (used) throw new HttpError(409, 'Transaction is already linked to an occurrence');
  return t;
}

function checkFits(
  rule: RuleRow,
  occ: OccRow,
  t: { currency: string; amount: bigint; accountId: string },
) {
  if (t.currency !== occ.currency)
    throw new HttpError(422, 'Currency differs from the scheduled payment');
  if (rule.accountId && rule.accountId !== t.accountId)
    throw new HttpError(422, 'Transaction is in a different account than the scheduled payment');
  if ((rule.direction === 'expense') !== t.amount < 0n)
    throw new HttpError(422, `Transaction direction does not match an ${rule.direction}`);
}

async function doLink(
  db: Db,
  occ: OccRow,
  t: { id: string; amount: bigint; postedDate: string },
  by: 'manual' | 'auto' | 'created',
  score?: number,
) {
  try {
    const [row] = await db
      .update(paymentOccurrences)
      .set({
        status: 'paid',
        transactionId: t.id,
        paidOn: t.postedDate,
        actualAmount: t.amount < 0n ? -t.amount : t.amount,
        matchedBy: by,
        matchScore: score === undefined ? null : score.toFixed(3),
        needsReview: by === 'auto',
        skippedReason: null,
        updatedAt: new Date().toISOString(),
      })
      .where(and(eq(paymentOccurrences.id, occ.id), eq(paymentOccurrences.status, 'pending')))
      .returning();
    if (!row) throw new HttpError(409, 'Occurrence is not pending');
    const rule = await getRule(db, occ.userId, occ.scheduledPaymentId);
    if (rule.counterpartyId) {
      await db.insert(peopleEntries).values({
        id: uuidv7(),
        userId: occ.userId,
        counterpartyId: rule.counterpartyId,
        kind: rule.direction === 'expense' ? 'repay_sent' : 'repay_received',
        amount: t.amount < 0n ? -t.amount : t.amount,
        currency: rule.currency,
        date: t.postedDate,
        transactionId: t.id,
        occurrenceId: occ.id,
      });
    }
    return row;
  } catch (e) {
    if (isPgError(e, '23505'))
      throw new HttpError(409, 'Transaction is already linked to an occurrence');
    throw e;
  }
}

export async function linkExisting(db: Db, userId: string, occId: string, transactionId: string) {
  return db.transaction(async (tx) => {
    const d = tx as unknown as Db;
    const occ = await getOcc(d, userId, occId);
    if (occ.status !== 'pending') throw new HttpError(409, 'Occurrence is not pending');
    const rule = await getRule(d, userId, occ.scheduledPaymentId);
    const t = await loadLinkable(d, userId, transactionId);
    checkFits(rule, occ, t);
    return doLink(d, occ, t, 'manual');
  });
}

export interface PayInput {
  accountId?: string | undefined;
  amount?: bigint | undefined;
  postedDate?: string | undefined;
  payeeId?: string | null | undefined;
  categoryId?: string | null | undefined;
  description?: string | null | undefined;
}

/** "Mark as paid": create the transaction from the rule (prefilled, overridable) and link it as matched_by='created'. */
export async function payOccurrence(db: Db, user: UserRow, occId: string, i: PayInput) {
  return db.transaction(async (tx) => {
    const d = tx as unknown as Db;
    const occ = await getOcc(d, user.id, occId);
    if (occ.status !== 'pending') throw new HttpError(409, 'Occurrence is not pending');
    const rule = await getRule(d, user.id, occ.scheduledPaymentId);
    const accountId = i.accountId ?? rule.accountId;
    if (!accountId) throw new HttpError(422, 'An account is required to mark this payment as paid');
    const magnitude = i.amount ?? occ.expectedAmount;
    if (magnitude <= 0n) throw new HttpError(422, 'Amount must be positive');
    const t = await createTransaction(d, user.id, {
      accountId,
      amount: rule.direction === 'expense' ? -magnitude : magnitude,
      postedDate: i.postedDate ?? todayIn(user.timezone),
      payeeId: i.payeeId === undefined ? rule.payeeId : i.payeeId,
      categoryId: i.categoryId === undefined ? rule.categoryId : i.categoryId,
      description: i.description === undefined ? rule.name : i.description,
    });
    checkFits(rule, occ, t);
    return { occurrence: await doLink(d, occ, t, 'created'), transactionId: t.id };
  });
}

export async function skipOccurrence(db: Db, userId: string, occId: string, reason: string) {
  const occ = await getOcc(db, userId, occId);
  if (occ.status !== 'pending') throw new HttpError(409, 'Only pending occurrences can be skipped');
  const [row] = await db
    .update(paymentOccurrences)
    .set({ status: 'skipped', skippedReason: reason, updatedAt: new Date().toISOString() })
    .where(eq(paymentOccurrences.id, occ.id))
    .returning();
  return row!;
}

/** Return a paid or skipped occurrence to pending. The linked transaction itself is left alone (undo of an auto-match). */
export async function unlinkOccurrence(db: Db, userId: string, occId: string) {
  const occ = await getOcc(db, userId, occId);
  if (occ.status === 'pending') throw new HttpError(409, 'Occurrence is already pending');
  await db.delete(peopleEntries).where(eq(peopleEntries.occurrenceId, occ.id));
  const [row] = await db
    .update(paymentOccurrences)
    .set({
      status: 'pending',
      transactionId: null,
      paidOn: null,
      actualAmount: null,
      matchedBy: null,
      matchScore: null,
      needsReview: false,
      skippedReason: null,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(paymentOccurrences.id, occ.id))
    .returning();
  return row!;
}

export async function confirmOccurrence(db: Db, userId: string, occId: string) {
  const occ = await getOcc(db, userId, occId);
  const [row] = await db
    .update(paymentOccurrences)
    .set({ needsReview: false, updatedAt: new Date().toISOString() })
    .where(eq(paymentOccurrences.id, occ.id))
    .returning();
  return row!;
}

export async function overrideOccurrence(
  db: Db,
  userId: string,
  occId: string,
  p: { dueDate?: string | undefined; expectedAmount?: bigint | undefined },
) {
  const occ = await getOcc(db, userId, occId);
  if (occ.status !== 'pending') throw new HttpError(409, 'Only pending occurrences can be edited');
  if (p.expectedAmount !== undefined && p.expectedAmount <= 0n)
    throw new HttpError(422, 'Amount must be positive');
  try {
    const [row] = await db
      .update(paymentOccurrences)
      .set({
        ...(p.dueDate ? { dueDate: p.dueDate } : {}),
        ...(p.expectedAmount !== undefined ? { expectedAmount: p.expectedAmount } : {}),
        isOverridden: true,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(paymentOccurrences.id, occ.id))
      .returning();
    return row!;
  } catch (e) {
    if (isPgError(e, '23505'))
      throw new HttpError(409, 'Another occurrence already has that due date');
    throw e;
  }
}

// ---- matching

interface Cand {
  occ: OccRow;
  rule: RuleRow;
}
async function candidatesFor(
  db: Db,
  userId: string,
  t: { currency: string; amount: bigint; accountId: string; postedDate: string },
): Promise<Cand[]> {
  const lo = addDays(t.postedDate, -31),
    hi = addDays(t.postedDate, 31);
  const rows = await db
    .select({ occ: paymentOccurrences, rule: scheduledPayments })
    .from(paymentOccurrences)
    .innerJoin(scheduledPayments, eq(scheduledPayments.id, paymentOccurrences.scheduledPaymentId))
    .where(
      and(
        eq(paymentOccurrences.userId, userId),
        eq(paymentOccurrences.status, 'pending'),
        eq(paymentOccurrences.currency, t.currency),
        gte(paymentOccurrences.dueDate, lo),
        lte(paymentOccurrences.dueDate, hi),
        eq(scheduledPayments.direction, t.amount < 0n ? 'expense' : 'income'),
      ),
    );
  return rows.filter((r) => !r.rule.accountId || r.rule.accountId === t.accountId);
}

async function scoreAll(
  db: Db,
  userId: string,
  t: {
    currency: string;
    amount: bigint;
    accountId: string;
    postedDate: string;
    description: string | null;
    payeeName: string | null;
  },
) {
  const out = [];
  for (const { occ, rule } of await candidatesFor(db, userId, t)) {
    const [payee] = rule.payeeId
      ? await db.select({ name: payees.name }).from(payees).where(eq(payees.id, rule.payeeId))
      : [];
    const s = scoreMatch(
      {
        currency: occ.currency,
        amount: occ.expectedAmount,
        dueDate: occ.dueDate,
        accountId: rule.accountId,
        payee: payee?.name ?? null,
        name: rule.name,
        isEstimate: rule.isEstimate,
        tolerancePct: Number(rule.matchTolerancePct),
        windowDays: rule.matchWindowDays,
      },
      {
        currency: t.currency,
        amount: t.amount,
        accountId: t.accountId,
        postedDate: t.postedDate,
        payee: t.payeeName,
        description: t.description,
      },
    );
    out.push({ occ, rule, s, action: classify(s, rule.autoMatch) });
  }
  return out.sort((a, b) => b.s.score - a.s.score);
}

async function txContext(db: Db, t: { payeeId: string | null; description: string | null }) {
  const [p] = t.payeeId
    ? await db.select({ name: payees.name }).from(payees).where(eq(payees.id, t.payeeId))
    : [];
  return { description: t.description, payeeName: p?.name ?? null };
}

/** Run after a manual transaction create or an import commit. Links the best candidate scoring >= 0.85 (auto_match rules only). */
export async function autoMatchTransaction(
  db: Db,
  userId: string,
  tr: {
    id: string;
    currency: string;
    amount: bigint;
    accountId: string;
    postedDate: string;
    payeeId: string | null;
    description: string | null;
    kind?: string;
    transferId?: string | null;
  },
): Promise<OccRow | null> {
  if (tr.kind === 'transfer' || tr.transferId) return null;
  const scored = await scoreAll(db, userId, { ...tr, ...(await txContext(db, tr)) });
  for (const c of scored) {
    if (c.action !== 'auto_link') continue;
    try {
      return await db.transaction(async (tx) =>
        doLink(tx as unknown as Db, c.occ, tr, 'auto', c.s.score),
      );
    } catch (e) {
      if (e instanceof HttpError) continue;
      throw e;
    }
  }
  return null;
}

export async function suggestionsFor(db: Db, userId: string, occId: string) {
  const occ = await getOcc(db, userId, occId);
  if (occ.status !== 'pending') return [];
  const rule = await getRule(db, userId, occ.scheduledPaymentId);
  const lo = addDays(occ.dueDate, -rule.matchWindowDays),
    hi = addDays(occ.dueDate, rule.matchWindowDays);
  const rows = await db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
        eq(transactions.currency, occ.currency),
        ne(transactions.kind, 'transfer'),
        gte(transactions.postedDate, lo),
        lte(transactions.postedDate, hi),
        rule.direction === 'expense'
          ? lt(transactions.amount, 0n)
          : sql`${transactions.amount} > 0`,
        rule.accountId ? eq(transactions.accountId, rule.accountId) : undefined,
        sql`not exists (select 1 from payment_occurrences p where p.transaction_id = ${transactions.id})`,
      ),
    );
  const [payee] = rule.payeeId
    ? await db.select({ name: payees.name }).from(payees).where(eq(payees.id, rule.payeeId))
    : [];
  const out = [];
  for (const t of rows) {
    const ctx = await txContext(db, t);
    const s = scoreMatch(
      {
        currency: occ.currency,
        amount: occ.expectedAmount,
        dueDate: occ.dueDate,
        accountId: rule.accountId,
        payee: payee?.name ?? null,
        name: rule.name,
        isEstimate: rule.isEstimate,
        tolerancePct: Number(rule.matchTolerancePct),
        windowDays: rule.matchWindowDays,
      },
      {
        currency: t.currency,
        amount: t.amount,
        accountId: t.accountId,
        postedDate: t.postedDate,
        payee: ctx.payeeName,
        description: ctx.description,
      },
    );
    if (s.eligible && s.score >= 0.5)
      out.push({
        transactionId: t.id,
        postedDate: t.postedDate,
        amount: t.amount.toString(),
        description: t.description,
        score: Number(s.score.toFixed(3)),
      });
  }
  return out.sort((a, b) => b.score - a.score);
}
