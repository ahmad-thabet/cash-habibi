import { and, eq, isNull } from 'drizzle-orm';
import {
  convertWithRate,
  parseRate,
  RATE_SCALE_DIGITS,
  money,
  defaultCurrencies,
} from '@ledger/core';
import { v7 as uuidv7 } from 'uuid';
import type { Db } from '../db/client.js';
import { accounts, transactions, transfers } from '../db/schema.js';
import { HttpError } from '../problem.js';
import { txDto } from './transactions.js';

/** Test seam: lets a test make the service fail partway through to prove atomicity. */
export const hooks: { afterFirstLeg?: (() => void) | undefined } = {};

export interface TransferInput {
  fromAccountId: string;
  toAccountId: string;
  postedDate: string;
  outAmount: bigint;
  inAmount: bigint;
  fxRate?: string | undefined;
  feeAmount?: bigint | undefined;
  description?: string | null | undefined;
  notes?: string | null | undefined;
  status?: 'pending' | 'cleared' | 'reconciled' | undefined;
}

function checkRate(
  outAmount: bigint,
  fromCur: string,
  toCur: string,
  inAmount: bigint,
  fxRate: string | undefined,
): string {
  if (fromCur === toCur) {
    if (inAmount !== outAmount)
      throw new HttpError(
        422,
        'Same-currency transfer: received amount must equal the sent amount',
      );
    return '1.0000000000';
  }
  if (!fxRate) throw new HttpError(422, 'fxRate is required for a cross-currency transfer');
  let rate: bigint;
  try {
    rate = parseRate(fxRate);
  } catch (e) {
    throw new HttpError(422, (e as Error).message);
  }
  const expected = convertWithRate(
    money(outAmount, fromCur),
    toCur,
    rate,
    defaultCurrencies,
  ).amount;
  const diff = inAmount > expected ? inAmount - expected : expected - inAmount;
  if (diff > 1n)
    throw new HttpError(
      422,
      `Received amount ${inAmount} does not match sent amount x rate (expected ${expected} +/- 1 minor unit)`,
    );
  const s = rate.toString().padStart(RATE_SCALE_DIGITS + 1, '0');
  return `${s.slice(0, -RATE_SCALE_DIGITS)}.${s.slice(-RATE_SCALE_DIGITS)}`;
}

async function loadAccounts(
  db: Pick<Db, 'select'>,
  userId: string,
  from: string,
  to: string,
  date: string,
) {
  if (from === to) throw new HttpError(422, 'Transfer accounts must be different');
  const get = async (id: string) => {
    const [a] = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, id), eq(accounts.userId, userId)));
    if (!a) throw new HttpError(422, 'Unknown account');
    if (a.valuationMode === 'manual')
      throw new HttpError(409, 'Manual-valuation accounts do not accept transactions');
    if (a.isArchived) throw new HttpError(409, 'Account is archived');
    if (date < a.openingDate)
      throw new HttpError(
        422,
        `Posted date is before the opening date of ${a.name} (${a.openingDate})`,
      );
    return a;
  };
  return { from: await get(from), to: await get(to) };
}

export async function createTransfer(db: Db, userId: string, i: TransferInput) {
  if (i.outAmount <= 0n || i.inAmount <= 0n)
    throw new HttpError(422, 'Transfer amounts must be positive');
  if (i.feeAmount !== undefined && i.feeAmount <= 0n)
    throw new HttpError(422, 'Fee must be positive');
  return db.transaction(async (tx) => {
    const { from, to } = await loadAccounts(
      tx,
      userId,
      i.fromAccountId,
      i.toAccountId,
      i.postedDate,
    );
    const rate = checkRate(i.outAmount, from.currency, to.currency, i.inAmount, i.fxRate);
    const transferId = uuidv7();
    await tx
      .insert(transfers)
      .values({ id: transferId, userId, fxRate: rate, notes: i.notes ?? null });
    const base = {
      userId,
      postedDate: i.postedDate,
      kind: 'transfer',
      status: i.status ?? 'cleared',
      transferId,
      description: i.description ?? null,
      notes: i.notes ?? null,
    };
    const leg = (acc: typeof from, amount: bigint, role: 'out' | 'in' | 'fee') => ({
      ...base,
      id: uuidv7(),
      accountId: acc.id,
      currency: acc.currency,
      amount,
      transferRole: role,
    });
    await tx.insert(transactions).values(leg(from, -i.outAmount, 'out'));
    hooks.afterFirstLeg?.();
    await tx.insert(transactions).values(leg(to, i.inAmount, 'in'));
    if (i.feeAmount) await tx.insert(transactions).values(leg(from, -i.feeAmount, 'fee'));
    return getTransfer(tx, userId, transferId);
  });
}

