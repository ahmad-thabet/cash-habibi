import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, upload } from '../api';
import { formatMinor, parseMajor, effectiveRate } from '../money';
import { buttonClass, Field } from './Field';
import { useAccounts, useCategories, useDigits, type Tx } from './data';

interface Page { items: Tx[]; nextCursor: string | null }
interface Att { id: string; filename: string; mime: string; sizeBytes: number }

const sel = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900';

/** Attachment list, upload and delete for one transaction row. */
function Attachments({ txId }: { txId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['attachments', txId], queryFn: () => api<Att[]>('GET', `/transactions/${txId}/attachments`) });
  const done = async () => { setError(null); await qc.invalidateQueries({ queryKey: ['attachments', txId] }); };
  const onError = (e: unknown) => setError(e instanceof ApiError ? e.message : t('failed'));
  const up = useMutation({
    mutationFn: (file: File) => { const f = new FormData(); f.set('file', file); return upload(`/transactions/${txId}/attachments`, f); },
    onSuccess: done,
    onError,
  });
  const del = useMutation({ mutationFn: (id: string) => api('DELETE', `/attachments/${id}`), onSuccess: done, onError });
  return (
    <div className="mt-2 space-y-1 rounded-md border border-slate-200 p-3 text-sm dark:border-slate-800">
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <ul className="space-y-1">
        {(list.data ?? []).map((a) => (
          <li key={a.id} className="flex items-center justify-between gap-2">
            <a className="underline" href={`/api/v1/attachments/${a.id}`}>{a.filename}</a>
            <button className="text-xs text-slate-500 underline" aria-label={t('deleteItem', { name: a.filename })} onClick={() => del.mutate(a.id)}>{t('delete')}</button>
          </li>
        ))}
        {list.data?.length === 0 && <li className="text-slate-500">{t('noAttachments')}</li>}
      </ul>
      <label className="block text-sm font-medium">{t('attachFile')}
        <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" className="mt-1 block w-full text-sm" disabled={up.isPending}
          onChange={(e) => { const f = e.target.files?.[0]; if (f) up.mutate(f); e.target.value = ''; }} />
      </label>
    </div>
  );
}

