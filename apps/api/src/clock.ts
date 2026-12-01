/**
 * The one place the API asks "what time is it" for logic that depends on the date: schedules, reminders, alerts,
 * sharing expiry, sign-in flows, TOTP windows. The default is the real system clock and behaves exactly as
 * `new Date()` did. Tests can freeze and advance it. Plain `updatedAt` bookkeeping stays on the system clock,
 * and anything the database decides with its own now() (session expiry) is not covered.
 */
type Source = () => Date;

let source: Source = () => new Date();

export const clock = {
  /** The current time. */
  now: (): Date => source(),
  /** Epoch milliseconds, like Date.now(). */
  ms: (): number => source().getTime(),
};

/** Freeze the clock at an instant. */
export function freezeClock(at: Date | string): void {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) throw new Error('invalid date');
  source = () => new Date(d.getTime());
}

/** Move a frozen (or running) clock forward by milliseconds. */
export function advanceClock(ms: number): void {
  const from = source;
  const base = from().getTime();
  source = () => new Date(base + ms);
}

/** Back to the system clock. */
export function resetClock(): void {
  source = () => new Date();
}

import { todayIn as coreTodayIn } from '@cash-habibi/core';

/** Today's date in a time zone, read from the injectable clock. Same result as core's todayIn with the system clock. */
export const todayIn = (timeZone: string, now: Date = clock.now()) => coreTodayIn(timeZone, now);
