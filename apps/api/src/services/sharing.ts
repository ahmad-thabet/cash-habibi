import { aliasedTable, and, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import type { Db } from '../db/client.js';
import {
  accountShares,
  accounts,
  categories,
  payees,
  tags,
  transactionTags,
  transactions,
  users,
} from '../db/schema.js';
import { HttpError } from '../problem.js';
import { accountBalance, getAccount } from './accounts.js';
import { decodeCursor, encodeCursor } from './transactions.js';
import { clock } from '../clock.js';

export interface ShareInput {
  email: string;
  expiresOn?: string | undefined;
  includeNotes?: boolean | undefined;
  includeAttachments?: boolean | undefined;
}

const shareDto = (
  s: typeof accountShares.$inferSelect,
  g: { email: string; displayName: string | null },
) => ({
  id: s.id,
  grantee: { email: g.email, displayName: g.displayName },
  since: s.createdAt,
  expiresOn: s.expiresOn,
  includeNotes: s.includeNotes,
  includeAttachments: s.includeAttachments,
});

/** The owner's active shares of one account. */
export async function listShares(db: Db, ownerId: string, accountId: string) {
  await getAccount(db, ownerId, accountId);
  const rows = await db
    .select({ s: accountShares, g: { email: users.email, displayName: users.displayName } })
    .from(accountShares)
    .innerJoin(users, eq(users.id, accountShares.granteeId))
    .where(
      and(
        eq(accountShares.accountId, accountId),
        eq(accountShares.ownerId, ownerId),
        isNull(accountShares.revokedAt),
      ),
    )
    .orderBy(desc(accountShares.createdAt));
  return rows.map((r) => shareDto(r.s, r.g));
}

export async function grantShare(db: Db, ownerId: string, accountId: string, i: ShareInput) {
  await getAccount(db, ownerId, accountId);
  const [g] = await db
    .select()
    .from(users)
    .where(and(eq(users.email, i.email.toLowerCase()), eq(users.isActive, true)));
  if (!g) throw new HttpError(404, 'No active user with that email on this server');
  if (g.id === ownerId) throw new HttpError(422, 'You already own this account');
  if (i.expiresOn && i.expiresOn < clock.now().toISOString().slice(0, 10))
    throw new HttpError(422, 'The expiry date is in the past');
  const [dup] = await db
    .select({ id: accountShares.id })
    .from(accountShares)
    .where(
      and(
        eq(accountShares.accountId, accountId),
        eq(accountShares.granteeId, g.id),
        isNull(accountShares.revokedAt),
      ),
    );
  if (dup) throw new HttpError(409, 'This account is already shared with that user');
  const [row] = await db
    .insert(accountShares)
    .values({
      id: uuidv7(),
      accountId,
      ownerId,
      granteeId: g.id,
      includeNotes: i.includeNotes ?? false,
      includeAttachments: i.includeAttachments ?? false,
      expiresOn: i.expiresOn ?? null,
    })
    .returning();
  return shareDto(row!, g);
}

/** Immediate: every later read by the viewer is a 404. */
export async function revokeShare(db: Db, ownerId: string, accountId: string, shareId: string) {
  const gone = await db
    .update(accountShares)
    .set({ revokedAt: sql`now()`, updatedAt: new Date().toISOString() })
    .where(
      and(
        eq(accountShares.id, shareId),
        eq(accountShares.accountId, accountId),
        eq(accountShares.ownerId, ownerId),
        isNull(accountShares.revokedAt),
      ),
    )
    .returning({ id: accountShares.id });
  if (gone.length === 0) throw new HttpError(404, 'Share not found');
}

const owner = aliasedTable(users, 'owner');

/** Shares that are in force right now: not revoked, not expired, owner and viewer both active. */
const inForce = (granteeId: string) =>
  and(
    eq(accountShares.granteeId, granteeId),
    isNull(accountShares.revokedAt),
    or(isNull(accountShares.expiresOn), sql`${accountShares.expiresOn} >= current_date`),
    eq(owner.isActive, true),
    eq(users.isActive, true),
  );

export async function listSharedWithMe(db: Db, viewerId: string) {
  const rows = await db
    .select({
      share: accountShares,
      account: accounts,
      ownerName: owner.displayName,
      ownerEmail: owner.email,
    })
    .from(accountShares)
    .innerJoin(accounts, eq(accounts.id, accountShares.accountId))
    .innerJoin(owner, eq(owner.id, accountShares.ownerId))
    .innerJoin(users, eq(users.id, accountShares.granteeId))
    .where(inForce(viewerId))
    .orderBy(accounts.name);
  const today = clock.now().toISOString().slice(0, 10);
  const out = [];
  for (const r of rows) {
    const bal = await accountBalance(db, r.account, today);
    out.push({
      id: r.account.id,
      name: r.account.name,
      type: r.account.type,
      currency: r.account.currency,
      balance: bal.balance,
      owner: r.ownerName ?? r.ownerEmail,
      expiresOn: r.share.expiresOn,
      includeNotes: r.share.includeNotes,
      readOnly: true as const,
    });
  }
  return out;
}

/** The one gate: 404 unless an in-force share exists for this viewer and account. */
async function requireShare(db: Db, viewerId: string, accountId: string) {
  const [r] = await db
    .select({ share: accountShares, account: accounts })
    .from(accountShares)
    .innerJoin(accounts, eq(accounts.id, accountShares.accountId))
    .innerJoin(owner, eq(owner.id, accountShares.ownerId))
    .innerJoin(users, eq(users.id, accountShares.granteeId))
    .where(and(eq(accountShares.accountId, accountId), inForce(viewerId)));
  if (!r) throw new HttpError(404, 'Account not found');
  return r;
}

export async function sharedAccount(db: Db, viewerId: string, accountId: string) {
  const { account } = await requireShare(db, viewerId, accountId);
  return (await listSharedWithMe(db, viewerId)).find((a) => a.id === account.id)!;
}

/** Transactions of a shared account, newest first. Notes only when the owner switched them on; never attachments. */
export async function sharedTransactions(
  db: Db,
  viewerId: string,
  accountId: string,
  f: { limit: number; cursor?: string | undefined },
) {
  const { share, account } = await requireShare(db, viewerId, accountId);
  const w = [eq(transactions.accountId, account.id), isNull(transactions.deletedAt)];
  if (f.cursor) {
    const c = decodeCursor(f.cursor);
    w.push(
      or(
        lt(transactions.postedDate, c.d),
        and(eq(transactions.postedDate, c.d), lt(transactions.id, c.id)),
      )!,
    );
  }
  const rows = await db
    .select({
      t: transactions,
      category: categories.name,
      payee: payees.name,
    })
    .from(transactions)
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .leftJoin(payees, eq(payees.id, transactions.payeeId))
    .where(and(...w))
    .orderBy(desc(transactions.postedDate), desc(transactions.id))
    .limit(f.limit + 1);
  const page = rows.slice(0, f.limit);
  const ids = page.map((r) => r.t.id);
  const tg = ids.length
    ? await db
        .select({ transactionId: transactionTags.transactionId, name: tags.name })
        .from(transactionTags)
        .innerJoin(tags, eq(tags.id, transactionTags.tagId))
        .where(inArray(transactionTags.transactionId, ids))
    : [];
  const last = page[page.length - 1];
  return {
    items: page.map((r) => ({
      id: r.t.id,
      postedDate: r.t.postedDate,
      amount: r.t.amount.toString(),
      currency: r.t.currency,
      status: r.t.status,
      kind: r.t.kind,
      description: r.t.description,
      category: r.category,
      payee: r.payee,
      tags: tg.filter((x) => x.transactionId === r.t.id).map((x) => x.name),
      notes: share.includeNotes ? r.t.notes : null,
    })),
    nextCursor: rows.length > f.limit && last ? encodeCursor(last.t.postedDate, last.t.id) : null,
  };
}
