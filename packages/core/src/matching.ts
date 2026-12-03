import { diffDays, type DateStr } from './dates.js';

export interface MatchOccurrence {
  currency: string;
  /** Expected amount, positive minor units. */
  amount: bigint;
  dueDate: DateStr;
  accountId?: string | null;
  payee?: string | null;
  name?: string | null;
  isEstimate?: boolean;
  /** Percent, e.g. 5 for 5%. */
  tolerancePct?: number;
  windowDays?: number;
}

export interface MatchTransaction {
  currency: string;
  /** Signed or unsigned: only the magnitude is compared. */
  amount: bigint;
  accountId: string;
  postedDate: DateStr;
  payee?: string | null;
  description?: string | null;
}

export const AUTO_LINK_THRESHOLD = 0.85;
export const SUGGEST_THRESHOLD = 0.5;
export const ESTIMATE_TOLERANCE_PCT = 25;

export function tokens(s: string | null | undefined): Set<string> {
  return new Set(
    (s ?? '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .split(' ')
      .filter((t) => t.length > 0),
  );
}

/** Normalized token overlap (Jaccard). Empty on either side gives 0. */
export function textSimilarity(a: string | null | undefined, b: string | null | undefined): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter);
}

/** Exact = 1, linear falloff to the tolerance, 0 beyond. Zero tolerance means exact only. */
export function amountCloseness(expected: bigint, actual: bigint, tolerancePct: number): number {
  const e = expected < 0n ? -expected : expected;
  const a = actual < 0n ? -actual : actual;
  const diff = e > a ? e - a : a - e;
  if (diff === 0n) return 1;
  if (tolerancePct <= 0 || e === 0n) return 0;
  // ratio = diff / (e * tol%), computed in basis points of a percent to stay in bigint
  const tolBp = BigInt(Math.round(tolerancePct * 100)); // 1% = 100
  const allowed = (e * tolBp) / 10_000n;
  if (allowed === 0n || diff >= allowed) return 0;
  return 1 - Number((diff * 1_000_000n) / allowed) / 1_000_000; // float-ok: 0..1 match score after integer BigInt division
}

export function dateProximity(due: DateStr, posted: DateStr, windowDays: number): number {
  const gap = Math.abs(diffDays(due, posted));
  if (gap === 0) return 1;
  if (windowDays <= 0 || gap > windowDays) return 0;
  return 1 - gap / (windowDays + 1);
}

export interface MatchScore {
  score: number;
  eligible: boolean;
  amount: number;
  date: number;
  text: number;
}

/** Score = 0.5 amount + 0.3 date + 0.2 text. Not eligible if currency/account/window rules fail. */
export function scoreMatch(occ: MatchOccurrence, tx: MatchTransaction): MatchScore {
  const windowDays = occ.windowDays ?? 5;
  const tol = occ.tolerancePct ?? (occ.isEstimate ? ESTIMATE_TOLERANCE_PCT : 0);
  const effTol = occ.isEstimate ? Math.max(tol, ESTIMATE_TOLERANCE_PCT) : tol;
  const zero = { score: 0, eligible: false, amount: 0, date: 0, text: 0 };
  if (occ.currency !== tx.currency) return zero;
  if (occ.accountId && occ.accountId !== tx.accountId) return zero;
  if (Math.abs(diffDays(occ.dueDate, tx.postedDate)) > windowDays) return zero;
  const amount = amountCloseness(occ.amount, tx.amount, effTol);
  const date = dateProximity(occ.dueDate, tx.postedDate, windowDays);
  const text = Math.max(
    textSimilarity(occ.payee ?? occ.name, tx.payee ?? tx.description),
    textSimilarity(occ.name, tx.description),
    textSimilarity(occ.payee, tx.payee),
  );
  const score = 0.5 * amount + 0.3 * date + 0.2 * text;
  return { score, eligible: true, amount, date, text };
}

export type MatchAction = 'auto_link' | 'suggest' | 'none';

export function classify(score: MatchScore, autoMatch: boolean): MatchAction {
  if (!score.eligible) return 'none';
  if (autoMatch && score.score >= AUTO_LINK_THRESHOLD) return 'auto_link';
  if (score.score >= SUGGEST_THRESHOLD) return 'suggest';
  return 'none';
}
