import { and, eq, sql } from 'drizzle-orm';
import { createHash, createPublicKey, randomBytes, verify as cryptoVerify } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { seedDefaultCategories } from '../db/seed.js';
import { authIdentities, authSettings, users } from '../db/schema.js';
import { HttpError } from '../problem.js';
import { hashPassword, type UserRow } from './auth.js';
import { appCrypto } from './crypto.js';
import { clock } from '../clock.js';

/** Generic OpenID Connect (#110): authorization code flow with PKCE, state and nonce. No provider is hardcoded. */

export type SsoSettings = typeof authSettings.$inferSelect;

/** Stable, non-sensitive error codes. The login page maps each to a translated message. */
export type SsoErrorCode =
  | 'not_configured'
  | 'invalid_state'
  | 'provider_error'
  | 'token_invalid'
  | 'email_unverified'
  | 'no_account'
  | 'disabled'
  | 'identity_conflict';

export class SsoError extends Error {
  constructor(readonly code: SsoErrorCode) {
    super(code);
  }
}

const FETCH_MS = 10_000;
const FLOW_TTL_MS = 10 * 60 * 1000;
const b64url = (b: Buffer) => b.toString('base64url');

export const callbackUrl = (config: Config) =>
  `${config.APP_ORIGIN.replace(/\/$/, '')}/api/v1/auth/sso/callback`;

/** Issuer URLs must be https, except for a loopback host (local testing). */
export function checkIssuerUrl(url: string): void {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new HttpError(422, 'The issuer must be a valid URL');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback))
    throw new HttpError(422, 'The issuer must use https');
}

export async function getSettings(db: Db): Promise<SsoSettings | undefined> {
  const [s] = await db.select().from(authSettings).where(eq(authSettings.id, 1));
  return s;
}

/** Local password login is on unless an admin switched it off and the break-glass variable is not set. */
export async function localLoginAllowed(db: Db, config: Config): Promise<boolean> {
  if (!config.SSO_ENABLED || config.LOCAL_LOGIN_FORCE) return true;
  const s = await getSettings(db);
  return !s?.localLoginDisabled;
}

export const publicSettings = (s: SsoSettings) => ({
  issuer: s.issuer,
  clientId: s.clientId,
  hasClientSecret: true,
  scopes: s.scopes,
  buttonLabel: s.buttonLabel,
  autoProvision: s.autoProvision,
  allowedEmailDomain: s.allowedEmailDomain,
  localLoginDisabled: s.localLoginDisabled,
});

/** An admin with a linked identity for the current issuer who has actually signed in through it. */
async function adminHasWorkingSso(db: Db, issuer: string): Promise<boolean> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(authIdentities)
    .innerJoin(users, eq(users.id, authIdentities.userId))
    .where(
      and(
        eq(authIdentities.issuer, issuer),
        eq(users.role, 'admin'),
        eq(users.isActive, true),
        sql`${authIdentities.lastLoginAt} is not null`,
      ),
    );
  return (r?.n ?? 0) > 0;
}

export interface SettingsInput {
  issuer: string;
  clientId: string;
  clientSecret?: string | undefined;
  scopes: string;
  buttonLabel: string;
  autoProvision: boolean;
  allowedEmailDomain: string | null;
  localLoginDisabled: boolean;
}

export async function saveSettings(db: Db, input: SettingsInput): Promise<SsoSettings> {
  const issuer = input.issuer.replace(/\/$/, '');
  checkIssuerUrl(issuer);
  const existing = await getSettings(db);
  if (!existing && !input.clientSecret) throw new HttpError(422, 'A client secret is required');
  if (!input.scopes.split(/\s+/).includes('openid'))
    throw new HttpError(422, 'The scopes must include openid');
  if (input.localLoginDisabled && !(await adminHasWorkingSso(db, issuer)))
    throw new HttpError(
      422,
      'Local login can only be disabled after an administrator has linked an SSO identity and signed in with it',
    );
  const now = new Date().toISOString();
  const values = {
    issuer,
    clientId: input.clientId,
    clientSecret: input.clientSecret
      ? appCrypto().encrypt(input.clientSecret)
      : (existing?.clientSecret ?? appCrypto().encrypt('')),
    scopes: input.scopes.trim(),
    buttonLabel: input.buttonLabel,
    autoProvision: input.autoProvision,
    allowedEmailDomain: input.allowedEmailDomain?.toLowerCase() || null,
    localLoginDisabled: input.localLoginDisabled,
    updatedAt: now,
  };
  const [s] = await db
    .insert(authSettings)
    .values({ id: 1, ...values })
    .onConflictDoUpdate({ target: authSettings.id, set: values })
    .returning();
  if (!s) throw new Error('settings upsert returned nothing');
  return s;
}

export const deleteSettings = (db: Db) => db.delete(authSettings).where(eq(authSettings.id, 1));

