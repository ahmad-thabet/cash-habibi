import type { ApiClient } from '@cash-habibi/api-client';
import { money, type Money } from '@cash-habibi/core';

/**
 * #438: the accounts screen reads GET /api/v1/dashboard, the same payload the web
 * dashboard uses. The server computes net worth there with the shared conversion rule
 * (as-of-date rates, seeded pegs), so the mobile total matches the web by construction.
 */

export interface AccountBalance {
  accountId: string;
  name: string;
  type: string;
  currency: string;
  /** Integer minor units; null when the account has no valuation as of today. */
  balance: Money | null;
  includeInNetWorth: boolean;
}

export interface AccountsData {
  asOf: string;
  baseCurrency: string;
  /** Sum of includeInNetWorth accounts in baseCurrency; null when a rate is missing. */
  total: Money | null;
  missingRates: string[];
  accounts: AccountBalance[];
}

/** The dashboard route is untyped in the OpenAPI snapshot, so validate the parts we read. */
export function parseDashboard(json: unknown): AccountsData {
  if (typeof json !== 'object' || json === null) throw new Error('Bad dashboard payload');
  const raw = json as Record<string, unknown>;
  if (typeof raw.asOf !== 'string' || typeof raw.baseCurrency !== 'string')
    throw new Error('Bad dashboard payload');
  const base = raw.baseCurrency;
  const accounts: AccountBalance[] = (Array.isArray(raw.accounts) ? raw.accounts : []).map((a) => {
    const r = a as Record<string, unknown>;
    return {
      accountId: String(r.accountId),
      name: String(r.name),
      type: String(r.type),
      currency: String(r.currency),
      balance: typeof r.balance === 'string' ? money(BigInt(r.balance), String(r.currency)) : null,
      includeInNetWorth: r.includeInNetWorth === true,
    };
  });
  return {
    asOf: raw.asOf,
    baseCurrency: base,
    total: typeof raw.netWorth === 'string' ? money(BigInt(raw.netWorth), base) : null,
    missingRates: Array.isArray(raw.missingRates) ? raw.missingRates.map(String) : [],
    accounts,
  };
}

export async function fetchAccountsData(client: ApiClient): Promise<AccountsData> {
  return parseDashboard(await client.get('/dashboard'));
}
