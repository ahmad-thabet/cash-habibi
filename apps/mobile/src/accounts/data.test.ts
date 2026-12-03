import { describe, expect, it } from 'vitest';

import type { ApiClient } from '@cash-habibi/api-client';

import { fetchAccountsData, parseDashboard } from './data';

// Invented payload in the shape of GET /api/v1/dashboard.
const payload = {
  asOf: '2026-12-03',
  baseCurrency: 'JOD',
  netWorth: '987654321098',
  missingRates: [],
  accounts: [
    {
      accountId: 'a1',
      name: 'Everyday',
      type: 'checking',
      currency: 'JOD',
      balance: '123456789012',
      includeInNetWorth: true,
    },
    {
      accountId: 'a2',
      name: 'Savings',
      type: 'savings',
      currency: 'USD',
      balance: '-5000',
      includeInNetWorth: true,
    },
    {
      accountId: 'a3',
      name: 'Watchlist',
      type: 'investment',
      currency: 'EUR',
      balance: null,
      includeInNetWorth: false,
    },
  ],
};

describe('parseDashboard', () => {
  it('parses balances as exact integer minor units', () => {
    const data = parseDashboard(payload);
    expect(data.accounts).toHaveLength(3);
    expect(data.accounts[0].balance).toEqual({ amount: 123456789012n, currency: 'JOD' });
    expect(data.accounts[1].balance).toEqual({ amount: -5000n, currency: 'USD' });
    expect(data.accounts[2].balance).toBeNull();
    expect(data.accounts[2].includeInNetWorth).toBe(false);
  });

  it('parses the converted total in the base currency', () => {
    const data = parseDashboard(payload);
    expect(data.total).toEqual({ amount: 987654321098n, currency: 'JOD' });
    expect(data.asOf).toBe('2026-12-03');
    expect(data.baseCurrency).toBe('JOD');
  });

  it('keeps a null total and the missing-rate list when conversion was impossible', () => {
    const data = parseDashboard({ ...payload, netWorth: null, missingRates: ['EUR'] });
    expect(data.total).toBeNull();
    expect(data.missingRates).toEqual(['EUR']);
  });

  it('rejects a payload without the fields it relies on', () => {
    expect(() => parseDashboard(null)).toThrow('Bad dashboard payload');
    expect(() => parseDashboard({ accounts: [] })).toThrow('Bad dashboard payload');
  });
});

describe('fetchAccountsData', () => {
  it('reads the dashboard endpoint through the authed client', async () => {
    const calls: string[] = [];
    const client = {
      get: async <T,>(path: string): Promise<T> => {
        calls.push(path);
        return payload as T;
      },
    } as unknown as ApiClient;
    const data = await fetchAccountsData(client);
    expect(calls).toEqual(['/dashboard']);
    expect(data.accounts[0].name).toBe('Everyday');
  });
});