async function getJson(url: string): Promise<Record<string, unknown>> {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_MS), redirect: 'error' });
  if (!res.ok) throw new SsoError('provider_error');
  return (await res.json()) as Record<string, unknown>;
}

interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}

async function discover(issuer: string): Promise<Discovery> {
  try {
    const d = await getJson(`${issuer}/.well-known/openid-configuration`);
    if (
      d.issuer !== issuer ||
      typeof d.authorization_endpoint !== 'string' ||
      typeof d.token_endpoint !== 'string' ||
      typeof d.jwks_uri !== 'string'
    )
      throw new SsoError('provider_error');
    return d as unknown as Discovery;
  } catch (e) {
    throw e instanceof SsoError ? e : new SsoError('provider_error');
  }
}

/** Checks the issuer's discovery document, for the admin "Test" step. */
export async function testDiscovery(issuer: string): Promise<void> {
  checkIssuerUrl(issuer);
  await discover(issuer.replace(/\/$/, ''));
}

interface FlowState {
  state: string;
  nonce: string;
  verifier: string;
  linkUserId?: string;
  exp: number;
}

export function sealFlow(f: FlowState): string {
  return appCrypto().encrypt(f).enc;
}
function openFlow(sealed: string | undefined): FlowState {
  if (!sealed) throw new SsoError('invalid_state');
  try {
    const f = appCrypto().decrypt<FlowState>({ v: 1, enc: sealed });
    if (typeof f.state !== 'string' || f.exp < clock.ms()) throw new Error('expired');
    return f;
  } catch {
    throw new SsoError('invalid_state');
  }
}

export async function beginLogin(
  config: Config,
  s: SsoSettings,
  linkUserId?: string,
): Promise<{ url: string; sealed: string }> {
  const d = await discover(s.issuer);
  const verifier = b64url(randomBytes(32));
  const flow: FlowState = {
    state: b64url(randomBytes(24)),
    nonce: b64url(randomBytes(24)),
    verifier,
    exp: clock.ms() + FLOW_TTL_MS,
    ...(linkUserId ? { linkUserId } : {}),
  };
  const u = new URL(d.authorization_endpoint);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', s.clientId);
  u.searchParams.set('redirect_uri', callbackUrl(config));
  u.searchParams.set('scope', s.scopes);
  u.searchParams.set('state', flow.state);
  u.searchParams.set('nonce', flow.nonce);
  u.searchParams.set('code_challenge', b64url(createHash('sha256').update(verifier).digest()));
  u.searchParams.set('code_challenge_method', 'S256');
  return { url: u.toString(), sealed: sealFlow(flow) };
}

type Claims = Record<string, unknown>;

/** Verifies an RS256 or ES256 ID token: signature, issuer, audience, expiry and nonce. */
export function verifyIdToken(
  token: string,
  jwks: { keys?: (Record<string, unknown> & { kid?: string; use?: string })[] },
  expect: { issuer: string; clientId: string; nonce: string; now?: number },
): Claims {
  const parts = token.split('.');
  if (parts.length !== 3) throw new SsoError('token_invalid');
  try {
    const header = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' && header.alg !== 'ES256') throw new Error('alg');
    const keys = (jwks.keys ?? []).filter((k) => k.use !== 'enc');
    const jwk = header.kid
      ? keys.find((k) => k.kid === header.kid)
      : keys.length === 1
        ? keys[0]
        : undefined;
    if (!jwk) throw new Error('key');
    const key = createPublicKey({ key: jwk as never, format: 'jwk' });
    const ok = cryptoVerify(
      'sha256',
      Buffer.from(`${parts[0]}.${parts[1]}`),
      header.alg === 'ES256' ? { key, dsaEncoding: 'ieee-p1363' } : key,
      Buffer.from(parts[2]!, 'base64url'),
    );
    if (!ok) throw new Error('signature');
    const c = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as Claims;
    const nowS = Math.floor((expect.now ?? clock.ms()) / 1000);
    const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
    if (c.iss !== expect.issuer) throw new Error('iss');
    if (!aud.includes(expect.clientId)) throw new Error('aud');
    if (typeof c.exp !== 'number' || c.exp < nowS - 60) throw new Error('exp');
    if (c.nonce !== expect.nonce) throw new Error('nonce');
    if (typeof c.sub !== 'string' || c.sub === '') throw new Error('sub');
    return c;
  } catch {
    throw new SsoError('token_invalid');
  }
}

async function exchangeCode(
  config: Config,
  s: SsoSettings,
  d: Discovery,
  code: string,
  verifier: string,
): Promise<string> {
  const res = await fetch(d.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: callbackUrl(config),
      client_id: s.clientId,
      client_secret: appCrypto().decrypt<string>(s.clientSecret),
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(FETCH_MS),
    redirect: 'error',
  });
  if (!res.ok) throw new SsoError('provider_error');
  const body = (await res.json()) as { id_token?: unknown };
  if (typeof body.id_token !== 'string') throw new SsoError('token_invalid');
  return body.id_token;
}

