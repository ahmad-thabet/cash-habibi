import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  expect(
    (
      await c.req('POST', `${API}/auth/setup`, {
        email: 'people@example.com',
        password: 'correct horse battery',
        displayName: 'P',
        baseCurrency: 'ILS',
        timezone: 'Asia/Jerusalem',
      })
    ).statusCode,
  ).toBe(201);
});
afterAll(async () => env.close());

async function req(method: string, url: string, body?: unknown, status = 200) {
  const r = await c.req(
    method,
    `${API}${url}`,
    body,
    method === 'GET' ? { csrf: false } : undefined,
  );
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
}
const get = (url: string) => req('GET', url);
const post = (url: string, body?: unknown) => req('POST', url, body, 201);

describe('people ledger', () => {
  let amina: { id: string };
  let omar: { id: string };

  it('creates, renames and lists people', async () => {
    amina = await post('/people', { name: 'Amina' });
    expect(amina.id).toBeTruthy();
    omar = await post('/people', { name: 'Omar', notes: 'brother' });
    const r = await c.req('POST', `${API}/people`, { name: 'Amina' });
    expect(r.statusCode).toBe(409);
    const renamed = await req('PATCH', `/people/${omar.id}`, { name: 'Omar K.' });
    expect(renamed.name).toBe('Omar K.');
    const names = (await get('/people')).map((p: { name: string }) => p.name);
    expect(names).toEqual(['Amina', 'Omar K.']);
  });

  it('rejects invalid entries', async () => {
    for (const [body, code] of [
      [{ kind: 'stole', amount: '100', currency: 'ILS', date: '2026-01-01' }, 400],
      [{ kind: 'lend', amount: '0', currency: 'ILS', date: '2026-01-01' }, 400],
      [{ kind: 'lend', amount: '100', currency: 'XXX', date: '2026-01-01' }, 422],
      [{ kind: 'lend', amount: '100', currency: 'ILS', date: '2026-13-01' }, 400],
      [
        {
          kind: 'lend',
          amount: '100',
          currency: 'ILS',
          date: '2026-01-01',
          transactionId: crypto.randomUUID(),
        },
        422,
      ],
    ] as const) {
      const r = await c.req('POST', `${API}/people/${amina.id}/entries`, body);
      expect(r.statusCode, r.body).toBe(code);
    }
  });

  it('records entries and computes net balances per currency', async () => {
    const e = await post(`/people/${amina.id}/entries`, {
      kind: 'lend',
      amount: '100000',
      currency: 'ILS',
      date: '2026-01-05',
      notes: 'rent help',
    });
    expect(e.amount).toBe('100000');
    await post(`/people/${amina.id}/entries`, {
      kind: 'repay_received',
      amount: '40000',
      currency: 'ILS',
      date: '2026-02-01',
    });
    await post(`/people/${amina.id}/entries`, {
      kind: 'borrow',
      amount: '20000',
      currency: 'ILS',
      date: '2026-02-10',
    });
    await post(`/people/${amina.id}/entries`, {
      kind: 'repay_sent',
      amount: '10000',
      currency: 'ILS',
      date: '2026-02-20',
    });
    await post(`/people/${amina.id}/entries`, {
      kind: 'gift_sent',
      amount: '5000',
      currency: 'ILS',
      date: '2026-03-01',
    }); // no balance effect
    await post(`/people/${amina.id}/entries`, {
      kind: 'lend',
      amount: '5000',
      currency: 'USD',
      date: '2026-03-02',
    });
    await post(`/people/${omar.id}/entries`, {
      kind: 'borrow',
      amount: '30000',
      currency: 'ILS',
      date: '2026-01-15',
    });

    const b = await get('/people/balances');
    const at = (pid: string, cur: string) =>
      b.find(
        (x: { counterpartyId: string; currency: string }) =>
          x.counterpartyId === pid && x.currency === cur,
      )?.balance;
    expect(at(amina.id, 'ILS')).toBe('50000'); // 1000 - 400 - 200 + 100
    expect(at(amina.id, 'USD')).toBe('5000');
    expect(at(omar.id, 'ILS')).toBe('-30000');
  });

  it('lists a person history newest first and edits an entry', async () => {
    const entries = await get(`/people/${amina.id}/entries`);
    expect(entries.length).toBe(6);
    expect(entries[0].date >= entries[entries.length - 1].date).toBe(true);
    const target = entries.find((x: { kind: string }) => x.kind === 'repay_received');
    const patched = await req('PATCH', `/people/${amina.id}/entries/${target.id}`, {
      amount: '45000',
    });
    expect(patched.amount).toBe('45000');
    const b = await get('/people/balances');
    expect(
      b.find(
        (x: { counterpartyId: string; currency: string }) =>
          x.counterpartyId === amina.id && x.currency === 'ILS',
      ).balance,
    ).toBe('45000');
  });

  it('sets and clears an entry transaction link', async () => {
    const acc = await post('/accounts', {
      name: 'LinkAcc',
      type: 'checking',
      currency: 'ILS',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    const tx = await post('/transactions', {
      accountId: acc.id,
      amount: '-1000',
      postedDate: '2026-01-10',
      description: 'link me',
    });
    const entry = await post(`/people/${amina.id}/entries`, {
      kind: 'lend',
      amount: '500',
      currency: 'ILS',
      date: '2026-01-11',
    });
    const linked = await req('PATCH', `/people/${amina.id}/entries/${entry.id}`, {
      transactionId: tx.id,
    });
    expect(linked.transactionId).toBe(tx.id);
    const cleared = await req('PATCH', `/people/${amina.id}/entries/${entry.id}`, {
      transactionId: null,
    });
    expect(cleared.transactionId).toBeNull();
  });

  it('scopes people to their owner', async () => {
    const r = await c.req('GET', `${API}/people/${amina.id}`, undefined, { csrf: false });
    expect(r.statusCode).toBe(200);
    // Another user's id cannot read or list this person (service enforces userId).
    const { getPerson, listEntries } = await import('./services/people.js');
    await expect(getPerson(env.database.db, crypto.randomUUID(), amina.id)).rejects.toMatchObject({
      status: 404,
    });
    await expect(listEntries(env.database.db, crypto.randomUUID(), amina.id)).rejects.toMatchObject(
      { status: 404 },
    );
  });

  it('returns 422 when the person is on a bill, and the bill keeps its shares (#331)', async () => {
    const sam = await post('/people', { name: 'Sam' });
    const bill = await post('/bills', {
      title: 'Shared gift',
      currency: 'ILS',
      totalMinor: '4000',
      splitMode: 'equal',
      paidAt: '2026-12-01',
      shares: [{ counterpartyId: sam.id }],
    });
    expect((await c.req('DELETE', `${API}/people/${sam.id}`)).statusCode).toBe(422);
    const shown = await get(`/bills/${bill.id}`);
    expect(shown.shares).toHaveLength(1);
    expect(shown.shares[0].counterpartyId).toBe(sam.id);
  });

  it('deletes an entry and cascades when a person is deleted', async () => {
    const entries = await get(`/people/${omar.id}/entries`);
    const bad = await c.req('DELETE', `${API}/people/${amina.id}/entries/${entries[0].id}`);
    expect(bad.statusCode).toBe(404);
    const okDel = await c.req('DELETE', `${API}/people/${omar.id}/entries/${entries[0].id}`);
    expect(okDel.statusCode).toBe(204);
    const del = await c.req('DELETE', `${API}/people/${omar.id}`);
    expect(del.statusCode).toBe(204);
    const b = await get('/people/balances');
    expect(b.find((x: { counterpartyId: string }) => x.counterpartyId === omar.id)).toBeUndefined();
  });
});
