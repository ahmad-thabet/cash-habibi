import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { occurrences } from '@cash-habibi/core';
import { toRecurrence } from './scheduled.js';
import type { Db } from '../db/client.js';
import { HttpError } from '../problem.js';
import * as s from '../db/schema.js';
import { clock } from '../clock.js';

async function assertCurrency(db: Db, code: string) {
  const cur = await db
    .select({ c: s.currencies.code })
    .from(s.currencies)
    .where(eq(s.currencies.code, code));
  if (cur.length === 0) throw new HttpError(422, `Unknown currency: ${code}`);
}

export const PEOPLE_KINDS = [
  'lend',
  'borrow',
  'repay_sent',
  'repay_received',
  'gift_sent',
  'gift_received',
] as const;
export type PeopleKind = (typeof PEOPLE_KINDS)[number];

/** Signed effect of an entry kind on the balance "net they owe me". Gifts never move it. */
const SIGN: Record<PeopleKind, number> = {
  lend: 1,
  borrow: -1,
  repay_sent: 1,
  repay_received: -1,
  gift_sent: 0,
  gift_received: 0,
};

export async function listPeople(db: Db, userId: string) {
  return db
    .select()
    .from(s.counterparties)
    .where(eq(s.counterparties.userId, userId))
    .orderBy(asc(s.counterparties.name));
}

export async function getPerson(db: Db, userId: string, id: string) {
  const [row] = await db
    .select()
    .from(s.counterparties)
    .where(and(eq(s.counterparties.id, id), eq(s.counterparties.userId, userId)));
  if (!row) throw new HttpError(404, 'Person not found');
  return row!;
}

export async function createPerson(
  db: Db,
  userId: string,
  input: { name: string; notes?: string | null | undefined },
) {
  const name = input.name.trim();
  if (!name) throw new HttpError(422, 'Name is required');
  const [dupe] = await db
    .select({ id: s.counterparties.id })
    .from(s.counterparties)
    .where(and(eq(s.counterparties.userId, userId), eq(s.counterparties.name, name)));
  if (dupe) throw new HttpError(409, 'A person with this name already exists');
  const [row] = await db
    .insert(s.counterparties)
    .values({ id: uuidv7(), userId, name, notes: input.notes ?? null })
    .returning();
  return row!;
}

export async function updatePerson(
  db: Db,
  userId: string,
  id: string,
  patch: { name?: string | undefined; notes?: string | null | undefined },
) {
  const person = await getPerson(db, userId, id);
  const name = patch.name !== undefined ? patch.name.trim() : person.name;
  if (!name) throw new HttpError(422, 'Name is required');
  if (name !== person.name) {
    const [dupe] = await db
      .select({ id: s.counterparties.id })
      .from(s.counterparties)
      .where(and(eq(s.counterparties.userId, userId), eq(s.counterparties.name, name)));
    if (dupe) throw new HttpError(409, 'A person with this name already exists');
  }
  const [row] = await db
    .update(s.counterparties)
    .set({
      name,
      notes: patch.notes !== undefined ? patch.notes : person.notes,
      updatedAt: sql`now()`,
    })
    .where(eq(s.counterparties.id, id))
    .returning();
  return row!;
}

export async function deletePerson(db: Db, userId: string, id: string) {
  await getPerson(db, userId, id);
  // #331: a person on a bill (as participant or payer) cannot be deleted; plain entries still cascade.
  const share = await db
    .select({ id: s.billShares.id })
    .from(s.billShares)
    .where(eq(s.billShares.counterpartyId, id))
    .limit(1);
  const payer = await db
    .select({ id: s.bills.id })
    .from(s.bills)
    .where(eq(s.bills.payerCounterpartyId, id))
    .limit(1);
  if (share.length > 0 || payer.length > 0)
    throw new HttpError(422, 'This person is on a bill: delete or edit the bill first');
  // Untie repayment schedules first: they keep running, just no longer post to a ledger.
  await db
    .update(s.scheduledPayments)
    .set({ counterpartyId: null })
    .where(eq(s.scheduledPayments.counterpartyId, id));
  await db.delete(s.counterparties).where(eq(s.counterparties.id, id)); // entries cascade
}

function parseKind(v: unknown): PeopleKind {
  if (typeof v !== 'string' || !(PEOPLE_KINDS as readonly string[]).includes(v)) {
    throw new HttpError(422, `Kind must be one of: ${PEOPLE_KINDS.join(', ')}`);
  }
  return v as PeopleKind;
}