/** Finishes the flow and returns the local user to sign in (or the user a link was added to). */
export async function completeLogin(
  db: Db,
  config: Config,
  s: SsoSettings,
  q: { code?: string | undefined; state?: string | undefined; error?: string | undefined },
  sealed: string | undefined,
): Promise<{ user: UserRow; linked: boolean }> {
  const flow = openFlow(sealed);
  if (!q.state || q.state !== flow.state) throw new SsoError('invalid_state');
  if (q.error || !q.code) throw new SsoError('provider_error');
  const d = await discover(s.issuer);
  const idToken = await exchangeCode(config, s, d, q.code, flow.verifier);
  let jwks: Awaited<ReturnType<typeof getJson>>;
  try {
    jwks = await getJson(d.jwks_uri);
  } catch {
    throw new SsoError('provider_error');
  }
  const claims = verifyIdToken(idToken, jwks as never, {
    issuer: s.issuer,
    clientId: s.clientId,
    nonce: flow.nonce,
  });
  const subject = claims.sub as string;
  const now = new Date().toISOString();
  const touch = (identityId: string) =>
    db
      .update(authIdentities)
      .set({ lastLoginAt: now, updatedAt: now })
      .where(eq(authIdentities.id, identityId));
  const addIdentity = async (userId: string) => {
    const id = uuidv7();
    await db
      .insert(authIdentities)
      .values({ id, userId, issuer: s.issuer, subject, lastLoginAt: now });
  };
  const loadUser = async (id: string) => {
    const [u] = await db.select().from(users).where(eq(users.id, id));
    return u;
  };

  const [known] = await db
    .select()
    .from(authIdentities)
    .where(and(eq(authIdentities.issuer, s.issuer), eq(authIdentities.subject, subject)));
  if (flow.linkUserId) {
    const me = await loadUser(flow.linkUserId);
    if (!me?.isActive) throw new SsoError('disabled');
    if (known && known.userId !== me.id) throw new SsoError('identity_conflict');
    const [mine] = await db
      .select()
      .from(authIdentities)
      .where(and(eq(authIdentities.userId, me.id), eq(authIdentities.issuer, s.issuer)));
    if (mine && mine.subject !== subject) throw new SsoError('identity_conflict');
    if (known) await touch(known.id);
    else await addIdentity(me.id);
    return { user: me, linked: true };
  }
  if (known) {
    const u = await loadUser(known.userId);
    if (!u?.isActive) throw new SsoError('disabled');
    await touch(known.id);
    return { user: u, linked: false };
  }

  // First sign-in with this identity: match by VERIFIED email, or auto-provision.
  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
  if (!email) throw new SsoError('email_unverified');
  if (claims.email_verified !== true) throw new SsoError('email_unverified');
  if (s.allowedEmailDomain && !email.endsWith(`@${s.allowedEmailDomain}`))
    throw new SsoError('no_account');
  const [byEmail] = await db.select().from(users).where(eq(users.email, email));
  if (byEmail) {
    if (!byEmail.isActive) throw new SsoError('disabled');
    // A user already linked to this issuer under another subject is never re-linked by email.
    const [other] = await db
      .select()
      .from(authIdentities)
      .where(and(eq(authIdentities.userId, byEmail.id), eq(authIdentities.issuer, s.issuer)));
    if (other) throw new SsoError('identity_conflict');
    await addIdentity(byEmail.id);
    return { user: byEmail, linked: false };
  }
  if (!s.autoProvision) throw new SsoError('no_account');
  const passwordHash = await hashPassword(randomBytes(32).toString('hex'));
  const user = await db.transaction(async (tx) => {
    const [u] = await tx
      .insert(users)
      .values({
        id: uuidv7(),
        email,
        passwordHash,
        displayName: typeof claims.name === 'string' ? claims.name.slice(0, 100) : null,
        baseCurrency: 'USD',
        timezone: config.TZ_DEFAULT,
        role: 'member',
        ssoOnly: true,
      })
      .returning();
    if (!u) throw new Error('user insert returned nothing');
    await tx
      .insert(authIdentities)
      .values({ id: uuidv7(), userId: u.id, issuer: s.issuer, subject, lastLoginAt: now });
    await seedDefaultCategories(tx, u.id);
    return u;
  });
  return { user, linked: false };
}

export async function unlinkIdentity(db: Db, config: Config, user: UserRow): Promise<void> {
  if (user.ssoOnly)
    throw new HttpError(409, 'This account has no local password, so SSO cannot be unlinked');
  if (!(await localLoginAllowed(db, config)))
    throw new HttpError(409, 'Local login is disabled, so SSO cannot be unlinked');
  await db.delete(authIdentities).where(eq(authIdentities.userId, user.id));
}

export async function isLinked(db: Db, userId: string): Promise<boolean> {
  const [r] = await db
    .select({ id: authIdentities.id })
    .from(authIdentities)
    .where(eq(authIdentities.userId, userId));
  return !!r;
}
