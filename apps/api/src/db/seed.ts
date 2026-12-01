import { DEFAULT_PEGS, ISO_4217, parseRate } from '@cash-habibi/core';
import { v7 as uuidv7 } from 'uuid';
import type { Db } from './client.js';
import { categories, currencies, fxRates } from './schema.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export const PEG_START_DATE = '1995-10-23';

export const DEFAULT_EXPENSE_CATEGORIES = [
  'Housing',
  'Utilities',
  'Groceries',
  'Dining',
  'Transport',
  'Health',
  'Education',
  'Family',
  'Shopping',
  'Subscriptions',
  'Travel',
  'Insurance',
  'Taxes',
  'Bank fees',
  'Gifts and charity',
  'Other',
] as const;

export const DEFAULT_INCOME_CATEGORIES = [
  'Salary',
  'Business',
  'Investment income',
  'Gifts received',
  'Other income',
] as const;

function scaledToDecimal(scaled: bigint): string {
  const s = scaled.toString().padStart(11, '0');
  return `${s.slice(0, -10)}.${s.slice(-10)}`;
}

/** Idempotent boot seed: full ISO 4217 table and the peg rows. Never overwrites manual edits. */
export async function seedReferenceData(db: Db): Promise<void> {
  await db
    .insert(currencies)
    .values(ISO_4217.map((c) => ({ code: c.code, name: c.name, minorUnit: c.digits })))
    .onConflictDoNothing();
  const pegs = [
    { currency: 'USD', rateDate: PEG_START_DATE, perUsd: '1.0000000000', source: 'peg' },
    ...Object.entries(DEFAULT_PEGS).map(([currency, rate]) => ({
      currency,
      rateDate: PEG_START_DATE,
      perUsd: scaledToDecimal(parseRate(rate)),
      source: 'peg',
    })),
  ];
  await db.insert(fxRates).values(pegs).onConflictDoNothing();
}

/** Default categories for a new user. Parent categories only; kind decides income vs expense. */
export async function seedDefaultCategories(tx: Tx | Db, userId: string): Promise<void> {
  const rows = [
    ...DEFAULT_EXPENSE_CATEGORIES.map((name, i) => ({
      id: uuidv7(),
      userId,
      name,
      kind: 'expense',
      sortOrder: i,
    })),
    ...DEFAULT_INCOME_CATEGORIES.map((name, i) => ({
      id: uuidv7(),
      userId,
      name,
      kind: 'income',
      sortOrder: i,
    })),
  ];
  await tx.insert(categories).values(rows);
}
