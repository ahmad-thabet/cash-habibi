import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { formatMinor, parseMajor } from '../money';
import { panelClass } from './Field';

type Rate = { from: string; to: string; date: string; rate: string };

/** Convert minor units using a rate string with up to 10 decimals, rounding half away from zero. */
export function convertMinor(
  minor: string,
  fromDigits: number,
  toDigits: number,
  rate: string,
): string {
  const [i = '0', f = ''] = rate.split('.');
  const scaled = BigInt(i + f.padEnd(10, '0').slice(0, 10));
  const neg = minor.startsWith('-');
  const abs = BigInt(neg ? minor.slice(1) : minor);
  const num = abs * scaled * 10n ** BigInt(toDigits);
  const den = 10n ** BigInt(fromDigits + 10);
  const q = (2n * num + den) / (2n * den);
  return `${neg ? '-' : ''}${q}`;
}

/**
 * Live summary beside the add-transaction form: the amount as the account will record it, its value in the
 * base currency with the rate and date, and an amber card with a link to fix a missing rate.
 */
export function TxSummary({
  amountText,
  currency,
  digits,
  date,
  expense,
  baseDigits,
}: {
  amountText: string;
  currency: string | undefined;
  digits: number;
  date: string;
  expense: boolean;
  baseDigits: (c: string) => number;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const base = qc.getQueryData<{ baseCurrency?: string }>(['me'])?.baseCurrency;
  const minor = currency ? parseMajor(amountText, digits) : null;
  const cross = !!currency && !!base && currency !== base;
  const rate = useQuery({
    queryKey: ['fx-rate', currency, base, date],
    queryFn: () => api<Rate>('GET', `/fx/rate?from=${currency}&to=${base}&date=${date}`),
    enabled: cross && minor !== null && /^\d{4}-\d{2}-\d{2}$/.test(date),
    retry: false,
  });
  const signed = minor === null ? null : expense ? `-${minor}` : minor;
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
      {cross && signed !== null && rate.data && (
        <p dir="ltr" className="font-mono tabular-nums text-sub">
          ≈{' '}
          {formatMinor(
            convertMinor(signed, digits, baseDigits(base!), rate.data.rate),
            baseDigits(base!),
          )}{' '}
          {base}
          <span className="block text-xs text-faint">
            {t('summaryRate', { rate: rate.data.rate, date: rate.data.date })}
          </span>
        </p>
      )}
      {cross && signed !== null && rate.isError && (
        <div role="alert" className="rounded-xl border border-warn/40 bg-warn/10 p-3 text-warn">
          <p>{t('summaryNoRate', { from: currency, to: base })}</p>
          <Link to="/settings" className="underline underline-offset-2">
            {t('summaryFixRate')}
          </Link>
        </div>
      )}
    </aside>
  );
}
