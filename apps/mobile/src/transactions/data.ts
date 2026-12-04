import type { ApiClient, paths } from '@cash-habibi/api-client';

import type { Lookups } from './display';
import { transactionsQuery, type TransactionFilters, type TransactionItem } from './grouping';

/** #439: API reads for the transactions screens. */

export interface TransactionsPage {
  items: TransactionItem[];
  nextCursor: string | null;
}

export function fetchTransactionsPage(
  client: ApiClient,
  filters: TransactionFilters,
  cursor?: string,
): Promise<TransactionsPage> {
  return client.get<TransactionsPage>(transactionsQuery(filters, cursor));
}

type PayeeList = paths['/api/v1/payees']['get']['responses']['200']['content']['application/json'];
type CategoryList =
  paths['/api/v1/categories']['get']['responses']['200']['content']['application/json'];

/** id-to-name maps for payees and categories, fetched together and cached. */
export async function fetchLookups(client: ApiClient): Promise<Lookups> {
  const [payees, categories] = await Promise.all([
    client.get<PayeeList>('/payees'),
    client.get<CategoryList>('/categories'),
  ]);
  return {
    payees: Object.fromEntries(payees.map((p) => [p.id, p.name])),
    categories: Object.fromEntries(categories.map((c) => [c.id, c.name])),
  };
}

export function fetchTransaction(client: ApiClient, id: string): Promise<TransactionItem> {
  return client.get<TransactionItem>(`/transactions/${id}`);
}

export type Attachment =
  paths['/api/v1/transactions/{id}/attachments']['get']['responses']['200']['content']['application/json'][number];

export function fetchAttachments(client: ApiClient, id: string): Promise<Attachment[]> {
  return client.get<Attachment[]>(`/transactions/${id}/attachments`);
}
