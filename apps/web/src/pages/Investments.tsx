import { Collapsible } from './Collapsible';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { EmptyState } from './State';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { AllocationSection } from './Allocation';
import { CostBasisSection } from './CostBasis';
import { InvestmentYearlySection } from './InvestmentYearly';
import { denseInputClass } from './Field';
import { formatMinor, parseMajor } from '../money';
import { useAccounts, useDigits } from './data';
import { useToast } from '../toast';

interface Inst {
  id: string;
  symbol: string;
  name: string;
  type: string;
  currency: string;
  priceSource: string | null;
}
interface SplitPreview {
  method: string;
  before: { quantity: string; costBasis: string };
  after: { quantity: string; costBasis: string };
  pricesBefore: number;
  pricesOnOrAfter: number;
}
interface Pos {
  accountId: string;
  accountName: string;
  accountCurrency: string;
  instrumentId: string;
  symbol: string;
  quantity: string;
  costBasis: string;
  averageCost: string | null;
  realizedPnl: string;
  dividends: string;
  fees: string;
  price: string | null;
  priceDate: string | null;
  marketValue: string | null;
  unrealizedPnl: string | null;
  unrealizedPct: string | null;
}
interface Positions {
  asOf: string;
  positions: Pos[];
  missingRates: string[];
}
interface Perf {
  byCurrency: {
    currency: string;
    costBasis: string;
    marketValue: string | null;
    unrealizedPnl: string | null;
    realizedPnl: string;
    dividends: string;
    fees: string;
  }[];
}
interface Ev {
  id: string;
  accountId: string;
  instrumentId: string;
  type: string;
  tradeDate: string;
  quantity: string | null;
  unitPrice: string | null;
  grossAmount: string | null;
  feeAmount: string;
}

const EVENT_TYPES = ['buy', 'sell', 'dividend', 'split', 'fee', 'opening_position'] as const;
const btn =
  'rounded-lg border border-edge/60 px-2.5 py-1 text-xs text-sub transition hover:border-edge hover:text-fg';
const trim = (s: string) => s.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

