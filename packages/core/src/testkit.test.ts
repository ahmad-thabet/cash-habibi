import { describe, expect, it } from 'vitest';
import { EDGE, fakeAccount, fakeStatementCsv, fakeTransaction, fakeUser, rng } from './testkit.js';

describe('testkit', () => {
  it('is deterministic for a seed and differs between seeds', () => {
    expect(fakeUser(rng(1))).toEqual(fakeUser(rng(1)));
    expect(fakeStatementCsv(rng(7))).toBe(fakeStatementCsv(rng(7)));
    expect(fakeStatementCsv(rng(7))).not.toBe(fakeStatementCsv(rng(8)));
  });
  it('splits add up exactly, also for amounts past 2^53', () => {
    for (const a of EDGE.amounts.filter((x) => x !== '0')) {
      const t = fakeTransaction(rng(3), 'acc', { amount: a, splitCategoryIds: ['c1', 'c2'] });
      const sum = (t.splits ?? []).reduce((s, x) => s + BigInt(x.amount), 0n);
      expect(sum).toBe(BigInt(a));
    }
  });
  it('uses only fake data', () => {
    const acc = fakeAccount(rng(5));
    expect(acc.last4).toMatch(/^000[1-5]$/);
    expect(fakeUser(rng(5)).email.endsWith('@example.com')).toBe(true);
  });
  it('catalog covers 0, 2 and 3 digit currencies and amounts that fit the API format', () => {
    expect(EDGE.currencies.map((c) => c.digits).sort()).toEqual([0, 2, 3]);
    for (const a of EDGE.amounts) expect(a).toMatch(/^-?\d{1,18}$/);
  });
});
