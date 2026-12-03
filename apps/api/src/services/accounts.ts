import { and, asc, eq, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import type { Db } from '../db/client.js';
import { accounts, currencies, transactions, valuations } from '../db/schema.js';
import { isPgError } from '../common.js';
import { HttpError } from '../problem.js';

export type AccountRow = typeof accounts.$inferSelect;

export const MANUAL_TYPES = new Set([
  'property',
  'vehicle',
  'precious_metal',
  'other_asset',
  'other_liability',
]);
export const BROKERAGE_TYPES = new Set(['brokerage', 'crypto']);

export const defaultValuationMode = (type: string): 'transactions' | 'manual' =>
  MANUAL_TYPES.has(type) ? 'manual' : 'transactions';

export function accountDto(a: AccountRow) {
  return {
    id: a.id,
    name: a.name,
    type: a.type,
    currency: a.currency,
    valuationMode: a.valuationMode,
    openingBalance: a.openingBalance.toString(),
    openingDate: a.openingDate,
    institution: a.institution,
    last4: a.last4,
    creditLimit: a.creditLimit === null ? null : a.creditLimit.toString(),
    includeInNetWorth: a.includeInNetWorth,
    isArchived: a.isArchived,
    isDemo: a.isDemo,
    sortOrder: a.sortOrder,
    notes: a.notes,
  };
}

export async function getAccount(db: Db, userId: string, id: string): Promise<AccountRow> {
  const [a] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, id), eq(accounts.userId, userId)));
  if (!a) throw new HttpError(404, 'Account not found');
  return a;
}

export async function hasTransactions(db: Db, accountId: string): Promise<boolean> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(transactions)
    .where(eq(transactions.accountId, accountId));
  return (r?.n ?? 0) > 0;
}

export interface CreateAccountInput {
  name: string;
  type: string;
  currency: string;
  valuationMode?: 'transactions' | 'manual' | undefined;
  openingBalance: bigint;
  openingDate: string;
  institution?: string | null | undefined;
  last4?: string | null | undefined;
  creditLimit?: bigint | null | undefined;
  includeInNetWorth?: boolean | undefined;
  notes?: string | null | undefined;
}

export async function createAccount(
  db: Db,
  userId: string,
  input: CreateAccountInput,
): Promise<AccountRow> {
  const cur = await db
    .select({ c: currencies.code })
    .from(currencies)
    .where(eq(currencies.code, input.currency));
  if (cur.length === 0) throw new HttpError(422, `Unknown currency: ${input.currency}`);
  const dup = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.name, input.name)));
  if (dup.length > 0) throw new HttpError(409, 'An account with this name already exists');
  let row: AccountRow | undefined;
  try {
    [row] = await db
      .insert(accounts)
      .values({
        id: uuidv7(),
        userId,
        name: input.name,
        type: input.type,
        currency: input.currency,
        valuationMode: input.valuationMode ?? defaultValuationMode(input.type),
        openingBalance: input.openingBalance,
        openingDate: input.openingDate,
        institution: input.institution ?? null,
        last4: input.last4 ?? null,
        creditLimit: input.creditLimit ?? null,
        includeInNetWorth: input.includeInNetWorth ?? true,
        notes: input.notes ?? null,
      })
      .returning();
  } catch (e) {
    // A concurrent create with the same name can pass the pre-check above and lose the race on
    // accounts_user_id_name_key; that is a conflict, not a 500.
    if (isPgError(e, '23505')) throw new HttpError(409, 'An account with this name already exists');
    throw e;
  }
  if (!row) throw new Error('account insert returned nothing');
  return row;
}

export interface BalanceResult {
  accountId: string;
  currency: string;
  asOf: string;
  mode: 'transactions' | 'manual';
  clearedOnly: boolean;
  /** Minor units as a string. Null for a manual account with no valuation on or before asOf. */
  balance: string | null;
}

/**
 * Account balance at date D. Transactions mode: opening + SUM(amount) over non-deleted
 * transactions with posted_date <= D (cleared/reconciled only when clearedOnly).
 * Manual mode: the latest valuation on or before D (plan section 6).
 */
export async function accountBalance(
  db: Db,
  account: AccountRow,
  asOf: string,
  clearedOnly = false,
): Promise<BalanceResult> {
  const base = { accountId: account.id, currency: account.currency, asOf, clearedOnly };
  if (account.valuationMode === 'manual') {
    const [v] = await db
      .select({ value: valuations.value })
      .from(valuations)
      .where(and(eq(valuations.accountId, account.id), sql`${valuations.valuedOn} <= ${asOf}`))
      .orderBy(sql`${valuations.valuedOn} desc`)
      .limit(1);
    return { ...base, mode: 'manual', balance: v ? v.value.toString() : null };
  }
  const r = await db.execute<{ total: string }>(sql`
    select (${account.openingBalance}::bigint + coalesce(sum(amount), 0))::text as total
    from transactions
    where account_id = ${account.id} and deleted_at is null and posted_date <= ${asOf}
      ${clearedOnly ? sql`and status in ('cleared', 'reconciled')` : sql``}`);
  return {
    ...base,
    mode: 'transactions',
    balance: r.rows[0]?.total ?? account.openingBalance.toString(),
  };
}

export async function listAccounts(
  db: Db,
  userId: string,
  includeArchived: boolean,
): Promise<AccountRow[]> {
  return db
    .select()
    .from(accounts)
    .where(
      and(
        eq(accounts.userId, userId),
        includeArchived ? undefined : eq(accounts.isArchived, false),
      ),
    )
    .orderBy(asc(accounts.sortOrder), asc(accounts.name));
}

export async function addValuation(
  db: Db,
  userId: string,
  account: AccountRow,
  input: { valuedOn: string; value: bigint; notes?: string | null | undefined },
) {
  if (account.valuationMode !== 'manual')
    throw new HttpError(409, 'Valuations only apply to manual-mode accounts');
  const [row] = await db
    .insert(valuations)
    .values({
      id: uuidv7(),
      userId,
      accountId: account.id,
      valuedOn: input.valuedOn,
      value: input.value,
      notes: input.notes ?? null,
    })
    .onConflictDoUpdate({
      target: [valuations.accountId, valuations.valuedOn],
      set: { value: input.value, notes: input.notes ?? null, updatedAt: new Date().toISOString() },
    })
    .returning();
  return row;
}

export async function listValuations(db: Db, accountId: string) {
  return db
    .select()
    .from(valuations)
    .where(eq(valuations.accountId, accountId))
    .orderBy(sql`${valuations.valuedOn} desc`);
}
