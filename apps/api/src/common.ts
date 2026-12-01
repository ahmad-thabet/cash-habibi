import { z } from 'zod';

/** Minor units as a string, never a JSON number (plan section 4.2). */
export const minorStr = z.string().regex(/^-?\d{1,18}$/, 'Amount must be a string of minor units');
export const positiveMinorStr = z
  .string()
  .regex(/^[1-9]\d{0,17}$/, 'Amount must be a positive string of minor units');
export const dateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, 'Invalid calendar date');
export const rateStr = z.string().regex(/^\d{1,10}(\.\d{1,10})?$/, 'Rate with at most 10 decimals');
export const currencyCode = z.string().regex(/^[A-Z]{3}$/, 'ISO 4217 code');
export const uuidStr = z.string().uuid();

export const idParam = z.object({ id: uuidStr });

/** Every authed route's OpenAPI security requirement. */
export const sessionSecurity = [{ session: [] as string[] }, { bearer: [] as string[] }];

export const bigOrNull = (v: bigint | null | undefined): string | null =>
  v === null || v === undefined ? null : v.toString();

/**
 * True when `e` is a Postgres driver error carrying the given SQLSTATE code.
 * Walks the cause chain because drizzle wraps pg errors in DrizzleQueryError.
 */
export const isPgError = (e: unknown, code: string): boolean => {
  for (let cur: unknown = e; typeof cur === 'object' && cur !== null;) {
    if ('code' in cur && cur.code === code) return true;
    cur = 'cause' in cur ? cur.cause : undefined;
  }
  return false;
};
