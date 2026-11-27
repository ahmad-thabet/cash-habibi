import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import { formatMinor, parseMajor } from '../money';
import { buttonClass, Field } from './Field';
import { useAccounts, useCurrencies, useDigits } from './data';

const TYPES = ['cash', 'checking', 'savings', 'credit_card', 'brokerage', 'crypto', 'loan', 'mortgage', 'property', 'vehicle', 'precious_metal', 'other_asset', 'other_liability'];

export function AccountsPage() {
  const accounts = useAccounts();
  const currencies = useCurrencies();
  const digits = useDigits();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [type, setType] = useState('checking');
  const create = useMutation({
    mutationFn: (b: unknown) => api('POST', '/accounts', b),
    onSuccess: async () => { setError(null); await qc.invalidateQueries({ queryKey: ['accounts'] }); await qc.invalidateQueries({ queryKey: ['dashboard'] }); },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Failed'),
  });
  const archive = useMutation({
    mutationFn: (v: { id: string; isArchived: boolean }) => api('PATCH', `/accounts/${v.id}`, { isArchived: v.isArchived }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['accounts'] }),
  });

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const currency = String(f.get('currency'));
    const opening = parseMajor(String(f.get('openingBalance') || '0'), digits(currency));
    if (opening === null) return setError(`Opening balance must be a number with at most ${digits(currency)} decimals`);
    create.mutate({ name: f.get('name'), type, currency, openingBalance: opening, openingDate: f.get('openingDate') });
  };

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Accounts</h1>
      {accounts.isPending ? <p>Loading…</p> : (
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {(accounts.data ?? []).map((a) => <AccountRow key={a.id} a={a} onArchive={() => archive.mutate({ id: a.id, isArchived: !a.isArchived })} />)}
          {accounts.data?.length === 0 && <li className="py-2 text-slate-500">No accounts yet.</li>}
        </ul>
      )}
      <form onSubmit={submit} className="space-y-3 rounded-md border border-slate-200 p-4 dark:border-slate-800">
        <h2 className="font-medium">Add account</h2>
        <Field label="Name" name="name" required maxLength={100} />
        <label className="block text-sm font-medium">Type
          <select value={type} onChange={(e) => setType(e.target.value)} className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900">
            {TYPES.map((t) => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}
          </select>
        </label>
        <label className="block text-sm font-medium">Currency
          <select name="currency" defaultValue="JOD" className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900">
            {(currencies.data ?? []).map((c) => <option key={c.code} value={c.code}>{c.code} {c.name}</option>)}
          </select>
        </label>
        <Field label="Opening balance" name="openingBalance" inputMode="decimal" defaultValue="0" />
        <Field label="Opening date" name="openingDate" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} />
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <button className={buttonClass} disabled={create.isPending}>Add account</button>
      </form>
    </div>
  );
}

function AccountRow({ a, onArchive }: { a: { id: string; name: string; type: string; currency: string; isArchived: boolean }; onArchive: () => void }) {
  const digits = useDigits();
  const bal = useQuery({ queryKey: ['balance', a.id], queryFn: () => api<{ balance: string | null }>('GET', `/accounts/${a.id}/balance`) });
  return (
    <li className="flex items-center justify-between py-2">
      <div><div className={a.isArchived ? 'text-slate-400 line-through' : ''}>{a.name}</div><div className="text-xs text-slate-500">{a.type.replace('_', ' ')} · {a.currency}</div></div>
      <div className="flex items-center gap-3">
        <span className="tabular-nums">{bal.data?.balance == null ? 'n/a' : formatMinor(bal.data.balance, digits(a.currency))}</span>
        <button onClick={onArchive} className="text-xs text-slate-500 underline">{a.isArchived ? 'Restore' : 'Archive'}</button>
      </div>
    </li>
  );
}
