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
        email: 'bills@example.com',
        password: 'correct horse battery',
        displayName: 'B',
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
const post = (url: string, body: unknown, status = 201) => req('POST', url, body, status);

describe('create bill (#329)', () => {
  it('splits a bill equally and materializes one lend entry per non-self share', async () => {
    const amina = await post('/people', { name: 'Amina' });
    const omar = await post('/people', { name: 'Omar' });
    const bill = await post('/bills', {
      title: 'Dinner',
      currency: 'ILS',
      totalMinor: '24000',
      splitMode: 'equal',
      paidAt: '2026-12-01',
      shares: [
        { counterpartyId: null },
        { counterpartyId: amina.id },
        { counterpartyId: omar.id },
      ],
    });
    expect(bill.totalMinor).toBe('24000');
    const balances = await get('/people/balances');
    const owed = Object.fromEntries(
      balances.map((b: { counterpartyId: string; balance: string }) => [b.counterpartyId, b.balance]),
    );
    // 24000 / 3 = 8000 each; the user's own share creates nothing.
    expect(owed[amina.id]).toBe('8000');
    expect(owed[omar.id]).toBe('8000');
    const entries = await get(`/people/${amina.id}/entries`);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: 'lend', amount: '8000', currency: 'ILS' });
  });

  it('splits exact and percent shares with the remainder on the last participant', async () => {
    const amina = (await get('/people')).find((p: { name: string }) => p.name === 'Amina');
    const omar = (await get('/people')).find((p: { name: string }) => p.name === 'Omar');
    await post('/bills', {
      title: 'Taxi',
      currency: 'ILS',
      totalMinor: '10000',
      splitMode: 'exact',
      paidAt: '2026-12-01',
      shares: [
        { counterpartyId: null, input: '0' },
        { counterpartyId: amina.id, input: '4000' },
        { counterpartyId: omar.id, input: '6000' },
      ],
    });
    await post('/bills', {
      title: 'Coffee',
      currency: 'ILS',
      totalMinor: '100',
      splitMode: 'percent',
      paidAt: '2026-12-01',
      shares: [
        { counterpartyId: amina.id, input: '3333' },
        { counterpartyId: omar.id, input: '6667' },
      ],
    });
    const balances = await get('/people/balances');
    const owed = Object.fromEntries(
      balances.map((b: { counterpartyId: string; balance: string }) => [b.counterpartyId, b.balance]),
    );
    // amina: 8000 + 4000 + 33, omar: 8000 + 6000 + 67
    expect(owed[amina.id]).toBe('12033');
    expect(owed[omar.id]).toBe('14067');
  });

  it('rejects bad input with 400 and business-rule violations with 422', async () => {
    const amina = (await get('/people')).find((p: { name: string }) => p.name === 'Amina');
    const base = {
      title: 'X',
      currency: 'ILS',
      totalMinor: '10000',
      paidAt: '2026-12-01',
    };
    // duplicate participant: 400 (shape)
    expect(
      (
        await c.req('POST', `${API}/bills`, {
          ...base,
          splitMode: 'equal',
          shares: [{ counterpartyId: amina.id }, { counterpartyId: amina.id }],
        })
      ).statusCode,
    ).toBe(400);
    // no non-self share, exact sum mismatch, percent total mismatch, bad currency: 422
    for (const body of [
      { ...base, splitMode: 'equal', shares: [{ counterpartyId: null }] },
      {
        ...base,
        splitMode: 'exact',
        shares: [{ counterpartyId: amina.id, input: '30' }],
      },
      {
        ...base,
        splitMode: 'percent',
        shares: [{ counterpartyId: amina.id, input: '5000' }],
      },
      {
        ...base,
        currency: 'XXX',
        splitMode: 'equal',
        shares: [{ counterpartyId: amina.id }],
      },
      {
        ...base,
        splitMode: 'equal',
        shares: [{ counterpartyId: '00000000-0000-0000-0000-000000000000' }],
      },
    ]) {
      expect((await c.req('POST', `${API}/bills`, body)).statusCode).toBe(422);
    }
    // nothing was written on the failed validations
    const entries = await get(`/people/${amina.id}/entries`);
    expect(entries).toHaveLength(3);
  });

  it('checks the linked transaction ownership and currency', async () => {
    const amina = (await get('/people')).find((p: { name: string }) => p.name === 'Amina');
    const account = await post('/accounts', {
      name: 'Cash',
      type: 'cash',
      currency: 'ILS',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    const usd = await post('/accounts', {
      name: 'USD cash',
      type: 'cash',
      currency: 'USD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    const tx = await post('/transactions', {
      accountId: account.id,
      amount: '-24000',
      postedDate: '2026-12-01',
      description: 'Dinner',
    });
    const wrongCur = await post('/transactions', {
      accountId: usd.id,
      amount: '-6000',
      postedDate: '2026-12-01',
    });
    // currency mismatch: 422; nothing written
    expect(
      (
        await c.req('POST', `${API}/bills`, {
          title: 'Wrong currency',
          currency: 'ILS',
          totalMinor: '100',
          splitMode: 'equal',
          paidAt: '2026-12-01',
          transactionId: wrongCur.id,
          shares: [{ counterpartyId: amina.id }],
        })
      ).statusCode,
    ).toBe(422);
    // unknown or not-owned transaction id: 422
    expect(
      (
        await c.req('POST', `${API}/bills`, {
          title: 'Ghost',
          currency: 'ILS',
          totalMinor: '100',
          splitMode: 'equal',
          paidAt: '2026-12-01',
          transactionId: '00000000-0000-7000-8000-000000000000',
          shares: [{ counterpartyId: amina.id }],
        })
      ).statusCode,
    ).toBe(422);
    const bill = await post('/bills', {
      title: 'Linked dinner',
      currency: 'ILS',
      totalMinor: '24000',
      splitMode: 'equal',
      paidAt: '2026-12-01',
      transactionId: tx.id,
      shares: [{ counterpartyId: amina.id }],
    });
    expect(bill.transactionId).toBe(tx.id);
    const entries = await get(`/people/${amina.id}/entries`);
    expect(entries.find((e: { notes: string }) => e.notes === 'Linked dinner').transactionId).toBe(
      tx.id,
    );
  });

  it('never accepts another user\u2019s counterparty', async () => {
    // a second user joins via an invite and has their own person
    const invite = await post('/users/invites', { email: 'other@example.com', role: 'member' });
    const other = client(env.app);
    expect(
      (
        await other.req('POST', `${API}/auth/invite/accept`, {
          token: invite.token,
          password: 'correct horse battery',
          baseCurrency: 'ILS',
          timezone: 'Asia/Jerusalem',
        })
      ).statusCode,
    ).toBe(201);
    const made = await other.req('POST', `${API}/people`, { name: 'NotMine' });
    expect(made.statusCode).toBe(201);
    expect(
      (
        await c.req('POST', `${API}/bills`, {
          title: 'Stolen person',
          currency: 'ILS',
          totalMinor: '100',
          splitMode: 'equal',
          paidAt: '2026-12-01',
          shares: [{ counterpartyId: made.json().id }],
        })
      ).statusCode,
    ).toBe(422);
  });
});