function parseAmount(v: unknown): bigint {
  let n: bigint;
  try {
    n = BigInt(v as string);
  } catch {
    throw new HttpError(422, 'Amount must be an integer minor-unit value');
  }
  if (n <= 0n) throw new HttpError(422, 'Amount must be positive');
  return n;
}

/** Entries newest first, with the bill they came from when they materialized a share (#330). */
export async function listEntries(db: Db, userId: string, counterpartyId: string) {
  await getPerson(db, userId, counterpartyId);
  const rows = await db
    .select({ entry: s.peopleEntries, billId: s.billShares.billId, billTitle: s.bills.title })
    .from(s.peopleEntries)
    .leftJoin(s.billShares, eq(s.billShares.id, s.peopleEntries.billShareId))
    .leftJoin(s.bills, eq(s.bills.id, s.billShares.billId))
    .where(
      and(eq(s.peopleEntries.counterpartyId, counterpartyId), eq(s.peopleEntries.userId, userId)),
    )
    .orderBy(desc(s.peopleEntries.date), desc(s.peopleEntries.createdAt));
  return rows.map((r) => ({ ...r.entry, billId: r.billId ?? null, billTitle: r.billTitle ?? null }));
}

export async function createEntry(
  db: Db,
  userId: string,
  counterpartyId: string,
  input: {
    kind: unknown;
    amount: unknown;
    currency: string;
    date: string;
    notes?: string | null | undefined;
    transactionId?: string | null | undefined;
  },
) {
  await getPerson(db, userId, counterpartyId);
  const kind = parseKind(input.kind);
  const amount = parseAmount(input.amount);
  await assertCurrency(db, input.currency);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new HttpError(422, 'Date must be YYYY-MM-DD');
  const transactionId: string | null = input.transactionId ?? null;
  if (transactionId) {
    const [tx] = await db
      .select({ id: s.transactions.id })
      .from(s.transactions)
      .where(and(eq(s.transactions.id, transactionId), eq(s.transactions.userId, userId)));
    if (!tx) throw new HttpError(422, 'Linked transaction not found');
  }
  const [row] = await db
    .insert(s.peopleEntries)
    .values({
      id: uuidv7(),
      userId,
      counterpartyId,
      kind,
      amount,
      currency: input.currency,
      date: input.date,
      notes: input.notes ?? null,
      transactionId,
    })
    .returning();
  return row!;
}

export async function updateEntry(
  db: Db,
  userId: string,
  counterpartyId: string,
  entryId: string,
  patch: {
    kind?: unknown;
    amount?: unknown;
    currency?: string | undefined;
    date?: string | undefined;
    notes?: string | null | undefined;
    transactionId?: string | null | undefined;
  },
) {
  await getPerson(db, userId, counterpartyId);
  const [entry] = await db
    .select()
    .from(s.peopleEntries)
    .where(
      and(eq(s.peopleEntries.id, entryId), eq(s.peopleEntries.counterpartyId, counterpartyId)),
    );
  if (!entry) throw new HttpError(404, 'Entry not found');
  const kind = patch.kind !== undefined ? parseKind(patch.kind) : (entry.kind as PeopleKind);
  const amount = patch.amount !== undefined ? parseAmount(patch.amount) : entry.amount;
  const currency = patch.currency ?? entry.currency;
  await assertCurrency(db, currency);
  const date = patch.date ?? entry.date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(422, 'Date must be YYYY-MM-DD');
  const transactionId =
    patch.transactionId !== undefined ? patch.transactionId : entry.transactionId;
  if (transactionId) {
    const [tx] = await db
      .select({ id: s.transactions.id })
      .from(s.transactions)
      .where(and(eq(s.transactions.id, transactionId), eq(s.transactions.userId, userId)));
    if (!tx) throw new HttpError(422, 'Linked transaction not found');
  }
  const [row] = await db
    .update(s.peopleEntries)
    .set({
      kind,
      amount,
      currency,
      date,
      notes: patch.notes !== undefined ? patch.notes : entry.notes,
      transactionId,
      updatedAt: sql`now()`,
    })
    .where(eq(s.peopleEntries.id, entryId))
    .returning();
  return row!;
}

export async function deleteEntry(db: Db, userId: string, counterpartyId: string, entryId: string) {
  await getPerson(db, userId, counterpartyId);
  const [entry] = await db
    .select({ id: s.peopleEntries.id })
    .from(s.peopleEntries)
    .where(
      and(eq(s.peopleEntries.id, entryId), eq(s.peopleEntries.counterpartyId, counterpartyId)),
    );
  if (!entry) throw new HttpError(404, 'Entry not found');
  await db.delete(s.peopleEntries).where(eq(s.peopleEntries.id, entryId));
}

