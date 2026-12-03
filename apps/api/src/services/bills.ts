import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { splitEqual, splitExact, splitPercent } from '@cash-habibi/core';
import type { Db } from '../db/client.js';
import { HttpError } from '../problem.js';
import * as s from '../db/schema.js';

/** #329: create bills paid by the user; each non-self share materializes a lend entry. */

export const SPLIT_MODES = ['equal', 'exact', 'percent'] as const;
export type SplitMode = (typeof SPLIT_MODES)[number];

export interface ShareInput {
  /** null is the user's own share, which never creates an entry. */
  counterpartyId: string | null;
  /** exact: minor units; percent: basis points; equal: ignored. */
  input?: string | null | undefined;
}

export interface BillInput {
  title: unknown;
  currency: string;
  totalMinor: unknown;
  splitMode: unknown;
  paidAt: string;
  transactionId?: string | null | undefined;
  note?: string | null | undefined;
  payerCounterpartyId?: string | null | undefined;
  shares: ShareInput[];
}

/** #335: the payer's share never creates an entry; the user's share is the only debt tracked. */
function billEntryRows(
  userId: string,
  bill: { title: string; currency: string; paidAt: string; transactionId: string | null },
  payer: string | null,
  shares: { id: string; counterpartyId: string | null; amount: bigint }[],
): (typeof s.peopleEntries.$inferInsert)[] {
  const rows: (typeof s.peopleEntries.$inferInsert)[] = [];
  for (const sh of shares) {
    if (sh.amount <= 0n) continue;
    if (payer === null && sh.counterpartyId !== null) {
      // the user paid: each participant owes their share
      rows.push({
        id: uuidv7(),
        userId,
        counterpartyId: sh.counterpartyId,
        kind: 'lend',
        amount: sh.amount,
        currency: bill.currency,
        date: bill.paidAt,
        notes: bill.title,
        transactionId: bill.transactionId,
        billShareId: sh.id,
      });
    } else if (payer !== null && sh.counterpartyId === null) {
      // someone else paid: the user's own share is one borrow entry with the payer
      rows.push({
        id: uuidv7(),
        userId,
        counterpartyId: payer,
        kind: 'borrow',
        amount: sh.amount,
        currency: bill.currency,
        date: bill.paidAt,
        notes: bill.title,
        transactionId: bill.transactionId,
        billShareId: sh.id,
      });
    }
  }
  return rows;
}

async function assertCurrency(db: Db, code: string) {
  const cur = await db
    .select({ c: s.currencies.code })
    .from(s.currencies)
    .where(eq(s.currencies.code, code));
  if (cur.length === 0) throw new HttpError(422, `Unknown currency: ${code}`);
}

function parseTotal(v: unknown): bigint {
  let n: bigint;
  try {
    n = BigInt(v as string);
  } catch {
    throw new HttpError(422, 'Total must be an integer minor-unit value');
  }
  if (n <= 0n) throw new HttpError(422, 'Total must be positive');
  return n;
}

function parseInput(v: string | null | undefined, mode: SplitMode): bigint | null {
  if (mode === 'equal') return null;
  if (v === null || v === undefined) throw new HttpError(422, `Each ${mode} share needs a value`);
  let n: bigint;
  try {
    n = BigInt(v);
  } catch {
    throw new HttpError(422, 'Share values must be integer values');
  }
  if (n < 0n) throw new HttpError(422, 'Share values cannot be negative');
  if (mode === 'percent' && n > 10_000n) throw new HttpError(422, 'Percentage points must total 10000');
  return n;
}

function computeAmounts(mode: SplitMode, total: bigint, inputs: (bigint | null)[]): bigint[] {
  try {
    if (mode === 'equal') return splitEqual(total, inputs.length);
    if (mode === 'exact') return splitExact(total, inputs.map((v) => v ?? 0n));
    return splitPercent(
      total,
      inputs.map((v) => Number(v ?? 0n)), // float-ok: basis points (0..10000), not money
    );
  } catch (e) {
    throw new HttpError(422, e instanceof Error ? e.message : 'Invalid split');
  }
}

