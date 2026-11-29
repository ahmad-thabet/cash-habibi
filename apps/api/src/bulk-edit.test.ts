import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// #101: bulk edit with undo. Fake data only.
let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';
const send = async (method: string, url: string, body?: unknown, status = 200) => {
  const r = await c.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
};

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await send(
    'POST',
    `${API}/auth/setup`,
    {
      email: 'bulk@example.com',
      password: 'correct horse battery',
      displayName: 'B',
      baseCurrency: 'USD',
      timezone: 'UTC',
    },
    201,
  );
});
afterAll(async () => env.close());

describe('bulk edit (#101)', () => {
  it('edits many, skips splits, undoes, and never overwrites a row edited since', async () => {
    const acc = await send(
      'POST',
      `${API}/accounts`,
      {
        name: 'Fake Bank',
        type: 'checking',
        currency: 'USD',
        openingBalance: '0',
        openingDate: '2026-01-01',
      },
      201,
    );
    const cat = (n: string) => send('POST', `${API}/categories`, { name: n, kind: 'expense' }, 201);
    const food = await cat('Fake Food');
    const fun = await cat('Fake Fun');
    const tag = await send('POST', `${API}/tags`, { name: 'fake-tag' }, 201);
    const tx = (amount: string, extra: object = {}) =>
      send(
        'POST',
        `${API}/transactions`,
        { accountId: acc.id, postedDate: '2026-02-01', amount, ...extra },
        201,
      );
    const a = await tx('-100', { categoryId: food.id });
    const b = await tx('-200');
    const split = await tx('-300', {
      splits: [
        { categoryId: food.id, amount: '-100' },
        { categoryId: fun.id, amount: '-200' },
      ],
    });

    const r = await send('POST', `${API}/transactions/bulk-edit`, {
      ids: [a.id, b.id, split.id],
      categoryId: fun.id,
      addTagIds: [tag.id],
    });
    expect(r.updated).toBe(2);
    expect(r.skipped).toEqual([{ id: split.id, reason: 'split' }]);
    const get = (id: string) => send('GET', `${API}/transactions/${id}`);
    expect((await get(a.id)).categoryId).toBe(fun.id);
    expect((await get(b.id)).tagIds).toEqual([tag.id]);
    expect((await get(a.id)).amount).toBe('-100'); // amounts are never touched

    // b is edited by hand afterwards: undo must skip it, restore a.
    await send('PATCH', `${API}/transactions/${b.id}`, { notes: 'edited later' });
    const u = await send('POST', `${API}/transactions/bulk-edit/${r.batchId}/undo`);
    expect(u.restored).toBe(1);
    expect(u.skipped).toEqual([{ id: b.id, reason: 'editedSince' }]);
    expect((await get(a.id)).categoryId).toBe(food.id);
    expect((await get(a.id)).tagIds).toEqual([]);
    expect((await get(b.id)).categoryId).toBe(fun.id);
    await send('POST', `${API}/transactions/bulk-edit/${r.batchId}/undo`, undefined, 409);
    const list = await send('GET', `${API}/transactions/bulk-edits`);
    expect(list[0]).toMatchObject({ id: r.batchId, status: 'undone', updated: 2, skipped: 1 });
  });

  it('enforces the cap, empty changes and unknown references', async () => {
    const ids = Array.from({ length: 501 }, () => '019f0000-0000-7000-8000-000000000000');
    await send('POST', `${API}/transactions/bulk-edit`, { ids, payeeId: null }, 400);
    await send('POST', `${API}/transactions/bulk-edit`, { ids: [ids[0]] }, 422);
    await send('POST', `${API}/transactions/bulk-edit`, { ids: [ids[0]], categoryId: ids[0] }, 422);
  });
});
