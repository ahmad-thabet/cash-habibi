import { describe, expect, it } from 'vitest';
import {
  computePosition,
  costOfQuantity,
  marketValue,
  openLots,
  parseQty,
  unrealizedPnl,
  yearlyActivity,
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

describe('hand-computed buy, sell, split, dividend scenario', () => {
  const events: InvestmentEvent[] = [
    buy('2026-01-01', '10', 100000n, 500n),
    buy('2026-02-01', '10', 120000n),
    {
      type: 'sell',
      tradeDate: '2026-03-01',
      quantity: q('5'),
      grossAmount: 70000n,
      feeAmount: 300n,
    },
    { type: 'split', tradeDate: '2026-04-01', splitRatio: q('2') },
    { type: 'dividend', tradeDate: '2026-05-01', grossAmount: 3000n, feeAmount: 450n },
  ];
  it('matches the values worked out by hand', () => {
    // basis 100500 + 120000 = 220500 for 20; sell 5 removes 55125; realized 70000-300-55125 = 14575
    const p = computePosition(events);
    expect(p.quantity).toBe(q('30'));
    expect(p.costBasis).toBe(165375n);
    expect(p.realizedPnl).toBe(14575n);
    expect(p.dividends).toBe(2550n);
    const value = marketValue(p.quantity, q('90'), 2); // 30 x 90.00 = 2700.00
    expect(value).toBe(270000n);
    expect(unrealizedPnl(money(value, 'USD'), p.costBasis).amount).toBe(104625n);
  });
  it('asOf ignores later events', () => {
    const p = computePosition(events, '2026-03-15');
    expect(p.quantity).toBe(q('15'));
    expect(p.dividends).toBe(0n);
  });
  it('costOfQuantity is the weighted-average share of the basis', () => {
    expect(costOfQuantity({ quantity: q('20'), costBasis: 220500n }, q('5'))).toBe(55125n);
    expect(costOfQuantity({ quantity: q('3'), costBasis: 100n }, q('3'))).toBe(100n);
    expect(() => costOfQuantity({ quantity: q('1'), costBasis: 1n }, q('2'))).toThrow();
  });
  it('transfer out then in carries the basis to the other account', () => {
    const a = computePosition(events.slice(0, 3));
    const moved = costOfQuantity(a, q('15'));
    const b = computePosition([
      { type: 'transfer_in', tradeDate: '2026-03-02', quantity: q('15'), grossAmount: moved },
    ]);
    const a2 = computePosition([
      ...events.slice(0, 3),
      { type: 'transfer_out', tradeDate: '2026-03-02', quantity: q('15') },
    ]);
    expect(a2.quantity).toBe(0n);
    expect(a2.costBasis).toBe(0n);
    expect(b.costBasis).toBe(moved);
    expect(moved).toBe(165375n);
  });
});

describe('yearlyActivity', () => {
  const ev: InvestmentEvent[] = [
    {
      type: 'buy',
      tradeDate: '2025-03-01',
      quantity: q('10'),
      grossAmount: 10000n,
      feeAmount: 100n,
    },
    { type: 'sell', tradeDate: '2025-06-01', quantity: q('4'), grossAmount: 6000n, feeAmount: 50n },
    { type: 'dividend', tradeDate: '2026-02-01', grossAmount: 300n, feeAmount: 30n },
    { type: 'sell', tradeDate: '2026-05-01', quantity: q('6'), grossAmount: 9000n, feeAmount: 90n },
  ];
  it('splits realized gain and dividends by year and matches the all-time totals', () => {
    const a = yearlyActivity(ev, 2025);
    const b = yearlyActivity(ev, 2026);
    expect(a.proceeds).toBe(6000n);
    expect(a.realized).toBe(6000n - 50n - 4040n); // basis 10100 x 4/10
    expect(a.costBasis).toBe(4040n);
    expect(b.dividends).toBe(270n);
    expect(b.costBasis).toBe(6060n);
    const all = computePosition(ev);
    expect(a.realized + b.realized).toBe(all.realizedPnl);
    expect(a.dividends + b.dividends).toBe(all.dividends);
    expect(yearlyActivity(ev, 2024).active).toBe(false);
  });
});

describe('cost-basis methods (fictional DEMOA)', () => {
  const q = (n: number) => parseQty(String(n));
  const ev = (
    type: InvestmentEvent['type'],
    tradeDate: string,
    quantity: number,
    gross: number,
    extra: Partial<InvestmentEvent> = {},
  ): InvestmentEvent => ({
    type,
    tradeDate,
    quantity: q(quantity),
    grossAmount: BigInt(gross),
    ...extra,
  });
  const base = [
    ev('buy', '2024-01-01', 10, 1000),
    ev('buy', '2024-02-01', 10, 2000),
    ev('sell', '2024-03-01', 10, 3000, { feeAmount: 10n }),
  ];

  it('average keeps the original result; fifo uses the oldest lot', () => {
    expect(computePosition(base).realizedPnl).toBe(1490n);
    const f = computePosition(base, undefined, 'fifo');
    expect(f.realizedPnl).toBe(1990n);
    expect(f.costBasis).toBe(2000n);
    expect(f.quantity).toBe(q(10));
  });

  it('applies splits to lots and handles a partial lot', () => {
    const ev2: InvestmentEvent[] = [
      ...base.slice(0, 2),
      { type: 'split', tradeDate: '2024-02-15', splitRatio: q(2) },
      ev('sell', '2024-03-01', 15, 3000),
    ];
    const f = computePosition(ev2, undefined, 'fifo');
    expect(f.quantity).toBe(q(25));
    expect(f.costBasis).toBe(2250n);
    expect(f.realizedPnl).toBe(2250n); // 15 of the first lot's 20 units cost 750
  });

  it('specific lot uses the allocation, else falls back to fifo and flags it', () => {
    const spec = base.map((e) =>
      e.type === 'sell' ? { ...e, allocations: [{ lot: 1, quantity: q(10) }] } : e,
    );
    const s = computePosition(spec, undefined, 'specific');
    expect(s.realizedPnl).toBe(990n);
    expect(s.fifoFallbacks).toBeUndefined();
    const nf = computePosition(base, undefined, 'specific');
    expect(nf.realizedPnl).toBe(1990n);
    expect(nf.fifoFallbacks).toBe(1);
  });
});

describe('openLots', () => {
  it('lists lots with units left after fifo sells, keeping original indexes', () => {
    const q = (n: number) => parseQty(String(n));
    const evs: InvestmentEvent[] = [
      { type: 'buy', tradeDate: '2024-01-01', quantity: q(10), grossAmount: 1000n },
      { type: 'buy', tradeDate: '2024-02-01', quantity: q(10), grossAmount: 2000n },
      { type: 'sell', tradeDate: '2024-03-01', quantity: q(15), grossAmount: 3000n },
    ];
    const lots = openLots(evs);
    expect(lots).toEqual([{ index: 1, date: '2024-02-01', quantity: q(5), cost: 1000n }]);
  });
});

describe('splits under every method (fictional DEMOB, #121)', () => {
  const q = (n: string) => parseQty(n);
  const buys: InvestmentEvent[] = [
    { type: 'buy', tradeDate: '2024-01-01', quantity: q('10'), grossAmount: 1000n },
    { type: 'buy', tradeDate: '2024-02-01', quantity: q('10'), grossAmount: 3000n },
  ];
  for (const method of ['average', 'fifo', 'specific'] as const) {
    it(`2 for 1 keeps total cost and doubles units (${method})`, () => {
      const p = computePosition(
        [...buys, { type: 'split', tradeDate: '2024-03-01', splitRatio: q('2') }],
        undefined,
        method,
      );
      expect(p.quantity).toBe(q('40'));
      expect(p.costBasis).toBe(4000n);
    });
    it(`1 for 10 reverse split keeps total cost and keeps the fraction (${method})`, () => {
      const p = computePosition(
        [...buys, { type: 'split', tradeDate: '2024-03-01', splitRatio: q('0.1') }],
        undefined,
        method,
      );
      expect(p.quantity).toBe(q('2'));
      expect(p.costBasis).toBe(4000n);
      const odd = computePosition(
        [
          { type: 'buy', tradeDate: '2024-01-01', quantity: q('15'), grossAmount: 1500n },
          { type: 'split', tradeDate: '2024-03-01', splitRatio: q('0.1') },
        ],
        undefined,
        method,
      );
      expect(odd.quantity).toBe(q('1.5'));
      expect(odd.costBasis).toBe(1500n);
    });
  }
  it('a split after a partial sell scales only what is left (fifo)', () => {
    const p = computePosition(
      [
        ...buys,
        { type: 'sell', tradeDate: '2024-02-15', quantity: q('5'), grossAmount: 900n },
        { type: 'split', tradeDate: '2024-03-01', splitRatio: q('2') },
        { type: 'sell', tradeDate: '2024-04-01', quantity: q('10'), grossAmount: 2000n },
      ],
      undefined,
      'fifo',
    );
    // 5 sold from lot 1 (cost 500). Left: 5 units (500) + 10 units (3000) -> split 10 and 20. Selling 10 takes the
    // whole first lot (cost 500).
    expect(p.realizedPnl).toBe(900n - 500n + (2000n - 500n));
    expect(p.quantity).toBe(q('20'));
    expect(p.costBasis).toBe(3000n);
  });
});