export async function createBill(db: Db, userId: string, input: BillInput) {
  if (typeof input.title !== 'string' || input.title.trim().length === 0)
    throw new HttpError(422, 'Title is required');
  const title = input.title.trim();
  const total = parseTotal(input.totalMinor);
  const mode = input.splitMode as SplitMode;
  if (!SPLIT_MODES.includes(mode)) throw new HttpError(422, `Split mode must be one of: ${SPLIT_MODES.join(', ')}`);
  await assertCurrency(db, input.currency);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paidAt)) throw new HttpError(422, 'Date must be YYYY-MM-DD');

  const shares = input.shares;
  if (shares.length === 0) throw new HttpError(422, 'A bill needs at least one share');
  if (!shares.some((sh) => sh.counterpartyId !== null))
    throw new HttpError(422, 'At least one share must go to another person');
  const seen = new Set<string>();
  for (const sh of shares) {
    const key = sh.counterpartyId ?? 'self';
    if (seen.has(key)) throw new HttpError(400, 'Duplicate participant in the bill');
    seen.add(key);
  }
  const cpIds = shares.map((sh) => sh.counterpartyId).filter((v): v is string => v !== null);
  if (cpIds.length > 0) {
    const owned = await db
      .select({ id: s.counterparties.id })
      .from(s.counterparties)
      .where(and(eq(s.counterparties.userId, userId), inArray(s.counterparties.id, cpIds)));
    if (owned.length !== cpIds.length) throw new HttpError(422, 'Unknown counterparty');
  }
  const payer = input.payerCounterpartyId ?? null;
  if (payer !== null && !cpIds.includes(payer))
    throw new HttpError(422, 'The payer must be a participant');

  const transactionId = input.transactionId ?? null;
  if (transactionId) {
    const [tx] = await db
      .select({ id: s.transactions.id, currency: s.transactions.currency })
      .from(s.transactions)
      .where(and(eq(s.transactions.id, transactionId), eq(s.transactions.userId, userId)));
    if (!tx) throw new HttpError(422, 'Linked transaction not found');
    if (tx.currency !== input.currency)
      throw new HttpError(422, 'Linked transaction currency must match the bill currency');
  }

  const inputs = shares.map((sh) => parseInput(sh.input, mode));
  const amounts = computeAmounts(mode, total, inputs);

  return db.transaction(async (tx) => {
    const billId = uuidv7();
    const [bill] = await tx
      .insert(s.bills)
      .values({
        id: billId,
        userId,
        title,
        currency: input.currency,
        totalMinor: total,
        splitMode: mode,
        paidAt: input.paidAt,
        payerCounterpartyId: payer,
        transactionId,
        note: input.note ?? null,
      })
      .returning();
    const inserted: { id: string; counterpartyId: string | null; amount: bigint }[] = [];
    for (const [i, sh] of shares.entries()) {
      const shareId = uuidv7();
      await tx.insert(s.billShares).values({
        id: shareId,
        billId,
        counterpartyId: sh.counterpartyId,
        inputValue: inputs[i] ?? null,
        amountMinor: amounts[i] ?? 0n,
        position: i,
      });
      inserted.push({ id: shareId, counterpartyId: sh.counterpartyId, amount: amounts[i] ?? 0n });
    }
    for (const row of billEntryRows(
      userId,
      { title, currency: input.currency, paidAt: input.paidAt, transactionId },
      payer,
      inserted,
    )) {
      await tx.insert(s.peopleEntries).values(row);
    }
    return billDto(bill!);
  });
}

const billDto = (b: typeof s.bills.$inferSelect) => ({
  ...b,
  totalMinor: b.totalMinor.toString(),
});
const shareDto = (sh: typeof s.billShares.$inferSelect) => ({
  ...sh,
  inputValue: sh.inputValue === null ? null : sh.inputValue.toString(),
  amountMinor: sh.amountMinor.toString(),
});

export async function listBills(db: Db, userId: string) {
  const rows = await db
    .select()
    .from(s.bills)
    .where(eq(s.bills.userId, userId))
    .orderBy(desc(s.bills.paidAt), desc(s.bills.createdAt));
  return rows.map(billDto);
}

export async function getBill(db: Db, userId: string, id: string) {
  const [bill] = await db
    .select()
    .from(s.bills)
    .where(and(eq(s.bills.id, id), eq(s.bills.userId, userId)));
  if (!bill) throw new HttpError(404, 'Bill not found');
  const shares = await db
    .select()
    .from(s.billShares)
    .where(eq(s.billShares.billId, id))
    .orderBy(asc(s.billShares.position));
  return { ...billDto(bill), shares: shares.map(shareDto) };
}

