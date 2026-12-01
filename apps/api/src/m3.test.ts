import { addDays, todayIn, weekday } from '@cash-habibi/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runGeneration } from './services/scheduled.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
let c: ReturnType<typeof client>;
let acc: { id: string };
const today = todayIn('Asia/Amman');
const API = '/api/v1';

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  expect(
    (
      await c.req('POST', `${API}/auth/setup`, {
        email: 'm3@example.com',
        password: 'correct horse battery',
        displayName: 'M',
        baseCurrency: 'JOD',
        timezone: 'Asia/Amman',
      })
    ).statusCode,
  ).toBe(201);
  acc = await post(`${API}/accounts`, {
    name: 'Main',
    type: 'checking',
    currency: 'JOD',
    openingBalance: '1000000',
    openingDate: addDays(today, -400),
  });
});
afterAll(async () => env.close());

async function post(url: string, body?: unknown, status = 201) {
  const r = await c.req('POST', url, body);
  expect(r.statusCode, r.body).toBe(status);
  return r.statusCode === 204 ? null : r.json();
}
const get = async (url: string) =>
  (await c.req('GET', `${API}${url}`, undefined, { csrf: false })).json();
const rule = (over: Record<string, unknown>) =>
  post(`${API}/scheduled-payments`, {
    name: 'Rent',
    direction: 'expense',
    amount: '50000',
    currency: 'JOD',
    frequency: 'once',
    startDate: addDays(today, 5),
    accountId: acc.id,
    ...over,
  });
const occs = (id: string) =>
  get(`/occurrences?scheduledPaymentId=${id}&limit=500`) as Promise<
    {
      id: string;
      dueDate: string;
      status: string;
      expectedAmount: string;
      isOverridden: boolean;
      needsReview: boolean;
      matchedBy: string | null;
      actualAmount: string | null;
      difference: string | null;
    }[]
  >;

describe('rules and generation', () => {
  it('monthly rule with weekend adjustment never lands on a weekend day', async () => {
    let start = addDays(today, 10);
    while (weekday(start) !== 5) start = addDays(start, 1); // a Friday: a weekend day with the default Fri/Sat weekend
    const r = await rule({
      name: 'Monthly',
      frequency: 'monthly',
      startDate: start,
      weekendAdjustment: 'next_business_day',
    });
    const list = await occs(r.id);
    expect(list.length).toBeGreaterThanOrEqual(11);
    expect(list[0]!.dueDate).toBe(addDays(start, 2));
    for (const o of list) expect([5, 6]).not.toContain(weekday(o.dueDate));
  });

  it('once generates exactly one occurrence; generation is idempotent', async () => {
    const r = await rule({ name: 'One', frequency: 'once' });
    expect(await occs(r.id)).toHaveLength(1);
    await runGeneration(env.database.db);
    await runGeneration(env.database.db);
    expect(await occs(r.id)).toHaveLength(1);
  });

  it('regeneration never touches past, skipped or overridden occurrences, nor paid ones', async () => {
    const r = await rule({
      name: 'Daily',
      frequency: 'daily',
      startDate: addDays(today, -5),
      amount: '1000',
    });
    let list = await occs(r.id);
    expect(list.some((o) => o.dueDate < today)).toBe(true);
    const past = list.filter((o) => o.dueDate < today);
    const future = list.filter((o) => o.dueDate >= today);
    const skipped = future[1]!,
      overridden = future[2]!,
      paid = future[3]!;
    await post(`${API}/occurrences/${skipped.id}/skip`, { reason: 'holiday' }, 200);
    expect(
      (await c.req('PATCH', `${API}/occurrences/${overridden.id}`, { expectedAmount: '7777' }))
        .statusCode,
    ).toBe(200);
    await post(`${API}/occurrences/${paid.id}/pay`, {}, 201);
    const rp = await c.req('PATCH', `${API}/scheduled-payments/${r.id}`, {
      amount: '2000',
      endDate: addDays(today, 10),
    });
    expect(rp.statusCode, rp.body).toBe(200);
    list = await occs(r.id);
    const byId = new Map(list.map((o) => [o.id, o]));
    for (const p of past) expect(byId.get(p.id)!.expectedAmount).toBe('1000'); // history untouched
    expect(byId.get(skipped.id)!.status).toBe('skipped');
    expect(byId.get(overridden.id)!.expectedAmount).toBe('7777');
    expect(byId.get(paid.id)!.status).toBe('paid');
    const plain = list.filter(
      (o) => o.dueDate >= today && o.status === 'pending' && !o.isOverridden,
    );
    expect(plain.length).toBeGreaterThan(0);
    for (const o of plain) {
      expect(o.expectedAmount).toBe('2000');
      expect(o.dueDate <= addDays(today, 10)).toBe(true);
    }
  });
});

