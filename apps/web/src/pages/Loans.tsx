import { Collapsible } from './Collapsible';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { EmptyState, ErrorState, ListSkeleton } from './State';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { formatMinor, parseMajor } from '../money';
import { buttonClass, Field, inputClass, panelClass } from './Field';
import { useAccounts, useDigits, type Account } from './data';

const DEBT = new Set(['loan', 'mortgage', 'credit_card', 'other_liability']);

interface Row {
  n: number;
  date: string;
  payment: string;
  interest: string;
  principal: string;
  balance: string;
}
interface Plan {
  terms: {
    principal: string;
    annualRateBp: number;
    termMonths: number | null;
    payment: string | null;
    startDate: string;
    paymentDay: number;
    convention: 'monthly-12' | 'daily-365';
  } | null;
  currency?: string;
  monthlyPayment?: string;
  currentBalance?: string | null;
  neverPaysOff?: boolean;
  months?: number;
  totalInterest?: string;
  schedule?: Row[];
  comparison: {
    scheduledPaid: string;
    actualPaid: string;
    difference: string;
    status: string;
  } | null;
  whatIf: {
    neverPaysOff: boolean;
    monthsSaved: number;
    interestSaved: string;
    months: number;
  } | null;
  scheduledPaymentDraft?: { amount: string; dayOfMonth: number; startDate: string | null };
  rateMode?: 'keep_payment' | 'keep_term';
  rateChanges?: { effectiveDate: string; annualRateBp: number }[];
  currentRateBp?: number;
  sensitivity: {
    neverPaysOff: boolean;
    months: number;
    monthsDifference: number;
    extraInterest: string;
    firstPayment: string;
    lastPayment: string;
  } | null;
}
interface Payoff {
  currency: string;
  insufficient: boolean;
  minimums: string;
  neverPaysOff: boolean;
  months: number | null;
  totalInterest: string;
  futureRateChanges?: Record<string, string>;
  payoff: { id: string; month: number | null; date: string | null; interest: string }[];
}