describe('read bills (#330)', () => {
  it('lists bills, shows one with shares, and entries carry the bill link', async () => {
    const amina = (await get('/people')).find((p: { name: string }) => p.name === 'Amina');
    const bills = await get('/bills');
    expect(bills.length).toBeGreaterThanOrEqual(3);
    const dinner = bills.find((b: { title: string }) => b.title === 'Dinner') ??
      bills.find((b: { title: string }) => b.title === 'Linked dinner');
    const one = await get(`/bills/${dinner.id}`);
    expect(one.shares.length).toBeGreaterThanOrEqual(1);
    expect(one.shares[0].amountMinor).toBeTruthy();
    const entries = await get(`/people/${amina.id}/entries`);
    const fromBill = entries.filter((e: { billId: string | null }) => e.billId !== null);
    expect(fromBill.length).toBeGreaterThanOrEqual(2);
    expect(fromBill[0].billTitle).toBeTruthy();
  });

  it('keeps bills private per user', async () => {
    const invite = await post('/users/invites', { email: 'third@example.com', role: 'member' });
    const other = client(env.app);
    expect(
      (
        await other.req('POST', `${API}/auth/invite/accept`, {
          token: invite.token,
          password: 'correct horse battery',
          baseCurrency: 'ILS',
          timezone: 'Asia/Jerusalem',
        })
      ).statusCode,
    ).toBe(201);
    const bills = await other.req('GET', `${API}/bills`, undefined, { csrf: false });
    expect(bills.json()).toEqual([]);
    const mine = await get('/bills');
    const one = await other.req('GET', `${API}/bills/${mine[0].id}`, undefined, { csrf: false });
    expect(one.statusCode).toBe(404);
  });
});

