import { and, desc, eq, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import type { Db } from '../db/client.js';
import {
  accounts,
  categories,
  currencies,
  payees,
  tags,
  transactionSplits,
  transactions,
  transactionTags,
} from '../db/schema.js';
import { HttpError } from '../problem.js';
import { dedupeHash } from './hash.js';

export type TxRow = typeof transactions.$inferSelect;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Conn = Db | Tx;

export interface SplitInput {
  categoryId: string;
  amount: bigint;
  note?: string | null | undefined;
}
export interface TxInput {
  accountId: string;
  amount: bigint;
  postedDate: string;
  foreignAmount?: bigint | null | undefined;
  foreignCurrency?: string | null | undefined;
  kind?: 'standard' | 'adjustment' | undefined;
  status?: 'pending' | 'cleared' | 'reconciled' | undefined;
  payeeId?: string | null | undefined;
  categoryId?: string | null | undefined;
  description?: string | null | undefined;
  notes?: string | null | undefined;
  splits?: SplitInput[] | undefined;
  tagIds?: string[] | undefined;
}

export async function txDto(db: Conn, rows: TxRow[]) {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const splits = await db
    .select()
    .from(transactionSplits)
    .where(inArray(transactionSplits.transactionId, ids));
  const tg = await db
    .select()
    .from(transactionTags)
    .where(inArray(transactionTags.transactionId, ids));
  return rows.map((r) => ({
    id: r.id,
    accountId: r.accountId,
    currency: r.currency,
    amount: r.amount.toString(),
    foreignAmount: r.foreignAmount?.toString() ?? null,
    foreignCurrency: r.foreignCurrency,
    postedDate: r.postedDate,
    kind: r.kind,
    status: r.status,
    payeeId: r.payeeId,
    categoryId: r.categoryId,
    description: r.description,
    notes: r.notes,
    transferId: r.transferId,
    transferRole: r.transferRole,
    deletedAt: r.deletedAt,
    splits: splits
      .filter((s) => s.transactionId === r.id)
      .map((s) => ({
        id: s.id,
        categoryId: s.categoryId,
        amount: s.amount.toString(),
        note: s.note,
      })),
    tagIds: tg.filter((t) => t.transactionId === r.id).map((t) => t.tagId),
  }));
}

async function validateRefs(
  db: Conn,
  userId: string,
  i: {
    payeeId?: string | null | undefined;
    categoryId?: string | null | undefined;
    splits?: SplitInput[] | undefined;
    tagIds?: string[] | undefined;
    amount: bigint;
  },
) {
  if (i.payeeId) {
    const [p] = await db
      .select({ id: payees.id })
      .from(payees)
      .where(and(eq(payees.id, i.payeeId), eq(payees.userId, userId)));
    if (!p) throw new HttpError(422, 'Unknown payee');
  }
  const catIds = [
    ...(i.categoryId ? [i.categoryId] : []),
    ...(i.splits ?? []).map((s) => s.categoryId),
  ];
  const cats = catIds.length
    ? await db
        .select()
        .from(categories)
        .where(and(inArray(categories.id, catIds), eq(categories.userId, userId)))
    : [];
  if (new Set(catIds).size !== cats.length) throw new HttpError(422, 'Unknown category');
  const kindOf = new Map(cats.map((c) => [c.id, c.kind]));
  // Income categories need an inflow; an expense category on an inflow is a refund and is allowed.
  if (i.categoryId && kindOf.get(i.categoryId) === 'income' && i.amount <= 0n)
    throw new HttpError(422, 'An income category requires a positive amount');
  for (const s of i.splits ?? []) {
    if (kindOf.get(s.categoryId) === 'income' && s.amount <= 0n)
      throw new HttpError(422, 'An income category requires a positive amount');
  }
  if (i.tagIds?.length) {
    const t = await db
      .select({ id: tags.id })
      .from(tags)
      .where(and(inArray(tags.id, i.tagIds), eq(tags.userId, userId)));
    if (t.length !== new Set(i.tagIds).size) throw new HttpError(422, 'Unknown tag');
  }
  if (i.splits?.length) {
    if (i.categoryId) throw new HttpError(422, 'A split transaction cannot have its own category');
    if (i.splits.length < 2)
      throw new HttpError(422, 'A split transaction needs at least two splits');
    let sum = 0n;
    for (const s of i.splits) {
      if (s.amount === 0n || s.amount < 0n !== i.amount < 0n)
        throw new HttpError(
          422,
          'Each split must be non-zero and have the same sign as the transaction',
        );
      sum += s.amount;
    }
    if (sum !== i.amount)
      throw new HttpError(
        422,
        `Splits must sum to the transaction amount (got ${sum}, expected ${i.amount})`,
      );
  }
}

async function checkAccount(db: Conn, userId: string, accountId: string, postedDate: string) {
  const [a] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)));
  if (!a) throw new HttpError(422, 'Unknown account');
  if (a.valuationMode === 'manual')
    throw new HttpError(
      409,
      'Manual-valuation accounts do not accept transactions; add a valuation instead',
    );
  if (a.isArchived) throw new HttpError(409, 'Account is archived');
  if (postedDate < a.openingDate)
    throw new HttpError(422, `Posted date is before the account opening date (${a.openingDate})`);
  return a;
}

