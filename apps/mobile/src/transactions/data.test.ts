import { describe, expect, it } from 'vitest';

import type { ApiClient } from '@cash-habibi/api-client';

import { fetchLookups, fetchTransactionsPage } from './data';

function stubClient(handler: (path: string) => unknown): ApiClient {
  return { get: async <T,>(path: string): Promise<T> => handler(path) as T } as unknown as ApiClient;
}

describe('fetchTransactionsPage', () => {
  it('passes the built filter query to the client', async () => {
    const page = { items: [], nextCursor: 'next-1' };
    const client = stubClient(() => page);
    const result = await fetchTransactionsPage(client, { search: 'tea', accountId: 'a1' }, 'cur-9');
    expect(result).toBe(page);
  });
});

describe('fetchLookups', () => {
  it('maps payees and categories by id', async () => {
    const client = stubClient((path) =>
      path === '/payees'
        ? [{ id: 'p1', name: 'Corner Bakery', defaultCategoryId: null }]
        : [{ id: 'c1', parentId: null, name: 'Groceries', kind: 'expense' }],
    );
    const lookups = await fetchLookups(client);
    expect(lookups.payees).toEqual({ p1: 'Corner Bakery' });
    expect(lookups.categories).toEqual({ c1: 'Groceries' });
  });
});
