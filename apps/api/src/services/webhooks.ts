import { createHmac, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { and, desc, eq, notInArray } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import type { Db } from '../db/client.js';
import { webhookDeliveries, webhooks } from '../db/schema.js';
import { HttpError } from '../problem.js';
import { userCrypto } from './crypto.js';
import { clock } from '../clock.js';

/** Event types a webhook can subscribe to (#112). Payloads are versioned JSON with integer minor units. */
export const WEBHOOK_EVENTS = [
  'transaction.created',
  'import.committed',
  'scheduled.due',
  'budget.alert',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/** Total tries per event (first try plus retries) and the wait before each retry. Tests shorten the waits. */
export const delivery = {
  retryDelaysMs: [1_000, 5_000] as number[],
  timeoutMs: 10_000,
  /** Consecutive failed deliveries before a webhook switches itself off. */
  disableAfter: 5,
  blockPrivate: false,
  /** The network seam: tests replace it so no request leaves the process. */
  send: async (url: string, headers: Record<string, string>, body: string) => {
    const r = await fetch(url, {
      method: 'POST',
      headers,
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(delivery.timeoutMs),
    });
    return r.status;
  },
};
export const configureWebhooks = (o: { blockPrivate: boolean }): void => {
  delivery.blockPrivate = o.blockPrivate;
};

const METADATA_HOSTS = new Set(['metadata.google.internal', 'metadata', 'instance-data']);

function ipv4Parts(ip: string): number[] | null {
  const m = /^(?:::ffff:)?(\d+)\.(\d+)\.(\d+)\.(\d+)$/i.exec(ip);
  return m ? m.slice(1).map(Number) : null;
}
/** Always blocked: link-local (incl. the cloud metadata address), the unspecified address and metadata names. */
export function isAlwaysBlocked(host: string): boolean {
  const h = host.toLowerCase();
  if (METADATA_HOSTS.has(h)) return true;
  const v4 = ipv4Parts(h);
  if (v4)
    return (
      (v4[0] === 169 && v4[1] === 254) ||
      v4[0] === 0 ||
      (v4[0] === 100 && v4[1] === 100 && v4[2] === 100 && v4[3] === 200)
    );
  if (isIP(h) === 6) return /^fe[89ab]/i.test(h) || h === '::' || h.startsWith('fd00:ec2:');
  return false;
}
/** Blocked only when the owner restricts to public addresses. */
export function isPrivate(host: string): boolean {
  const h = host.toLowerCase();
  const v4 = ipv4Parts(h);
  if (v4) {
    const [a, b] = v4 as [number, number];
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  if (isIP(h) === 6) return h === '::1' || /^f[cd]/i.test(h);
  return h === 'localhost' || h.endsWith('.localhost');
}

/** Checks the URL and the addresses its host resolves to. Runs when saving and again before each delivery. */
export async function assertSafeUrl(raw: string): Promise<void> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new HttpError(422, 'Webhook URL is not valid');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:')
    throw new HttpError(422, 'Webhook URL must start with http:// or https://');
  if (u.username || u.password) throw new HttpError(422, 'Webhook URL cannot contain credentials');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  let addrs: string[] = [host];
  if (!isIP(host)) {
    if (isAlwaysBlocked(host)) throw new HttpError(422, 'This webhook address is not allowed');
    try {
      addrs = (await lookup(host, { all: true })).map((a) => a.address);
    } catch {
      throw new HttpError(422, 'Webhook host could not be resolved');
    }
  }
  for (const a of addrs) {
    if (isAlwaysBlocked(a)) throw new HttpError(422, 'This webhook address is not allowed');
    if (delivery.blockPrivate && isPrivate(a))
      throw new HttpError(422, 'Private network addresses are not allowed here');
  }
}

export type WebhookRow = typeof webhooks.$inferSelect;
/** The secret is write-only: it is shown once, when the webhook is created. */
export const webhookDto = (w: WebhookRow) => ({
  id: w.id,
  url: w.url,
  events: w.events,
  enabled: w.enabled,
  consecutiveFailures: w.consecutiveFailures,
  disabledReason: w.disabledReason,
  createdAt: w.createdAt,
});

const checkEvents = (events: string[]) => {
  const bad = events.filter((e) => !(WEBHOOK_EVENTS as readonly string[]).includes(e));
  if (bad.length) throw new HttpError(422, `Unknown event: ${bad[0]}`);
};

export async function createWebhook(
  db: Db,
  userId: string,
  i: { url: string; events: string[] },
): Promise<{ webhook: ReturnType<typeof webhookDto>; secret: string }> {
  checkEvents(i.events);
  await assertSafeUrl(i.url);
  const secret = `whsec_${randomBytes(24).toString('hex')}`;
  const [row] = await db
    .insert(webhooks)
    .values({
      id: uuidv7(),
      userId,
      url: i.url,
      events: [...new Set(i.events)],
      secret: userCrypto(userId).encrypt(secret),
    })
    .returning();
  return { webhook: webhookDto(row!), secret };
}

export async function getWebhook(db: Db, userId: string, id: string): Promise<WebhookRow> {
  const [w] = await db
    .select()
    .from(webhooks)
    .where(and(eq(webhooks.id, id), eq(webhooks.userId, userId)));
  if (!w) throw new HttpError(404, 'Webhook not found');
  return w;
}

export async function updateWebhook(
  db: Db,
  userId: string,
  id: string,
  i: { url?: string | undefined; events?: string[] | undefined; enabled?: boolean | undefined },
) {
  const w = await getWebhook(db, userId, id);
  if (i.events) checkEvents(i.events);
  if (i.url && i.url !== w.url) await assertSafeUrl(i.url);
  const [row] = await db
    .update(webhooks)
    .set({
      ...(i.url ? { url: i.url } : {}),
      ...(i.events ? { events: [...new Set(i.events)] } : {}),
      ...(i.enabled === undefined
        ? {}
        : i.enabled
          ? { enabled: true, consecutiveFailures: 0, disabledReason: null }
          : { enabled: false, disabledReason: 'Switched off by you' }),
      updatedAt: new Date().toISOString(),
    })
    .where(eq(webhooks.id, w.id))
    .returning();
  return webhookDto(row!);
}

export const sign = (secret: string, timestamp: string, body: string) =>
  `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One event to one webhook, with retries and a log row. Never throws. */
async function deliverOne(
  db: Db,
  w: WebhookRow,
  event: string,
  data: Record<string, unknown>,
  retry: boolean,
): Promise<{ ok: boolean; status: number | null; error: string | null }> {
  const id = uuidv7();
  const body = JSON.stringify({
    id,
    version: 1,
    type: event,
    createdAt: new Date().toISOString(),
    data,
  });
  const secret = userCrypto(w.userId).decrypt<string>(w.secret);
  const delays = retry ? delivery.retryDelaysMs : [];
  const t0 = Date.now();
  let attempts = 0;
  let status: number | null = null;
  let error: string | null = null;
  for (let i = 0; i <= delays.length; i++) {
    if (i > 0) await sleep(delays[i - 1]!);
    attempts++;
    try {
      await assertSafeUrl(w.url);
      const ts = String(Math.floor(clock.ms() / 1000));
      status = await delivery.send(
        w.url,
        {
          'content-type': 'application/json',
          'user-agent': 'ledger-webhook/1',
          'x-ledger-event': event,
          'x-ledger-delivery': id,
          'x-ledger-timestamp': ts,
          'x-ledger-signature': sign(secret, ts, body),
        },
        body,
      );
      error = status >= 200 && status < 300 ? null : `Receiver answered ${status}`;
    } catch (e) {
      status = null;
      error = e instanceof Error ? e.message.slice(0, 200) : 'Delivery failed';
    }
    if (!error) break;
  }
  const ok = error === null;
  await db.insert(webhookDeliveries).values({
    id,
    webhookId: w.id,
    userId: w.userId,
    event,
    status: ok ? 'ok' : 'failed',
    responseCode: status,
    durationMs: Date.now() - t0,
    attempts,
    error,
  });
  // Keep the last 50.
  const keep = await db
    .select({ id: webhookDeliveries.id })
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.webhookId, w.id))
    .orderBy(desc(webhookDeliveries.createdAt), desc(webhookDeliveries.id))
    .limit(50);
  if (keep.length === 50)
    await db.delete(webhookDeliveries).where(
      and(
        eq(webhookDeliveries.webhookId, w.id),
        notInArray(
          webhookDeliveries.id,
          keep.map((k) => k.id),
        ),
      ),
    );
  if (event !== 'webhook.test') {
    const fails = ok ? 0 : w.consecutiveFailures + 1;
    const off = !ok && fails >= delivery.disableAfter;
    await db
      .update(webhooks)
      .set({
        consecutiveFailures: fails,
        ...(off
          ? {
              enabled: false,
              disabledReason: `Switched off after ${fails} failed deliveries in a row`,
            }
          : {}),
      })
      .where(eq(webhooks.id, w.id));
  }
  return { ok, status, error };
}

const pending = new Set<Promise<unknown>>();
/** Tests await this so deliveries finish before they assert. */
export const flushWebhooks = async () => {
  while (pending.size) await Promise.allSettled([...pending]);
};

/**
 * Tell the user's own webhooks about an event. Fire and forget: it never slows or fails the request that
 * caused it, and does nothing at all when the user has no enabled webhook for this event.
 */
export function emitWebhook(
  db: Db,
  userId: string,
  event: WebhookEvent,
  data: Record<string, unknown>,
): void {
  const p = (async () => {
    const hooks = await db
      .select()
      .from(webhooks)
      .where(and(eq(webhooks.userId, userId), eq(webhooks.enabled, true)));
    const mine = hooks.filter((h) => h.events.includes(event));
    await Promise.all(mine.map((h) => deliverOne(db, h, event, data, true)));
  })()
    .catch(() => undefined)
    .finally(() => pending.delete(p));
  pending.add(p);
}

export async function testWebhook(db: Db, userId: string, id: string) {
  const w = await getWebhook(db, userId, id);
  return deliverOne(db, w, 'webhook.test', { message: 'Test delivery from Cash-habibi' }, false);
}

export async function listDeliveries(db: Db, userId: string, id: string) {
  const w = await getWebhook(db, userId, id);
  return (
    await db
      .select()
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.webhookId, w.id))
      .orderBy(desc(webhookDeliveries.createdAt), desc(webhookDeliveries.id))
      .limit(50)
  ).map((d) => ({
    id: d.id,
    event: d.event,
    status: d.status,
    responseCode: d.responseCode,
    durationMs: d.durationMs,
    attempts: d.attempts,
    error: d.error,
    createdAt: d.createdAt,
  }));
}
