import { and, asc, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import type { Db } from '../db/client.js';
import { seedDefaultCategories } from '../db/seed.js';
import { adminActions, currencies, sessions, userInvites, users } from '../db/schema.js';
import { HttpError } from '../problem.js';
import { hashPassword, newToken, sha256Hex, type UserRow } from './auth.js';
import { clock } from '../clock.js';

export type Role = 'admin' | 'member';
export const INVITE_DEFAULT_DAYS = 7;

const log = (db: Db, actorId: string, action: string, targetEmail: string, detail?: string) =>
  db
    .insert(adminActions)
    .values({ id: uuidv7(), actorId, action, targetEmail, detail: detail ?? null });

export async function listUsers(db: Db) {
  const rows = await db.select().from(users).orderBy(asc(users.createdAt));
  return rows.map((u) => ({
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    role: u.role as Role,
    isActive: u.isActive,
    createdAt: u.createdAt,
  }));
}

/** Accounts only: there is no way to read another user's ledger through these functions. */
export async function createInvite(
  db: Db,
  admin: UserRow,
  input: { email: string; role: Role; expiresInDays: number },
) {
  const email = input.email.trim().toLowerCase();
  const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (exists) throw new HttpError(409, 'A user with this email already exists');
  const token = newToken();
  const expiresAt = new Date(clock.ms() + input.expiresInDays * 86400000).toISOString();
  await db.transaction(async (tx) => {
    await tx.insert(userInvites).values({
      id: uuidv7(),
      tokenHash: sha256Hex(token),
      email,
      role: input.role,
      createdBy: admin.id,
      expiresAt,
    });
    await log(tx as unknown as Db, admin.id, 'invite_created', email, input.role);
  });
  // The token is shown once. Only its hash is stored.
  return { token, email, role: input.role, expiresAt };
}

const openInvite = (token: string) =>
  and(
    eq(userInvites.tokenHash, sha256Hex(token)),
    isNull(userInvites.usedAt),
    gt(userInvites.expiresAt, sql`now()`),
  );

export async function inviteInfo(db: Db, token: string) {
  const [i] = await db.select().from(userInvites).where(openInvite(token));
  if (!i) throw new HttpError(404, 'This invite link is invalid or has expired');
  return { email: i.email, expiresAt: i.expiresAt };
}

/** Consumes the invite atomically: two clicks with the same token create one user. */
export async function acceptInvite(
  db: Db,
  token: string,
  input: {
    password: string;
    displayName?: string | undefined;
    baseCurrency: string;
    timezone: string;
  },
): Promise<UserRow> {
  const passwordHash = await hashPassword(input.password);
  return db.transaction(async (tx) => {
    const [cur] = await tx
      .select({ c: currencies.code })
      .from(currencies)
      .where(eq(currencies.code, input.baseCurrency));
    if (!cur) throw new HttpError(422, `Unknown currency: ${input.baseCurrency}`);
    const [inv] = await tx
      .update(userInvites)
      .set({ usedAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
      .where(openInvite(token))
      .returning();
    if (!inv) throw new HttpError(404, 'This invite link is invalid or has expired');
    const [taken] = await tx.select({ id: users.id }).from(users).where(eq(users.email, inv.email));
    if (taken) throw new HttpError(409, 'A user with this email already exists');
    const [user] = await tx
      .insert(users)
      .values({
        id: uuidv7(),
        email: inv.email,
        passwordHash,
        displayName: input.displayName ?? null,
        baseCurrency: input.baseCurrency,
        timezone: input.timezone,
        role: inv.role,
      })
      .returning();
    if (!user) throw new Error('user insert returned nothing');
    await tx.update(userInvites).set({ usedBy: user.id }).where(eq(userInvites.id, inv.id));
    await seedDefaultCategories(tx, user.id);
    await log(tx as unknown as Db, inv.createdBy, 'invite_accepted', inv.email, inv.role);
    return user;
  });
}

/**
 * Deactivate/reactivate or change a role. Never deletes. The last active admin cannot be deactivated or
 * demoted (checked under a lock so two admins cannot remove each other at once).
 */
export async function updateUser(
  db: Db,
  admin: UserRow,
  id: string,
  patch: { isActive?: boolean | undefined; role?: Role | undefined },
) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(7331003)`);
    const [u] = await tx.select().from(users).where(eq(users.id, id));
    if (!u) throw new HttpError(404, 'User not found');
    const nextActive = patch.isActive ?? u.isActive;
    const nextRole = patch.role ?? (u.role as Role);
    const losesAdmin = u.role === 'admin' && u.isActive && (!nextActive || nextRole !== 'admin');
    if (losesAdmin) {
      const [n] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(users)
        .where(and(eq(users.role, 'admin'), eq(users.isActive, true)));
      if ((n?.n ?? 0) <= 1)
        throw new HttpError(409, 'The last active admin cannot be deactivated or demoted');
    }
    await tx
      .update(users)
      .set({ isActive: nextActive, role: nextRole, updatedAt: new Date().toISOString() })
      .where(eq(users.id, id));
    if (!nextActive) await tx.delete(sessions).where(eq(sessions.userId, id));
    const t = tx as unknown as Db;
    if (nextActive !== u.isActive)
      await log(t, admin.id, nextActive ? 'reactivated' : 'deactivated', u.email);
    if (nextRole !== u.role)
      await log(t, admin.id, 'role_changed', u.email, `${u.role} -> ${nextRole}`);
    return { id, email: u.email, role: nextRole, isActive: nextActive };
  });
}

export async function listAdminActions(db: Db, limit = 100) {
  const rows = await db
    .select({
      id: adminActions.id,
      createdAt: adminActions.createdAt,
      action: adminActions.action,
      targetEmail: adminActions.targetEmail,
      detail: adminActions.detail,
      actorEmail: users.email,
    })
    .from(adminActions)
    .innerJoin(users, eq(users.id, adminActions.actorId))
    .orderBy(desc(adminActions.createdAt))
    .limit(limit);
  return rows;
}

export async function getUserRow(db: Db, id: string) {
  const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, id));
  if (!u) throw new HttpError(404, 'User not found');
  return u;
}
