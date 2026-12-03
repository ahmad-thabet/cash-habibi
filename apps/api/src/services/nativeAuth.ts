import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import type { Db } from '../db/client.js';
import { nativeSessions, users } from '../db/schema.js';
import { clock } from '../clock.js';
import { newToken, sha256Hex, type UserRow } from './auth.js';

/**
 * #434: token auth for native (mobile) clients.
 *
 * Access tokens are short-lived, HMAC-signed and stateless; revocation takes effect within one
 * access-token lifetime (and the middleware also checks the session row, so it is immediate).
 * Refresh tokens are opaque, stored hashed, and rotate on every use. A rotated token presented
 * again means the old token leaked, so the whole rotation family is revoked.
 */

export const NATIVE_ACCESS_TTL_MS = 15 * 60 * 1000;
export const NATIVE_REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

const b64u = (buf: Buffer | string): string =>
  (typeof buf === 'string' ? Buffer.from(buf, 'utf8') : buf).toString('base64url');

/** Key derived from ENCRYPTION_KEY, so a data-key leak cannot mint tokens and vice versa. */
const hmacKey = (encryptionKey: string): Buffer =>
  createHmac('sha256', 'cash-habibi/native-auth').update(encryptionKey).digest();

const sign = (key: string, payloadB64: string): string =>
  createHmac('sha256', hmacKey(key)).update(payloadB64).digest('base64url');

interface NativePayload {
  sub: string;
  exp: number;
  sid?: string;
  purpose?: string;
}

const issue = (
  key: string,
  payload: Omit<NativePayload, 'exp'>,
  ttlMs: number,
): string => {
  const body = b64u(JSON.stringify({ ...payload, exp: clock.ms() + ttlMs }));
  return `${body}.${sign(key, body)}`;
};

const verify = (key: string, token: string): NativePayload | undefined => {
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return undefined;
  const body = token.slice(0, dot);
  const expected = sign(key, body);
  const a = Buffer.from(token.slice(dot + 1));
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return undefined;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as NativePayload;
    if (typeof payload.sub !== 'string' || typeof payload.exp !== 'number') return undefined;
    if (payload.exp < clock.ms()) return undefined;
    return payload;
  } catch {
    return undefined;
  }
};

/** Short-lived proof of a passed password check, spent by the 2FA endpoint. */
export const issueTwoFactorChallenge = (key: string, userId: string): string =>
  issue(key, { sub: userId, purpose: '2fa' }, CHALLENGE_TTL_MS);

export const verifyTwoFactorChallenge = (key: string, token: string): string | undefined => {
  const payload = verify(key, token);
  return payload?.purpose === '2fa' ? payload.sub : undefined;
};

export interface NativeTokens {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
}

const accessTokenFor = (key: string, sessionId: string, userId: string): string =>
  issue(key, { sub: userId, sid: sessionId }, NATIVE_ACCESS_TTL_MS);

/** Verified access-token claims from the middleware. */
export const verifyNativeAccessToken = (
  key: string,
  token: string,
): { sessionId: string; userId: string } | undefined => {
  const payload = verify(key, token);
  return payload?.sid ? { sessionId: payload.sid, userId: payload.sub } : undefined;
};

export async function createNativeSession(
  db: Db,
  key: string,
  userId: string,
  deviceName: string | undefined,
): Promise<NativeTokens> {
  const refreshToken = newToken();
  const sessionId = uuidv7();
  await db.insert(nativeSessions).values({
    id: sessionId,
    userId,
    familyId: uuidv7(),
    deviceName: deviceName ?? null,
    refreshHash: sha256Hex(refreshToken),
    expiresAt: new Date(clock.ms() + NATIVE_REFRESH_TTL_MS).toISOString(),
  });
  return {
    accessToken: accessTokenFor(key, sessionId, userId),
    accessTokenExpiresIn: Math.floor(NATIVE_ACCESS_TTL_MS / 1000),
    refreshToken,
  };
}

export type RotateResult =
  | { kind: 'ok'; tokens: NativeTokens }
  | { kind: 'invalid' }
  /** A rotated-out token was presented again: the family is revoked. */
  | { kind: 'reused' };