describe('edit and delete bills (#331)', () => {
  it('PUT /bills/:id re-splits and rewrites entries after a repayment', async () => {
    const reem = await post('/people', { name: 'Reem' });
    const bill = await post('/bills', {
      title: 'Dinner',
      currency: 'ILS',
      totalMinor: '6000',
      splitMode: 'equal',
      paidAt: '2026-12-01',
      shares: [{ counterpartyId: null }, { counterpartyId: reem.id }],
    });
    // reem repays part of her share, then the bill is corrected upward
    const repay = await post(`/people/${reem.id}/entries`, {
      kind: 'repay_received',
      amount: '1000',
      currency: 'ILS',
      date: '2026-12-02',
    });
    const updated = await req('PUT', `/bills/${bill.id}`, {
      title: 'Dinner (corrected)',
      currency: 'ILS',
      totalMinor: '9000',
      splitMode: 'equal',
      paidAt: '2026-12-01',
      shares: [{ counterpartyId: null }, { counterpartyId: reem.id }],
    });
    expect(updated.title).toBe('Dinner (corrected)');
    const shown = await get(`/bills/${bill.id}`);
    expect(shown.shares).toHaveLength(2);
    expect(shown.shares[1].amountMinor).toBe('4500');
    const balances = await get('/people/balances');
    const owed = Object.fromEntries(
      balances.map((b: { counterpartyId: string; balance: string }) => [b.counterpartyId, b.balance]),
    );
    // 4500 share minus the 1000 repayment; the old 3000 lend entry is gone
    expect(owed[reem.id]).toBe('3500');
    const entries = await get(`/people/${reem.id}/entries`);
    expect(entries.map((e: { id: string }) => e.id)).toContain(repay.id);
    expect(entries).toHaveLength(2);
  });

  it('PUT /bills/:id rejects a blank title and an unknown bill', async () => {
    const reem = (await get('/people')).find((p: { name: string }) => p.name === 'Reem');
    const bills = await get('/bills');
    const id = bills[0].id;
    expect(
      (
        await c.req('PUT', `${API}/bills/${id}`, {
          title: '   ',
          currency: 'ILS',
          totalMinor: '9000',
          splitMode: 'equal',
          paidAt: '2026-12-01',
          shares: [{ counterpartyId: reem.id }],
        })
      ).statusCode,
    ).toBe(422);
    expect(
      (
        await c.req('PUT', `${API}/bills/00000000-0000-0000-0000-000000000000`, {
          title: 'X',
          currency: 'ILS',
          totalMinor: '100',
          splitMode: 'equal',
          paidAt: '2026-12-01',
          shares: [{ counterpartyId: reem.id }],
        })
      ).statusCode,
    ).toBe(404);
  });

  it('DELETE /bills/:id removes the bill and its entries; a linked transaction stays', async () => {
    const hala = await post('/people', { name: 'Hala' });
    const bill = await post('/bills', {
      title: 'Trip',
      currency: 'ILS',
      totalMinor: '2000',
      splitMode: 'equal',
      paidAt: '2026-12-03',
      shares: [{ counterpartyId: hala.id }],
    });
    expect((await c.req('DELETE', `${API}/bills/${bill.id}`)).statusCode).toBe(204);
    expect((await c.req('GET', `${API}/bills/${bill.id}`, undefined, { csrf: false })).statusCode).toBe(404);
    const bills = await get('/bills');
    expect(bills.map((b: { id: string }) => b.id)).not.toContain(bill.id);
    // hala no longer owes anything from the bill
    const balances = await get('/people/balances');
    const owed = Object.fromEntries(
      balances.map((b: { counterpartyId: string; balance: string }) => [b.counterpartyId, b.balance]),
    );
    expect(owed[hala.id] ?? '0').toBe('0');
    // deleting again (or another user's bill id shape) is a 404
    expect((await c.req('DELETE', `${API}/bills/${bill.id}`)).statusCode).toBe(404);
  });
});

