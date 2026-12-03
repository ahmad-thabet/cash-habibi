import { hash, verify } from '@node-rs/argon2';
import { and, eq, gt, sql } from 'drizzle-orm';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';
import type { Db } from '../db/client.js';
import { seedDefaultCategories } from '../db/seed.js';
import { currencies, sessions, users } from '../db/schema.js';
import { clock } from '../clock.js';

export const SESSION_COOKIE = 'ledger_sid';
export const ANON_CSRF_COOKIE = 'ledger_csrf';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type UserRow = typeof users.$inferSelect;

/** Public view of a user: never includes the password hash. */
export function publicUser(u: UserRow) {
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    baseCurrency: u.baseCurrency,
    locale: u.locale,
    timezone: u.timezone,
    weekendDays: u.weekendDays,
    weekStartsOn: u.weekStartsOn,
    totpEnabled: u.totpEnabledAt !== null,
    role: u.role as 'admin' | 'member',
    notificationAmounts: u.notificationAmounts,
    onboardedAt: u.onboardedAt,
    dateFormat: u.dateFormat as 'ymd' | 'dmy' | 'mdy',
  };
}

export class AuthError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');
export const newToken = (): string => randomBytes(32).toString('base64url');

/** Synchronizer CSRF token: derived from the (secret) cookie value, so only its holder can compute it. */
export const csrfFor = (cookieValue: string): string =>
  createHash('sha256').update(`ledger-csrf:${cookieValue}`).digest('base64url');

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export const hashPassword = (pw: string): Promise<string> => hash(pw); // Argon2id by default

export async function verifyPassword(stored: string, pw: string): Promise<boolean> {
  try {
    return await verify(stored, pw);
  } catch {
    return false;
  }
}

// A real Argon2id hash of a random value, so unknown emails cost the same as wrong passwords.
let dummyHash: Promise<string> | undefined;
const getDummy = () => (dummyHash ??= hashPassword(randomBytes(16).toString('hex')));

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export async function createSession(
  db: Db,
  userId: string,
  meta: { userAgent?: string | undefined; ip?: string | undefined },
): Promise<{ token: string; expiresAt: Date }> {
  const token = newToken();
  const expiresAt = new Date(clock.ms() + SESSION_TTL_MS);
  await db.insert(sessions).values({
    id: sha256Hex(token),
    userId,
    expiresAt: expiresAt.toISOString(),
    userAgent: meta.userAgent ?? null,
    ip: meta.ip ?? null,
  });
  return { token, expiresAt };
}

export async function findSessionUser(db: Db, token: string): Promise<UserRow | undefined> {
  const rows = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.id, sha256Hex(token)),
        gt(sessions.expiresAt, sql`now()`),
        eq(users.isActive, true),
      ),
    )
    .limit(1);
  return rows[0]?.user;
}

export async function deleteSession(db: Db, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, sha256Hex(token)));
}

export interface SetupInput {
  email: string;
  password: string;
  displayName?: string | undefined;
  baseCurrency: string;
  timezone: string;
}

/** #313: the configured setup token, or a per-boot random one (logged at startup while no user exists). */
let generatedSetupToken: string | undefined;

export function expectedSetupToken(configured: string | undefined): string {
  if (configured) return configured;
  generatedSetupToken ??= randomBytes(24).toString('base64url');
  return generatedSetupToken;
}

function setupTokenMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * #313: first-run setup only proceeds with the setup token. Once a user exists this is a no-op, so the
 * 409 from setupFirstUser stays the single answer a completed install gives, whatever token is sent.
 */
export async function requireSetupToken(
  db: Db,
  configured: string | undefined,
  provided: string | undefined,
): Promise<void> {
  const existing = await db.select({ n: sql<number>`count(*)::int` }).from(users);
  if ((existing[0]?.n ?? 0) > 0) return;
  if (!provided || !setupTokenMatches(provided, expectedSetupToken(configured)))
    throw new AuthError(403, 'Invalid setup token');
}

/** First user only. The advisory lock makes two concurrent setups safe: exactly one wins. */
export async function setupFirstUser(db: Db, input: SetupInput): Promise<UserRow> {
  const passwordHash = await hashPassword(input.password);
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(7331002)`);
    const existing = await tx.select({ n: sql<number>`count(*)::int` }).from(users);
    if ((existing[0]?.n ?? 0) > 0) throw new AuthError(409, 'Setup is already complete');
    const cur = await tx
      .select({ code: currencies.code })
      .from(currencies)
      .where(eq(currencies.code, input.baseCurrency));
    if (cur.length === 0) throw new AuthError(422, `Unknown currency: ${input.baseCurrency}`);
    const [user] = await tx
      .insert(users)
      .values({
        id: uuidv7(),
        email: input.email.toLowerCase(),
        passwordHash,
        displayName: input.displayName ?? null,
        baseCurrency: input.baseCurrency,
        timezone: input.timezone,
      })
      .returning();
    if (!user) throw new Error('user insert returned nothing');
    await seedDefaultCategories(tx, user.id);
    return user;
  });
}

export async function authenticate(
  db: Db,
  email: string,
  password: string,
): Promise<UserRow | undefined> {
  const [user] = await db.select().from(users).where(eq(users.email, email.toLowerCase())).limit(1);
  if (!user) {
    await verifyPassword(await getDummy(), password);
    return undefined;
  }
  // A deactivated user fails exactly like a wrong password.
  const ok = await verifyPassword(user.passwordHash, password);
  return ok && user.isActive ? user : undefined;
}
