import { createHash } from 'node:crypto';
import { normalizeDescription } from '@cash-habibi/core';

/** dedupe_hash = sha256(account_id | posted_date | amount | normalized description) (plan section 10). */
export function dedupeHash(
  accountId: string,
  postedDate: string,
  amount: bigint,
  description: string | null | undefined,
): string {
  return createHash('sha256')
    .update(`${accountId}|${postedDate}|${amount}|${normalizeDescription(description)}`)
    .digest('hex');
}