async function writeChildren(
  db: Conn,
  id: string,
  splits: SplitInput[] | undefined,
  tagIds: string[] | undefined,
) {
  if (splits) {
    await db.delete(transactionSplits).where(eq(transactionSplits.transactionId, id));
    if (splits.length)
      await db.insert(transactionSplits).values(
        splits.map((s) => ({
          id: uuidv7(),
          transactionId: id,
          categoryId: s.categoryId,
          amount: s.amount,
          note: s.note ?? null,
        })),
      );
  }
  if (tagIds) {
    await db.delete(transactionTags).where(eq(transactionTags.transactionId, id));
    const uniq = [...new Set(tagIds)];
    if (uniq.length)
      await db.insert(transactionTags).values(uniq.map((tagId) => ({ transactionId: id, tagId })));
  }
}

/** A foreign amount rides alongside the account-currency amount: both or neither, a known
 * currency that differs from the account's, and the same sign as the amount. */
async function validateForeign(
  db: Conn,
  accountCurrency: string,
  amount: bigint,
  foreignAmount?: bigint | null,
  foreignCurrency?: string | null,
): Promise<{ foreignAmount: bigint | null; foreignCurrency: string | null }> {
  if (foreignAmount == null && foreignCurrency == null)
    return { foreignAmount: null, foreignCurrency: null };
  if (foreignAmount == null || foreignCurrency == null)
    throw new HttpError(422, 'Foreign amount and foreign currency must be set together');
  if (foreignCurrency === accountCurrency)
    throw new HttpError(422, 'Foreign currency must differ from the account currency');
  if (foreignAmount === 0n || foreignAmount < 0n !== amount < 0n)
    throw new HttpError(422, 'Foreign amount must have the same sign as the amount');
  const [c] = await db
    .select({ code: currencies.code })
    .from(currencies)
    .where(eq(currencies.code, foreignCurrency));
  if (!c) throw new HttpError(422, 'Unknown foreign currency');
  return { foreignAmount, foreignCurrency };
}

export async function createTransaction(db: Db, userId: string, i: TxInput): Promise<TxRow> {
  if (i.amount === 0n) throw new HttpError(422, 'Amount cannot be zero');
  return db.transaction(async (tx) => {
    const acc = await checkAccount(tx, userId, i.accountId, i.postedDate);
    await validateRefs(tx, userId, i);
    const foreign = await validateForeign(tx, acc.currency, i.amount, i.foreignAmount, i.foreignCurrency);
    const [row] = await tx
      .insert(transactions)
      .values({
        id: uuidv7(),
        userId,
        accountId: acc.id,
        currency: acc.currency,
        amount: i.amount,
        postedDate: i.postedDate,
        foreignAmount: foreign.foreignAmount,
        foreignCurrency: foreign.foreignCurrency,
        kind: i.kind ?? 'standard',
        status: i.status ?? 'cleared',
        payeeId: i.payeeId ?? null,
        categoryId: i.categoryId ?? null,
        description: i.description ?? null,
        notes: i.notes ?? null,
        dedupeHash: dedupeHash(acc.id, i.postedDate, i.amount, i.description),
      })
      .returning();
    await writeChildren(tx, row!.id, i.splits, i.tagIds);
    return row!;
  });
}

export async function getTransaction(db: Conn, userId: string, id: string): Promise<TxRow> {
  const [t] = await db
    .select()
    .from(transactions)
    .where(and(eq(transactions.id, id), eq(transactions.userId, userId)));
  if (!t) throw new HttpError(404, 'Transaction not found');
  return t;
}

