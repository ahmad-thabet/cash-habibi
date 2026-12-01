/**
 * Test kit (#135): seeded, fake-only data for tests in core, the API and e2e. Pure functions, no I/O, no clock:
 * the same seed always gives the same output. Factories return request-shaped plain objects (ids are supplied by
 * the caller), so a test posts them through the normal API and users are created the normal way.
 * Everything here is invented. Never put real account numbers, names or tickers in this file.
 */

export type Rng = ReturnType<typeof rng>;

/** Small seeded PRNG (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    /** Integer in [min, max]. */
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    bool: (p = 0.5) => next() < p,
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] as T,
  };
}

/** Edge cases every money and text path should survive. */
export const EDGE = {
  /** Currencies with 0, 2 and 3 minor-unit digits. */
  currencies: [
    { code: 'JPY', digits: 0 },
    { code: 'USD', digits: 2 },
    { code: 'JOD', digits: 3 },
  ],
  /** Minor-unit amounts as strings (the API format). The big ones are past 2^53 and at the 18 digit limit. */
  amounts: [
    '0',
    '1',
    '-1',
    '99',
    '100',
    '9007199254740991',
    '9007199254740993',
    '-9007199254740993',
    '999999999999999999',
    '-999999999999999999',
  ],
  /** Names and text: Arabic, mixed direction, emoji, very long, quotes and markup. */
  strings: [
    'مصروفات البيت',
    'Café ☕ run',
    'عربي and English mixed 123',
    '😀'.repeat(20),
    'x'.repeat(100),
    'O\'Brien "quoted" <b>bold</b>',
    'ليلى و ياسمين',
  ],
  /** Dates: leap days, month ends, year boundaries and the days around daylight saving changes. */
  dates: [
    '2024-02-29',
    '2023-02-28',
    '2028-02-29',
    '2026-01-31',
    '2026-04-30',
    '2025-12-31',
    '2026-01-01',
    '2026-03-29', // Europe spring forward
    '2026-10-25', // Europe fall back
    '2026-03-08', // US spring forward
    '2026-11-01', // US fall back
  ],
  /** A Saturday and a Sunday, for weekend shifting. */
  weekend: ['2026-11-28', '2026-11-29'],
} as const;

/** Fake numbers for statements: 4 digit endings only, from a reserved fake range (never a real account). */
export const FAKE_LAST4 = ['0001', '0002', '0003', '0004', '0005'] as const;

const FIRST = ['Sam', 'Lina', 'Omar', 'Maya', 'Noor', 'Adam', 'Rana', 'Zaid'];
const LAST = ['Example', 'Sample', 'Demo', 'Testcase'];
const ACCOUNT_KINDS = ['cash', 'checking', 'savings', 'credit_card'] as const;
const FREQ = ['once', 'daily', 'weekly', 'monthly', 'yearly'] as const;

const pad = (n: number) => String(n).padStart(2, '0');
export const fakeDate = (r: Rng, year = 2026) =>
  `${year}-${pad(r.int(1, 12))}-${pad(r.int(1, 28))}`;

export function fakeUser(r: Rng, n = r.int(1, 9999)) {
  const name = `${r.pick(FIRST)} ${r.pick(LAST)}`;
  return {
    name,
    email: `user${n}@example.com`,
    password: `fake-password-${n}-not-secret`,
  };
}

export function fakeAccount(
  r: Rng,
  over: Partial<{ currency: string; type: string; openingBalance: string }> = {},
) {
  const cur = r.pick(EDGE.currencies);
  return {
    name: `${r.pick(['Main', 'Spare', 'Travel', 'Bills'])} ${r.int(1, 99)}`,
    type: over.type ?? r.pick(ACCOUNT_KINDS),
    currency: over.currency ?? cur.code,
    openingBalance: over.openingBalance ?? String(r.int(0, 500000)),
    openingDate: '2026-01-01',
    last4: r.pick(FAKE_LAST4),
  };
}

/** Expense = negative minor units. Splits, when asked for, add up to the total exactly. */
export function fakeTransaction(
  r: Rng,
  accountId: string,
  opts: { splitCategoryIds?: string[]; amount?: string } = {},
) {
  const total = opts.amount ?? String(-r.int(1, 200000));
  const ids = opts.splitCategoryIds ?? [];
  let splits: { categoryId: string; amount: string }[] | undefined;
  if (ids.length >= 2) {
    const t = BigInt(total);
    const first = t / 2n;
    splits = [
      { categoryId: ids[0] as string, amount: first.toString() },
      { categoryId: ids[1] as string, amount: (t - first).toString() },
    ];
  }
  return {
    accountId,
    amount: total,
    postedDate: fakeDate(r),
    description: r.pick(EDGE.strings).slice(0, 100),
    ...(splits ? { splits } : {}),
  };
}

export function fakeTransfer(r: Rng, fromAccountId: string, toAccountId: string) {
  return { fromAccountId, toAccountId, amount: String(r.int(1, 100000)), postedDate: fakeDate(r) };
}

export function fakeScheduledRule(r: Rng, accountId: string) {
  return {
    name: `Bill ${r.int(1, 99)}`,
    accountId,
    direction: r.pick(['expense', 'income'] as const),
    amount: String(r.int(100, 90000) / 100),
    frequency: r.pick(FREQ),
    startDate: fakeDate(r),
    weekendAdjustment: r.pick(['none', 'previous_business_day', 'next_business_day'] as const),
  };
}

export function fakeBudget(r: Rng, categoryId: string) {
  return { categoryId, month: `2026-${pad(r.int(1, 12))}`, amount: String(r.int(1000, 90000)) };
}

export function fakePerson(r: Rng) {
  return { name: `${r.pick(FIRST)} ${r.pick(LAST)}` };
}

export function fakeGoal(r: Rng) {
  return {
    name: `Goal ${r.int(1, 99)}`,
    targetAmount: String(r.int(100000, 9000000)),
    targetDate: fakeDate(r, 2027),
  };
}

/** Investment event with fictional tickers only (DEMOA, DEMOB). */
export function fakeInvestmentEvent(r: Rng) {
  return {
    ticker: r.pick(['DEMOA', 'DEMOB'] as const),
    kind: r.pick(['buy', 'sell'] as const),
    quantity: String(r.int(1, 50)),
    price: String(r.int(1000, 90000)),
    date: fakeDate(r),
  };
}

/** A small CSV statement (date, description, amount) with fake rows. Same seed, same file. */
export function fakeStatementCsv(r: Rng, rows = 5): string {
  const lines = ['Date,Description,Amount'];
  for (let i = 0; i < rows; i++) {
    const cents = r.int(100, 90000);
    lines.push(`${fakeDate(r)},Fake merchant ${r.int(1, 99)},-${(cents / 100).toFixed(2)}`);
  }
  return lines.join('\n') + '\n';
}
