import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import { formatMinor, parseMajor } from '../money';
import { useAccounts, useDigits } from './data';

interface Inst { id: string; symbol: string; name: string; type: string; currency: string; priceSource: string | null }
interface Pos {
  accountId: string; accountName: string; accountCurrency: string; instrumentId: string; symbol: string; quantity: string; costBasis: string; averageCost: string | null;
  realizedPnl: string; dividends: string; fees: string; price: string | null; priceDate: string | null; marketValue: string | null; unrealizedPnl: string | null; unrealizedPct: string | null;
}
interface Positions { asOf: string; positions: Pos[]; missingRates: string[] }
interface Perf { byCurrency: { currency: string; costBasis: string; marketValue: string | null; unrealizedPnl: string | null; realizedPnl: string; dividends: string; fees: string }[] }
interface Ev { id: string; accountId: string; instrumentId: string; type: string; tradeDate: string; quantity: string | null; unitPrice: string | null; grossAmount: string | null; feeAmount: string }

const EVENT_TYPES = ['buy', 'sell', 'dividend', 'split', 'fee', 'opening_position'] as const;
const box = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-700 dark:bg-slate-900';
const btn = 'rounded-md border border-slate-300 px-2 py-0.5 text-xs dark:border-slate-700';
const trim = (s: string) => s.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

