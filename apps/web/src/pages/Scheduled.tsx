import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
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

interface Suggestion { transactionId: string; postedDate: string; amount: string; description: string | null; score: number }

/** Candidate transactions for "link existing" on a pending occurrence. */
function SuggestList({ occ, onLinked, onError }: { occ: Occ; onLinked: () => Promise<void>; onError: (e: unknown) => void }) {
  const { t } = useTranslation();
  const digits = useDigits();
  const sug = useQuery({ queryKey: ['suggestions', occ.id], queryFn: () => api<Suggestion[]>('GET', `/occurrences/${occ.id}/suggestions`) });
  const link = useMutation({
    mutationFn: (transactionId: string) => api('POST', `/occurrences/${occ.id}/link`, { transactionId }),
    onSuccess: onLinked,
    onError,
  });
  if (sug.isPending) return <p className="mt-1 text-sm text-slate-500">{t('loadingEllipsis')}</p>;
  if (!sug.data?.length) return <p className="mt-1 text-sm text-slate-500">{t('noSuggestions')}</p>;
  return (
    <ul className="mt-1 space-y-1 rounded-md border border-slate-200 p-2 text-sm dark:border-slate-800">
      {sug.data.map((s) => (
        <li key={s.transactionId} className="flex items-center justify-between gap-2">
          <span>{s.postedDate} · {s.description ?? t('transaction')} · <span className="tabular-nums">{formatMinor(s.amount, digits(occ.currency))} {occ.currency}</span> · {t('suggestionScore', { score: Math.round(s.score * 100) })}</span>
          <button className={btn} disabled={link.isPending} onClick={() => link.mutate(s.transactionId)}>{t('link')}</button>
        </li>
      ))}
    </ul>
  );
}