export function TransactionsPage() {
  const { t } = useTranslation();
  const accounts = useAccounts();
  const categories = useCategories();
  const digits = useDigits();
  const qc = useQueryClient();
  const [accountId, setAccountId] = useState('');
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [openAtt, setOpenAtt] = useState<string | null>(null);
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
    onError: (e) => setError(e instanceof ApiError ? e.message : t('failed')),
  });
  const del = useMutation({ mutationFn: (id: string) => api('DELETE', `/transactions/${id}`), onSuccess: refresh });
  const transfer = useMutation({
    mutationFn: (b: unknown) => api('POST', '/transfers', b),
    onSuccess: async () => { setError(null); await refresh(); },
    onError: (e) => setError(e instanceof ApiError ? e.message : t('failed')),
  });

  const accName = new Map((accounts.data ?? []).map((a) => [a.id, a.name]));
  const catName = new Map((categories.data ?? []).map((c) => [c.id, c.name]));
  const txAccounts = (accounts.data ?? []).filter((a) => a.valuationMode === 'transactions' && !a.isArchived);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const acc = txAccounts.find((a) => a.id === f.get('accountId'));
    if (!acc) return setError(t('chooseAccount'));
    const amt = parseMajor(String(f.get('amount')), digits(acc.currency));
    if (amt === null || amt === '0') return setError(t('amountInvalid', { digits: digits(acc.currency) }));
    const kind = f.get('direction');
    create.mutate({
      accountId: acc.id, amount: kind === 'in' ? amt.replace('-', '') : '-' + amt.replace('-', ''),
      postedDate: f.get('postedDate'), description: f.get('description') || null, categoryId: f.get('categoryId') || null,
    });
  };
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  const submitTransfer = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const from = txAccounts.find((a) => a.id === f.get('fromAccountId'));
    const to = txAccounts.find((a) => a.id === f.get('toAccountId'));
    if (!from || !to) return setError(t('chooseAccount'));
    if (from.id === to.id) return setError(t('sameAccount'));
    const out = parseMajor(String(f.get('outAmount')), digits(from.currency));
    if (out === null || out === '0' || out.startsWith('-')) return setError(t('amountPositive', { digits: digits(from.currency) }));
    const inAmt = parseMajor(String(f.get('inAmount')), digits(to.currency));
    if (inAmt === null || inAmt === '0' || inAmt.startsWith('-')) return setError(t('amountPositive', { digits: digits(to.currency) }));
    const feeRaw = String(f.get('feeAmount') ?? '').trim();
    let fee: string | undefined;
    if (feeRaw) {
      const p = parseMajor(feeRaw, digits(from.currency));
      if (p === null || p.startsWith('-')) return setError(t('amountPositive', { digits: digits(from.currency) }));
      fee = p;
    }
    transfer.mutate({
      fromAccountId: from.id, toAccountId: to.id, postedDate: f.get('transferDate'),
      outAmount: out, inAmount: inAmt,
      ...(from.currency !== to.currency ? { fxRate: effectiveRate(out, digits(from.currency), inAmt, digits(to.currency)) } : {}),
      ...(fee && fee !== '0' ? { feeAmount: fee } : {}),
      description: String(f.get('transferDescription') ?? '') || null,
    }, { onSuccess: () => form.reset() });
  };

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">{t('transactionsTitle')}</h1>
      <div className="flex flex-wrap gap-3">
        <select aria-label={t('filterByAccount')} value={accountId} onChange={(e) => setAccountId(e.target.value)} className={sel + ' max-w-xs'}>
          <option value="">{t('allAccounts')}</option>
          {(accounts.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <input aria-label={t('search')} placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} className={sel + ' max-w-xs'} />
      </div>
      <ul className="divide-y divide-slate-200 dark:divide-slate-800">
        {items.map((tx) => (
          <li key={tx.id} className="py-2">
            <div className="flex items-center justify-between">
              <div>
                <div>{tx.description ?? (tx.transferId ? t('transferRole', { role: tx.transferRole }) : t('transaction'))}</div>
                <div className="text-xs text-slate-500">{tx.postedDate} · {accName.get(tx.accountId)} · {tx.categoryId ? catName.get(tx.categoryId) : tx.splits.length ? t('split') : tx.transferId ? t('transfer') : t('uncategorised')}</div>
              </div>
              <div className="flex items-center gap-3">
                <span className={`tabular-nums ${tx.amount.startsWith('-') ? '' : 'text-emerald-700'}`}>{formatMinor(tx.amount, digits(tx.currency))} {tx.currency}</span>
                <button onClick={() => setOpenAtt(openAtt === tx.id ? null : tx.id)} className="text-xs text-slate-500 underline" aria-expanded={openAtt === tx.id} aria-label={t('attachmentsFor', { name: tx.description ?? t('transaction') })}>{t('attachments')}</button>
                <button onClick={() => del.mutate(tx.id)} className="text-xs text-slate-500 underline" aria-label={t('deleteItem', { name: tx.description ?? t('transaction') })}>{t('delete')}</button>
              </div>
            </div>
            {openAtt === tx.id && <Attachments txId={tx.id} />}
          </li>
        ))}
        {!list.isPending && items.length === 0 && <li className="py-2 text-slate-500">{t('noTransactions')}</li>}
      </ul>
      {list.hasNextPage && <button onClick={() => list.fetchNextPage()} className="rounded-md border border-slate-300 px-3 py-1 text-sm dark:border-slate-700">{t('loadMore')}</button>}
      <form onSubmit={submit} className="space-y-3 rounded-md border border-slate-200 p-4 dark:border-slate-800">
        <h2 className="font-medium">{t('addTransaction')}</h2>
        <label className="block text-sm font-medium">{t('account')}
          <select name="accountId" required className={sel}>{txAccounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}</select>
        </label>
        <label className="block text-sm font-medium">{t('type')}
          <select name="direction" className={sel}><option value="out">{t('expense')}</option><option value="in">{t('income')}</option></select>
        </label>
        <Field label={t('amount')} name="amount" inputMode="decimal" required />
        <Field label={t('date')} name="postedDate" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} />
        <Field label={t('description')} name="description" maxLength={500} />
        <label className="block text-sm font-medium">{t('category')}
          <select name="categoryId" className={sel}><option value="">{t('none')}</option>{(categories.data ?? []).filter((c) => !c.parentId || true).map((c) => <option key={c.id} value={c.id}>{c.name} ({c.kind})</option>)}</select>
        </label>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <button className={buttonClass} disabled={create.isPending}>{t('addTransaction')}</button>
      </form>
      <form onSubmit={submitTransfer} className="space-y-3 rounded-md border border-slate-200 p-4 dark:border-slate-800">
        <h2 className="font-medium">{t('transferTitle')}</h2>
        <label className="block text-sm font-medium">{t('fromAccount')}
          <select name="fromAccountId" required className={sel}>{txAccounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}</select>
        </label>
        <label className="block text-sm font-medium">{t('toAccount')}
          <select name="toAccountId" required className={sel}>{txAccounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}</select>
        </label>
        <Field label={t('amountSent')} name="outAmount" inputMode="decimal" required />
        <Field label={t('amountReceived')} name="inAmount" inputMode="decimal" required />
        <Field label={t('feeOptional')} name="feeAmount" inputMode="decimal" hint={t('transferFeeNote')} />
        <Field label={t('date')} name="transferDate" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} />
        <Field label={t('description')} name="transferDescription" maxLength={500} />
        <button className={buttonClass} disabled={transfer.isPending}>{t('addTransfer')}</button>
      </form>
    </div>
  );
}