describe('confirming payments', () => {
  it('pay creates and links a transaction; actual vs expected difference is surfaced', async () => {
    const r = await rule({ name: 'Internet', startDate: addDays(today, 1) });
    const [o] = await occs(r.id);
    const before = (await get(`/accounts/${acc.id}/balance`)).balance;
    const res = await post(`${API}/occurrences/${o!.id}/pay`, {
      amount: '52000',
      postedDate: today,
    });
    expect(res.occurrence).toMatchObject({
      status: 'paid',
      matchedBy: 'created',
      actualAmount: '52000',
      difference: '2000',
      needsReview: false,
    });
    expect(BigInt((await get(`/accounts/${acc.id}/balance`)).balance)).toBe(
      BigInt(before) - 52000n,
    );
    // already paid
    await post(`${API}/occurrences/${o!.id}/pay`, {}, 409);
  });

  it('link existing, one transaction per occurrence, unlink and skip', async () => {
    const a = await rule({ name: 'Gym', startDate: addDays(today, 2), amount: '30000' });
    const b = await rule({
      name: 'Pool',
      startDate: addDays(today, 2),
      amount: '30000',
      autoMatch: false,
    });
    const [oa] = await occs(a.id),
      [ob] = await occs(b.id);
    const t = await post(`${API}/transactions`, {
      accountId: acc.id,
      amount: '-30000',
      postedDate: addDays(today, 2),
      description: 'unrelated words',
    });
    await post(`${API}/occurrences/${ob!.id}/link`, { transactionId: t.id }, 200);
    await post(`${API}/occurrences/${oa!.id}/link`, { transactionId: t.id }, 409);
    // wrong direction / currency are rejected
    const inc = await post(`${API}/transactions`, {
      accountId: acc.id,
      amount: '30000',
      postedDate: addDays(today, 2),
    });
    await post(`${API}/occurrences/${oa!.id}/link`, { transactionId: inc.id }, 422);
    const un = await post(`${API}/occurrences/${ob!.id}/unlink`, undefined, 200);
    expect(un).toMatchObject({ status: 'pending', transactionId: null });
    await post(`${API}/occurrences/${ob!.id}/unlink`, undefined, 409);
    const sk = await post(
      `${API}/occurrences/${ob!.id}/skip`,
      { reason: 'cancelled this month' },
      200,
    );
    expect(sk).toMatchObject({ status: 'skipped', skippedReason: 'cancelled this month' });
    await post(`${API}/occurrences/${ob!.id}/skip`, { reason: '' }, 400);
    expect((await post(`${API}/occurrences/${ob!.id}/unlink`, undefined, 200)).status).toBe(
      'pending',
    );
  });
});

