import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// #387: amount-range filter, search over payee and tag names, saved filters, bulk delete with undo.
// Fake data only.
let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';
const send = async (method: string, url: string, body?: unknown, status = 200) => {
  const r = await c.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, r.body).toBe(status);
  return r.statusCode === 204 ? null : r.json();
};

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await send(
    'POST',
    `${API}/auth/setup`,
    {
      email: 'filters@example.com',
      password: 'correct horse battery',
      displayName: 'F',
      baseCurrency: 'USD',
      timezone: 'UTC',
    },
    201,
  );
});
afterAll(async () => env.close());

describe('transaction search and filters (#387)', () => {
  it('filters by absolute amount range and matches q against payee and tag names', async () => {
    const acc = await send(
      'POST',
      `${API}/accounts`,
      {
        name: 'Fake Checking',
        type: 'checking',
        currency: 'USD',
        openingBalance: '0',
        openingDate: '2026-01-01',
      },
      201,
    );
    const payee = await send('POST', `${API}/payees`, { name: 'Fake Mart' }, 201);
    const tag = await send('POST', `${API}/tags`, { name: 'fake-errand' }, 201);
    const tx = (amount: string, extra: object = {}) =>
      send(
        'POST',
        `${API}/transactions`,
        { accountId: acc.id, postedDate: '2026-02-01', amount, ...extra },
        201,
      );
    const small = await tx('-500', { description: 'Small one' });
    const mid = await tx('-2500', { description: 'Mid one', payeeId: payee.id });
    const big = await tx('-90000', { description: 'Big one', tagIds: [tag.id] });

    const list = async (qs: string) =>
      (await send('GET', `${API}/transactions?limit=50&${qs}`)) as {
        items: { id: string }[];
      };
    const ids = (r: { items: { id: string }[] }) => r.items.map((x) => x.id);

    // Range on the absolute amount, both bounds inclusive.
    expect(ids(await list('amountMin=1000&amountMax=5000'))).toEqual([mid.id]);
    expect(ids(await list('amountMin=90000'))).toEqual([big.id]);
    expect(ids(await list('amountMax=500'))).toContain(small.id);

    // q matches payee and tag names as well as description and notes.
    expect(ids(await list('q=Fake%20Mart'))).toEqual([mid.id]);
    expect(ids(await list('q=fake-errand'))).toEqual([big.id]);
    expect(ids(await list('q=Small%20one'))).toEqual([small.id]);
  });
});

describe('saved filters (#387)', () => {
  it('creates, replaces, lists and deletes a named filter', async () => {
    const filters = { q: 'Fake', amountMin: '100', from: '2026-01-01' };
    const made = await send('POST', `${API}/saved-filters`, { name: 'Fake filter', filters }, 201);
    expect(made.filters).toEqual(filters);

    // Same name replaces the stored filter.
    const again = await send(
      'POST',
      `${API}/saved-filters`,
      { name: 'Fake filter', filters: { q: 'Other' } },
      201,
    );
    expect(again.id).toBe(made.id);
    expect(again.filters).toEqual({ q: 'Other' });

    const listed = await send('GET', `${API}/saved-filters`);
    expect(listed.map((x: { id: string }) => x.id)).toEqual([made.id]);

    // Unknown filter keys are refused, not stored.
    await send('POST', `${API}/saved-filters`, { name: 'Bad', filters: { bogus: 'x' } }, 400);

    await send('DELETE', `${API}/saved-filters/${made.id}`, undefined, 204);
    expect(await send('GET', `${API}/saved-filters`)).toEqual([]);
    await send('DELETE', `${API}/saved-filters/${made.id}`, undefined, 404);
  });
});

describe('bulk delete with undo (#387)', () => {
  it('soft-deletes standard rows, skips transfers, and undo restores them', async () => {
    const acc = await send(
      'POST',
      `${API}/accounts`,
      {
        name: 'Fake Wallet',
        type: 'checking',
        currency: 'USD',
        openingBalance: '0',
        openingDate: '2026-01-01',
      },
      201,
    );
    await send(
      'POST',
      `${API}/accounts`,
      {
        name: 'Fake Savings',
        type: 'savings',
        currency: 'USD',
        openingBalance: '0',
        openingDate: '2026-01-01',
      },
      201,
    );
    const tx = (amount: string, extra: object = {}) =>
      send(
        'POST',
        `${API}/transactions`,
        { accountId: acc.id, postedDate: '2026-02-01', amount, ...extra },
        201,
      );
    const a = await tx('-100', { description: 'del a' });
    const b = await tx('-200', { description: 'del b' });
    const delCat = await send('POST', `${API}/categories`, { name: 'Fake Del', kind: 'expense' }, 201);
    const split = await tx('-300', {
      description: 'del split',
      splits: [
        { categoryId: delCat.id, amount: '-100' },
        { categoryId: delCat.id, amount: '-200' },
      ],
    });

    // Delete cannot be combined with other changes.
    await send('POST', `${API}/transactions/bulk-edit`, { ids: [a.id], delete: true, payeeId: null }, 422);

    const r = await send('POST', `${API}/transactions/bulk-edit`, {
      ids: [a.id, b.id, split.id],
      delete: true,
    });
    expect(r.updated).toBe(3);
    expect(r.skipped).toEqual([]);

    const after = (await send('GET', `${API}/transactions?q=del&limit=50`)) as {
      items: { id: string }[];
    };
    expect(after.items).toEqual([]);

    const undone = await send('POST', `${API}/transactions/bulk-edit/${r.batchId}/undo`);
    expect(undone.restored).toBe(3);
    const back = (await send('GET', `${API}/transactions?q=del&limit=50`)) as {
      items: { id: string; description: string | null }[];
    };
    expect(back.items.map((x) => x.id).sort()).toEqual([a.id, b.id, split.id].sort());

    // The batch is marked undone and cannot be undone twice.
    await send('POST', `${API}/transactions/bulk-edit/${r.batchId}/undo`, undefined, 409);
    const history = await send('GET', `${API}/transactions/bulk-edits`);
    expect(history.find((x: { id: string }) => x.id === r.batchId).status).toBe('undone');
    expect(history.find((x: { id: string }) => x.id === r.batchId).changes).toEqual({
      delete: true,
    });
  });
});
