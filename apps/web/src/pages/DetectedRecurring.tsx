import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { formatMinor } from '../money';
import { useDigits } from './data';
import { smallButtonClass } from './Field';

export interface DetectedItem {
  payeeId: string;
  payeeName: string;
  currency: string;
  amount: string;
  cadence: 'weekly' | 'monthly' | 'yearly';
  lastDate: string;
  nextDate: string;
  count: number;
  priceRise: { from: string; to: string } | null;
  dismissed: boolean;
}
interface Detected {
  items: DetectedItem[];
  yearlyByCurrency: { currency: string; total: string }[];
}

/** Recurring payments found in history (#102). Accept only prefills the add form; nothing is created here. */
export function DetectedRecurring({ onAccept }: { onAccept: (d: DetectedItem) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const digits = useDigits();
  const [showDismissed, setShowDismissed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['detected-recurring', showDismissed],
    queryFn: () =>
      api<Detected>('GET', `/scheduled-payments/detected?includeDismissed=${showDismissed}`),
  });
  const toggle = useMutation({
    mutationFn: (v: { d: DetectedItem; dismiss: boolean }) =>
      api('POST', `/scheduled-payments/detected/${v.dismiss ? 'dismiss' : 'restore'}`, {
        payeeId: v.d.payeeId,
        currency: v.d.currency,
      }),
    onSuccess: async () => {
      setError(null);
      await qc.invalidateQueries({ queryKey: ['detected-recurring'] });
    },
    onError: (e) => setError(apiErrorMessage(e, t('failed'))),
  });
  return (
    <section aria-label={t('detectedTitle')}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="font-semibold text-fg">{t('detectedTitle')}</h2>
        <label className="ms-auto flex items-center gap-1 text-sm">
          <input
            type="checkbox"
            checked={showDismissed}
            onChange={(e) => setShowDismissed(e.target.checked)}
          />
          {t('detectedShowDismissed')}
        </label>
      </div>
      {error && (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      )}
      {q.isPending ? (
        <p className="text-faint">{t('loading')}</p>
      ) : q.isError ? (
        <p role="alert" className="text-crit">
          {apiErrorMessage(q.error, t('failed'))}
        </p>
      ) : q.data.items.length === 0 ? (
        <p className="text-faint">{t('detectedEmpty')}</p>
      ) : (
        <>
          <ul className="divide-y divide-edge/30">
            {q.data.items.map((d) => (
              <li
                key={`${d.payeeId}|${d.currency}`}
                className={`flex flex-wrap items-center justify-between gap-2 py-2 ${d.dismissed ? 'opacity-60' : ''}`}
              >
                <span>
                  {d.payeeName}{' '}
                  <span className="text-xs text-faint">
                    {t(`freq_${d.cadence}`)} · {t('detectedLast', { date: d.lastDate })} ·{' '}
                    {t('detectedNext', { date: d.nextDate })}
                    {d.priceRise ? (
                      <span className="block text-warn">
                        {t('detectedPriceRise', {
                          from: `${formatMinor(d.priceRise.from, digits(d.currency))} ${d.currency}`,
                          to: `${formatMinor(d.priceRise.to, digits(d.currency))} ${d.currency}`,
                        })}
                      </span>
                    ) : null}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="font-mono tabular-nums">
                    {formatMinor(d.amount, digits(d.currency))} {d.currency}
                  </span>
                  {d.dismissed ? (
                    <button
                      className={smallButtonClass}
                      onClick={() => toggle.mutate({ d, dismiss: false })}
                    >
                      {t('detectedRestore')}
                    </button>
                  ) : (
                    <>
                      <button className={smallButtonClass} onClick={() => onAccept(d)}>
                        {t('detectedAccept')}
                      </button>
                      <button
                        className={smallButtonClass}
                        onClick={() => toggle.mutate({ d, dismiss: true })}
                      >
                        {t('detectedDismiss')}
                      </button>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {q.data.yearlyByCurrency.length > 0 && (
            <p className="mt-2 text-sm text-faint">
              {t('detectedYearly')}{' '}
              <span className="font-mono tabular-nums">
                {q.data.yearlyByCurrency
                  .map((y) => `${formatMinor(y.total, digits(y.currency))} ${y.currency}`)
                  .join(', ')}
              </span>
            </p>
          )}
        </>
      )}
    </section>
  );
}
