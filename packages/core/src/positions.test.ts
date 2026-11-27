import { describe, expect, it } from 'vitest';
import {
  computePosition,
  marketValue,
  parseQty,
  unrealizedPnl,
  type InvestmentEvent,
} from './positions.js';
import { money } from './money.js';

const q = parseQty;
const buy = (d: string, qty: string, gross: bigint, fee = 0n): InvestmentEvent => ({
  type: 'buy',
  tradeDate: d,
  quantity: q(qty),
  grossAmount: gross,
  feeAmount: fee,
});

describe('positions', () => {
  it('buys accumulate quantity and cost (fees capitalized)', () => {
    const p = computePosition([
      buy('2026-01-01', '10', 100000n, 500n),
      buy('2026-02-01', '10', 120000n),
    ]);
    expect(p.quantity).toBe(q('20'));
    expect(p.costBasis).toBe(220500n);
  });
  it('sell uses weighted average cost and records realized P/L net of fees', () => {
    const p = computePosition([
      buy('2026-01-01', '10', 100000n),
      buy('2026-02-01', '10', 120000n),
      {
        type: 'sell',
        tradeDate: '2026-03-01',
        quantity: q('5'),
        grossAmount: 70000n,
        feeAmount: 200n,
      },
    ]);
    // avg cost 11000/share, removed 55000; realized = 70000 - 200 - 55000
    expect(p.realizedPnl).toBe(14800n);
    expect(p.quantity).toBe(q('15'));
    expect(p.costBasis).toBe(165000n);
  });
  it('selling everything resets cost basis', () => {
    const p = computePosition([
      buy('2026-01-01', '3', 1000n),
      { type: 'sell', tradeDate: '2026-01-02', quantity: q('3'), grossAmount: 1500n },
    ]);
    expect(p.quantity).toBe(0n);
    expect(p.costBasis).toBe(0n);
    expect(p.realizedPnl).toBe(500n);
  });
  it('refuses to oversell', () => {
    expect(() =>
      computePosition([
        buy('2026-01-01', '1', 100n),
        { type: 'sell', tradeDate: '2026-01-02', quantity: q('2'), grossAmount: 1n },
      ]),
    ).toThrow(/more than held/);
  });
  it('split multiplies quantity, leaves cost unchanged', () => {
    const p = computePosition([
      buy('2026-01-01', '10', 100000n),
      { type: 'split', tradeDate: '2026-02-01', splitRatio: q('4') },
    ]);
    expect(p.quantity).toBe(q('40'));
    expect(p.costBasis).toBe(100000n);
  });
  it('dividends are tracked separately from price return', () => {
    const p = computePosition([
      buy('2026-01-01', '10', 100000n),
      { type: 'dividend', tradeDate: '2026-02-01', grossAmount: 3000n, feeAmount: 100n },
    ]);
    expect(p.dividends).toBe(2900n);
    expect(p.realizedPnl).toBe(0n);
  });
  it('as-of date ignores later events and is order independent for same input', () => {
    const ev = [buy('2026-02-01', '5', 5000n), buy('2026-01-01', '5', 4000n)];
    expect(computePosition(ev, '2026-01-15').quantity).toBe(q('5'));
    expect(computePosition(ev).costBasis).toBe(9000n);
  });
  it('market value and unrealized P/L', () => {
    // 15 shares x 12.50 USD = 187.50 USD = 18750 minor
    expect(marketValue(q('15'), q('12.5'), 2)).toBe(18750n);
    expect(unrealizedPnl(money(18750n, 'USD'), 16500n).amount).toBe(2250n);
  });
});