type Loose<T> = { [K in keyof T]?: T[K] | undefined };
export type TxPatch = Loose<Omit<TxInput, 'accountId' | 'kind'>> & {
  accountId?: string | undefined;
};

export async function patchTransaction(
  db: Db,
  userId: string,
  id: string,
  p: TxPatch,
): Promise<TxRow> {
  return db.transaction(async (tx) => {
    const cur = await getTransaction(tx, userId, id);
    if (cur.deletedAt) throw new HttpError(409, 'Transaction is deleted');
    if (cur.kind === 'investment')
      throw new HttpError(409, 'Investment cash legs are managed through /investment-events');
    if (cur.kind === 'transfer' && (p.foreignAmount !== undefined || p.foreignCurrency !== undefined))
      throw new HttpError(422, 'Transfer legs take their conversion from the transfer, not foreign fields');
    if (p.accountId && p.accountId !== cur.accountId)
      throw new HttpError(422, 'Account cannot be changed; delete and recreate instead');
    if (cur.transferId) {
      if (p.amount !== undefined)
        throw new HttpError(422, 'Transfer amounts change through PATCH /transfers/:id');
      if (p.categoryId || p.splits?.length)
        throw new HttpError(422, 'Transfers cannot have categories');
      // Editing one leg edits the whole transfer for the shared fields.
      const shared: Record<string, unknown> = { updatedAt: new Date().toISOString() };
      if (p.postedDate !== undefined) {
        const legs = await tx
          .select()
          .from(transactions)
          .where(and(eq(transactions.transferId, cur.transferId), isNull(transactions.deletedAt)));
        for (const l of legs) await checkAccount(tx, userId, l.accountId, p.postedDate);
        shared.postedDate = p.postedDate;
      }
      if (p.notes !== undefined) shared.notes = p.notes;
      if (p.description !== undefined) shared.description = p.description;
      await tx.update(transactions).set(shared).where(eq(transactions.transferId, cur.transferId));
      const own: Record<string, unknown> = {};
      if (p.status !== undefined) own.status = p.status;
      if (p.payeeId !== undefined) own.payeeId = p.payeeId;
      if (Object.keys(own).length)
        await tx.update(transactions).set(own).where(eq(transactions.id, cur.id));
      if (p.tagIds) await writeChildren(tx, cur.id, undefined, p.tagIds);
      return getTransaction(tx, userId, id);
    }
    const existingSplits = await tx
      .select()
      .from(transactionSplits)
      .where(eq(transactionSplits.transactionId, id));
    const next = {
      amount: p.amount ?? cur.amount,
      postedDate: p.postedDate ?? cur.postedDate,
      payeeId: p.payeeId === undefined ? cur.payeeId : p.payeeId,
      categoryId: p.categoryId === undefined ? cur.categoryId : p.categoryId,
      foreignAmount: p.foreignAmount === undefined ? cur.foreignAmount : p.foreignAmount,
      foreignCurrency: p.foreignCurrency === undefined ? cur.foreignCurrency : p.foreignCurrency,
      splits:
        p.splits ??
        existingSplits.map((s) => ({ categoryId: s.categoryId, amount: s.amount, note: s.note })),
    };
    if (next.amount === 0n) throw new HttpError(422, 'Amount cannot be zero');
    if (p.splits && p.splits.length === 0) next.splits = [];
    if (p.splits?.length && p.categoryId === undefined) next.categoryId = null;
    if (p.categoryId && p.splits === undefined && existingSplits.length) next.splits = [];
    await checkAccount(tx, userId, cur.accountId, next.postedDate);
    await validateRefs(tx, userId, { ...next, tagIds: p.tagIds });
    const foreign = await validateForeign(tx, cur.currency, next.amount, next.foreignAmount, next.foreignCurrency);
    await tx
      .update(transactions)
      .set({
        amount: next.amount,
        postedDate: next.postedDate,
        payeeId: next.payeeId,
        categoryId: next.categoryId,
        foreignAmount: foreign.foreignAmount,
        foreignCurrency: foreign.foreignCurrency,
        ...(p.status !== undefined ? { status: p.status } : {}),
        ...(p.description !== undefined ? { description: p.description } : {}),
        ...(p.notes !== undefined ? { notes: p.notes } : {}),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(transactions.id, id));
    const splitsChanged =
      p.splits !== undefined ||
      (p.categoryId && existingSplits.length > 0) ||
      p.amount !== undefined;
    await writeChildren(tx, id, splitsChanged ? next.splits : undefined, p.tagIds);
    return getTransaction(tx, userId, id);
  });
}

/** Soft delete. Deleting any transfer leg deletes every leg of the transfer. */
export async function softDelete(db: Db, userId: string, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const cur = await getTransaction(tx, userId, id);
    if (cur.kind === 'investment')
      throw new HttpError(409, 'Investment cash legs are managed through /investment-events');
    const now = new Date().toISOString();
    if (cur.transferId)
      await tx
        .update(transactions)
        .set({ deletedAt: now })
        .where(and(eq(transactions.transferId, cur.transferId), isNull(transactions.deletedAt)));
    else
      await tx
        .update(transactions)
        .set({ deletedAt: now })
        .where(and(eq(transactions.id, id), isNull(transactions.deletedAt)));
  });
}

