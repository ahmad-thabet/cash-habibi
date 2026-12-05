import { assertSafeUrl, emitWebhook } from './webhooks.js';
import { and, asc, eq, inArray, lte, gte } from 'drizzle-orm';
import { createTransport } from 'nodemailer';
import { addDays } from '@cash-habibi/core';
import { todayIn } from '../clock.js';
import type { Db } from '../db/client.js';
import {
  notificationChannels,
  paymentOccurrences,
  reminderLog,
  scheduledPayments,
  users,
} from '../db/schema.js';
import { HttpError } from '../problem.js';
import { recordJobFailure, recordJobSuccess } from './jobState.js';
import { userCrypto } from './crypto.js';
import { clock } from '../clock.js';

export type ChannelType = 'webhook' | 'ntfy' | 'email';
export interface Message {
  title: string;
  body: string;
}
export type Sender = (config: Record<string, string | undefined>, msg: Message) => Promise<void>;

/** Delivery seam: tests replace these so no network is touched. */
export const senders: {
  webhook: Sender;
  ntfy: Sender;
  email: (smtpUrl: string | undefined, from: string) => Sender;
} & { smtpUrl?: string | undefined; from: string } = {
  from: 'cash-habibi@localhost',
  async webhook(c, m) {
    const r = await fetch(c.url!, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(c.secret ? { authorization: `Bearer ${c.secret}` } : {}),
      },
      body: JSON.stringify(m),
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new Error(`Webhook answered ${r.status}`);
  },
  async ntfy(c, m) {
    const r = await fetch(`${c.server!.replace(/\/$/, '')}/${encodeURIComponent(c.topic!)}`, {
      method: 'POST',
      headers: { title: m.title, ...(c.token ? { authorization: `Bearer ${c.token}` } : {}) },
      body: m.body,
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new Error(`ntfy answered ${r.status}`);
  },
  email: (smtpUrl, from) => async (c, m) => {
    if (!smtpUrl) throw new Error('SMTP_URL is not configured');
    await createTransport(smtpUrl).sendMail({ from, to: c.to, subject: m.title, text: m.body });
  },
};

export const channelConfigSchemas = {
  webhook: (c: Record<string, unknown>) => typeof c.url === 'string' && /^https?:\/\//.test(c.url),
  ntfy: (c: Record<string, unknown>) =>
    typeof c.server === 'string' &&
    /^https?:\/\//.test(c.server) &&
    typeof c.topic === 'string' &&
    c.topic.length > 0,
  email: (c: Record<string, unknown>) => typeof c.to === 'string' && /^[^@\s]+@[^@\s]+$/.test(c.to),
} satisfies Record<ChannelType, (c: Record<string, unknown>) => boolean>;

export function assertConfig(type: ChannelType, config: Record<string, unknown>): void {
  if (!channelConfigSchemas[type](config))
    throw new HttpError(422, `Invalid ${type} channel settings`);
}

/**
 * The URL a channel points at gets the same guard as outgoing webhooks (#112): no credentials,
 * never link-local or cloud-metadata addresses, and private ranges only when the owner allows them.
 */
export async function assertChannelUrl(
  type: ChannelType,
  config: Record<string, unknown>,
): Promise<void> {
  if (type === 'webhook') await assertSafeUrl(String(config.url));
  if (type === 'ntfy') await assertSafeUrl(String(config.server));
}

export type ChannelRow = typeof notificationChannels.$inferSelect;
export const channelConfig = (c: ChannelRow) =>
  userCrypto(c.userId).decrypt<Record<string, string | undefined>>(c.config);
/** Secrets (webhook secret, ntfy token) are write-only: the API reports that they are set, not their value. */
export const channelDto = (c: ChannelRow) => {
  const cfg = channelConfig(c);
  const { secret, token, ...rest } = cfg;
  return {
    id: c.id,
    type: c.type,
    isActive: c.isActive,
    config: rest,
    hasSecret: Boolean(secret ?? token),
  };
};

export async function sendTo(c: ChannelRow, msg: Message): Promise<void> {
  const cfg = channelConfig(c);
  if (c.type === 'webhook') return senders.webhook(cfg, msg);
  if (c.type === 'ntfy') return senders.ntfy(cfg, msg);
  if (c.type === 'email') return senders.email(senders.smtpUrl, senders.from)(cfg, msg);
  throw new Error(`Unknown channel type ${c.type}`);
}

export async function listChannels(db: Db, userId: string) {
  return db
    .select()
    .from(notificationChannels)
    .where(eq(notificationChannels.userId, userId))
    .orderBy(asc(notificationChannels.createdAt));
}
export async function getChannel(db: Db, userId: string, id: string) {
  const [c] = await db
    .select()
    .from(notificationChannels)
    .where(and(eq(notificationChannels.id, id), eq(notificationChannels.userId, userId)));
  if (!c) throw new HttpError(404, 'Channel not found');
  return c;
}

/**
 * Sends "before" and "due" reminders for pending occurrences. A reminder is logged only after at least one
 * channel accepted it, so a failed delivery is retried on the next hourly run.
 */
export async function runReminders(db: Db, now: Date = clock.now()): Promise<{ sent: number }> {
  let sent = 0;
  const channels = await db
    .select()
    .from(notificationChannels)
    .where(eq(notificationChannels.isActive, true));
  const byUser = new Map<string, ChannelRow[]>();
  for (const c of channels) byUser.set(c.userId, [...(byUser.get(c.userId) ?? []), c]);
  for (const [userId, chans] of byUser) {
    // #401: one failing user never blocks the rest, and the outcome lands in job_state
    // for the settings page; a fresh failure pings that user's channels once.
    try {
      const [u] = await db
        .select({ timezone: users.timezone, notificationAmounts: users.notificationAmounts })
        .from(users)
        .where(eq(users.id, userId));
      if (!u) continue;
      const today = todayIn(u.timezone, now);
      const rows = await db
        .select({ o: paymentOccurrences, p: scheduledPayments })
        .from(paymentOccurrences)
        .innerJoin(
          scheduledPayments,
          eq(scheduledPayments.id, paymentOccurrences.scheduledPaymentId),
        )
        .where(
          and(
            eq(paymentOccurrences.userId, userId),
            eq(paymentOccurrences.status, 'pending'),
            eq(scheduledPayments.isActive, true),
            gte(paymentOccurrences.dueDate, today),
            lte(paymentOccurrences.dueDate, addDays(today, 60)),
          ),
        );
      for (const { o, p } of rows) {
        const kind =
          o.dueDate === today
            ? 'due'
            : p.remindDaysBefore > 0 && today >= addDays(o.dueDate, -p.remindDaysBefore)
              ? 'before'
              : null;
        if (!kind) continue;
        const done = await db
          .select()
          .from(reminderLog)
          .where(and(eq(reminderLog.occurrenceId, o.id), inArray(reminderLog.kind, [kind])));
        if (done.length) continue;
        const amount = o.expectedAmount.toString();
        // #390: the user can keep amounts out of notification text; the webhook payload keeps them.
        const msg = {
          title: kind === 'due' ? `Due today: ${p.name}` : `Upcoming: ${p.name}`,
          body: u.notificationAmounts
            ? `${p.name} (${amount} minor units of ${o.currency}) is due ${o.dueDate}.`
            : `${p.name} is due ${o.dueDate}.`,
        };
        let ok = false;
        if (kind === 'due')
          emitWebhook(db, userId, 'scheduled.due', {
            occurrenceId: o.id,
            name: p.name,
            dueDate: o.dueDate,
            amount: amount,
            currency: o.currency,
          });
        for (const c of chans) {
          try {
            await sendTo(c, msg);
            ok = true;
          } catch {
            /* try the next channel; retried next run if none worked */
          }
        }
        if (ok) {
          await db.insert(reminderLog).values({ occurrenceId: o.id, kind }).onConflictDoNothing();
          sent++;
        }
      }
      await recordJobSuccess(db, 'reminders', userId, now);
    } catch (e) {
      const msg = (e as Error).message;
      if (await recordJobFailure(db, 'reminders', userId, now, msg)) {
        for (const c of chans) {
          try {
            await sendTo(c, { title: 'Job failed: Payment reminders', body: msg });
          } catch {
            /* the failure itself is recorded in job_state */
          }
        }
      }
    }
  }
  return { sent };
}
