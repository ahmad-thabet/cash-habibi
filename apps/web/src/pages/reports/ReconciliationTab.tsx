import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../../api';
import { today } from '../../dates';
import { denseInputClass, smallButtonClass } from '../Field';
import { formatMinor, parseMajor } from '../../money';
import { useAccounts, useDigits } from '../data';

interface Recon {
  accountId: string;
  name: string;
  currency: string;
  latest: {
    id: string;
    asOf: string;
    asserted: string;
    computed: string | null;
    difference: string | null;
  } | null;
}

/** Reconciliation tab (#340): the latest bank assertion per account and the assertion form. */
export function ReconciliationTab() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const digits = useDigits();
  const accounts = useAccounts();
  const [error, setError] = useState<string | null>(null);
  const recon = useQuery({
    queryKey: ['recon'],
    queryFn: () => api<Recon[]>('GET', '/reconciliation'),
  });

  const onError = (e: unknown) => setError(apiErrorMessage(e, t('failed')));
  const mut = useMutation({
    mutationFn: (v: { method: string; path: string; body?: unknown }) =>
      api(v.method, v.path, v.body),
    onSuccess: async () => {
      setError(null);
      await qc.invalidateQueries({ queryKey: ['recon'] });
    },
    onError,
  });

  const assert = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const acc = (accounts.data ?? []).find((a) => a.id === f.get('accountId'));
    if (!acc) return setError(t('chooseAccount'));
    const balance = parseMajor(String(f.get('balance')), digits(acc.currency));
    if (balance === null) return setError(t('balanceInvalid'));
    mut.mutate({
      method: 'POST',
      path: `/accounts/${acc.id}/assertions`,
      body: { asOf: f.get('asOf'), balance },
    });
  };

  return (
    <section>
      <h2 className="mb-1 font-semibold text-fg">{t('reconciliation')}</h2>
      <p className="mb-2 text-sm text-sub">{t('reconNote')}</p>
      {error && (
        <p role="alert" className="mb-1 text-sm text-crit">
          {error}
        </p>
      )}
      <ul className="divide-y divide-edge/30 text-sm">
        {(recon.data ?? []).map((a) => (
          <li key={a.accountId} className="flex justify-between py-1.5 font-mono tabular-nums">
            <span>{a.name}</span>
            <span>
              {a.latest
                ? t('bankSays', {
                    date: a.latest.asOf,
                    asserted: formatMinor(a.latest.asserted, digits(a.currency)),
                  })
                : t('noAssertion')}
              {a.latest && (
                <span
                  className={
                    a.latest.difference && a.latest.difference !== '0'
                      ? 'font-medium text-crit'
                      : 'text-ok'
                  }
                >
                  {a.latest.difference === null
                    ? '—'
                    : formatMinor(a.latest.difference, digits(a.currency))}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
      <form onSubmit={assert} className="mt-2 flex flex-wrap items-end gap-2 text-sm">
        <label>
          {t('account')}
          <select name="accountId" className={denseInputClass} required>
            {(accounts.data ?? [])
              .filter((a) => a.valuationMode === 'transactions' && !a.isArchived)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.currency})
                </option>
              ))}
          </select>
        </label>
        <label>
          {t('asOf')}
          <input
            name="asOf"
            type="date"
            defaultValue={today()}
            className={denseInputClass}
            required
          />
        </label>
        <label>
          {t('statementBalance')}
          <input name="balance" inputMode="decimal" className={denseInputClass} required />
        </label>
        <button className={smallButtonClass}>{t('check')}</button>
      </form>
    </section>
  );
}