export function InvestmentsPage() {
  const qc = useQueryClient();
  const digits = useDigits();
  const accounts = useAccounts();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const instruments = useQuery({ queryKey: ['instruments'], queryFn: () => api<Inst[]>('GET', '/instruments') });
  const positions = useQuery({ queryKey: ['positions'], queryFn: () => api<Positions>('GET', '/positions') });
  const perf = useQuery({ queryKey: ['performance'], queryFn: () => api<Perf>('GET', '/investments/performance') });
  const events = useQuery({ queryKey: ['inv-events'], queryFn: () => api<Ev[]>('GET', '/investment-events') });
  const brokerage = (accounts.data ?? []).filter((a) => ['brokerage', 'crypto'].includes(a.type) && !a.isArchived);
  const sym = new Map((instruments.data ?? []).map((i) => [i.id, i]));
  const accName = new Map((accounts.data ?? []).map((a) => [a.id, a]));

  const refresh = async () => { for (const k of ['instruments', 'positions', 'performance', 'inv-events', 'dashboard', 'accounts', 'balance', 'transactions']) await qc.invalidateQueries({ queryKey: [k] }); };
  const onError = (e: unknown) => { setNotice(null); setError(e instanceof ApiError ? e.message : 'Failed'); };
  const ok = async (msg?: string) => { setError(null); setNotice(msg ?? null); await refresh(); };
  const mut = useMutation({ mutationFn: (v: { method: string; path: string; body?: unknown }) => api(v.method, v.path, v.body), onSuccess: () => ok(), onError });
  const refreshPrices = useMutation({
    mutationFn: () => api<{ results: { symbol: string; status: string; detail?: string }[] }>('POST', '/prices/refresh', {}),
    onSuccess: (r) => ok(r.results.map((x) => `${x.symbol}: ${x.status}${x.detail ? ` (${x.detail})` : ''}`).join(', ')), onError,
  });

  const addInstrument = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const source = String(f.get('priceSource'));
    mut.mutate({ method: 'POST', path: '/instruments', body: { symbol: String(f.get('symbol')).trim(), name: String(f.get('name')).trim(), type: f.get('type'), currency: String(f.get('currency')).toUpperCase(), priceSource: source, ...(f.get('sourceSymbol') ? { sourceSymbol: f.get('sourceSymbol') } : {}) } });
    e.currentTarget.reset();
  };
  const addEvent = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const acc = accName.get(String(f.get('accountId')));
    if (!acc) return setError('Choose an account');
    const body: Record<string, unknown> = { accountId: acc.id, instrumentId: f.get('instrumentId'), type: f.get('type'), tradeDate: f.get('tradeDate') };
    const put = (k: string, v: FormDataEntryValue | null) => { if (v !== null && String(v).trim() !== '') body[k] = String(v).trim(); };
    put('quantity', f.get('quantity')); put('unitPrice', f.get('unitPrice')); put('splitRatio', f.get('splitRatio')); put('fxRate', f.get('fxRate'));
    for (const [field, key] of [['gross', 'grossAmount'], ['fee', 'feeAmount']] as const) {
      const raw = String(f.get(field) ?? '').trim();
      if (!raw) continue;
      const minor = parseMajor(raw, digits(acc.currency));
      if (minor === null || minor.startsWith('-')) return setError(`${field} must be a non-negative amount with at most ${digits(acc.currency)} decimals`);
      body[key] = minor;
    }
    mut.mutate({ method: 'POST', path: '/investment-events', body }, { onSuccess: () => form.reset() });
  };
  const setPrice = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    mut.mutate({ method: 'PUT', path: '/prices', body: { instrumentId: f.get('instrumentId'), date: f.get('date'), close: String(f.get('close')).trim() } });
  };

  const money = (v: string | null, cur: string) => (v === null ? '—' : `${formatMinor(v, digits(cur))} ${cur}`);
  const pnlClass = (v: string | null) => (v === null ? '' : v.startsWith('-') ? 'text-red-700' : 'text-emerald-700');
  const open = (positions.data?.positions ?? []).filter((p) => !/^0\.0+$/.test(p.quantity) || p.realizedPnl !== '0' || p.dividends !== '0');

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Investments</h1>
        <button className={btn} onClick={() => refreshPrices.mutate()} disabled={refreshPrices.isPending}>Refresh prices</button>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {notice && <p className="text-sm text-slate-600">{notice}</p>}
      {(positions.data?.missingRates.length ?? 0) > 0 && <p className="text-sm text-amber-700">Missing exchange rates: {positions.data!.missingRates.join(', ')}. Values that need them are not shown.</p>}

      {perf.data && perf.data.byCurrency.length > 0 && (
        <section><h2 className="mb-1 font-medium">Performance</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {perf.data.byCurrency.map((t) => (
              <div key={t.currency} className="rounded-md border border-slate-200 p-3 text-sm dark:border-slate-800">
                <div className="font-medium">{t.currency}</div>
                <div>Cost basis {money(t.costBasis, t.currency)}</div>
                <div>Market value {money(t.marketValue, t.currency)}</div>
                <div className={pnlClass(t.unrealizedPnl)}>Unrealized {money(t.unrealizedPnl, t.currency)}</div>
                <div className={pnlClass(t.realizedPnl)}>Realized {money(t.realizedPnl, t.currency)}</div>
                <div>Dividends {money(t.dividends, t.currency)} (reported separately from price return)</div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section><h2 className="mb-1 font-medium">Positions</h2>
        {open.length === 0 ? <p className="text-slate-500">No positions yet. Add an instrument, then record a buy.</p> : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-slate-500"><th>Account</th><th>Symbol</th><th className="text-right">Qty</th><th className="text-right">Cost</th><th className="text-right">Price</th><th className="text-right">Value</th><th className="text-right">Unrealized</th><th className="text-right">Realized</th><th className="text-right">Dividends</th></tr></thead>
            <tbody>{open.map((p) => (
              <tr key={`${p.accountId}${p.instrumentId}`} className="border-t border-slate-200 tabular-nums dark:border-slate-800">
                <td>{p.accountName}</td><td className="font-medium">{p.symbol}</td><td className="text-right">{trim(p.quantity)}</td>
                <td className="text-right">{money(p.costBasis, p.accountCurrency)}</td>
                <td className="text-right" title={p.priceDate ?? ''}>{p.price ? trim(p.price) : '—'}</td>
                <td className="text-right">{money(p.marketValue, p.accountCurrency)}</td>
                <td className={`text-right ${pnlClass(p.unrealizedPnl)}`}>{money(p.unrealizedPnl, p.accountCurrency)}{p.unrealizedPct ? ` (${p.unrealizedPct}%)` : ''}</td>
                <td className={`text-right ${pnlClass(p.realizedPnl)}`}>{money(p.realizedPnl, p.accountCurrency)}</td>
                <td className="text-right">{money(p.dividends, p.accountCurrency)}</td>
              </tr>))}</tbody>
          </table></div>
        )}
      </section>

      <section><h2 className="mb-1 font-medium">Events</h2>
        {(events.data?.length ?? 0) === 0 ? <p className="text-slate-500">No events.</p> : (
          <ul className="divide-y divide-slate-200 text-sm dark:divide-slate-800">{events.data!.map((e) => {
            const cur = accName.get(e.accountId)?.currency ?? 'USD';
            return (
              <li key={e.id} className="flex items-center justify-between gap-2 py-1.5">
                <span>{e.tradeDate} · {e.type.replace('_', ' ')} · {sym.get(e.instrumentId)?.symbol}{e.quantity ? ` × ${trim(e.quantity)}` : ''} · {accName.get(e.accountId)?.name}</span>
                <span className="flex items-center gap-2"><span className="tabular-nums">{e.grossAmount ? money(e.grossAmount, cur) : ''}{e.feeAmount !== '0' ? ` (fee ${formatMinor(e.feeAmount, digits(cur))})` : ''}</span>
                  <button className={btn} onClick={() => { if (window.confirm('Delete this event and its cash leg?')) mut.mutate({ method: 'DELETE', path: `/investment-events/${e.id}` }); }}>Delete</button></span>
              </li>);
          })}</ul>
        )}
      </section>

      <section className="grid gap-6 md:grid-cols-3">
        <form onSubmit={addEvent} className="space-y-2 text-sm">
          <h2 className="font-medium">Record event</h2>
          <label className="block">Account<select name="accountId" className={box} required>{brokerage.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}</select></label>
          <label className="block">Instrument<select name="instrumentId" className={box} required>{(instruments.data ?? []).map((i) => <option key={i.id} value={i.id}>{i.symbol} · {i.currency}</option>)}</select></label>
          <label className="block">Type<select name="type" className={box}>{EVENT_TYPES.map((t) => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}</select></label>
          <label className="block">Date<input name="tradeDate" type="date" className={box} required /></label>
          <label className="block">Quantity<input name="quantity" inputMode="decimal" className={box} /></label>
          <label className="block">Unit price (instrument currency)<input name="unitPrice" inputMode="decimal" className={box} /></label>
          <label className="block">Total amount (account currency, overrides price)<input name="gross" inputMode="decimal" className={box} /></label>
          <label className="block">Fee<input name="fee" inputMode="decimal" className={box} /></label>
          <label className="block">Split ratio (new shares per old)<input name="splitRatio" inputMode="decimal" className={box} /></label>
          <label className="block">FX rate (if currencies differ)<input name="fxRate" inputMode="decimal" className={box} /></label>
          <button className="w-full rounded-md bg-emerald-700 px-4 py-2 font-medium text-white" disabled={brokerage.length === 0}>Save event</button>
          {brokerage.length === 0 && <p className="text-xs text-slate-500">Create a brokerage or crypto account first.</p>}
        </form>
        <form onSubmit={addInstrument} className="space-y-2 text-sm">
          <h2 className="font-medium">Add instrument</h2>
          <label className="block">Symbol<input name="symbol" className={box} required /></label>
          <label className="block">Name<input name="name" className={box} required /></label>
          <label className="block">Type<select name="type" className={box}>{['stock', 'etf', 'fund', 'bond', 'crypto', 'commodity', 'other'].map((t) => <option key={t}>{t}</option>)}</select></label>
          <label className="block">Currency<input name="currency" defaultValue="USD" maxLength={3} className={box} required /></label>
          <label className="block">Price source<select name="priceSource" className={box}><option value="manual">manual</option><option value="yahoo">yahoo</option><option value="coingecko">coingecko</option></select></label>
          <label className="block">Provider symbol (optional)<input name="sourceSymbol" className={box} /></label>
          <button className="w-full rounded-md bg-emerald-700 px-4 py-2 font-medium text-white">Add instrument</button>
        </form>
        <form onSubmit={setPrice} className="space-y-2 text-sm">
          <h2 className="font-medium">Set a price</h2>
          <label className="block">Instrument<select name="instrumentId" className={box} required>{(instruments.data ?? []).map((i) => <option key={i.id} value={i.id}>{i.symbol} · {i.currency}</option>)}</select></label>
          <label className="block">Date<input name="date" type="date" className={box} required /></label>
          <label className="block">Close price<input name="close" inputMode="decimal" className={box} required /></label>
          <button className="w-full rounded-md bg-emerald-700 px-4 py-2 font-medium text-white">Save price</button>
        </form>
      </section>
    </div>
  );
}
