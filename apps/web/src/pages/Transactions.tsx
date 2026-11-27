import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import { formatMinor, parseMajor } from '../money';
import { buttonClass, Field } from './Field';
import { useAccounts, useCategories, useDigits, type Tx } from './data';

interface Page { items: Tx[]; nextCursor: string | null }

export function TransactionsPage() {
  const accounts = useAccounts();
  const categories = useCategories();
  const digits = useDigits();
  const qc = useQueryClient();
  const [accountId, setAccountId] = useState('');
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);
  const list = useInfiniteQuery({
    queryKey: ['transactions', accountId, q],
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (accountId) p.set('accountId', accountId);
      if (q) p.set('q', q);
      if (pageParam) p.set('cursor', pageParam);
      return api<Page>('GET', `/transactions?${p}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const refresh = async () => { for (const k of ['transactions', 'accounts', 'balance', 'dashboard']) await qc.invalidateQueries({ queryKey: [k] }); };
  const create = useMutation({
    mutationFn: (b: unknown) => api('POST', '/transactions', b),
    onSuccess: async () => { setError(null); await refresh(); },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Failed'),
  });
  const del = useMutation({ mutationFn: (id: string) => api('DELETE', `/transactions/${id}`), onSuccess: refresh });

  const accName = new Map((accounts.data ?? []).map((a) => [a.id, a.name]));
  const catName = new Map((categories.data ?? []).map((c) => [c.id, c.name]));
  const txAccounts = (accounts.data ?? []).filter((a) => a.valuationMode === 'transactions' && !a.isArchived);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const acc = txAccounts.find((a) => a.id === f.get('accountId'));
    if (!acc) return setError('Choose an account');
    const amt = parseMajor(String(f.get('amount')), digits(acc.currency));
    if (amt === null || amt === '0') return setError(`Amount must be a non-zero number with at most ${digits(acc.currency)} decimals`);
    const kind = f.get('direction');
    create.mutate({
      accountId: acc.id, amount: kind === 'in' ? amt.replace('-', '') : '-' + amt.replace('-', ''),
      postedDate: f.get('postedDate'), description: f.get('description') || null, categoryId: f.get('categoryId') || null,
    });
  };
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const sel = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900';

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Transactions</h1>
      <div className="flex flex-wrap gap-3">
        <select aria-label="Filter by account" value={accountId} onChange={(e) => setAccountId(e.target.value)} className={sel + ' max-w-xs'}>
          <option value="">All accounts</option>
          {(accounts.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <input aria-label="Search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} className={sel + ' max-w-xs'} />
      </div>
      <ul className="divide-y divide-slate-200 dark:divide-slate-800">
        {items.map((t) => (
          <li key={t.id} className="flex items-center justify-between py-2">
            <div>
              <div>{t.description ?? (t.transferId ? `Transfer (${t.transferRole})` : 'Transaction')}</div>
              <div className="text-xs text-slate-500">{t.postedDate} · {accName.get(t.accountId)} · {t.categoryId ? catName.get(t.categoryId) : t.splits.length ? 'Split' : t.transferId ? 'Transfer' : 'Uncategorised'}</div>
            </div>
            <div className="flex items-center gap-3">
              <span className={`tabular-nums ${t.amount.startsWith('-') ? '' : 'text-emerald-700'}`}>{formatMinor(t.amount, digits(t.currency))} {t.currency}</span>
              <button onClick={() => del.mutate(t.id)} className="text-xs text-slate-500 underline" aria-label={`Delete ${t.description ?? 'transaction'}`}>Delete</button>
            </div>
          </li>
        ))}
        {!list.isPending && items.length === 0 && <li className="py-2 text-slate-500">No transactions.</li>}
      </ul>
      {list.hasNextPage && <button onClick={() => list.fetchNextPage()} className="rounded-md border border-slate-300 px-3 py-1 text-sm dark:border-slate-700">Load more</button>}
      <form onSubmit={submit} className="space-y-3 rounded-md border border-slate-200 p-4 dark:border-slate-800">
        <h2 className="font-medium">Add transaction</h2>
        <label className="block text-sm font-medium">Account
          <select name="accountId" required className={sel}>{txAccounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}</select>
        </label>
        <label className="block text-sm font-medium">Type
          <select name="direction" className={sel}><option value="out">Expense</option><option value="in">Income</option></select>
        </label>
        <Field label="Amount" name="amount" inputMode="decimal" required />
        <Field label="Date" name="postedDate" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} />
        <Field label="Description" name="description" maxLength={500} />
        <label className="block text-sm font-medium">Category
          <select name="categoryId" className={sel}><option value="">None</option>{(categories.data ?? []).filter((c) => !c.parentId || true).map((c) => <option key={c.id} value={c.id}>{c.name} ({c.kind})</option>)}</select>
        </label>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <button className={buttonClass} disabled={create.isPending}>Add transaction</button>
      </form>
    </div>
  );
}
