import { and, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { accounts, activityLog, investmentEvents, transactions } from '../db/schema.js';

export const ACTIVITY_ENTITIES = [
  'transaction',
  'account',
  'category',
  'budget',
  'scheduled_payment',
  'investment_event',
] as const;

export interface ActivityQuery {
  entityType?: string | undefined;
  actor?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  /** Cursor: the created_at of the last row of the previous page. */
  before?: string | undefined;
  limit: number;
}

type Json = Record<string, unknown> | null;

/** A page of the user's own log, newest first. Amounts stay integer minor units; the currency comes from the account. */
export async function listActivity(db: Db, userId: string, q: ActivityQuery) {
  const rows = await db
    .select()
    .from(activityLog)
    .where(
      and(
        eq(activityLog.userId, userId),
        q.entityType ? eq(activityLog.entityType, q.entityType) : undefined,
        q.actor ? eq(activityLog.actor, q.actor) : undefined,
        q.from ? gte(activityLog.createdAt, q.from) : undefined,
        q.to ? lt(activityLog.createdAt, q.to) : undefined,
        q.before ? lt(activityLog.createdAt, q.before) : undefined,
      ),
    )
    .orderBy(desc(activityLog.createdAt), desc(activityLog.id))
    .limit(q.limit);
  const accountIds = new Set<string>();
  const accountOf = (e: (typeof rows)[number]) => {
    const v = ((e.after ?? e.before) as Json)?.['account_id'];
    return typeof v === 'string' ? v : null;
  };
  // An update only carries changed columns, so the account may be missing: look it up from the live row.
  const owner = new Map<string, string>();
  const need = (type: string) =>
    rows.filter((e) => e.entityType === type && !accountOf(e)).map((e) => e.entityId);
  const txIds = need('transaction');
  if (txIds.length)
    for (const t of await db
      .select({ id: transactions.id, accountId: transactions.accountId })
      .from(transactions)
      .where(and(eq(transactions.userId, userId), inArray(transactions.id, txIds))))
      owner.set(t.id, t.accountId);
  const evIds = need('investment_event');
  if (evIds.length)
    for (const t of await db
      .select({ id: investmentEvents.id, accountId: investmentEvents.accountId })
      .from(investmentEvents)
      .where(and(eq(investmentEvents.userId, userId), inArray(investmentEvents.id, evIds))))
      owner.set(t.id, t.accountId);
  const accountFor = (e: (typeof rows)[number]) => accountOf(e) ?? owner.get(e.entityId) ?? null;
  for (const e of rows) {
    if (e.entityType === 'transaction' || e.entityType === 'investment_event') {
      const id = accountFor(e);
      if (id) accountIds.add(id);
    }
  }
  const cur = new Map<string, string>();
  if (accountIds.size)
    for (const a of await db
      .select({ id: accounts.id, currency: accounts.currency })
      .from(accounts)
      .where(and(eq(accounts.userId, userId), inArray(accounts.id, [...accountIds]))))
      cur.set(a.id, a.currency);
  return rows.map((e) => {
    const id = accountFor(e);
    const currency =
      e.entityType === 'account'
        ? (((e.after ?? e.before) as Json)?.['currency'] as string | undefined)
        : id
          ? cur.get(id)
          : undefined;
    return {
      id: e.id,
      at: e.createdAt,
      entityType: e.entityType,
      entityId: e.entityId,
      action: e.action,
      actor: e.actor,
      actorRef: e.actorRef,
      currency: currency ?? null,
      before: e.before as Json,
      after: e.after as Json,
    };
  });
}

/** Deletes entries older than the retention window (months). 0 keeps everything. */
export async function pruneActivity(db: Db, retentionMonths: number): Promise<number> {
  if (retentionMonths <= 0) return 0;
  const gone = await db
    .delete(activityLog)
    .where(lt(activityLog.createdAt, sql`now() - make_interval(months => ${retentionMonths})`))
    .returning({ id: activityLog.id });
  return gone.length;
}
