import { Collapsible } from './Collapsible';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { today } from '../dates';
import { formatMinor, parseMajor } from '../money';
import { buttonClass, Field, inputClass, panelClass } from './Field';
import { DetectedRecurring, type DetectedItem } from './DetectedRecurring';
import { SchedSummary, type SchedDraft } from './SchedSummary';
import { HistoryManageTabs } from './Tabs';
import { TabList } from './TabList';
import { useDateFmt, useAccounts, useDigits } from './data';

interface Occ {
  id: string;
  scheduledPaymentId: string;
  dueDate: string;
  expectedAmount: string;
  currency: string;
  status: string;
  needsReview: boolean;
  actualAmount: string | null;
  difference: string | null;
}
interface Rule {
  id: string;
  name: string;
  direction: string;
  amount: string;
  currency: string;
  frequency: string;
  isActive: boolean;
  counterpartyId: string | null;
}
interface Totals {
  byCurrency: { currency: string; total: string }[];
  converted: string | null;
  missingRates: string[];
}
interface Upcoming {
  baseCurrency: string;
  weeks: { weekStart: string; items: Occ[]; totals: Totals }[];
  totals: Totals;
}
interface Overdue {
  baseCurrency: string;
  items: Occ[];
  totals: Totals;
}

const btn =
  'rounded-lg border border-edge/60 px-2.5 py-1 text-xs text-sub transition hover:border-edge hover:text-fg';

interface Suggestion {
  transactionId: string;
  postedDate: string;
  amount: string;
  description: string | null;
  score: number;
}

