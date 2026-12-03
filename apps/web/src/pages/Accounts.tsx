import { Collapsible } from './Collapsible';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { today } from '../dates';
import { formatMinor, parseMajor } from '../money';
import { buttonClass, Field, inputClass, panelClass, smallButtonClass } from './Field';
import { HistoryManageTabs } from './Tabs';
import { EmptyState, ErrorState, ListSkeleton } from './State';
import { useAccounts, usePickerCurrencies, useDigits } from './data';

const TYPES = [
  'cash',
  'checking',
  'savings',
  'credit_card',
  'brokerage',
  'crypto',
  'loan',
  'mortgage',
  'property',
  'vehicle',
  'precious_metal',
  'other_asset',
  'other_liability',
];

import { AccountShares } from './AccountShares';

export function AccountsPage() {
  const { t } = useTranslation();
  const accounts = useAccounts(true);
  const currencies = usePickerCurrencies();
  const digits = useDigits();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [type, setType] = useState('checking');
  // #391: one action removes all demo data (demo accounts and their transactions).
  const removeDemo = useMutation({
    mutationFn: () => api('DELETE', '/demo-data'),
    onSuccess: async () => {
      for (const k of ['accounts', 'transactions', 'balance', 'dashboard'])
        await qc.invalidateQueries({ queryKey: [k] });
    },
  });
  const create = useMutation({
    mutationFn: (b: unknown) => api('POST', '/accounts', b),
    onSuccess: async () => {
      setError(null);
      await qc.invalidateQueries({ queryKey: ['accounts'] });
      await qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (e) => setError(apiErrorMessage(e, t('failed'))),
  });
  const archive = useMutation({
    mutationFn: (v: { id: string; isArchived: boolean }) =>
      api('PATCH', `/accounts/${v.id}`, { isArchived: v.isArchived }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['accounts'] }),
  });

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const currency = String(f.get('currency'));
    const opening = parseMajor(String(f.get('openingBalance') || '0'), digits(currency));
    if (opening === null) return setError(t('openingBalanceInvalid', { digits: digits(currency) }));
    create.mutate({
      name: f.get('name'),
      type,
      currency,
      openingBalance: opening,
      openingDate: f.get('openingDate'),
    });
  };

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold text-fg">{t('accountsTitle')}</h1>
      <HistoryManageTabs
        history={
          accounts.isPending ? (
            <ListSkeleton />
          ) : accounts.isError ? (
            <ErrorState error={accounts.error} onRetry={() => accounts.refetch()} />
          ) : (
            <>
              <ul className={`${panelClass} divide-y divide-edge/30 !p-0`}>
                {(accounts.data ?? [])
                  .filter((a) => !a.isArchived)
                  .map((a) => (
                    <AccountRow
                      key={a.id}
                      a={a}
                      onArchive={() => archive.mutate({ id: a.id, isArchived: !a.isArchived })}
                    />
                  ))}
                {(accounts.data ?? []).filter((a) => !a.isArchived).length === 0 && (
                  <li>
                    <EmptyState message={t('noAccounts')} />
                  </li>
                )}
              </ul>
              {(accounts.data ?? []).some((a) => a.isDemo) && (
                <button
                  type="button"
                  className={smallButtonClass}
                  disabled={removeDemo.isPending}
                  onClick={() => removeDemo.mutate()}
                >
                  {t('demoRemove')}
                </button>
              )}
              {(accounts.data ?? []).some((a) => a.isArchived) && (
                <Collapsible id="accounts.archived" title={t('archivedAccounts')}>
                  <ul className={`${panelClass} divide-y divide-edge/30 !p-0`}>
                    {(accounts.data ?? [])
                      .filter((a) => a.isArchived)
                      .map((a) => (
                        <AccountRow
                          key={a.id}
                          a={a}
                          onArchive={() => archive.mutate({ id: a.id, isArchived: !a.isArchived })}
                        />
                      ))}
                  </ul>
                </Collapsible>
              )}
            </>
          )
        }
        manage={
          <form onSubmit={submit} className={`${panelClass} space-y-3`}>
            <h2 className="font-semibold text-fg">{t('addAccount')}</h2>
            <Field label={t('name')} name="name" required maxLength={100} />
            <label className="block text-sm font-medium text-sub">
              {t('type')}
              <select value={type} onChange={(e) => setType(e.target.value)} className={inputClass}>
                {TYPES.map((ty) => (
                  <option key={ty} value={ty}>
                    {t(`accType_${ty}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-medium text-sub">
              {t('currency')}
              <select name="currency" defaultValue="JOD" className={inputClass}>
                {(currencies.data ?? []).map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} {c.name}
                  </option>
                ))}
              </select>
            </label>
            <Field
              label={t('openingBalance')}
              name="openingBalance"
              inputMode="decimal"
              defaultValue="0"
            />
            <Field
              label={t('openingDate')}
              name="openingDate"
              type="date"
              required
              defaultValue={today()}
            />
            {error && (
              <p role="alert" className="text-sm text-crit">
                {error}
              </p>
            )}
            <button className={buttonClass} disabled={create.isPending}>
              {t('addAccount')}
            </button>
          </form>
        }
      />
    </div>
  );
}

function AccountRow({
  a,
  onArchive,
}: {
  a: { id: string; name: string; type: string; currency: string; isArchived: boolean; isDemo?: boolean };
  onArchive: () => void;
}) {
  const { t } = useTranslation();
  const digits = useDigits();
  const [sharing, setSharing] = useState(false);
  const bal = useQuery({
    queryKey: ['balance', a.id],
    queryFn: () => api<{ balance: string | null }>('GET', `/accounts/${a.id}/balance`),
  });
  return (
    <li className="transition hover:bg-white/[0.02]">
      <div className="flex items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand/10 font-mono text-xs font-bold text-brand">
            {a.currency.slice(0, 1)}
          </span>
          <div>
            <div className={a.isArchived ? 'text-faint line-through' : 'font-medium text-fg'}>
              {a.name}
              {a.isDemo ? (
                <span className="ms-2 rounded-full bg-brand/15 px-2 py-0.5 text-xs font-medium text-brand">
                  {t('demoBadge')}
                </span>
              ) : null}
            </div>
            <div className="text-xs text-faint">
              {t(`accType_${a.type}`)} · {a.currency}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="font-mono tabular-nums text-fg">
            {bal.data?.balance == null
              ? t('na')
              : formatMinor(bal.data.balance, digits(a.currency))}
          </span>
          {!a.isArchived && (
            <button
              onClick={() => setSharing(!sharing)}
              aria-expanded={sharing}
              className="text-xs text-faint underline decoration-faint underline-offset-2 transition hover:text-fg"
            >
              {t('shareButton')}
            </button>
          )}
          <button
            onClick={onArchive}
            className="text-xs text-faint underline decoration-faint underline-offset-2 transition hover:text-fg"
          >
            {a.isArchived ? t('restore') : t('archive')}
          </button>
        </div>
      </div>
      {sharing && <AccountShares accountId={a.id} />}
    </li>
  );
}