export type PersonBalance = { counterpartyId: string; currency: string; balance: string };

/** Net balance per person per currency: positive means they owe the user, negative means the user owes them. */
export async function balances(db: Db, userId: string): Promise<PersonBalance[]> {
  const rows = await db
    .select({
      counterpartyId: s.peopleEntries.counterpartyId,
      currency: s.peopleEntries.currency,
      kind: s.peopleEntries.kind,
      total: sql<string>`sum(${s.peopleEntries.amount})`,
    })
    .from(s.peopleEntries)
    .where(eq(s.peopleEntries.userId, userId))
    .groupBy(s.peopleEntries.counterpartyId, s.peopleEntries.currency, s.peopleEntries.kind);
  const acc = new Map<string, { counterpartyId: string; currency: string; total: bigint }>();
  for (const r of rows) {
    const key = `${r.counterpartyId}|${r.currency}`;
    const slot = acc.get(key) ?? {
      counterpartyId: r.counterpartyId,
      currency: r.currency,
      total: 0n,
    };
    slot.total += BigInt(SIGN[r.kind as PeopleKind]) * BigInt(r.total);
    acc.set(key, slot);
  }
  return [...acc.values()].map((v) => ({
    counterpartyId: v.counterpartyId,
    currency: v.currency,
    balance: v.total.toString(),
  }));
}

export interface PayoffRow {
  currency: string;
  /** Signed: positive means they owe the user, negative means the user owes them. */
  balance: string;
  /** Active repayment rules feeding this currency on the settling side. */
  ruleCount: number;
  /** Estimated date the balance reaches zero, or null when no schedule covers it. */
  payoffDate: string | null;
  occurrencesNeeded: number | null;
  /** True when a schedule covers the balance but payoff lands past the projection horizon. */
  capped: boolean;
}

const PAYOFF_HORIZON_DAYS = 365 * 10;
const PAYOFF_MAX_OCCURRENCES = 1000;

/**
 * When the balance with a person reaches zero given their active repayment rules.
 * Rules on the settling side only: income rules (they pay the user) settle a positive balance,
 * expense rules (the user pays them) settle a negative one.
 */
export async function payoffProjection(
  db: Db,
  user: { id: string; timezone: string; weekendDays: readonly number[] },
  counterpartyId: string,
): Promise<PayoffRow[]> {
  await getPerson(db, user.id, counterpartyId);
  const mine = (await balances(db, user.id)).filter(
    (b) => b.counterpartyId === counterpartyId && b.balance !== '0',
  );
  if (mine.length === 0) return [];
  const rules = await db
    .select()
    .from(s.scheduledPayments)
    .where(
      and(
        eq(s.scheduledPayments.userId, user.id),
        eq(s.scheduledPayments.counterpartyId, counterpartyId),
        eq(s.scheduledPayments.isActive, true),
      ),
    );
  const today = clock.now().toLocaleDateString('en-CA', { timeZone: user.timezone });
  const horizon = new Date(clock.ms() + PAYOFF_HORIZON_DAYS * 86_400_000).toLocaleDateString(
    'en-CA',
    { timeZone: user.timezone },
  );

  const rows: PayoffRow[] = [];
  for (const b of mine) {
    const owed = BigInt(b.balance);
    const side = owed > 0n ? 'income' : 'expense';
    const feeding = rules.filter((r) => r.currency === b.currency && r.direction === side);
    const events = feeding
      .flatMap((r) =>
        occurrences(toRecurrence(r), today, horizon, user.weekendDays).map((date) => ({
          date,
          amount: r.amount,
        })),
      )
      .sort((x, y) => (x.date < y.date ? -1 : 1));
    let remaining = owed < 0n ? -owed : owed;
    let payoffDate: string | null = null;
    let used = 0;
    const cappedAt = Math.min(events.length, PAYOFF_MAX_OCCURRENCES);
    for (const e of events.slice(0, PAYOFF_MAX_OCCURRENCES)) {
      remaining -= e.amount;
      used++;
      if (remaining <= 0n) {
        payoffDate = e.date;
        break;
      }
    }
    rows.push({
      currency: b.currency,
      balance: b.balance,
      ruleCount: feeding.length,
      payoffDate,
      occurrencesNeeded: payoffDate ? used : null,
      capped: payoffDate === null && cappedAt > 0,
    });
  }
  return rows;
}
