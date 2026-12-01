import { emitWebhook } from './webhooks.js';
import { and, eq } from 'drizzle-orm';
import { monthStart, thresholdsReached } from '@cash-habibi/core';
import { todayIn } from '../clock.js';
import type { Db } from '../db/client.js';
import { budgetAlertLog, budgetAlertSettings, users } from '../db/schema.js';
import { HttpError } from '../problem.js';
import { listChannels, sendTo, type Message } from './notifications.js';
import { budgetReport } from './reports.js';
import { clock } from '../clock.js';

/** Offered on first use; never applied until the user accepts (#96). */
export const SUGGESTED_THRESHOLDS = [80, 100];

export interface AlertSettings {
  /** False until the user explicitly accepts; nothing fires before that. */
  accepted: boolean;
  enabled: boolean;
  thresholds: number[];
  suggested: number[];
}

export async function getAlertSettings(db: Db, userId: string): Promise<AlertSettings> {
  const [row] = await db
    .select()
    .from(budgetAlertSettings)
    .where(eq(budgetAlertSettings.userId, userId));
  return {
    accepted: Boolean(row),
    enabled: row?.enabled ?? false,
    thresholds: row?.thresholds ?? SUGGESTED_THRESHOLDS,
    suggested: SUGGESTED_THRESHOLDS,
  };
}

export function validateThresholds(t: number[]): number[] {
  const u = [...new Set(t)].sort((a, b) => a - b);
  if (u.length === 0 || u.length > 5 || u.some((x) => !Number.isInteger(x) || x < 1 || x > 500))
    throw new HttpError(422, 'Use 1 to 5 whole-number thresholds between 1 and 500 percent');
  return u;
}

/** Explicit opt-in or change. The only way a settings row (and so any alert) comes into being. */
export async function saveAlertSettings(
  db: Db,
  userId: string,
  p: { enabled: boolean; thresholds: number[] },
): Promise<AlertSettings> {
  const thresholds = validateThresholds(p.thresholds);
  await db
    .insert(budgetAlertSettings)
    .values({ userId, enabled: p.enabled, thresholds })
    .onConflictDoUpdate({
      target: budgetAlertSettings.userId,
      set: { enabled: p.enabled, thresholds, updatedAt: new Date().toISOString() },
    });
  return getAlertSettings(db, userId);
}

export interface BudgetAlertState {
  budgetId: string;
  categoryId: string;
  currency: string;
  month: string;
  /** Highest threshold reached this month, or null. */
  reached: number | null;
  /** True when a missing FX rate means the month cannot be evaluated; never guessed. */
  incomplete: boolean;
  missingRates: string[];
  spent: string;
  available: string;
}

/** Current-month state per budget, from the same budgetReport math the Reports page shows. */
export async function currentAlertStates(
  db: Db,
  userId: string,
  thresholds: number[],
  today: string,
): Promise<BudgetAlertState[]> {
  const month = monthStart(today);
  const rep = await budgetReport(db, userId, month, today);
  const out: BudgetAlertState[] = [];
  for (const b of rep.budgets) {
    const mo = b.months.find((m) => m.month === month);
    if (!mo) continue;
    const hit = thresholdsReached(BigInt(mo.available), BigInt(mo.spent), thresholds);
    out.push({
      budgetId: b.id,
      categoryId: b.categoryId,
      currency: b.currency,
      month,
      reached: hit.length ? hit[hit.length - 1]! : null,
      incomplete: b.incomplete,
      missingRates: b.missingRates,
      spent: mo.spent,
      available: mo.available,
    });
  }
  return out;
}

/** Tries every active channel; true when at least one accepted. Errors are collected, never swallowed. */
export async function deliver(
  db: Db,
  userId: string,
  msg: Message,
): Promise<{ ok: boolean; errors: string[]; channels: number }> {
  const chans = (await listChannels(db, userId)).filter((c) => c.isActive);
  const errors: string[] = [];
  let ok = false;
  for (const c of chans) {
    try {
      await sendTo(c, msg);
      ok = true;
    } catch (e) {
      errors.push(`${c.type}: ${(e as Error).message}`);
    }
  }
  return { ok, errors, channels: chans.length };
}

/**
 * Hourly job. For each user who opted in, sends one message per budget, month and threshold, and one
 * "cannot be evaluated" message per budget and month when a rate is missing. A row is logged only after
 * a channel accepted the message, so a failed delivery is retried next tick; the log survives restarts
 * and the month key resets the state at rollover.
 */
export async function runBudgetAlerts(db: Db, now: Date = clock.now()): Promise<{ sent: number }> {
  let sent = 0;
  const rows = await db
    .select({ s: budgetAlertSettings, tz: users.timezone })
    .from(budgetAlertSettings)
    .innerJoin(users, eq(users.id, budgetAlertSettings.userId))
    .where(eq(budgetAlertSettings.enabled, true));
  for (const { s, tz } of rows) {
    const today = todayIn(tz, now);
    const states = await currentAlertStates(db, s.userId, s.thresholds, today);
    const fired = await db
      .select()
      .from(budgetAlertLog)
      .where(and(eq(budgetAlertLog.userId, s.userId), eq(budgetAlertLog.month, monthStart(today))));
    const seen = new Set(fired.map((f) => `${f.budgetId}|${f.threshold}`));
    for (const st of states) {
      const wanted: number[] = st.incomplete
        ? [0]
        : thresholdsReached(BigInt(st.available), BigInt(st.spent), s.thresholds);
      for (const t of wanted) {
        if (seen.has(`${st.budgetId}|${t}`)) continue;
        const msg: Message =
          t === 0
            ? {
                title: 'Budget could not be checked',
                body: `A ${st.currency} budget could not be evaluated for ${st.month.slice(0, 7)}: missing exchange rate for ${st.missingRates.join(', ') || 'a currency'}. Add the rate to resume alerts.`,
              }
            : {
                title: `Budget reached ${t}%`,
                body: `A ${st.currency} budget has used at least ${t}% of what is available for ${st.month.slice(0, 7)} (${st.spent} of ${st.available} minor units).`,
              };
        const r = await deliver(db, s.userId, msg);
        if (!r.ok) continue;
        if (t !== 0)
          emitWebhook(db, s.userId, 'budget.alert', {
            budgetId: st.budgetId,
            month: st.month,
            threshold: t,
            currency: st.currency,
            spent: String(st.spent),
            available: String(st.available),
          });
        await db
          .insert(budgetAlertLog)
          .values({ userId: s.userId, budgetId: st.budgetId, month: st.month, threshold: t })
          .onConflictDoNothing();
        sent++;
      }
    }
  }
  return { sent };
}
