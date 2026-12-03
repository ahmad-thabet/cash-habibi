import type { ApiClient } from '@cash-habibi/api-client';

import type { AddRequest } from './add-form';

/** #440: submit the validated quick-add. No optimistic writes; the server's result shows. */
export async function submitAdd(client: ApiClient, req: AddRequest): Promise<void> {
  if (req.type === 'transaction') await client.post('/transactions', req.body);
  else await client.post('/transfers', req.body);
}
