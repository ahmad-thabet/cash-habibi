import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { jobState } from '../db/schema.js';

/**
 * #401: per-(job, user) run bookkeeping behind the settings page's job status list.
 * last_run_at is the cadence guard; last_error/last_error_at feed the status display.
 */
export type JobName = 'fx_refresh' | 'price_refresh' | 'reminders';

export const JOB_LABELS: Record<JobName, string> = {
  fx_refresh: 'Exchange-rate refresh',
  price_refresh: 'Price refresh',
  reminders: 'Payment reminders',
};

/** Success: stamp the run and clear any recorded error. */
export async function recordJobSuccess(
  db: Db,
  name: JobName,
  userId: string,
  now: Date,
): Promise<void> {
  const at = now.toISOString();
  await db
    .insert(jobState)
    .values({ name, userId, lastRunAt: at, lastError: null, lastErrorAt: null })
    .onConflictDoUpdate({
      target: [jobState.name, jobState.userId],
      set: { lastRunAt: at, lastError: null, lastErrorAt: null, updatedAt: at },
    });
}

/**
 * Failure: record the message and time. last_run_at is left alone, so a failed run never
 * pushes the cadence out and the next tick retries. Returns true when this is a NEW failure
 * (no error was recorded before), so the caller notifies once per failure streak, not per tick.
 */
export async function recordJobFailure(
  db: Db,
  name: JobName,
  userId: string,
  now: Date,
  error: string,
): Promise<boolean> {
  const at = now.toISOString();
  const [prior] = await db
    .select({ e: jobState.lastErrorAt })
    .from(jobState)
    .where(and(eq(jobState.name, name), eq(jobState.userId, userId)));
  await db
    .insert(jobState)
    .values({ name, userId, lastRunAt: null, lastError: error, lastErrorAt: at })
    .onConflictDoUpdate({
      target: [jobState.name, jobState.userId],
      set: { lastError: error, lastErrorAt: at, updatedAt: at },
    });
  return !prior?.e;
}