export function InvestmentsPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const digits = useDigits();
  const accounts = useAccounts();
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const instruments = useQuery({
    queryKey: ['instruments'],
    queryFn: () => api<Inst[]>('GET', '/instruments'),
  });
  const positions = useQuery({
    queryKey: ['positions'],
    queryFn: () => api<Positions>('GET', '/positions'),
  });
  const perf = useQuery({
    queryKey: ['performance'],
    queryFn: () => api<Perf>('GET', '/investments/performance'),
  });
  const events = useQuery({
    queryKey: ['inv-events'],
    queryFn: () => api<Ev[]>('GET', '/investment-events'),
  });
  const brokerage = (accounts.data ?? []).filter(
    (a) => ['brokerage', 'crypto'].includes(a.type) && !a.isArchived,
  );
  const sym = new Map((instruments.data ?? []).map((i) => [i.id, i]));
  const accName = new Map((accounts.data ?? []).map((a) => [a.id, a]));

  const refresh = async () => {
    for (const k of [
      'instruments',
      'positions',
      'performance',
      'inv-events',
      'dashboard',
      'accounts',
      'balance',
      'transactions',
    ])
      await qc.invalidateQueries({ queryKey: [k] });
  };
  const [pendingSplit, setPendingSplit] = useState<{
    body: Record<string, unknown>;
    preview: SplitPreview;
    form: HTMLFormElement;
  } | null>(null);
  const onError = (e: unknown) => setError(apiErrorMessage(e, t('failed')));
  const ok = async (msg?: string) => {
    setError(null);
    if (msg) toast('success', msg);
    await refresh();
  };
  const mut = useMutation({
    mutationFn: (v: { method: string; path: string; body?: unknown }) =>
      api(v.method, v.path, v.body),
    onSuccess: () => ok(),
    onError,
  });
  const refreshPrices = useMutation({
    mutationFn: () =>
      api<{ results: { symbol: string; status: string; detail?: string }[] }>(
        'POST',
        '/prices/refresh',
        {},
      ),
    onSuccess: (r) =>
      ok(
        r.results
          .map((x) => `${x.symbol}: ${x.status}${x.detail ? ` (${x.detail})` : ''}`)
          .join(', '),
      ),
    onError,
  });

  const addInstrument = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const source = String(f.get('priceSource'));
    mut.mutate({
      method: 'POST',
      path: '/instruments',
      body: {
        symbol: String(f.get('symbol')).trim(),
        name: String(f.get('name')).trim(),
        type: f.get('type'),
        currency: String(f.get('currency')).toUpperCase(),
        priceSource: source,
        ...(f.get('sourceSymbol') ? { sourceSymbol: f.get('sourceSymbol') } : {}),
      },
    });
    e.currentTarget.reset();
  };
  const addEvent = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const acc = accName.get(String(f.get('accountId')));
    if (!acc) return setError(t('chooseAccount'));
    const body: Record<string, unknown> = {
      accountId: acc.id,
      instrumentId: f.get('instrumentId'),
      type: f.get('type'),
      tradeDate: f.get('tradeDate'),
    };
    const put = (k: string, v: FormDataEntryValue | null) => {
      if (v !== null && String(v).trim() !== '') body[k] = String(v).trim();
    };
    put('quantity', f.get('quantity'));
    put('unitPrice', f.get('unitPrice'));
    put('splitRatio', f.get('splitRatio'));
    put('fxRate', f.get('fxRate'));
    for (const [field, key] of [
      ['gross', 'grossAmount'],
      ['fee', 'feeAmount'],
    ] as const) {
      const raw = String(f.get(field) ?? '').trim();
      if (!raw) continue;
      const minor = parseMajor(raw, digits(acc.currency));
      if (minor === null || minor.startsWith('-'))
        return setError(
          t('nonNegAmount', { field: t(`f_${field}`), digits: digits(acc.currency) }),
        );
      body[key] = minor;
    }
    if (body.type === 'split') {
      // A split changes positions, so show the effect first and ask for confirmation (#121).
      if (!body.splitRatio) return setError(t('splitNeedsRatio'));
      api<SplitPreview>('POST', '/investments/split-preview', {
        accountId: body.accountId,
        instrumentId: body.instrumentId,
        tradeDate: body.tradeDate,
        splitRatio: body.splitRatio,
      })
        .then((preview) => {
          setError(null);
          setPendingSplit({ body, preview, form });
        })
        .catch(onError);
      return;
    }
    mut.mutate(
      { method: 'POST', path: '/investment-events', body },
      { onSuccess: () => form.reset() },
    );
  };
  const setPrice = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    mut.mutate({
      method: 'PUT',
      path: '/prices',
      body: {
        instrumentId: f.get('instrumentId'),
        date: f.get('date'),
        close: String(f.get('close')).trim(),
      },
    });
  };

  const money = (v: string | null, cur: string) =>
    v === null ? '—' : `${formatMinor(v, digits(cur))} ${cur}`;
  const pnlClass = (v: string | null) =>
    v === null ? '' : v.startsWith('-') ? 'text-crit' : 'text-ok';
  const open = (positions.data?.positions ?? []).filter(
    (p) => !/^0\.0+$/.test(p.quantity) || p.realizedPnl !== '0' || p.dividends !== '0',
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-fg">{t('invTitle')}</h1>
        <button
          className={btn}
          onClick={() => refreshPrices.mutate()}
          disabled={refreshPrices.isPending}
        >
          {t('refreshPrices')}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      )}
      {(positions.data?.missingRates.length ?? 0) > 0 && (
        <p className="text-sm text-warn">
          {t('missingRatesList', { list: positions.data!.missingRates.join(', ') })}
        </p>
      )}

      <AllocationSection />

      {perf.data && perf.data.byCurrency.length > 0 && (
        <Collapsible id="investments.performance" title={t('performance')}>
          <div className="grid gap-2 sm:grid-cols-2">
            {perf.data.byCurrency.map((p) => (
              <div key={p.currency} className="rounded-2xl border border-edge/40 p-4 text-sm">
                <div className="font-medium">{p.currency}</div>
                <div>
                  {t('costBasis')} {money(p.costBasis, p.currency)}
                </div>
                <div>
                  {t('marketValue')} {money(p.marketValue, p.currency)}
                </div>
                <div className={pnlClass(p.unrealizedPnl)}>
                  {t('unrealized')} {money(p.unrealizedPnl, p.currency)}
                </div>
                <div className={pnlClass(p.realizedPnl)}>
                  {t('realized')} {money(p.realizedPnl, p.currency)}
                </div>
                <div>{t('dividendsNote', { value: money(p.dividends, p.currency) })}</div>
              </div>
            ))}
          </div>
        </Collapsible>
      )}

      <Collapsible id="investments.positions" title={t('positions')}>
        {open.length === 0 ? (
          <EmptyState message={t('noPositions')} />
        ) : (
          <div className="table-wrap">
            <table className="stack-sm w-full text-sm">
              <thead>
                <tr className="text-start text-xs text-faint">
                  <th scope="col">{t('account')}</th>
                  <th scope="col">{t('symbol')}</th>
                  <th scope="col" className="text-end">{t('qty')}</th>
                  <th scope="col" className="text-end">{t('cost')}</th>
                  <th scope="col" className="text-end">{t('price')}</th>
                  <th scope="col" className="text-end">{t('value')}</th>
                  <th scope="col" className="text-end">{t('unrealized')}</th>
                  <th scope="col" className="text-end">{t('realized')}</th>
                  <th scope="col" className="text-end">{t('dividends')}</th>
                </tr>
              </thead>
              <tbody>
                {open.map((p) => (
                  <tr
                    key={`${p.accountId}${p.instrumentId}`}
                    className="border-t border-edge/30 font-mono tabular-nums"
                  >
                    <td data-label={t('account')}>{p.accountName}</td>
                    <td data-label={t('symbol')} className="font-medium">
                      {p.symbol}
                    </td>
                    <td data-label={t('qty')} className="text-end">
                      {trim(p.quantity)}
                    </td>
                    <td data-label={t('cost')} className="text-end">
                      {money(p.costBasis, p.accountCurrency)}
                    </td>
                    <td data-label={t('price')} className="text-end" title={p.priceDate ?? ''}>
                      {p.price ? trim(p.price) : '—'}
                    </td>
                    <td data-label={t('value')} className="text-end">
                      {money(p.marketValue, p.accountCurrency)}
                    </td>
                    <td
                      data-label={t('unrealized')}
                      className={`text-end ${pnlClass(p.unrealizedPnl)}`}
                    >
                      {money(p.unrealizedPnl, p.accountCurrency)}
                      {p.unrealizedPct ? ` (${p.unrealizedPct}%)` : ''}
                    </td>
                    <td
                      data-label={t('realized')}
                      className={`text-end ${pnlClass(p.realizedPnl)}`}
                    >
                      {money(p.realizedPnl, p.accountCurrency)}
                    </td>
                    <td data-label={t('dividends')} className="text-end">
                      {money(p.dividends, p.accountCurrency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Collapsible>

      <CostBasisSection />

      <InvestmentYearlySection />

      <Collapsible id="investments.events" title={t('events')}>
        {(events.data?.length ?? 0) === 0 ? (
          <p className="text-faint">{t('noEvents')}</p>
        ) : (
          <ul className="divide-y divide-edge/30 text-sm">
            {events.data!.map((e) => {
              const cur = accName.get(e.accountId)?.currency ?? 'USD';
              return (
                <li key={e.id} className="flex items-center justify-between gap-2 py-1.5">
                  <span>
                    {e.tradeDate} · {t(`ev_${e.type}`)} · {sym.get(e.instrumentId)?.symbol}
                    {e.quantity ? ` × ${trim(e.quantity)}` : ''} · {accName.get(e.accountId)?.name}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="font-mono tabular-nums">
                      {e.grossAmount ? money(e.grossAmount, cur) : ''}
                      {e.feeAmount !== '0'
                        ? ' ' + t('feeNote', { value: formatMinor(e.feeAmount, digits(cur)) })
                        : ''}
                    </span>
                    <button
                      className={btn}
                      onClick={() => {
                        if (window.confirm(t('deleteEventConfirm')))
                          mut.mutate({ method: 'DELETE', path: `/investment-events/${e.id}` });
                      }}
                    >
                      {t('delete')}
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Collapsible>

      <section className="grid gap-6 md:grid-cols-3">
        <form onSubmit={addEvent} className="space-y-2 text-sm">
          <h2 className="font-semibold text-fg">{t('recordEvent')}</h2>
          <label className="block">
            {t('account')}
            <select name="accountId" className={denseInputClass} required>
              {brokerage.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.currency})
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            {t('instrument')}
            <select name="instrumentId" className={denseInputClass} required>
              {(instruments.data ?? []).map((i) => (
                <option key={i.id} value={i.id}>
                  {i.symbol} · {i.currency}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            {t('type')}
            <select name="type" className={denseInputClass}>
              {EVENT_TYPES.map((ty) => (
                <option key={ty} value={ty}>
                  {t(`ev_${ty}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            {t('date')}
            <input name="tradeDate" type="date" className={denseInputClass} required />
          </label>
          <label className="block">
            {t('quantity')}
            <input name="quantity" inputMode="decimal" className={denseInputClass} />
          </label>
          <label className="block">
            {t('unitPrice')}
            <input name="unitPrice" inputMode="decimal" className={denseInputClass} />
          </label>
          <label className="block">
            {t('totalAmount')}
            <input name="gross" inputMode="decimal" className={denseInputClass} />
          </label>
          <label className="block">
            {t('fee')}
            <input name="fee" inputMode="decimal" className={denseInputClass} />
          </label>
          <label className="block">
            {t('splitRatio')}
            <input name="splitRatio" inputMode="decimal" className={denseInputClass} />
          </label>
          <label className="block">
            {t('fxRateIfDiff')}
            <input name="fxRate" inputMode="decimal" className={denseInputClass} />
          </label>
          <button
            className="w-full rounded-md bg-brand-deep px-4 py-2 font-medium text-on-brand"
            disabled={brokerage.length === 0}
          >
            {t('saveEvent')}
          </button>
          {brokerage.length === 0 && (
            <p className="text-xs text-faint">{t('createBrokerageFirst')}</p>
          )}
          {pendingSplit && (
            <div
              role="alertdialog"
              aria-label={t('splitPreviewTitle')}
              className="space-y-1 rounded-md border border-edge p-2 text-xs"
            >
              <p className="font-semibold text-fg">{t('splitPreviewTitle')}</p>
              <p>
                {t('splitPreviewUnits', {
                  before: pendingSplit.preview.before.quantity.replace(/\.?0+$/, ''),
                  after: pendingSplit.preview.after.quantity.replace(/\.?0+$/, ''),
                })}
              </p>
              <p>{t('splitPreviewCostSame')}</p>
              {pendingSplit.preview.pricesBefore > 0 && (
                <p className="text-warn">{t('splitPriceNotice')}</p>
              )}
              <div className="flex gap-3">
                <button
                  type="button"
                  className="rounded-md bg-brand-deep px-3 py-1 text-on-brand"
                  onClick={() => {
                    const { body, form } = pendingSplit;
                    setPendingSplit(null);
                    mut.mutate(
                      { method: 'POST', path: '/investment-events', body },
                      { onSuccess: () => form.reset() },
                    );
                  }}
                >
                  {t('splitConfirm')}
                </button>
                <button type="button" className="underline" onClick={() => setPendingSplit(null)}>
                  {t('cancel')}
                </button>
              </div>
            </div>
          )}
        </form>
        <form onSubmit={addInstrument} className="space-y-2 text-sm">
          <h2 className="font-semibold text-fg">{t('addInstrument')}</h2>
          <label className="block">
            {t('symbol')}
            <input name="symbol" className={denseInputClass} required />
          </label>
          <label className="block">
            {t('instName')}
            <input name="name" className={denseInputClass} required />
          </label>
          <label className="block">
            {t('type')}
            <select name="type" className={denseInputClass}>
              {['stock', 'etf', 'fund', 'bond', 'crypto', 'commodity', 'other'].map((ty) => (
                <option key={ty} value={ty}>
                  {t(`it_${ty}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            {t('currency')}
            <input
              name="currency"
              defaultValue="USD"
              maxLength={3}
              className={denseInputClass}
              required
            />
          </label>
          <label className="block">
            {t('priceSource')}
            <select name="priceSource" className={denseInputClass}>
              <option value="manual">manual</option>
              <option value="yahoo">yahoo</option>
              <option value="coingecko">coingecko</option>
            </select>
          </label>
          <label className="block">
            {t('providerSymbol')}
            <input name="sourceSymbol" className={denseInputClass} />
          </label>
          <button className="w-full rounded-md bg-brand-deep px-4 py-2 font-medium text-on-brand">
            {t('addInstrument')}
          </button>
        </form>
        <form onSubmit={setPrice} className="space-y-2 text-sm">
          <h2 className="font-semibold text-fg">{t('setPrice')}</h2>
          <label className="block">
            {t('instrument')}
            <select name="instrumentId" className={denseInputClass} required>
              {(instruments.data ?? []).map((i) => (
                <option key={i.id} value={i.id}>
                  {i.symbol} · {i.currency}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            {t('date')}
            <input name="date" type="date" className={denseInputClass} required />
          </label>
          <label className="block">
            {t('closePrice')}
            <input name="close" inputMode="decimal" className={denseInputClass} required />
          </label>
          <button className="w-full rounded-md bg-brand-deep px-4 py-2 font-medium text-on-brand">
            {t('savePrice')}
          </button>
        </form>
      </section>
    </div>
  );
}
