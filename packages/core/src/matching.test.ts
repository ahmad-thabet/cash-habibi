import { describe, expect, it } from 'vitest';
import {
  amountCloseness,
  classify,
  scoreMatch,
  textSimilarity,
  type MatchOccurrence,
  type MatchTransaction,
} from './matching.js';

const occ: MatchOccurrence = {
  currency: 'JOD',
  amount: 50000n,
  dueDate: '2026-12-01',
  accountId: 'a1',
  payee: 'Orange Jordan',
  name: 'Internet',
};
const tx: MatchTransaction = {
  currency: 'JOD',
  amount: -50000n,
  accountId: 'a1',
  postedDate: '2026-12-01',
  payee: 'Orange Jordan',
};

describe('matching', () => {
  it('text similarity is normalized token overlap', () => {
    expect(textSimilarity('Orange Jordan', 'ORANGE-JORDAN')).toBe(1);
    expect(textSimilarity('Orange Jordan', 'Orange Telecom')).toBeCloseTo(1 / 3);
    expect(textSimilarity('', 'x')).toBe(0);
  });
  it('amount closeness: exact, linear falloff, zero beyond', () => {
    expect(amountCloseness(10000n, 10000n, 0)).toBe(1);
    expect(amountCloseness(10000n, 10001n, 0)).toBe(0);
    expect(amountCloseness(10000n, 10250n, 5)).toBeCloseTo(0.5);
    expect(amountCloseness(10000n, 10500n, 5)).toBe(0);
    expect(amountCloseness(10000n, 9000n, 5)).toBe(0);
  });
  it('perfect match scores 1 and auto-links', () => {
    const s = scoreMatch(occ, tx);
    expect(s.score).toBeCloseTo(1);
    expect(classify(s, true)).toBe('auto_link');
    expect(classify(s, false)).toBe('suggest');
  });
  it('different currency or account is not eligible', () => {
    expect(scoreMatch(occ, { ...tx, currency: 'USD' }).eligible).toBe(false);
    expect(scoreMatch(occ, { ...tx, accountId: 'a2' }).eligible).toBe(false);
    expect(scoreMatch({ ...occ, accountId: null }, { ...tx, accountId: 'a2' }).eligible).toBe(true);
  });
  it('outside the window is not eligible', () => {
    expect(scoreMatch(occ, { ...tx, postedDate: '2026-12-07' }).eligible).toBe(false);
    expect(scoreMatch(occ, { ...tx, postedDate: '2026-12-06' }).eligible).toBe(true);
  });
  it('estimate widens tolerance to 25% by default', () => {
    const est = { ...occ, isEstimate: true };
    const s = scoreMatch(est, { ...tx, amount: -55000n }); // 10% off
    expect(s.amount).toBeCloseTo(0.6);
    expect(scoreMatch(occ, { ...tx, amount: -55000n }).amount).toBe(0);
  });
  it('mid scores are suggestions, never auto-links', () => {
    const s = scoreMatch(
      { ...occ, isEstimate: true },
      { ...tx, amount: -57000n, postedDate: '2026-12-04', payee: 'Other' },
    );
    expect(s.score).toBeGreaterThan(0.2);
    expect(classify({ ...s, score: 0.7 }, true)).toBe('suggest');
    expect(classify({ ...s, score: 0.3 }, true)).toBe('none');
  });
});