function LoanCard({ a }: { a: Account }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const digits = useDigits()(a.currency);
  const money = (m: string) => `${formatMinor(m, digits)} ${a.currency}`;
  const [error, setError] = useState<string | null>(null);
  const [extra, setExtra] = useState('');
  const [once, setOnce] = useState('');
  const [open, setOpen] = useState(false);
  const extraMinor = parseMajor(extra || '0', digits) ?? '0';
  const onceMinor = parseMajor(once || '0', digits) ?? '0';
  const [delta, setDelta] = useState('');
  const deltaBp =
    delta.trim() === '' || !Number.isFinite(Number(delta)) ? null : Math.round(Number(delta) * 100);
  const [rc, setRc] = useState<{ d: string; pct: string }[] | null>(null);
  const [mode, setMode] = useState<'keep_payment' | 'keep_term' | null>(null);
  const plan = useQuery({
    queryKey: ['loan-plan', a.id, extraMinor, onceMinor, deltaBp],
    queryFn: () =>
      api<Plan>(
        'GET',
        `/accounts/${a.id}/loan-plan?extraMonthly=${extraMinor.replace('-', '')}&oneTime=${onceMinor.replace('-', '')}${deltaBp === null ? '' : `&rateDeltaBp=${deltaBp}`}`,
      ),
    placeholderData: (prev) => prev,
  });
  const saveRates = useMutation({
    mutationFn: (b: object) => api('PUT', `/accounts/${a.id}/loan-rate-changes`, b),
    onSuccess: async () => {
      setError(null);
      setRc(null);
      setMode(null);
      await qc.invalidateQueries({ queryKey: ['loan-plan', a.id] });
    },
    onError: (e) => setError(apiErrorMessage(e, t('failed'))),
  });
  const submitRates = () => {
    const rows =
      rc ??
      (plan.data?.rateChanges ?? []).map((c) => ({
        d: c.effectiveDate,
        pct: String(c.annualRateBp / 100),
      }));
    const changes = rows.map((r) => ({
      effectiveDate: r.d,
      annualRateBp: Math.round(Number(r.pct) * 100),
    }));
    if (
      changes.some(
        (c) => !c.effectiveDate || !Number.isFinite(c.annualRateBp) || c.annualRateBp < 0,
      )
    ) {
      setError(t('loanInvalid'));
      return;
    }
    saveRates.mutate({ mode: mode ?? plan.data?.rateMode ?? 'keep_payment', changes });
  };
  const save = useMutation({
    mutationFn: (b: object) => api('PUT', `/accounts/${a.id}/loan-terms`, b),
    onSuccess: async () => {
      setError(null);
      await qc.invalidateQueries({ queryKey: ['loan-plan', a.id] });
    },
    onError: (e) => setError(apiErrorMessage(e, t('failed'))),
  });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const principal = parseMajor(String(f.get('principal')), digits);
    const pay = String(f.get('payment') ?? '').trim();
    const payment = pay ? parseMajor(pay, digits) : null;
    const term = Number(f.get('termMonths'));
    const rate = Math.round(Number(f.get('ratePct')) * 100);
    if (!principal || (pay && !payment) || !Number.isFinite(rate)) {
      setError(t('loanInvalid'));
      return;
    }
    save.mutate({
      principal,
      annualRateBp: rate,
      termMonths: term > 0 ? term : null,
      payment,
      startDate: String(f.get('startDate')),
      paymentDay: Number(f.get('paymentDay')),
      convention: String(f.get('convention')) as 'monthly-12' | 'daily-365',
    });
  };
  const p = plan.data;
  const tm = p?.terms ?? null;
  return (
    <li className={`${panelClass} space-y-3`}>
      <h2 className="font-semibold text-fg">{a.name}</h2>
      {error && (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      )}
      {plan.isPending && <ListSkeleton rows={2} />}
      {plan.isError && <ErrorState error={plan.error} onRetry={() => void plan.refetch()} />}
      {p && !tm && <p className="text-sm text-faint">{t('loanNoTerms')}</p>}
      {p && tm && (
        <div className="space-y-2 text-sm">
          <p className="text-sub">
            {t('loanSummary', {
              payment: money(p.monthlyPayment ?? '0'),
              months: p.months ?? 0,
              interest: money(p.totalInterest ?? '0'),
            })}
          </p>
          {p.neverPaysOff && (
            <p role="alert" className="font-medium text-crit">
              {t('loanNever')}
            </p>
          )}
          {p.comparison && (
            <p className="text-sub">
              {t(`loanStatus_${p.comparison.status}`, {
                amount: money(p.comparison.difference.replace('-', '')),
              })}
            </p>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            <Field
              label={t('loanExtraMonthly')}
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
              inputMode="decimal"
            />
            <Field
              label={t('loanExtraOnce')}
              value={once}
              onChange={(e) => setOnce(e.target.value)}
              inputMode="decimal"
            />
          </div>
          {p.whatIf && (
            <p role="status" className="font-medium text-ok">
              {p.whatIf.neverPaysOff
                ? t('loanNever')
                : t('loanSaved', {
                    months: p.whatIf.monthsSaved,
                    interest: money(p.whatIf.interestSaved),
                  })}
            </p>
          )}
          <Field
            label={t('loanSensitivity')}
            value={delta}
            onChange={(e) => setDelta(e.target.value)}
            inputMode="decimal"
          />
          {p.sensitivity && (
            <p role="status" className="font-medium text-warn">
              {p.sensitivity.neverPaysOff
                ? t('loanNever')
                : t('loanSensitivityResult', {
                    first: money(p.sensitivity.firstPayment),
                    last: money(p.sensitivity.lastPayment),
                    months: p.sensitivity.months,
                    extra: money(p.sensitivity.extraInterest),
                  })}
            </p>
          )}
          {p.scheduledPaymentDraft && (
            <p className="text-faint">
              {t('loanDraft', {
                amount: money(p.scheduledPaymentDraft.amount),
                day: p.scheduledPaymentDraft.dayOfMonth,
              })}{' '}
              <Link to="/scheduled" className="text-brand underline underline-offset-2">
                {t('loanOpenScheduled')}
              </Link>
            </p>
          )}
          {(p.schedule?.length ?? 0) > 0 && (
            <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
              <summary className="cursor-pointer font-medium text-sub">{t('loanSchedule')}</summary>
              <div className="table-wrap">
                <table className="mt-2 w-full text-xs">
                  <thead>
                    <tr className="text-start text-faint">
                      <th scope="col" className="text-start">
                        #
                      </th>
                      <th scope="col" className="text-start">
                        {t('date')}
                      </th>
                      <th scope="col" className="text-end">
                        {t('loanPayment')}
                      </th>
                      <th scope="col" className="text-end">
                        {t('loanInterest')}
                      </th>
                      <th scope="col" className="text-end">
                        {t('loanPrincipal')}
                      </th>
                      <th scope="col" className="text-end">
                        {t('loanBalance')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {open &&
                      p.schedule?.map((r) => (
                        <tr key={r.n}>
                          <td>{r.n}</td>
                          <td>{r.date}</td>
                          <td className="text-end">{formatMinor(r.payment, digits)}</td>
                          <td className="text-end">{formatMinor(r.interest, digits)}</td>
                          <td className="text-end">{formatMinor(r.principal, digits)}</td>
                          <td className="text-end">{formatMinor(r.balance, digits)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </div>
      )}
      {p && tm && (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-sub">
            {t('loanRateChanges')}
          </summary>
          <div className="mt-2 space-y-2">
            <p className="text-xs text-faint">{t('loanRateChangesHint')}</p>
            {(
              rc ??
              (p.rateChanges ?? []).map((c) => ({
                d: c.effectiveDate,
                pct: String(c.annualRateBp / 100),
              }))
            ).map((row, i, all) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                <Field
                  label={t('loanRateFrom')}
                  type="date"
                  value={row.d}
                  onChange={(e) =>
                    setRc(all.map((x, j) => (j === i ? { ...x, d: e.target.value } : x)))
                  }
                />
                <Field
                  label={t('loanRatePct')}
                  inputMode="decimal"
                  value={row.pct}
                  onChange={(e) =>
                    setRc(all.map((x, j) => (j === i ? { ...x, pct: e.target.value } : x)))
                  }
                />
                <button
                  type="button"
                  className="min-h-11 px-2 text-sm text-crit"
                  onClick={() => setRc(all.filter((_, j) => j !== i))}
                >
                  {t('delete')}
                </button>
              </div>
            ))}
            <button
              type="button"
              className="text-sm text-brand underline underline-offset-2"
              onClick={() =>
                setRc([
                  ...(rc ??
                    (p.rateChanges ?? []).map((c) => ({
                      d: c.effectiveDate,
                      pct: String(c.annualRateBp / 100),
                    }))),
                  { d: '', pct: '' },
                ])
              }
            >
              {t('loanAddRateChange')}
            </button>
            <label className="block text-sm font-medium">
              {t('loanRateMode')}
              <select
                className={inputClass}
                value={mode ?? p.rateMode ?? 'keep_payment'}
                onChange={(e) => setMode(e.target.value as 'keep_payment' | 'keep_term')}
              >
                <option value="keep_payment">{t('loanModePayment')}</option>
                <option value="keep_term">{t('loanModeTerm')}</option>
              </select>
            </label>
            <button
              type="button"
              className={buttonClass}
              disabled={saveRates.isPending}
              onClick={submitRates}
            >
              {t('save')}
            </button>
          </div>
        </details>
      )}
      {p && (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-sub">
            {t('loanEditTerms')}
          </summary>
          <form onSubmit={submit} className="mt-2 space-y-2" key={tm ? 'set' : 'new'}>
            <Field
              label={t('loanOriginal')}
              name="principal"
              required
              inputMode="decimal"
              defaultValue={tm ? formatMinor(tm.principal, digits).replace(/,/g, '') : ''}
            />
            <Field
              label={t('loanRatePct')}
              name="ratePct"
              required
              inputMode="decimal"
              defaultValue={tm ? String(tm.annualRateBp / 100) : ''}
            />
            <Field
              label={t('loanTerm')}
              name="termMonths"
              type="number"
              min={1}
              max={1200}
              defaultValue={tm?.termMonths ?? ''}
            />
            <Field
              label={t('loanPaymentOpt')}
              name="payment"
              inputMode="decimal"
              defaultValue={tm?.payment ? formatMinor(tm.payment, digits).replace(/,/g, '') : ''}
            />
            <Field
              label={t('loanStart')}
              name="startDate"
              type="date"
              required
              defaultValue={tm?.startDate ?? ''}
            />
            <Field
              label={t('loanDay')}
              name="paymentDay"
              type="number"
              min={1}
              max={31}
              required
              defaultValue={tm?.paymentDay ?? 1}
            />
            <label className="block text-sm font-medium text-sub">
              {t('loanConvention')}
              <select
                name="convention"
                className={inputClass}
                defaultValue={tm?.convention ?? 'monthly-12'}
              >
                <option value="monthly-12">{t('loanConvention_monthly')}</option>
                <option value="daily-365">{t('loanConvention_daily')}</option>
              </select>
              <span className="mt-1 block text-xs font-normal text-faint">
                {t('loanConventionHint')}
              </span>
            </label>
            <button className={buttonClass} disabled={save.isPending}>
              {t('save')}
            </button>
          </form>
        </details>
      )}
    </li>
  );
}

function PayoffPlanner({ debts }: { debts: Account[] }) {
  const { t } = useTranslation();
  const digitsOf = useDigits();
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<Payoff | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const cur = debts.find((d) => d.id === picked[0])?.currency ?? 'USD';
  const run = useMutation({
    mutationFn: (b: object) => api<Payoff>('POST', '/loans/payoff-plan', b),
    onSuccess: (r) => {
      setError(null);
      setRes(r);
    },
    onError: (e) => {
      setRes(null);
      setError(apiErrorMessage(e, t('failed')));
    },
  });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const monthly = parseMajor(String(f.get('monthly')), digitsOf(cur));
    if (!monthly || picked.length === 0) {
      setError(t('loanInvalid'));
      return;
    }
    const strategy = String(f.get('strategy'));
    run.mutate({
      accountIds: picked,
      monthly,
      strategy,
      ...(strategy === 'custom' ? { order: picked } : {}),
    });
  };
  const money = (m: string) =>
    `${formatMinor(m, digitsOf(res?.currency ?? cur))} ${res?.currency ?? cur}`;
  return (
    <Collapsible id="loans.payoff" title={t('payoffTitle')}>
      <p className="text-sm text-faint">{t('payoffNote')}</p>
      {error && (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      )}
      <form onSubmit={submit} className="space-y-2">
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium text-sub">{t('payoffDebts')}</legend>
          {debts.map((d) => (
            <label key={d.id} className="flex items-center gap-2 text-sm text-fg">
              <input
                type="checkbox"
                checked={picked.includes(d.id)}
                onChange={(e) =>
                  setPicked(e.target.checked ? [...picked, d.id] : picked.filter((x) => x !== d.id))
                }
              />
              {d.name} ({d.currency})
            </label>
          ))}
        </fieldset>
        <Field label={t('payoffMonthly')} name="monthly" required inputMode="decimal" />
        <label className="block text-sm font-medium text-sub">
          {t('payoffStrategy')}
          <select name="strategy" className={inputClass} defaultValue="avalanche">
            <option value="avalanche">{t('payoffAvalanche')}</option>
            <option value="snowball">{t('payoffSnowball')}</option>
            <option value="custom">{t('payoffCustom')}</option>
          </select>
        </label>
        <button className={buttonClass} disabled={run.isPending}>
          {t('payoffRun')}
        </button>
      </form>
      {res && (
        <div role="status" className="space-y-1 text-sm">
          {res.insufficient ? (
            <p className="font-medium text-crit">
              {t('payoffInsufficient', { min: money(res.minimums) })}
            </p>
          ) : res.neverPaysOff ? (
            <p className="font-medium text-crit">{t('loanNever')}</p>
          ) : (
            <>
              <p className="text-fg">
                {t('payoffResult', { months: res.months ?? 0, interest: money(res.totalInterest) })}
              </p>
              {Object.keys(res.futureRateChanges ?? {}).length > 0 && (
                <p className="text-warn">
                  {t('payoffFutureRate', {
                    names: Object.keys(res.futureRateChanges ?? {})
                      .map((id) => debts.find((d) => d.id === id)?.name)
                      .filter(Boolean)
                      .join(', '),
                  })}
                </p>
              )}
              <ul className="text-sub">
                {res.payoff.map((p) => (
                  <li key={p.id}>
                    {debts.find((d) => d.id === p.id)?.name}: {p.date ?? t('loanNever')} (
                    {money(p.interest)})
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </Collapsible>
  );
}

export function LoansPage() {
  const { t } = useTranslation();
  const accounts = useAccounts(false);
  const debts = (accounts.data ?? []).filter((a) => DEBT.has(a.type));
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-fg">{t('loansTitle')}</h1>
      {accounts.isPending && <ListSkeleton />}
      {accounts.isError && (
        <ErrorState error={accounts.error} onRetry={() => void accounts.refetch()} />
      )}
      {accounts.data && debts.length === 0 && <EmptyState message={t('loansEmpty')} />}
      <ul className="space-y-3">
        {debts.map((a) => (
          <LoanCard key={a.id} a={a} />
        ))}
      </ul>
      {debts.length > 0 && <PayoffPlanner debts={debts} />}
    </div>
  );
}