export async function rotateRefreshToken(
  db: Db,
  key: string,
  refreshToken: string,
): Promise<RotateResult> {
  const hash = sha256Hex(refreshToken);
  const [session] = await db
    .select()
    .from(nativeSessions)
    .where(eq(nativeSessions.refreshHash, hash))
    .limit(1);
  if (!session) {
    // Not the current hash. If it is a rotated-out one, the token is being replayed:
    // revoke every session in its family so the legitimate user must sign in again.
    const [old] = await db
      .select({ id: nativeSessions.id, familyId: nativeSessions.familyId })
      .from(nativeSessions)
      .where(eq(nativeSessions.previousRefreshHash, hash))
      .limit(1);
    if (old) {
      await db
        .update(nativeSessions)
        .set({ revokedAt: new Date(clock.ms()).toISOString() })
        .where(and(eq(nativeSessions.familyId, old.familyId), isNull(nativeSessions.revokedAt)));
      return { kind: 'reused' };
    }
    return { kind: 'invalid' };
  }
  if (session.revokedAt !== null || session.expiresAt <= new Date(clock.ms()).toISOString())
    return { kind: 'invalid' };

  // Claim the rotation atomically: only one request can spend this refresh token.
  const next = newToken();
  const claimed = await db
    .update(nativeSessions)
    .set({
      refreshHash: sha256Hex(next),
      previousRefreshHash: hash,
      lastUsedAt: new Date(clock.ms()).toISOString(),
    })
    .where(
      and(
        eq(nativeSessions.id, session.id),
        eq(nativeSessions.refreshHash, hash),
        isNull(nativeSessions.revokedAt),
      ),
    )
    .returning({ id: nativeSessions.id, userId: nativeSessions.userId });
  if (claimed.length !== 1) return { kind: 'invalid' };
  return {
    kind: 'ok',
    tokens: {
      accessToken: accessTokenFor(key, session.id, claimed[0]!.userId),
      accessTokenExpiresIn: Math.floor(NATIVE_ACCESS_TTL_MS / 1000),
      refreshToken: next,
    },
  };
}

/** Revoke the session that owns this refresh token; unknown tokens are a no-op. */
export async function revokeByRefreshToken(db: Db, refreshToken: string): Promise<void> {
  await db
    .update(nativeSessions)
    .set({ revokedAt: new Date(clock.ms()).toISOString() })
    .where(
      and(eq(nativeSessions.refreshHash, sha256Hex(refreshToken)), isNull(nativeSessions.revokedAt)),
    );
}

/** The user behind a verified access token's session, or undefined when revoked/expired. */
export async function findNativeSessionUser(
  db: Db,
  sessionId: string,
): Promise<UserRow | undefined> {
  const rows = await db
    .select({ user: users })
    .from(nativeSessions)
    .innerJoin(users, eq(users.id, nativeSessions.userId))
    .where(
      and(
        eq(nativeSessions.id, sessionId),
        isNull(nativeSessions.revokedAt),
        gt(nativeSessions.expiresAt, sql`now()`),
        eq(users.isActive, true),
      ),
    )
    .limit(1);
  return rows[0]?.user;
}

export interface NativeSessionView {
  id: string;
  deviceName: string | null;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
}

export async function listNativeSessions(
  db: Db,
  userId: string,
  currentSessionId: string | undefined,
): Promise<NativeSessionView[]> {
  const rows = await db
    .select({
      id: nativeSessions.id,
      deviceName: nativeSessions.deviceName,
      createdAt: nativeSessions.createdAt,
      lastUsedAt: nativeSessions.lastUsedAt,
    })
    .from(nativeSessions)
    .where(
      and(
        eq(nativeSessions.userId, userId),
        isNull(nativeSessions.revokedAt),
        gt(nativeSessions.expiresAt, sql`now()`),
      ),
    )
    .orderBy(nativeSessions.lastUsedAt);
  return rows.map((r) => ({ ...r, current: r.id === currentSessionId }));
}

/** Revoke one of the user's sessions; returns false when it is not theirs. */
export async function revokeNativeSession(
  db: Db,
  userId: string,
  sessionId: string,
): Promise<boolean> {
  const r = await db
    .update(nativeSessions)
    .set({ revokedAt: new Date(clock.ms()).toISOString() })
    .where(
      and(
        eq(nativeSessions.id, sessionId),
        eq(nativeSessions.userId, userId),
        isNull(nativeSessions.revokedAt),
      ),
    )
    .returning({ id: nativeSessions.id });
  return r.length === 1;
}
