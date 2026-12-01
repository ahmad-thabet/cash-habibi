import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { defaultCurrencies } from './currencies.js';
import { amortize } from './loans.js';
import { budgetStatus } from './reports.js';
import { formatMoney, money, parseMoney } from './money.js';
import {
  computePosition,
  QTY_SCALE,
  type CostBasisMethod,
  type InvestmentEvent,
} from './positions.js';

/**
 * #137: property tests with a fixed seed (a failing run prints its seed and path; commit that case below as a
 * regression). PR runs stay modest; set PROPERTY_RUNS for a larger nightly run. Fake data only.
 */
declare const process: { env: Record<string, string | undefined> } | undefined;
const RUNS = Number(process?.env.PROPERTY_RUNS ?? 200);
const cfg = { seed: 137, numRuns: RUNS };

describe('money round trips', () => {
  it('format then parse returns the same amount for every exponent, including huge values', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('JPY', 'USD', 'JOD'),
        fc.bigInt({ min: -(10n ** 30n), max: 10n ** 30n }),
        (cur, minor) => {
          expect(defaultCurrencies.digits(cur)).toBe(cur === 'JPY' ? 0 : cur === 'JOD' ? 3 : 2);
          const m = money(minor, cur);
          expect(parseMoney(formatMoney(m), cur).amount).toBe(minor);
        },
      ),
      cfg,
    );
  });
});

describe('loans', () => {
  it('a schedule that pays off ends at exactly zero and the books balance', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1_000n, max: 5_000_000_00n }),
        fc.integer({ min: 0, max: 3000 }),
        fc.bigInt({ min: 1_000n, max: 2_000_000n }),
        (principal, rateBp, payment) => {
          const s = amortize({ principal, annualRateBp: rateBp, payment, startDate: '2026-01-15' });
          fc.pre(!s.neverPaysOff);
          const last = s.rows[s.rows.length - 1]!;
          expect(last.balance).toBe(0n);
          expect(s.rows.reduce((a, r) => a + r.principal, 0n)).toBe(principal);
          expect(s.totalPaid).toBe(principal + s.totalInterest);
          for (const r of s.rows) expect(r.payment).toBe(r.interest + r.principal);
        },
      ),
      cfg,
    );
  }, 60_000);
});

describe('positions', () => {
  const q = (n: number) => BigInt(n) * QTY_SCALE;
  const buys = fc.array(
    fc.record({
      qty: fc.integer({ min: 1, max: 100 }),
      cost: fc.integer({ min: 1, max: 100_000 }),
    }),
    { minLength: 1, maxLength: 8 },
  );

  it('every cost-basis method agrees on quantity, and cost plus realized P/L is conserved by a sell', () => {
    fc.assert(
      fc.property(buys, fc.double({ min: 0, max: 1, noNaN: true }), (bs, frac) => {
        const events: InvestmentEvent[] = bs.map((b, i) => ({
          type: 'buy',
          tradeDate: `2026-01-${String(i + 1).padStart(2, '0')}`,
          quantity: q(b.qty),
          grossAmount: BigInt(b.cost),
        }));
        const total = bs.reduce((a, b) => a + b.qty, 0);
        const sellQty = Math.max(1, Math.floor(total * frac));
        events.push({
          type: 'sell',
          tradeDate: '2026-02-01',
          quantity: q(sellQty),
          grossAmount: 5_000n,
        });
        const methods: CostBasisMethod[] = ['average', 'fifo', 'specific'];
        const ps = methods.map((m) => computePosition(events, undefined, m));
        for (const p of ps) {
          expect(p.quantity).toBe(q(total - sellQty));
          // What was paid in equals what remains as cost plus what left as sale cost: proceeds - realized = cost removed.
          const bought = bs.reduce((a, b) => a + BigInt(b.cost), 0n);
          expect(p.costBasis + (5_000n - p.realizedPnl)).toBe(bought);
        }
      }),
      cfg,
    );
  });

  it('a stock split changes quantity but never total cost basis', () => {
    fc.assert(
      fc.property(buys, fc.integer({ min: 2, max: 10 }), (bs, ratio) => {
        const base: InvestmentEvent[] = bs.map((b, i) => ({
          type: 'buy',
          tradeDate: `2026-01-${String(i + 1).padStart(2, '0')}`,
          quantity: q(b.qty),
          grossAmount: BigInt(b.cost),
        }));
        const split: InvestmentEvent = {
          type: 'split',
          tradeDate: '2026-03-01',
          splitRatio: q(ratio),
        };
        for (const m of ['average', 'fifo'] as CostBasisMethod[]) {
          const before = computePosition(base, undefined, m);
          const after = computePosition([...base, split], undefined, m);
          expect(after.costBasis).toBe(before.costBasis);
          expect(after.quantity).toBe(before.quantity * BigInt(ratio));
        }
      }),
      cfg,
    );
  });
});

describe('budgets', () => {
  it('variance and rollover identities hold, and overspending never carries a debt', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 1_000_000n }),
        fc.array(fc.bigInt({ min: 0n, max: 2_000_000n }), { minLength: 1, maxLength: 24 }),
        fc.boolean(),
        (amount, spends, rollover) => {
          const months = spends.map((spent, i) => ({
            month: `${2026 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-01`,
            spent,
          }));
          const out = budgetStatus(amount, months, rollover);
          out.forEach((m, i) => {
            expect(m.available).toBe(m.amount + m.carryIn);
            expect(m.remaining).toBe(m.available - m.spent);
            expect(m.carryIn).toBeGreaterThanOrEqual(0n);
            const next = out[i + 1];
            if (next) expect(next.carryIn).toBe(rollover && m.remaining > 0n ? m.remaining : 0n);
          });
        },
      ),
      cfg,
    );
  });
});
