import { and, desc, eq, lt, ne, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import type { Db } from '../db/client.js';
import { securityEvents, sessions } from '../db/schema.js';
import { HttpError } from '../problem.js';

export const EVENT_KINDS = [
  'login',
  'sso_login',
  'login_failed',
  'totp_enabled',
  'totp_disabled',
  'token_created',
  'token_revoked',
  'session_revoked',
  'sessions_revoked',
  'forced_sign_out',
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

const RETENTION_DAYS = 90;
const TOUCH_MINUTES = 5;

/** Writes one security event and drops this user's events older than 90 days. Never breaks the request that caused it. */
export async function recordEvent(
  db: Db,
  userId: string,
  kind: EventKind,
  meta: { userAgent?: string | undefined; ip?: string | undefined } = {},
): Promise<void> {
  try {
    await db.insert(securityEvents).values({
      id: uuidv7(),
      userId,
      kind,
      userAgent: (meta.userAgent ?? '').slice(0, 300) || null,
      ip: meta.ip ?? null,
    });
    await db
      .delete(securityEvents)
      .where(
        and(
          eq(securityEvents.userId, userId),
          lt(securityEvents.createdAt, sql`now() - make_interval(days => ${RETENTION_DAYS})`),
        ),
      );
  } catch {
    // history is best effort
  }
}

/** Marks a session as seen, at most once every few minutes. */
export async function touchSession(db: Db, sessionId: string): Promise<void> {
  await db
    .update(sessions)
    .set({ lastActiveAt: sql`now()` })
    .where(
      and(
        eq(sessions.id, sessionId),
        lt(sessions.lastActiveAt, sql`now() - make_interval(mins => ${TOUCH_MINUTES})`),
      ),
    );
}

/** A short, human label from a User-Agent string. No fingerprinting: browser and system family only. */
export function deviceName(ua: string | null): string {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : /curl|node|undici|python/i.test(ua)
              ? 'Command line'
              : 'Browser';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad|iOS/.test(ua)
        ? 'iOS'
        : /Mac OS X|Macintosh/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return os ? `${browser} on ${os}` : browser;
}

export async function listSessions(db: Db, userId: string, currentId: string | undefined) {
  const rows = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.userId, userId), sql`${sessions.expiresAt} > now()`))
    .orderBy(desc(sessions.lastActiveAt));
  return rows.map((s) => ({
    id: s.id,
    device: deviceName(s.userAgent),
    ip: s.ip,
    createdAt: s.createdAt,
    lastActiveAt: s.lastActiveAt,
    current: s.id === currentId,
  }));
}

export async function revokeSession(
  db: Db,
  userId: string,
  id: string,
  meta: { userAgent?: string | undefined; ip?: string | undefined },
): Promise<void> {
  const gone = await db
    .delete(sessions)
    .where(and(eq(sessions.id, id), eq(sessions.userId, userId)))
    .returning({ id: sessions.id });
  if (gone.length === 0) throw new HttpError(404, 'Session not found');
  await recordEvent(db, userId, 'session_revoked', meta);
}

/** Signs out every session of the user except the given one (all of them when keepId is undefined). */
export async function revokeOtherSessions(
  db: Db,
  userId: string,
  keepId: string | undefined,
  kind: EventKind,
  meta: { userAgent?: string | undefined; ip?: string | undefined } = {},
): Promise<number> {
  const gone = await db
    .delete(sessions)
    .where(
      keepId
        ? and(eq(sessions.userId, userId), ne(sessions.id, keepId))
        : eq(sessions.userId, userId),
    )
    .returning({ id: sessions.id });
  if (gone.length > 0 || kind === 'forced_sign_out') await recordEvent(db, userId, kind, meta);
  return gone.length;
}

/** The last 90 days of events. The IP is included only when the caller is the owner. */
export async function listEvents(db: Db, userId: string, withIp: boolean) {
  const rows = await db
    .select()
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.userId, userId),
        sql`${securityEvents.createdAt} > now() - make_interval(days => ${RETENTION_DAYS})`,
      ),
    )
    .orderBy(desc(securityEvents.createdAt))
    .limit(200);
  return rows.map((e) => ({
    id: e.id,
    kind: e.kind,
    at: e.createdAt,
    device: deviceName(e.userAgent),
    ...(withIp ? { ip: e.ip } : {}),
  }));
}