export function ScheduledPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const accounts = useAccounts();
  const digits = useDigits();
  const [error, setError] = useState<string | null>(null);
  const [linkFor, setLinkFor] = useState<string | null>(null);
  const rules = useQuery({ queryKey: ['rules'], queryFn: () => api<Rule[]>('GET', '/scheduled-payments') });
  const upcoming = useQuery({ queryKey: ['upcoming'], queryFn: () => api<Upcoming>('GET', '/occurrences/upcoming?days=30') });
  const overdue = useQuery({ queryKey: ['overdue'], queryFn: () => api<Overdue>('GET', '/occurrences/overdue') });
  const review = useQuery({ queryKey: ['needs-review'], queryFn: () => api<Occ[]>('GET', '/occurrences/needs-review') });
  const ruleName = new Map((rules.data ?? []).map((r) => [r.id, r]));

  const refresh = async () => { for (const k of ['rules', 'upcoming', 'overdue', 'needs-review', 'dashboard', 'accounts', 'balance', 'transactions']) await qc.invalidateQueries({ queryKey: [k] }); };
  const onError = (e: unknown) => setError(e instanceof ApiError ? e.message : t('failed'));
  const act = useMutation({ mutationFn: (v: { path: string; body?: unknown }) => api('POST', v.path, v.body ?? {}), onSuccess: async () => { setError(null); await refresh(); }, onError });
  const create = useMutation({ mutationFn: (b: unknown) => api('POST', '/scheduled-payments', b), onSuccess: async () => { setError(null); await refresh(); }, onError });

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const acc = (accounts.data ?? []).find((a) => a.id === f.get('accountId'));
    if (!acc) return setError(t('chooseAccount'));
    const amount = parseMajor(String(f.get('amount')), digits(acc.currency));
    if (amount === null || amount === '0' || amount.startsWith('-')) return setError(t('amountPositive', { digits: digits(acc.currency) }));
    create.mutate({
      name: f.get('name'), direction: f.get('direction'), amount, currency: acc.currency, accountId: acc.id, frequency: f.get('frequency'),
      startDate: f.get('startDate'), weekendAdjustment: f.get('weekendAdjustment'), isEstimate: f.get('isEstimate') === 'on',
    });
  };

  const money = (o: Occ) => `${formatMinor(o.expectedAmount, digits(o.currency))} ${o.currency}`;
  const total = (tot: Totals, base: string) => `${tot.byCurrency.map((x) => `${formatMinor(x.total, digits(x.currency))} ${x.currency}`).join(', ')}${tot.converted !== null && tot.byCurrency.some((x) => x.currency !== base) ? ` (≈ ${formatMinor(tot.converted, digits(base))} ${base})` : ''}`;
  const row = (o: Occ, actions: 'pending' | 'review') => (
    <li key={o.id} className="py-2">
      <div className="flex items-center justify-between gap-2">
        <div><div>{ruleName.get(o.scheduledPaymentId)?.name ?? t('payment')}</div><div className="text-xs text-slate-500">{t('dueOn', { date: o.dueDate })}</div></div>
        <div className="flex items-center gap-2">
          <span className="tabular-nums">{money(o)}</span>
          {actions === 'pending' ? (<>
            <button className={btn} onClick={() => act.mutate({ path: `/occurrences/${o.id}/pay` })}>{t('markPaid')}</button>
            <button className={btn} aria-expanded={linkFor === o.id} onClick={() => setLinkFor(linkFor === o.id ? null : o.id)}>{t('linkExisting')}</button>
            <button className={btn} onClick={() => { const reason = window.prompt(t('skipReason')); if (reason) act.mutate({ path: `/occurrences/${o.id}/skip`, body: { reason } }); }}>{t('skip')}</button>
          </>) : (<>
            <button className={btn} onClick={() => act.mutate({ path: `/occurrences/${o.id}/confirm` })}>{t('confirm')}</button>
            <button className={btn} onClick={() => act.mutate({ path: `/occurrences/${o.id}/unlink` })}>{t('undo')}</button>
          </>)}
        </div>
      </div>
      {linkFor === o.id && <SuggestList occ={o} onError={onError} onLinked={async () => { setLinkFor(null); await refresh(); }} />}
    </li>
  );
  const sel = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900';

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">{t('scheduledTitle')}</h1>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}

      {(review.data?.length ?? 0) > 0 && (
        <section><h2 className="mb-1 font-medium text-amber-700">{t('needsReviewCount', { count: review.data!.length })}</h2>
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">{review.data!.map((o) => row(o, 'review'))}</ul></section>
      )}
      {overdue.data && overdue.data.items.length > 0 && (
        <section><h2 className="mb-1 font-medium text-red-700">{t('overdueCount', { count: overdue.data.items.length })} · {total(overdue.data.totals, overdue.data.baseCurrency)}</h2>
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">{overdue.data.items.map((o) => row(o, 'pending'))}</ul></section>
      )}
      <section><h2 className="mb-1 font-medium">{t('upcoming30')}</h2>
        {upcoming.data?.weeks.length === 0 && <p className="text-slate-500">{t('nothingDue')}</p>}
        {upcoming.data?.weeks.map((w) => (
          <div key={w.weekStart} className="mb-3">
            <div className="text-xs text-slate-500">{t('weekOf', { date: w.weekStart })} · {total(w.totals, upcoming.data!.baseCurrency)}</div>
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">{w.items.map((o) => row(o, 'pending'))}</ul>
          </div>
        ))}
      </section>
      <section><h2 className="mb-1 font-medium">{t('rules')}</h2>
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {(rules.data ?? []).map((r) => <li key={r.id} className="flex justify-between py-2"><span>{r.name} <span className="text-xs text-slate-500">{t(`freq_${r.frequency}`)}{r.isActive ? '' : ' ' + t('inactive')}</span></span><span className="tabular-nums">{r.direction === 'expense' ? '-' : '+'}{formatMinor(r.amount, digits(r.currency))} {r.currency}</span></li>)}
          {rules.data?.length === 0 && <li className="py-2 text-slate-500">{t('noRules')}</li>}
        </ul>
      </section>
      <form onSubmit={submit} className="space-y-3 rounded-md border border-slate-200 p-4 dark:border-slate-800">
        <h2 className="font-medium">{t('addScheduled')}</h2>
        <Field label={t('name')} name="name" required maxLength={100} />
        <label className="block text-sm font-medium">{t('direction')}<select name="direction" className={sel}><option value="expense">{t('expense')}</option><option value="income">{t('income')}</option></select></label>
        <Field label={t('amount')} name="amount" inputMode="decimal" required />
        <label className="block text-sm font-medium">{t('account')}<select name="accountId" required className={sel}>{(accounts.data ?? []).filter((a) => a.valuationMode === 'transactions' && !a.isArchived).map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}</select></label>
        <label className="block text-sm font-medium">{t('repeats')}<select name="frequency" defaultValue="monthly" className={sel}>{['once', 'daily', 'weekly', 'monthly', 'yearly'].map((x) => <option key={x} value={x}>{t(`freq_${x}`)}</option>)}</select></label>
        <Field label={t('firstDue')} name="startDate" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} />
        <label className="block text-sm font-medium">{t('onWeekend')}<select name="weekendAdjustment" className={sel}><option value="none">{t('keepDate')}</option><option value="previous_business_day">{t('prevBusiness')}</option><option value="next_business_day">{t('nextBusiness')}</option></select></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="isEstimate" /> {t('isEstimate')}</label>
        <button className={buttonClass} disabled={create.isPending}>{t('add')}</button>
      </form>
    </div>
  );
}
