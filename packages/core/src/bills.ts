/**
 * Split-the-bill shares (#327). Integer minor units (bigint), never floats. Equal, exact and
 * percentage (integer basis points) splits. Shares always sum exactly to the total: the last
 * participant in list order absorbs the rounding remainder, so ordering is deterministic.
 */

/** Percentages are integer basis points and must total 10000 (100.00%). */
export const PERCENT_TOTAL_BP = 10_000;

function assertTotal(total: bigint): void {
  if (total <= 0n) throw new Error('Total must be positive');
}

/** Equal split across `count` participants. */
export function splitEqual(total: bigint, count: number): bigint[] {
  assertTotal(total);
  if (!Number.isInteger(count) || count < 1) throw new Error('Need at least one participant');
  const base = total / BigInt(count);
  const shares = new Array<bigint>(count).fill(base);
  shares[count - 1] = total - base * BigInt(count - 1);
  return shares;
}

/** Exact amounts. Zero shares are allowed; the amounts must sum to the total. */
export function splitExact(total: bigint, amounts: readonly bigint[]): bigint[] {
  assertTotal(total);
  if (amounts.length < 1) throw new Error('Need at least one participant');
  let sum = 0n;
  for (const a of amounts) {
    if (a < 0n) throw new Error('Amounts cannot be negative');
    sum += a;
  }
  if (sum !== total) throw new Error('Exact amounts must sum to the total');
  return [...amounts];
}

/** Percentage split in integer basis points. Zero shares are allowed; points must total 10000. */
export function splitPercent(total: bigint, basisPoints: readonly number[]): bigint[] {
  assertTotal(total);
  if (basisPoints.length < 1) throw new Error('Need at least one participant');
  let bpSum = 0;
  for (const bp of basisPoints) {
    if (!Number.isInteger(bp) || bp < 0 || bp > PERCENT_TOTAL_BP)
      throw new Error('Percentage points must be integers from 0 to 10000');
    bpSum += bp;
  }
  if (bpSum !== PERCENT_TOTAL_BP) throw new Error('Percentage points must total 10000');
  const shares = basisPoints.map((bp) => (total * BigInt(bp)) / BigInt(PERCENT_TOTAL_BP));
  let sum = 0n;
  for (const s of shares) sum += s;
  const last = shares.length - 1;
  shares[last] = (shares[last] ?? 0n) + (total - sum);
  return shares;
}