/** #331: edit recomputes shares and rewrites the linked entries in one transaction; repayments stay. */
export async function updateBill(db: Db, userId: string, id: string, input: BillInput) {
  const [existing] = await db
    .select({ id: s.bills.id })
    .from(s.bills)
    .where(and(eq(s.bills.id, id), eq(s.bills.userId, userId)));
  if (!existing) throw new HttpError(404, 'Bill not found');

  if (typeof input.title !== 'string' || input.title.trim().length === 0)
    throw new HttpError(422, 'Title is required');
  const title = input.title.trim();
  const total = parseTotal(input.totalMinor);
  const mode = input.splitMode as SplitMode;
  if (!SPLIT_MODES.includes(mode))
    throw new HttpError(422, `Split mode must be one of: ${SPLIT_MODES.join(', ')}`);
  await assertCurrency(db, input.currency);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paidAt)) throw new HttpError(422, 'Date must be YYYY-MM-DD');

  const shares = input.shares;
  if (shares.length === 0) throw new HttpError(422, 'A bill needs at least one share');
  if (!shares.some((sh) => sh.counterpartyId !== null))
    throw new HttpError(422, 'At least one share must go to another person');
  const seen = new Set<string>();
  for (const sh of shares) {
    const key = sh.counterpartyId ?? 'self';
    if (seen.has(key)) throw new HttpError(400, 'Duplicate participant in the bill');
    seen.add(key);
  }
  const cpIds = shares.map((sh) => sh.counterpartyId).filter((v): v is string => v !== null);
  if (cpIds.length > 0) {
    const owned = await db
      .select({ id: s.counterparties.id })
      .from(s.counterparties)
      .where(and(eq(s.counterparties.userId, userId), inArray(s.counterparties.id, cpIds)));
    if (owned.length !== cpIds.length) throw new HttpError(422, 'Unknown counterparty');
  }
  const payer = input.payerCounterpartyId ?? null;
  if (payer !== null && !cpIds.includes(payer))
    throw new HttpError(422, 'The payer must be a participant');
  const transactionId = input.transactionId ?? null;
  if (transactionId) {
    const [tx] = await db
      .select({ id: s.transactions.id, currency: s.transactions.currency })
      .from(s.transactions)
      .where(and(eq(s.transactions.id, transactionId), eq(s.transactions.userId, userId)));
    if (!tx) throw new HttpError(422, 'Linked transaction not found');
    if (tx.currency !== input.currency)
      throw new HttpError(422, 'Linked transaction currency must match the bill currency');
  }

  const inputs = shares.map((sh) => parseInput(sh.input, mode));
  const amounts = computeAmounts(mode, total, inputs);

  return db.transaction(async (tx) => {
    // Shares cascade-delete their materialized entries; plain and repay entries stay untouched.
    await tx.delete(s.billShares).where(eq(s.billShares.billId, id));
    const [bill] = await tx
      .update(s.bills)
      .set({
        title,
        currency: input.currency,
        totalMinor: total,
        splitMode: mode,
        paidAt: input.paidAt,
        transactionId,
        note: input.note ?? null,
        payerCounterpartyId: payer,
        updatedAt: sql`now()`,
      })
      .where(eq(s.bills.id, id))
      .returning();
    const inserted: { id: string; counterpartyId: string | null; amount: bigint }[] = [];
    for (const [i, sh] of shares.entries()) {
      const shareId = uuidv7();
      await tx.insert(s.billShares).values({
        id: shareId,
        billId: id,
        counterpartyId: sh.counterpartyId,
        inputValue: inputs[i] ?? null,
        amountMinor: amounts[i] ?? 0n,
        position: i,
      });
      inserted.push({ id: shareId, counterpartyId: sh.counterpartyId, amount: amounts[i] ?? 0n });
    }
    for (const row of billEntryRows(
      userId,
      { title, currency: input.currency, paidAt: input.paidAt, transactionId },
      payer,
      inserted,
    )) {
      await tx.insert(s.peopleEntries).values(row);
    }
    return billDto(bill!);
  });
}

/** #331: delete removes the bill, its shares and their entries (cascade); a linked transaction stays. */
export async function deleteBill(db: Db, userId: string, id: string) {
  const [existing] = await db
    .select({ id: s.bills.id })
    .from(s.bills)
    .where(and(eq(s.bills.id, id), eq(s.bills.userId, userId)));
  if (!existing) throw new HttpError(404, 'Bill not found');
  await db.delete(s.bills).where(eq(s.bills.id, id));
}
