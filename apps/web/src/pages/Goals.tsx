import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { formatMinor, parseMajor } from '../money';
import { buttonClass, Field, inputClass, panelClass } from './Field';
import { useAccounts, useDigits, usePickerCurrencies } from './data';
import { ErrorState, ListSkeleton } from './State';

interface Goal {
  id: string;
  name: string;
  currency: string;
  targetAmount: string;
  targetDate: string | null;
  isArchived: boolean;
  accounts: { id: string; name: string; currency: string }[];
  current: string;
  percent: number;
  reached: boolean;
  remaining: string;
  projectedDate: string | null;
  noTrend: boolean;
  neededPerMonth: string | null;
  overdue: boolean;
  missingRates: string[];
}

function GoalCard({ g, onArchive }: { g: Goal; onArchive: (archived: boolean) => void }) {
  const { t } = useTranslation();
  const digits = useDigits()(g.currency);
  const fmt = (m: string) => `${formatMinor(m, digits)} ${g.currency}`;
  return (
    <li className={`${panelClass} space-y-2`}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold text-fg">{g.name}</h2>
        <button
          type="button"
          className="text-xs text-faint underline decoration-faint underline-offset-2 hover:text-fg"
          aria-label={t(g.isArchived ? 'goalRestoreAria' : 'goalArchiveAria', { name: g.name })}
          onClick={() => onArchive(!g.isArchived)}
        >
          {t(g.isArchived ? 'goalRestore' : 'archive')}
        </button>
      </div>
      <div
        role="progressbar"
        aria-label={g.name}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={g.percent}
        className="h-2 overflow-hidden rounded-full bg-white/10"
      >
        <div className="h-full bg-brand" style={{ width: `${g.percent}%` }} />
      </div>
      <p className="text-sm text-sub">
        {t('goalProgressText', {
          current: formatMinor(g.current, digits),
          target: fmt(g.targetAmount),
          percent: g.percent,
        })}
      </p>
      {g.reached ? (
        <p className="text-sm font-medium text-ok">{t('goalReached')}</p>
      ) : (
        <>
          <p className="text-sm text-faint">
            {g.projectedDate ? t('goalProjected', { date: g.projectedDate }) : t('goalNoTrend')}
          </p>
          {g.targetDate && (
            <p className="text-sm text-faint">
              {g.overdue
                ? t('goalOverdue', { date: g.targetDate })
                : t('goalNeeded', { amount: fmt(g.neededPerMonth ?? '0'), date: g.targetDate })}
            </p>
          )}
        </>
      )}
      <p className="text-xs text-faint">{g.accounts.map((a) => a.name).join(', ')}</p>
      {g.missingRates.length > 0 && (
        <p role="alert" className="text-xs text-warn">
          {t('goalMissingRates', { currencies: g.missingRates.join(', ') })}
        </p>
      )}
    </li>
  );
}

export function GoalsPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const accounts = useAccounts();
  const currencies = usePickerCurrencies();
  const digits = useDigits();
  const [showArchived, setShowArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const list = useQuery({
    queryKey: ['goals', showArchived],
    queryFn: () => api<Goal[]>('GET', `/goals?includeArchived=${showArchived}`),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['goals'] });
  const create = useMutation({
    mutationFn: (b: unknown) => api('POST', '/goals', b),
    onSuccess: async () => {
      setError(null);
      setPicked([]);
      await refresh();
    },
    onError: (e) => setError(apiErrorMessage(e, t('failed'))),
  });
  const archive = useMutation({
    mutationFn: (v: { id: string; isArchived: boolean }) =>
      api('PATCH', `/goals/${v.id}`, { isArchived: v.isArchived }),
    onSuccess: refresh,
    onError: (e) => setError(apiErrorMessage(e, t('failed'))),
  });

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const currency = String(f.get('currency'));
    const target = parseMajor(String(f.get('target')), digits(currency));
    if (target === null || target === '0' || target.startsWith('-'))
      return setError(t('amountPositive', { digits: digits(currency) }));
    if (picked.length === 0) return setError(t('goalPickAccount'));
    create.mutate(
      {
        name: String(f.get('goalName')),
        targetAmount: target,
        currency,
        targetDate: String(f.get('targetDate') ?? '') || null,
        accountIds: picked,
      },
      { onSuccess: () => form.reset() },
    );
  };

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold text-fg">{t('goalsTitle')}</h1>
      <label className="flex items-center gap-2 text-sm text-sub">
        <input
          type="checkbox"
          checked={showArchived}
          onChange={(e) => setShowArchived(e.target.checked)}
        />
        {t('goalShowArchived')}
      </label>
      {list.isError && (
        <p role="alert" className="text-sm text-crit">
          {apiErrorMessage(list.error, t('failed'))}
        </p>
      )}
      {list.isPending && <ListSkeleton />}
      {list.isError && <ErrorState error={list.error} onRetry={() => list.refetch()} />}
      <ul className="grid gap-4 md:grid-cols-2">
        {(list.data ?? []).map((g) => (
          <GoalCard
            key={g.id}
            g={g}
            onArchive={(isArchived) => archive.mutate({ id: g.id, isArchived })}
          />
        ))}
      </ul>
      {list.data?.length === 0 && <p className="text-faint">{t('goalEmpty')}</p>}
      <form onSubmit={submit} className={`${panelClass} space-y-3`}>
        <h2 className="font-semibold text-fg">{t('goalNew')}</h2>
        <Field label={t('name')} name="goalName" required maxLength={200} />
        <Field label={t('goalTarget')} name="target" inputMode="decimal" required />
        <label className="block text-sm font-medium text-sub">
          {t('currency')}
          <select name="currency" className={inputClass}>
            {(currencies.data ?? []).map((c) => (
              <option key={c.code} value={c.code}>
                {c.code}
              </option>
            ))}
          </select>
        </label>
        <Field label={t('goalTargetDate')} name="targetDate" type="date" />
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium text-sub">{t('goalAccounts')}</legend>
          {(accounts.data ?? []).map((a) => (
            <label key={a.id} className="flex items-center gap-2 text-sm text-sub">
              <input
                type="checkbox"
                checked={picked.includes(a.id)}
                onChange={(e) =>
                  setPicked(e.target.checked ? [...picked, a.id] : picked.filter((x) => x !== a.id))
                }
              />
              {a.name} ({a.currency})
            </label>
          ))}
        </fieldset>
        {error && (
          <p role="alert" className="text-sm text-crit">
            {error}
          </p>
        )}
        <button className={buttonClass} disabled={create.isPending}>
          {t('goalAdd')}
        </button>
      </form>
    </div>
  );
}