export interface TxFilter {
  accountId?: string | undefined;
  categoryId?: string | undefined;
  payeeId?: string | undefined;
  tagId?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  status?: string | undefined;
  kind?: string | undefined;
  q?: string | undefined;
  /** Absolute amount bounds in minor units, inclusive. */
  amountMin?: string | undefined;
  amountMax?: string | undefined;
  includeDeleted?: boolean | undefined;
  limit: number;
  cursor?: string | undefined;
}

export const encodeCursor = (d: string, id: string) =>
  Buffer.from(`${d}|${id}`).toString('base64url');
export function decodeCursor(c: string): { d: string; id: string } {
  const [d, id] = Buffer.from(c, 'base64url').toString().split('|');
  if (!d || !id || !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new HttpError(400, 'Invalid cursor');
  return { d, id };
}

/** Ordered posted_date desc, id desc; keyset pagination. */
export async function listTransactions(db: Db, userId: string, f: TxFilter) {
  const w: (SQL | undefined)[] = [eq(transactions.userId, userId)];
  if (!f.includeDeleted) w.push(isNull(transactions.deletedAt));
  if (f.accountId) w.push(eq(transactions.accountId, f.accountId));
  if (f.categoryId)
    w.push(
      or(
        eq(transactions.categoryId, f.categoryId),
        sql`exists (select 1 from transaction_splits s where s.transaction_id = ${transactions.id} and s.category_id = ${f.categoryId})`,
      ),
    );
  if (f.payeeId) w.push(eq(transactions.payeeId, f.payeeId));
  if (f.tagId)
    w.push(
      sql`exists (select 1 from transaction_tags t where t.transaction_id = ${transactions.id} and t.tag_id = ${f.tagId})`,
    );
  if (f.from) w.push(sql`${transactions.postedDate} >= ${f.from}`);
  if (f.to) w.push(sql`${transactions.postedDate} <= ${f.to}`);
  if (f.status) w.push(eq(transactions.status, f.status));
  if (f.kind) w.push(eq(transactions.kind, f.kind));
  if (f.q) {
    const like = '%' + f.q.replace(/[%_\\]/g, '\\$&') + '%';
    w.push(
      sql`(${transactions.description} ilike ${like} or ${transactions.notes} ilike ${like} or exists (select 1 from payees p where p.id = ${transactions.payeeId} and p.name ilike ${like}) or exists (select 1 from transaction_tags tt join tags tg on tg.id = tt.tag_id where tt.transaction_id = ${transactions.id} and tg.name ilike ${like}))`,
    );
  }
  if (f.amountMin) w.push(sql`abs(${transactions.amount}) >= ${BigInt(f.amountMin)}`);
  if (f.amountMax) w.push(sql`abs(${transactions.amount}) <= ${BigInt(f.amountMax)}`);
  if (f.cursor) {
    const c = decodeCursor(f.cursor);
    w.push(
      or(
        lt(transactions.postedDate, c.d),
        and(eq(transactions.postedDate, c.d), lt(transactions.id, c.id)),
      ),
    );
  }
  const rows = await db
    .select()
    .from(transactions)
    .where(and(...w))
    .orderBy(desc(transactions.postedDate), desc(transactions.id))
    .limit(f.limit + 1);
  const page = rows.slice(0, f.limit);
  const last = page[page.length - 1];
  return {
    items: await txDto(db, page),
    nextCursor: rows.length > f.limit && last ? encodeCursor(last.postedDate, last.id) : null,
  };
}