/** Candidate transactions for "link existing" on a pending occurrence. */
function SuggestList({
  occ,
  onLinked,
  onError,
}: {
  occ: Occ;
  onLinked: () => Promise<void>;
  onError: (e: unknown) => void;
}) {
  const { t } = useTranslation();
  const fmtDate = useDateFmt();
  const digits = useDigits();
  const sug = useQuery({
    queryKey: ['suggestions', occ.id],
    queryFn: () => api<Suggestion[]>('GET', `/occurrences/${occ.id}/suggestions`),
  });
  const link = useMutation({
    mutationFn: (transactionId: string) =>
      api('POST', `/occurrences/${occ.id}/link`, { transactionId }),
    onSuccess: onLinked,
    onError,
  });
  if (sug.isPending) return <p className="mt-1 text-sm text-faint">{t('loadingEllipsis')}</p>;
  if (!sug.data?.length) return <p className="mt-1 text-sm text-faint">{t('noSuggestions')}</p>;
  return (
    <ul className="mt-1 space-y-1 rounded-xl border border-edge/40 bg-panel/60 p-2 text-sm">
      {sug.data.map((s) => (
        <li key={s.transactionId} className="flex items-center justify-between gap-2">
          <span>
            {fmtDate(s.postedDate)} · {s.description ?? t('transaction')} ·{' '}
            <span className="font-mono tabular-nums">
              {formatMinor(s.amount, digits(occ.currency))} {occ.currency}
            </span>{' '}
            · {t('suggestionScore', { score: Math.round(s.score * 100) })}
          </span>
          <button
            className={btn}
            disabled={link.isPending}
            onClick={() => link.mutate(s.transactionId)}
          >
            {t('link')}
          </button>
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
  const [draft, setDraft] = useState<SchedDraft>({
    amount: '',
    accountId: '',
    frequency: 'monthly',
    startDate: today(),
    weekend: 'none',
    direction: 'expense',
  });
  const [formTab, setFormTab] = useState('basic');
  const [linkFor, setLinkFor] = useState<string | null>(null);
  const [prefill, setPrefill] = useState<(DetectedItem & { key: number }) | null>(null);
  const sumAcc =
    (accounts.data ?? []).find((a) => a.id === draft.accountId) ??
    (accounts.data ?? []).find((a) => a.valuationMode === 'transactions' && !a.isArchived);
  const rules = useQuery({
    queryKey: ['rules'],
    queryFn: () => api<Rule[]>('GET', '/scheduled-payments'),
  });
  const people = useQuery({
    queryKey: ['people'],
    queryFn: () => api<{ id: string; name: string }[]>('GET', '/people'),
  });
  const personName = new Map((people.data ?? []).map((p) => [p.id, p.name]));
  const upcoming = useQuery({
    queryKey: ['upcoming'],
    queryFn: () => api<Upcoming>('GET', '/occurrences/upcoming?days=30'),
  });
  const overdue = useQuery({
    queryKey: ['overdue'],
    queryFn: () => api<Overdue>('GET', '/occurrences/overdue'),
  });
  const review = useQuery({
    queryKey: ['needs-review'],
    queryFn: () => api<Occ[]>('GET', '/occurrences/needs-review'),
  });
  const ruleName = new Map((rules.data ?? []).map((r) => [r.id, r]));

  const refresh = async () => {
    for (const k of [
      'rules',
      'upcoming',
      'overdue',
      'needs-review',
      'dashboard',
      'accounts',
      'balance',
      'transactions',
    ])
      await qc.invalidateQueries({ queryKey: [k] });
    await qc.invalidateQueries({ queryKey: ['detected-recurring'] });
  };
  const onError = (e: unknown) => setError(apiErrorMessage(e, t('failed')));
  const act = useMutation({
    mutationFn: (v: { path: string; body?: unknown }) => api('POST', v.path, v.body ?? {}),
    onSuccess: async () => {
      setError(null);
      await refresh();
    },
    onError,
  });
  const create = useMutation({
    mutationFn: (b: unknown) => api('POST', '/scheduled-payments', b),
    onSuccess: async () => {
      setFormTab('basic');
      setError(null);
      await refresh();
    },
    onError,
  });

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const acc = (accounts.data ?? []).find((a) => a.id === f.get('accountId'));
    if (!acc) return setError(t('chooseAccount'));
    const amount = parseMajor(String(f.get('amount')), digits(acc.currency));
    if (amount === null || amount === '0' || amount.startsWith('-'))
      return setError(t('amountPositive', { digits: digits(acc.currency) }));
    create.mutate({
      name: f.get('name'),
      direction: f.get('direction'),
      amount,
      currency: acc.currency,
      accountId: acc.id,
      frequency: f.get('frequency'),
      startDate: f.get('startDate'),
      weekendAdjustment: f.get('weekendAdjustment'),
      counterpartyId: String(f.get('counterpartyId') ?? '') || null,
      isEstimate: f.get('isEstimate') === 'on',
      payeeId: String(f.get('payeeId') ?? '') || null,
    });
  };

  const money = (o: Occ) => `${formatMinor(o.expectedAmount, digits(o.currency))} ${o.currency}`;
  const total = (tot: Totals, base: string) =>
    `${tot.byCurrency.map((x) => `${formatMinor(x.total, digits(x.currency))} ${x.currency}`).join(', ')}${tot.converted !== null && tot.byCurrency.some((x) => x.currency !== base) ? ` (≈ ${formatMinor(tot.converted, digits(base))} ${base})` : ''}`;
  const row = (o: Occ, actions: 'pending' | 'review') => (
    <li key={o.id} className="py-2">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div>{ruleName.get(o.scheduledPaymentId)?.name ?? t('payment')}</div>
          <div className="text-xs text-faint">{t('dueOn', { date: o.dueDate })}</div>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono tabular-nums">{money(o)}</span>
          {actions === 'pending' ? (
            <>
              <button
                className={btn}
                onClick={() => act.mutate({ path: `/occurrences/${o.id}/pay` })}
              >
                {t('markPaid')}
              </button>
              <button
                className={btn}
                aria-expanded={linkFor === o.id}
                onClick={() => setLinkFor(linkFor === o.id ? null : o.id)}
              >
                {t('linkExisting')}
              </button>
              <button
                className={btn}
                onClick={() => {
                  const reason = window.prompt(t('skipReason'));
                  if (reason) act.mutate({ path: `/occurrences/${o.id}/skip`, body: { reason } });
                }}
              >
                {t('skip')}
              </button>
            </>
          ) : (
            <>
              <button
                className={btn}
                onClick={() => act.mutate({ path: `/occurrences/${o.id}/confirm` })}
              >
                {t('confirm')}
              </button>
              <button
                className={btn}
                onClick={() => act.mutate({ path: `/occurrences/${o.id}/unlink` })}
              >
                {t('undo')}
              </button>
            </>
          )}
        </div>
      </div>
      {linkFor === o.id && (
        <SuggestList
          occ={o}
          onError={onError}
          onLinked={async () => {
            setLinkFor(null);
            await refresh();
          }}
        />
      )}
    </li>
  );
  const sel = inputClass;

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold text-fg">{t('scheduledTitle')}</h1>
      {error && (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      )}

      <HistoryManageTabs
        history={
          <>
            {(review.data?.length ?? 0) > 0 && (
              <section>
                <h2 className="mb-1 font-semibold text-warn">
                  {t('needsReviewCount', { count: review.data!.length })}
                </h2>
                <ul className="divide-y divide-edge/30">
                  {review.data!.map((o) => row(o, 'review'))}
                </ul>
              </section>
            )}
            {overdue.data && overdue.data.items.length > 0 && (
              <section>
                <h2 className="mb-1 font-semibold text-crit">
                  {t('overdueCount', { count: overdue.data.items.length })} ·{' '}
                  <span className="font-mono tabular-nums">
                    {total(overdue.data.totals, overdue.data.baseCurrency)}
                  </span>
                </h2>
                <ul className="divide-y divide-edge/30">
                  {overdue.data.items.map((o) => row(o, 'pending'))}
                </ul>
              </section>
            )}
            <Collapsible id="scheduled.upcoming" title={t('upcoming30')}>
              {upcoming.data?.weeks.length === 0 && <p className="text-faint">{t('nothingDue')}</p>}
              {upcoming.data?.weeks.map((w) => (
                <div key={w.weekStart} className="mb-3">
                  <div className="text-xs text-faint">
                    {t('weekOf', { date: w.weekStart })} ·{' '}
                    {total(w.totals, upcoming.data!.baseCurrency)}
                  </div>
                  <ul className="divide-y divide-edge/30">
                    {w.items.map((o) => row(o, 'pending'))}
                  </ul>
                </div>
              ))}
            </Collapsible>
          </>
        }
        manage={
          <>
            <Collapsible id="scheduled.rules" title={t('rules')}>
              <ul className="divide-y divide-edge/30">
                {(rules.data ?? []).map((r) => (
                  <li key={r.id} className="flex justify-between py-2">
                    <span>
                      {r.name}{' '}
                      <span className="text-xs text-faint">
                        {t(`freq_${r.frequency}`)}
                        {r.counterpartyId && personName.get(r.counterpartyId)
                          ? ` · ${personName.get(r.counterpartyId)}`
                          : ''}
                        {r.isActive ? '' : ' ' + t('inactive')}
                      </span>
                    </span>
                    <span className="font-mono tabular-nums">
                      {r.direction === 'expense' ? '-' : '+'}
                      {formatMinor(r.amount, digits(r.currency))} {r.currency}
                    </span>
                  </li>
                ))}
                {rules.data?.length === 0 && <li className="py-2 text-faint">{t('noRules')}</li>}
              </ul>
            </Collapsible>
            <DetectedRecurring
              onAccept={(d) => {
                setPrefill({ ...d, key: Date.now() });
                setDraft((x) => ({
                  ...x,
                  startDate: d.nextDate ?? x.startDate,
                  frequency: d.cadence ?? x.frequency,
                }));
                document.getElementById('add-scheduled')?.scrollIntoView({ block: 'start' });
              }}
            />
            <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_384px]">
              <form
                key={prefill?.key ?? 0}
                id="add-scheduled"
                onSubmit={submit}
                onInput={(e) => {
                  const f = new FormData(e.currentTarget);
                  setDraft({
                    amount: String(f.get('amount') ?? ''),
                    accountId: String(f.get('accountId') ?? ''),
                    frequency: String(f.get('frequency') ?? 'monthly'),
                    startDate: String(f.get('startDate') ?? ''),
                    weekend: String(f.get('weekendAdjustment') ?? 'none'),
                    direction: String(f.get('direction') ?? 'expense'),
                  });
                }}
                className={`${panelClass} space-y-3`}
              >
                <h2 className="font-semibold text-fg">{t('addScheduled')}</h2>
                {prefill && <input type="hidden" name="payeeId" value={prefill.payeeId} />}
                <TabList
                  label={t('formSections')}
                  active={formTab}
                  onChange={setFormTab}
                  tabs={[
                    { id: 'basic', label: t('formTabBasic') },
                    { id: 'advanced', label: t('formTabAdvanced') },
                  ]}
                >
                  {/* Both groups stay mounted so the form submits every field whichever tab is showing. */}
                  <div hidden={formTab !== 'basic'} className="space-y-3 pt-3">
                    <Field
                      label={t('name')}
                      name="name"
                      required
                      maxLength={100}
                      defaultValue={prefill?.payeeName}
                    />
                    <label className="block text-sm font-medium">
                      {t('direction')}
                      <select name="direction" className={sel}>
                        <option value="expense">{t('expense')}</option>
                        <option value="income">{t('income')}</option>
                      </select>
                    </label>
                    <Field
                      label={t('amount')}
                      name="amount"
                      inputMode="decimal"
                      required
                      defaultValue={
                        prefill
                          ? formatMinor(prefill.amount, digits(prefill.currency)).replace(/,/g, '')
                          : undefined
                      }
                    />
                    <label className="block text-sm font-medium">
                      {t('account')}
                      <select
                        name="accountId"
                        required
                        className={sel}
                        defaultValue={
                          prefill
                            ? (accounts.data ?? []).find(
                                (a) =>
                                  a.currency === prefill.currency &&
                                  a.valuationMode === 'transactions' &&
                                  !a.isArchived,
                              )?.id
                            : undefined
                        }
                      >
                        {(accounts.data ?? [])
                          .filter((a) => a.valuationMode === 'transactions' && !a.isArchived)
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name} ({a.currency})
                            </option>
                          ))}
                      </select>
                    </label>
                    <label className="block text-sm font-medium">
                      {t('repeats')}
                      <select
                        name="frequency"
                        defaultValue={prefill?.cadence ?? 'monthly'}
                        className={sel}
                      >
                        {['once', 'daily', 'weekly', 'monthly', 'yearly'].map((x) => (
                          <option key={x} value={x}>
                            {t(`freq_${x}`)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <Field
                      label={t('firstDue')}
                      name="startDate"
                      type="date"
                      required
                      defaultValue={prefill?.nextDate ?? today()}
                    />
                  </div>
                  <div hidden={formTab !== 'advanced'} className="space-y-3 pt-3">
                    <label className="block text-sm font-medium">
                      {t('onWeekend')}
                      <select name="weekendAdjustment" className={sel}>
                        <option value="none">{t('keepDate')}</option>
                        <option value="previous_business_day">{t('prevBusiness')}</option>
                        <option value="next_business_day">{t('nextBusiness')}</option>
                      </select>
                    </label>
                    <label className="block text-sm font-medium">
                      {t('repayPerson')}
                      <select name="counterpartyId" className={sel} defaultValue="">
                        <option value="">{t('noOne')}</option>
                        {(people.data ?? []).map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="isEstimate" /> {t('isEstimate')}
                    </label>
                  </div>
                </TabList>
                <button className={buttonClass} disabled={create.isPending}>
                  {t('add')}
                </button>
              </form>
              <SchedSummary
                draft={draft}
                currency={sumAcc?.currency}
                digits={digits(sumAcc?.currency ?? 'USD')}
              />
            </div>
          </>
        }
      />
    </div>
  );
}
