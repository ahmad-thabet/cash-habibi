import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { formatMinor, parseMajor } from '../money';
import { panelClass } from './Field';

export type SchedDraft = {
  amount: string;
  accountId: string;
  frequency: string;
  startDate: string;
  weekend: string;
  direction: string;
};

/** Live summary beside the add-scheduled-payment form: the amount and the next five due dates. */
export function SchedSummary({
  draft,
  currency,
  digits,
}: {
  draft: SchedDraft;
  currency: string | undefined;
  digits: number;
}) {
  const { t } = useTranslation();
  const minor = currency ? parseMajor(draft.amount, digits) : null;
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(draft.startDate);
  const next = useQuery({
    queryKey: ['sched-preview', draft.frequency, draft.startDate, draft.weekend],
    queryFn: () =>
      api<{ dates: string[] }>(
        'GET',
        `/scheduled-payments/preview?frequency=${draft.frequency}&startDate=${draft.startDate}&weekendAdjustment=${draft.weekend}`,
      ),
    enabled: validDate,
    retry: false,
  });
  const signed = minor === null ? null : draft.direction === 'expense' ? `-${minor}` : minor;
  return (
    <aside
      aria-label={t('summary')}
      aria-live="polite"
      className={`${panelClass} space-y-2 text-sm xl:sticky xl:top-20`}
    >
      <h2 className="font-semibold text-fg">{t('summary')}</h2>
      {signed === null || !currency ? (
        <p className="text-faint">{t('summaryEmpty')}</p>
      ) : (
        <p dir="ltr" className="font-mono text-lg tabular-nums text-fg">
          {formatMinor(signed, digits)} {currency}
        </p>
      )}
      <h3 className="pt-1 text-xs font-medium uppercase tracking-wide text-faint">
        {t('schedNext')}
      </h3>
      {!validDate && <p className="text-faint">{t('schedPickDate')}</p>}
      {next.isError && <p className="text-faint">{t('schedNoPreview')}</p>}
      {next.data && (
        <ol dir="ltr" className="space-y-1 font-mono tabular-nums text-sub">
          {next.data.dates.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ol>
      )}
    </aside>
  );
}
