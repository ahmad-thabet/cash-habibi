import { and, eq } from 'drizzle-orm';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { jobState, users } from '../db/schema.js';
import { refreshPrices } from './prices.js';
import { getProviderSettings, refreshFx } from './providers.js';
import { clock } from '../clock.js';
import {
  JOB_LABELS,
  recordJobFailure,
  recordJobSuccess,
  type JobName,
} from './jobState.js';
import { listChannels, sendTo } from './notifications.js';

/**
 * #401: tell the user once per failure streak through their active channels. Best effort:
 * a broken channel must not mask the recorded job failure.
 */
async function notifyFailure(
  db: Db,
  userId: string,
  name: JobName,
  error: string,
): Promise<void> {
  for (const c of (await listChannels(db, userId)).filter((c) => c.isActive)) {
    try {
      await sendTo(c, {
        title: `Job failed: ${JOB_LABELS[name]}`,
        body: error,
      });
    } catch {
      /* the failure itself is recorded in job_state */
    }
  }
}
type JobConfig = Pick<
  Config,
  | 'FX_FRANKFURTER_ENABLED'
  | 'FX_ERAPI_ENABLED'
  | 'PRICE_YAHOO_ENABLED'
  | 'PRICE_COINGECKO_ENABLED'
  | 'FX_REFRESH_INTERVAL_HOURS'
  | 'PRICE_REFRESH_INTERVAL_HOURS'
>;

/** True when the job never ran for this user or its interval has elapsed. */
async function isDue(
  db: Db,
  name: JobName,
  userId: string,
  intervalHours: number,
  now: Date,
): Promise<boolean> {
  const [row] = await db
    .select({ last: jobState.lastRunAt })
    .from(jobState)
    .where(and(eq(jobState.name, name), eq(jobState.userId, userId)));
  if (!row?.last) return true;
  return now.getTime() - new Date(row.last).getTime() >= intervalHours * 60 * 60 * 1000;
}

export interface JobRun {
  refreshed: string[];
  skipped: string[];
  failed: { userId: string; error: string }[];
}

/**
 * Scheduled FX refresh (ADR-0002's provider chain, on a timer). Runs at most once per
 * FX_REFRESH_INTERVAL_HOURS per user; job_state is the cadence guard, so the hourly tick stays cheap.
 * A failure for one user never blocks the others, and the run is only marked after success,
 * so a provider outage is retried on the next tick rather than locking the day out.
 */
export async function runFxRefreshJob(
  db: Db,
  config: JobConfig,
  now: Date = clock.now(),
): Promise<JobRun> {
  const out: JobRun = { refreshed: [], skipped: [], failed: [] };
  for (const u of await db.select({ id: users.id }).from(users)) {
    try {
      if (!(await isDue(db, 'fx_refresh', u.id, config.FX_REFRESH_INTERVAL_HOURS, now))) {
        out.skipped.push(u.id);
        continue;
      }
      await refreshFx(db, await getProviderSettings(db, config, u.id), u.id);
      await recordJobSuccess(db, 'fx_refresh', u.id, now);
      out.refreshed.push(u.id);
    } catch (e) {
      const msg = (e as Error).message;
      if (await recordJobFailure(db, 'fx_refresh', u.id, now, msg))
        await notifyFailure(db, u.id, 'fx_refresh', msg);
      out.failed.push({ userId: u.id, error: msg });
    }
  }
  return out;
}

/** Scheduled price refresh for provider-backed instruments (Yahoo / CoinGecko), same cadence model as FX. */
export async function runPriceRefreshJob(
  db: Db,
  config: JobConfig,
  now: Date = clock.now(),
): Promise<JobRun> {
  const out: JobRun = { refreshed: [], skipped: [], failed: [] };
  for (const u of await db.select({ id: users.id }).from(users)) {
    try {
      if (!(await isDue(db, 'price_refresh', u.id, config.PRICE_REFRESH_INTERVAL_HOURS, now))) {
        out.skipped.push(u.id);
        continue;
      }
      const flags = await getProviderSettings(db, config, u.id);
      await refreshPrices(
        db,
        { PRICE_YAHOO_ENABLED: flags.priceYahoo, PRICE_COINGECKO_ENABLED: flags.priceCoingecko },
        u.id,
      );
      await recordJobSuccess(db, 'price_refresh', u.id, now);
      out.refreshed.push(u.id);
    } catch (e) {
      const msg = (e as Error).message;
      if (await recordJobFailure(db, 'price_refresh', u.id, now, msg))
        await notifyFailure(db, u.id, 'price_refresh', msg);
      out.failed.push({ userId: u.id, error: msg });
    }
  }
  return out;
}

/**
 * A9: the hourly tick must run in exactly one API process. A rolling deploy (or a
 * replica) otherwise runs generate/reminders/FX/backup twice. Session-level advisory
 * lock on a checked-out pool client, held for the whole tick; a process that loses
 * the race skips its tick and retries at the next interval. Fixed arbitrary key -
 * only this lock uses it.
 */
export const HOURLY_TICK_LOCK_KEY = 838561001;

export interface TickLock {
  release: () => Promise<void>;
}

/** Take the tick lock, or return null when another process holds it. Never throws on contention. */
export async function tryHourlyTickLock(pool: {
  connect: () => Promise<{
    query: (text: string, values: unknown[]) => Promise<{ rows: { ok: boolean }[] }>;
    release: () => void;
  }>;
}): Promise<TickLock | null> {
  const client = await pool.connect();
  try {
    const { rows } = await client.query('SELECT pg_try_advisory_lock($1) AS ok', [
      HOURLY_TICK_LOCK_KEY,
    ]);
    if (!rows[0]?.ok) {
      client.release();
      return null;
    }
    return {
      release: async () => {
        try {
          await client.query('SELECT pg_advisory_unlock($1)', [HOURLY_TICK_LOCK_KEY]);
        } finally {
          client.release();
        }
      },
    };
  } catch (e) {
    client.release();
    throw e;
  }
}
