import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import { formatMinor, parseMajor } from '../money';
import { useAccounts, useCategories, useDigits } from './data';

interface NwPoint { asOf: string; netWorth: string | null; missingRates: string[]; unpricedPositions: number }
interface Flow { incomplete: boolean; missingRates: string[]; totals: { income: string; expense: string; net: string }; months: { month: string; income: string; expense: string; net: string }[] }
interface Spend { total: string; incomplete: boolean; missingRates: string[]; items: { key: string | null; name: string; parentId?: string | null; own: string; total: string }[] }
interface BudgetRep { budgets: { id: string; categoryId: string; currency: string; amount: string; rollover: boolean; incomplete: boolean; months: { month: string; amount: string; carryIn: string; available: string; spent: string; remaining: string }[] }[] }
interface Recon { accountId: string; name: string; currency: string; latest: { id: string; asOf: string; asserted: string; computed: string | null; difference: string | null } | null }

const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const box = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-700 dark:bg-slate-900';
const btn = 'rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white';

export function ReportsPage() {
  const qc = useQueryClient();
  const digits = useDigits();
  const accounts = useAccounts();
  const categories = useCategories();
  const [from, setFrom] = useState(daysAgo(90));
  const [to, setTo] = useState(today());
  const [groupBy, setGroupBy] = useState<'category' | 'month' | 'tag' | 'payee'>('category');
  const [error, setError] = useState<string | null>(null);
  const range = `from=${from}&to=${to}`;
  const nw = useQuery({ queryKey: ['rep-nw', from, to], queryFn: () => api<{ currency: string; points: NwPoint[] }>('GET', `/reports/net-worth?${range}&interval=week`) });
  const flow = useQuery({ queryKey: ['rep-flow', from, to], queryFn: () => api<Flow & { currency: string }>('GET', `/reports/cashflow?${range}`) });
  const spend = useQuery({ queryKey: ['rep-spend', from, to, groupBy], queryFn: () => api<Spend & { currency: string }>('GET', `/reports/spending?${range}&groupBy=${groupBy}`) });
  const budgets = useQuery({ queryKey: ['rep-budgets', from, to], queryFn: () => api<BudgetRep>('GET', `/reports/budgets?${range}`) });
  const recon = useQuery({ queryKey: ['recon'], queryFn: () => api<Recon[]>('GET', '/reconciliation') });
  const cur = nw.data?.currency ?? flow.data?.currency ?? 'USD';
  const m = (v: string | null) => (v === null ? '—' : `${formatMinor(v, digits(cur))} ${cur}`);
  const catName = new Map((categories.data ?? []).map((c) => [c.id, c.name]));

  const onError = (e: unknown) => setError(e instanceof ApiError ? e.message : 'Failed');
  const refresh = async () => { setError(null); for (const k of ['rep-budgets', 'recon']) await qc.invalidateQueries({ queryKey: [k] }); };
  const mut = useMutation({ mutationFn: (v: { method: string; path: string; body?: unknown }) => api(v.method, v.path, v.body), onSuccess: refresh, onError });

  const addBudget = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const currency = String(f.get('currency')).toUpperCase();
    const amount = parseMajor(String(f.get('amount')), digits(currency));
    if (amount === null || amount === '0' || amount.startsWith('-')) return setError('Amount must be positive');
    mut.mutate({ method: 'POST', path: '/budgets', body: { categoryId: f.get('categoryId'), currency, amount, startsOn: f.get('startsOn'), rollover: f.get('rollover') === 'on' } }, { onSuccess: () => form.reset() });
  };
  const assert = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const acc = (accounts.data ?? []).find((a) => a.id === f.get('accountId'));
    if (!acc) return setError('Choose an account');
    const balance = parseMajor(String(f.get('balance')), digits(acc.currency));
    if (balance === null) return setError('Balance is not a valid amount');
    mut.mutate({ method: 'POST', path: `/accounts/${acc.id}/assertions`, body: { asOf: f.get('asOf'), balance } });
  };

  // Net worth line: plain SVG, no chart dependency. Points without a value (missing rate) leave a gap.
  const pts = (nw.data?.points ?? []).filter((p) => p.netWorth !== null).map((p) => ({ d: p.asOf, v: Number(p.netWorth) }));
  const lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v));
  const x = (i: number) => (pts.length < 2 ? 150 : (i / (pts.length - 1)) * 300);
  const y = (v: number) => (hi === lo ? 40 : 75 - ((v - lo) / (hi - lo)) * 70);
  const hasGap = (nw.data?.points ?? []).some((p) => p.netWorth === null);
  const warn = [...new Set([...(nw.data?.points ?? []).flatMap((p) => p.missingRates), ...(flow.data?.missingRates ?? []), ...(spend.data?.missingRates ?? [])])];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <h1 className="mr-auto text-xl font-semibold">Reports</h1>
        <label className="text-sm">From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={box} /></label>
        <label className="text-sm">To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={box} /></label>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {warn.length > 0 && <p className="text-sm text-amber-700">Missing exchange rates: {warn.join(', ')}. Amounts that need them are left out or shown as unavailable.</p>}

      <section><h2 className="mb-1 font-medium">Net worth ({cur})</h2>
        {pts.length === 0 ? <p className="text-slate-500">No data in this range.</p> : (<>
          <svg viewBox="0 0 300 80" className="h-32 w-full" role="img" aria-label="Net worth over time">
            <polyline fill="none" stroke="#047857" strokeWidth="1.5" points={pts.map((p, i) => `${x(i)},${y(p.v)}`).join(' ')} />
          </svg>
          <p className="text-sm text-slate-600">{pts[0]!.d}: {m(String(pts[0]!.v))} · {pts.at(-1)!.d}: {m(String(pts.at(-1)!.v))}{hasGap ? ' · some dates are missing rates' : ''}</p>
        </>)}
      </section>

      <section><h2 className="mb-1 font-medium">Cash flow</h2>
        <table className="w-full text-sm tabular-nums"><thead><tr className="text-left text-xs text-slate-500"><th>Month</th><th className="text-right">Income</th><th className="text-right">Expense</th><th className="text-right">Net</th></tr></thead>
          <tbody>{(flow.data?.months ?? []).map((r) => <tr key={r.month} className="border-t border-slate-200 dark:border-slate-800"><td>{r.month}</td><td className="text-right">{m(r.income)}</td><td className="text-right">{m(r.expense)}</td><td className="text-right">{m(r.net)}</td></tr>)}</tbody>
          {flow.data && <tfoot><tr className="border-t border-slate-300 font-medium"><td>Total</td><td className="text-right">{m(flow.data.totals.income)}</td><td className="text-right">{m(flow.data.totals.expense)}</td><td className="text-right">{m(flow.data.totals.net)}</td></tr></tfoot>}
        </table>
        <p className="mt-1 text-xs text-slate-500">Transfers, investment cash legs and adjustments are not counted.</p>
      </section>

      <section><div className="mb-1 flex items-center gap-2"><h2 className="font-medium">Spending by</h2>
        <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as typeof groupBy)} className="rounded-md border border-slate-300 px-2 py-0.5 text-sm dark:border-slate-700 dark:bg-slate-900">
          {['category', 'month', 'tag', 'payee'].map((g) => <option key={g}>{g}</option>)}</select>
        <span className="ml-auto text-sm tabular-nums">Total {m(spend.data?.total ?? null)}{spend.data?.incomplete ? ' (incomplete)' : ''}</span></div>
        {(spend.data?.items.length ?? 0) === 0 ? <p className="text-slate-500">No spending in this range.</p> : (
          <table className="w-full text-sm tabular-nums"><tbody>{spend.data!.items.map((i) => (
            <tr key={i.key ?? i.name} className="border-t border-slate-200 dark:border-slate-800"><td className={i.parentId ? 'pl-4 text-slate-600' : ''}>{i.name}</td><td className="text-right">{m(i.total)}</td></tr>))}</tbody></table>
        )}
        {groupBy === 'tag' && <p className="mt-1 text-xs text-slate-500">A transaction with several tags counts under each one.</p>}
      </section>

      <section><h2 className="mb-1 font-medium">Budgets</h2>
        {(budgets.data?.budgets.length ?? 0) === 0 ? <p className="text-slate-500">No budgets for this range.</p> : (
          <ul className="divide-y divide-slate-200 text-sm dark:divide-slate-800">{budgets.data!.budgets.map((b) => (
            <li key={b.id} className="py-2"><div className="flex items-center justify-between"><span className="font-medium">{catName.get(b.categoryId) ?? 'Category'} · {formatMinor(b.amount, digits(b.currency))} {b.currency}/month{b.rollover ? ' · rollover' : ''}</span>
              <button className="text-xs underline" onClick={() => { if (window.confirm('Delete this budget?')) mut.mutate({ method: 'DELETE', path: `/budgets/${b.id}` }); }}>Delete</button></div>
              {b.months.map((mo) => { const over = mo.remaining.startsWith('-'); return (
                <div key={mo.month} className="flex justify-between tabular-nums"><span>{mo.month.slice(0, 7)}</span><span className={over ? 'text-red-700' : ''}>spent {formatMinor(mo.spent, digits(b.currency))} of {formatMinor(mo.available, digits(b.currency))} · left {formatMinor(mo.remaining, digits(b.currency))}</span></div>); })}
            </li>))}</ul>
        )}
        <form onSubmit={addBudget} className="mt-2 flex flex-wrap items-end gap-2 text-sm">
          <label>Category<select name="categoryId" className={box} required>{(categories.data ?? []).filter((c) => c.kind === 'expense').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label>Monthly amount<input name="amount" inputMode="decimal" className={box} required /></label>
          <label>Currency<input name="currency" defaultValue={cur} maxLength={3} className={`${box} w-20`} required /></label>
          <label>Starts<input name="startsOn" type="date" defaultValue={`${today().slice(0, 7)}-01`} className={box} required /></label>
          <label className="flex items-center gap-1"><input name="rollover" type="checkbox" /> Roll over unspent</label>
          <button className={btn}>Add budget</button>
        </form>
      </section>

      <section><h2 className="mb-1 font-medium">Reconciliation</h2>
        <ul className="divide-y divide-slate-200 text-sm dark:divide-slate-800">{(recon.data ?? []).map((a) => (
          <li key={a.accountId} className="flex justify-between py-1.5 tabular-nums"><span>{a.name}</span>
            <span>{a.latest ? `${a.latest.asOf}: bank says ${formatMinor(a.latest.asserted, digits(a.currency))}, difference ` : 'no assertion yet'}
              {a.latest && <span className={a.latest.difference && a.latest.difference !== '0' ? 'font-medium text-red-700' : 'text-emerald-700'}>{a.latest.difference === null ? '—' : formatMinor(a.latest.difference, digits(a.currency))}</span>}</span></li>))}</ul>
        <form onSubmit={assert} className="mt-2 flex flex-wrap items-end gap-2 text-sm">
          <label>Account<select name="accountId" className={box} required>{(accounts.data ?? []).filter((a) => a.valuationMode === 'transactions' && !a.isArchived).map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}</select></label>
          <label>As of<input name="asOf" type="date" defaultValue={today()} className={box} required /></label>
          <label>Statement balance<input name="balance" inputMode="decimal" className={box} required /></label>
          <button className={btn}>Check</button>
        </form>
      </section>
    </div>
  );
}
