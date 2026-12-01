import { and, desc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';
import type { Db } from '../db/client.js';
import { accessTokens, users } from '../db/schema.js';
import { HttpError } from '../problem.js';
import { sha256Hex, type UserRow } from './auth.js';
import { clock } from '../clock.js';

/** Recognizable prefix so secret scanners can find a leaked token. */
export const TOKEN_PREFIX = 'ldg_pat_';

export type TokenScope = 'read' | 'write';

const view = (t: typeof accessTokens.$inferSelect) => ({
  id: t.id,
  name: t.name,
  prefix: t.prefix,
  scope: t.scope as TokenScope,
  expiresAt: t.expiresAt,
  lastUsedAt: t.lastUsedAt,
  revokedAt: t.revokedAt,
  createdAt: t.createdAt,
});

export async function createToken(
  db: Db,
  user: UserRow,
  input: { name: string; scope: TokenScope; expiresInDays?: number | undefined },
) {
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
  const expiresAt = input.expiresInDays
    ? new Date(clock.ms() + input.expiresInDays * 86_400_000).toISOString()
    : null;
  const [row] = await db
    .insert(accessTokens)
    .values({
      id: uuidv7(),
      userId: user.id,
      name: input.name,
      tokenHash: sha256Hex(token),
      prefix: token.slice(0, TOKEN_PREFIX.length + 4),
      scope: input.scope,
      expiresAt,
    })
    .returning();
  if (!row) throw new Error('token insert returned nothing');
  // The token is returned exactly once and never stored.
  return { ...view(row), token };
}

export async function listTokens(db: Db, user: UserRow) {
  const rows = await db
    .select()
    .from(accessTokens)
    .where(eq(accessTokens.userId, user.id))
    .orderBy(desc(accessTokens.createdAt));
  return rows.map(view);
}

export async function revokeToken(db: Db, user: UserRow, id: string): Promise<void> {
  const [row] = await db
    .update(accessTokens)
    .set({ revokedAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
    .where(
      and(
        eq(accessTokens.id, id),
        eq(accessTokens.userId, user.id),
        isNull(accessTokens.revokedAt),
      ),
    )
    .returning({ id: accessTokens.id });
  if (!row) throw new HttpError(404, 'Token not found');
}

export interface TokenAuth {
  user: UserRow;
  tokenId: string;
  scope: TokenScope;
}

/** Finds a live token: not revoked, not expired, owner active. A deactivated user's tokens stop at once. */
export async function findTokenUser(db: Db, token: string): Promise<TokenAuth | undefined> {
  if (!token.startsWith(TOKEN_PREFIX)) return undefined;
  const [r] = await db
    .select({ t: accessTokens, user: users })
    .from(accessTokens)
    .innerJoin(users, eq(users.id, accessTokens.userId))
    .where(
      and(
        eq(accessTokens.tokenHash, sha256Hex(token)),
        isNull(accessTokens.revokedAt),
        or(isNull(accessTokens.expiresAt), gt(accessTokens.expiresAt, sql`now()`)),
        eq(users.isActive, true),
      ),
    )
    .limit(1);
  if (!r) return undefined;
  // Last-used is recorded at most once a minute per token.
  await db
    .update(accessTokens)
    .set({ lastUsedAt: sql`now()` })
    .where(
      and(
        eq(accessTokens.id, r.t.id),
        or(
          isNull(accessTokens.lastUsedAt),
          sql`${accessTokens.lastUsedAt} < now() - interval '1 minute'`,
        ),
      ),
    );
  return { user: r.user, tokenId: r.t.id, scope: r.t.scope as TokenScope };
}
