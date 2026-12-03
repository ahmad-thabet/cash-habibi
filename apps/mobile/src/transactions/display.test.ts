import { describe, expect, it } from 'vitest';

import { direction, formatBytes, transactionTitle, type Lookups } from './display';
import type { TransactionItem } from './grouping';

const lookups: Lookups = {
  payees: { p1: 'Corner Bakery' },
  categories: { c1: 'Groceries' },
};

function tx(over: Partial<TransactionItem>): TransactionItem {
  return {
    id: 't1',
    accountId: 'a1',
    currency: 'JOD',
    amount: '1000',
    foreignAmount: null,
    foreignCurrency: null,
    postedDate: '2026-12-01',
    kind: 'standard',
    status: 'cleared',
    payeeId: null,
    categoryId: null,
    description: null,
    notes: null,
    transferId: null,
    transferRole: null,
    deletedAt: null,
    splits: [],
    tagIds: [],
    ...over,
  };
}

describe('direction', () => {
  it('reads the sign, with transfers first', () => {
    expect(direction(tx({ amount: '1000' }))).toBe('income');
    expect(direction(tx({ amount: '0' }))).toBe('income');
    expect(direction(tx({ amount: '-250' }))).toBe('expense');
    expect(direction(tx({ amount: '-250', transferId: 'tr1' }))).toBe('transfer');
  });
});

describe('transactionTitle', () => {
  it('prefers payee, then category, then description', () => {
    expect(transactionTitle(tx({ payeeId: 'p1', categoryId: 'c1', description: 'x' }), lookups)).toBe('Corner Bakery');
    expect(transactionTitle(tx({ categoryId: 'c1', description: 'x' }), lookups)).toBe('Groceries');
    expect(transactionTitle(tx({ description: '  Cash withdrawal ' }), lookups)).toBe('Cash withdrawal');
    expect(transactionTitle(tx({}), lookups)).toBeNull();
    expect(transactionTitle(tx({ payeeId: 'unknown' }), lookups)).toBeNull();
  });
});

describe('formatBytes', () => {
  it('formats B, KB and MB', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
  });
});