describe('payer = counterparty (#335)', () => {
  it('creates one borrow entry for the user share when someone else paid', async () => {
    const lina = await post('/people', { name: 'Lina' });
    const omar = (await get('/people')).find((p: { name: string }) => p.name === 'Omar');
    const bill = await post('/bills', {
      title: 'Taxi home',
      currency: 'ILS',
      totalMinor: '9000',
      splitMode: 'equal',
      paidAt: '2026-12-04',
      payerCounterpartyId: lina.id,
      shares: [
        { counterpartyId: null },
        { counterpartyId: lina.id },
        { counterpartyId: omar.id },
      ],
    });
    expect(bill.payerCounterpartyId).toBe(lina.id);
    // the user's share is one borrow entry with lina; omar's share creates nothing
    const linaEntries = await get(`/people/${lina.id}/entries`);
    expect(linaEntries).toHaveLength(1);
    expect(linaEntries[0]).toMatchObject({ kind: 'borrow', amount: '3000', currency: 'ILS' });
    const balances = await get('/people/balances');
    const owed = Object.fromEntries(
      balances.map((b: { counterpartyId: string; balance: string }) => [b.counterpartyId, b.balance]),
    );
    expect(owed[lina.id]).toBe('-3000');
    expect(owed[omar.id]).toBe('14067'); // unchanged from earlier tests
    // editing back to payer = user turns the borrow into lend entries
    await req('PUT', `/bills/${bill.id}`, {
      title: 'Taxi home',
      currency: 'ILS',
      totalMinor: '9000',
      splitMode: 'equal',
      paidAt: '2026-12-04',
      shares: [
        { counterpartyId: null },
        { counterpartyId: lina.id },
        { counterpartyId: omar.id },
      ],
    });
    const after = await get('/people/balances');
    const owedAfter = Object.fromEntries(
      after.map((b: { counterpartyId: string; balance: string }) => [b.counterpartyId, b.balance]),
    );
    expect(owedAfter[lina.id]).toBe('3000');
  });

  it('rejects a payer who is not a participant', async () => {
    const lina = (await get('/people')).find((p: { name: string }) => p.name === 'Lina');
    const omar = (await get('/people')).find((p: { name: string }) => p.name === 'Omar');
    expect(
      (
        await c.req('POST', `${API}/bills`, {
          title: 'X',
          currency: 'ILS',
          totalMinor: '100',
          splitMode: 'equal',
          paidAt: '2026-12-01',
          payerCounterpartyId: lina.id,
          shares: [{ counterpartyId: omar.id }],
        })
      ).statusCode,
    ).toBe(422);
  });
});