describe('auto-match', () => {
  it('links a score >= 0.85 candidate with needs_review and can be undone; 0.5-0.85 is only a suggestion', async () => {
    const e = await rule({ name: 'Electric Co', startDate: addDays(today, 3), amount: '60000' });
    const [oe] = await occs(e.id);
    const hit = await post(`${API}/transactions`, {
      accountId: acc.id,
      amount: '-60000',
      postedDate: addDays(today, 3),
      description: 'Electric Co',
    });
    expect(hit.autoMatchedOccurrenceId).toBe(oe!.id);
    const after = await get(`/occurrences/${oe!.id}`);
    expect(after).toMatchObject({
      status: 'paid',
      matchedBy: 'auto',
      needsReview: true,
      transactionId: hit.id,
    });
    expect(Number(after.matchScore)).toBeGreaterThanOrEqual(0.85);
    expect((await get('/occurrences/needs-review')).map((o: { id: string }) => o.id)).toContain(
      oe!.id,
    );
    expect((await get('/dashboard')).needsReviewCount).toBeGreaterThanOrEqual(1);
    await post(`${API}/occurrences/${oe!.id}/confirm`, undefined, 200);
    expect((await get(`/occurrences/${oe!.id}`)).needsReview).toBe(false);
    await post(`${API}/occurrences/${oe!.id}/unlink`, undefined, 200); // undo
    expect((await get(`/occurrences/${oe!.id}`)).status).toBe('pending');

    // medium score: exact amount (0.5) + date gap 3 of window 5 (0.15) + no text overlap = 0.65
    const w = await rule({
      name: 'Water Authority',
      startDate: addDays(today, 20),
      amount: '15000',
    });
    const [ow] = await occs(w.id);
    const near = await post(`${API}/transactions`, {
      accountId: acc.id,
      amount: '-15000',
      postedDate: addDays(today, 23),
      description: 'zzz qqq',
    });
    expect(near.autoMatchedOccurrenceId).toBeNull();
    expect((await get(`/occurrences/${ow!.id}`)).status).toBe('pending');
    const sug = await get(`/occurrences/${ow!.id}/suggestions`);
    expect(sug).toHaveLength(1);
    expect(sug[0]).toMatchObject({ transactionId: near.id });
    expect(sug[0].score).toBeGreaterThanOrEqual(0.5);
    expect(sug[0].score).toBeLessThan(0.85);
  });

  it('a rule with auto_match off never links silently', async () => {
    const m = await rule({
      name: 'Manual Only',
      startDate: addDays(today, 4),
      amount: '11000',
      autoMatch: false,
    });
    const [om] = await occs(m.id);
    const t = await post(`${API}/transactions`, {
      accountId: acc.id,
      amount: '-11000',
      postedDate: addDays(today, 4),
      description: 'Manual Only',
    });
    expect(t.autoMatchedOccurrenceId).toBeNull();
    expect((await get(`/occurrences/${om!.id}`)).status).toBe('pending');
  });
});

describe('views and dashboard', () => {
  it('upcoming is grouped by week with per-currency and converted totals; overdue lists past pending', async () => {
    const up = await get('/occurrences/upcoming?days=30');
    expect(up.weeks.length).toBeGreaterThan(0);
    expect(
      up.totals.byCurrency.find((x: { currency: string }) => x.currency === 'JOD'),
    ).toBeTruthy();
    expect(up.totals.converted).not.toBeNull();
    for (const w of up.weeks) for (const i of w.items) expect(i.dueDate >= w.weekStart).toBe(true);
    const od = await get('/occurrences/overdue');
    expect(od.items.length).toBeGreaterThan(0); // the daily rule's backfilled past days
    for (const i of od.items) expect(i.dueDate < today && i.status === 'pending').toBe(true);
    const d = await get('/dashboard');
    expect(d.overdueCount).toBe(od.items.length);
    expect(d.upcomingCount).toBeGreaterThan(0);
  });

  it('a rule with paid history cannot be deleted; one without can', async () => {
    const r = await rule({ name: 'Temp', startDate: addDays(today, 6) });
    expect((await c.req('DELETE', `${API}/scheduled-payments/${r.id}`)).statusCode).toBe(204);
    const p = await rule({ name: 'Paid rule', startDate: addDays(today, 6) });
    const [o] = await occs(p.id);
    await post(`${API}/occurrences/${o!.id}/pay`, {}, 201);
    expect((await c.req('DELETE', `${API}/scheduled-payments/${p.id}`)).statusCode).toBe(409);
  });

  it('validates currency against the account', async () => {
    await rule({ name: 'Bad', currency: 'USD' }).catch(() => undefined);
    const r = await c.req('POST', `${API}/scheduled-payments`, {
      name: 'Bad',
      direction: 'expense',
      amount: '100',
      currency: 'USD',
      frequency: 'once',
      startDate: addDays(today, 5),
      accountId: acc.id,
    });
    expect(r.statusCode).toBe(422);
  });
});
