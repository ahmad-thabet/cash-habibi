import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import { formatMinor, parseMajor } from '../money';
import { buttonClass, Field } from './Field';
import { useAccounts, useDigits } from './data';

interface Occ { id: string; scheduledPaymentId: string; dueDate: string; expectedAmount: string; currency: string; status: string; needsReview: boolean; actualAmount: string | null; difference: string | null }
interface Rule { id: string; name: string; direction: string; amount: string; currency: string; frequency: string; isActive: boolean }
interface Totals { byCurrency: { currency: string; total: string }[]; converted: string | null; missingRates: string[] }
interface Upcoming { baseCurrency: string; weeks: { weekStart: string; items: Occ[]; totals: Totals }[]; totals: Totals }
interface Overdue { baseCurrency: string; items: Occ[]; totals: Totals }

const btn = 'rounded-md border border-slate-300 px-2 py-0.5 text-xs dark:border-slate-700';

export function ScheduledPage() {
  const qc = useQueryClient();
  const accounts = useAccounts();
  const digits = useDigits();
  const [error, setError] = useState<string | null>(null);
  const rules = useQuery({ queryKey: ['rules'], queryFn: () => api<Rule[]>('GET', '/scheduled-payments') });
  const upcoming = useQuery({ queryKey: ['upcoming'], queryFn: () => api<Upcoming>('GET', '/occurrences/upcoming?days=30') });
  const overdue = useQuery({ queryKey: ['overdue'], queryFn: () => api<Overdue>('GET', '/occurrences/overdue') });
  const review = useQuery({ queryKey: ['needs-review'], queryFn: () => api<Occ[]>('GET', '/occurrences/needs-review') });
  const ruleName = new Map((rules.data ?? []).map((r) => [r.id, r]));

  const refresh = async () => { for (const k of ['rules', 'upcoming', 'overdue', 'needs-review', 'dashboard', 'accounts', 'balance', 'transactions']) await qc.invalidateQueries({ queryKey: [k] }); };
  const onError = (e: unknown) => setError(e instanceof ApiError ? e.message : 'Failed');
  const act = useMutation({ mutationFn: (v: { path: string; body?: unknown }) => api('POST', v.path, v.body ?? {}), onSuccess: async () => { setError(null); await refresh(); }, onError });
  const create = useMutation({ mutationFn: (b: unknown) => api('POST', '/scheduled-payments', b), onSuccess: async () => { setError(null); await refresh(); }, onError });

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const acc = (accounts.data ?? []).find((a) => a.id === f.get('accountId'));
    if (!acc) return setError('Choose an account');
    const amount = parseMajor(String(f.get('amount')), digits(acc.currency));
    if (amount === null || amount === '0' || amount.startsWith('-')) return setError(`Amount must be positive with at most ${digits(acc.currency)} decimals`);
    create.mutate({
      name: f.get('name'), direction: f.get('direction'), amount, currency: acc.currency, accountId: acc.id, frequency: f.get('frequency'),
      startDate: f.get('startDate'), weekendAdjustment: f.get('weekendAdjustment'), isEstimate: f.get('isEstimate') === 'on',
    });
  };

  const money = (o: Occ) => `${formatMinor(o.expectedAmount, digits(o.currency))} ${o.currency}`;
  const total = (t: Totals, base: string) => `${t.byCurrency.map((x) => `${formatMinor(x.total, digits(x.currency))} ${x.currency}`).join(', ')}${t.converted !== null && t.byCurrency.some((x) => x.currency !== base) ? ` (≈ ${formatMinor(t.converted, digits(base))} ${base})` : ''}`;
  const row = (o: Occ, actions: 'pending' | 'review') => (
    <li key={o.id} className="flex items-center justify-between gap-2 py-2">
      <div><div>{ruleName.get(o.scheduledPaymentId)?.name ?? 'Payment'}</div><div className="text-xs text-slate-500">due {o.dueDate}</div></div>
      <div className="flex items-center gap-2">
        <span className="tabular-nums">{money(o)}</span>
        {actions === 'pending' ? (<>
          <button className={btn} onClick={() => act.mutate({ path: `/occurrences/${o.id}/pay` })}>Mark paid</button>
          <button className={btn} onClick={() => { const reason = window.prompt('Reason for skipping'); if (reason) act.mutate({ path: `/occurrences/${o.id}/skip`, body: { reason } }); }}>Skip</button>
        </>) : (<>
          <button className={btn} onClick={() => act.mutate({ path: `/occurrences/${o.id}/confirm` })}>Confirm</button>
          <button className={btn} onClick={() => act.mutate({ path: `/occurrences/${o.id}/unlink` })}>Undo</button>
        </>)}
      </div>
    </li>
  );
  const sel = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900';

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Scheduled payments</h1>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}

      {(review.data?.length ?? 0) > 0 && (
        <section><h2 className="mb-1 font-medium text-amber-700">Needs review ({review.data!.length})</h2>
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">{review.data!.map((o) => row(o, 'review'))}</ul></section>
      )}
      {overdue.data && overdue.data.items.length > 0 && (
        <section><h2 className="mb-1 font-medium text-red-700">Overdue ({overdue.data.items.length}) · {total(overdue.data.totals, overdue.data.baseCurrency)}</h2>
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">{overdue.data.items.map((o) => row(o, 'pending'))}</ul></section>
      )}
      <section><h2 className="mb-1 font-medium">Upcoming, next 30 days</h2>
        {upcoming.data?.weeks.length === 0 && <p className="text-slate-500">Nothing due.</p>}
        {upcoming.data?.weeks.map((w) => (
          <div key={w.weekStart} className="mb-3">
            <div className="text-xs text-slate-500">Week of {w.weekStart} · {total(w.totals, upcoming.data!.baseCurrency)}</div>
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">{w.items.map((o) => row(o, 'pending'))}</ul>
          </div>
        ))}
      </section>
      <section><h2 className="mb-1 font-medium">Rules</h2>
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {(rules.data ?? []).map((r) => <li key={r.id} className="flex justify-between py-2"><span>{r.name} <span className="text-xs text-slate-500">{r.frequency}{r.isActive ? '' : ' (inactive)'}</span></span><span className="tabular-nums">{r.direction === 'expense' ? '-' : '+'}{formatMinor(r.amount, digits(r.currency))} {r.currency}</span></li>)}
          {rules.data?.length === 0 && <li className="py-2 text-slate-500">No rules yet.</li>}
        </ul>
      </section>
      <form onSubmit={submit} className="space-y-3 rounded-md border border-slate-200 p-4 dark:border-slate-800">
        <h2 className="font-medium">Add scheduled payment</h2>
        <Field label="Name" name="name" required maxLength={100} />
        <label className="block text-sm font-medium">Direction<select name="direction" className={sel}><option value="expense">Expense</option><option value="income">Income</option></select></label>
        <Field label="Amount" name="amount" inputMode="decimal" required />
        <label className="block text-sm font-medium">Account<select name="accountId" required className={sel}>{(accounts.data ?? []).filter((a) => a.valuationMode === 'transactions' && !a.isArchived).map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}</select></label>
        <label className="block text-sm font-medium">Repeats<select name="frequency" defaultValue="monthly" className={sel}>{['once', 'daily', 'weekly', 'monthly', 'yearly'].map((x) => <option key={x}>{x}</option>)}</select></label>
        <Field label="First due date" name="startDate" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} />
        <label className="block text-sm font-medium">If it falls on a weekend<select name="weekendAdjustment" className={sel}><option value="none">Keep the date</option><option value="previous_business_day">Move to the previous business day</option><option value="next_business_day">Move to the next business day</option></select></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="isEstimate" /> Amount is an estimate</label>
        <button className={buttonClass} disabled={create.isPending}>Add</button>
      </form>
    </div>
  );
}