export async function getTransfer(db: Pick<Db, 'select'>, userId: string, id: string) {
  const [t] = await db
    .select()
    .from(transfers)
    .where(and(eq(transfers.id, id), eq(transfers.userId, userId)));
  if (!t) throw new HttpError(404, 'Transfer not found');
  const legs = await db
    .select()
    .from(transactions)
    .where(and(eq(transactions.transferId, id), isNull(transactions.deletedAt)));
  if (legs.length === 0) throw new HttpError(404, 'Transfer not found');
  return { id: t.id, fxRate: t.fxRate, notes: t.notes, legs: await txDto(db as Db, legs) };
}

export async function patchTransfer(
  db: Db,
  userId: string,
  id: string,
  p: {
    [K in keyof Omit<TransferInput, 'fromAccountId' | 'toAccountId'>]?:
      Omit<TransferInput, 'fromAccountId' | 'toAccountId'>[K] | undefined;
  },
) {
  return db.transaction(async (tx) => {
    const [t] = await tx
      .select()
      .from(transfers)
      .where(and(eq(transfers.id, id), eq(transfers.userId, userId)));
    if (!t) throw new HttpError(404, 'Transfer not found');
    const legs = await tx
      .select()
      .from(transactions)
      .where(and(eq(transactions.transferId, id), isNull(transactions.deletedAt)));
    const out = legs.find((l) => l.transferRole === 'out');
    const inn = legs.find((l) => l.transferRole === 'in');
    const fee = legs.find((l) => l.transferRole === 'fee');
    if (!out || !inn) throw new HttpError(404, 'Transfer not found');
    const date = p.postedDate ?? out.postedDate;
    await loadAccounts(tx, userId, out.accountId, inn.accountId, date);
    const outAmount = p.outAmount ?? -out.amount;
    const inAmount = p.inAmount ?? inn.amount;
    if (outAmount <= 0n || inAmount <= 0n)
      throw new HttpError(422, 'Transfer amounts must be positive');
    const rate = checkRate(
      outAmount,
      out.currency,
      inn.currency,
      inAmount,
      p.fxRate ?? (t.fxRate as string),
    );
    const now = new Date().toISOString();
    const shared = {
      postedDate: date,
      updatedAt: now,
      ...(p.status ? { status: p.status } : {}),
      ...(p.description !== undefined ? { description: p.description } : {}),
      ...(p.notes !== undefined ? { notes: p.notes } : {}),
    };
    await tx
      .update(transfers)
      .set({ fxRate: rate, updatedAt: now, ...(p.notes !== undefined ? { notes: p.notes } : {}) })
      .where(eq(transfers.id, id));
    await tx
      .update(transactions)
      .set({ ...shared, amount: -outAmount })
      .where(eq(transactions.id, out.id));
    hooks.afterFirstLeg?.();
    await tx
      .update(transactions)
      .set({ ...shared, amount: inAmount })
      .where(eq(transactions.id, inn.id));
    if (p.feeAmount !== undefined) {
      if (p.feeAmount === 0n) {
        if (fee) await tx.delete(transactions).where(eq(transactions.id, fee.id));
      } else if (p.feeAmount < 0n) throw new HttpError(422, 'Fee must be positive');
      else if (fee)
        await tx
          .update(transactions)
          .set({ ...shared, amount: -p.feeAmount })
          .where(eq(transactions.id, fee.id));
      else
        await tx
          .insert(transactions)
          .values({
            ...out,
            id: uuidv7(),
            amount: -p.feeAmount,
            transferRole: 'fee',
            ...shared,
            createdAt: now,
          });
    } else if (fee) await tx.update(transactions).set(shared).where(eq(transactions.id, fee.id));
    return getTransfer(tx, userId, id);
  });
}
