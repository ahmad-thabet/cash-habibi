import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { formatMinor } from '../money';
import { useDigits } from './data';
import { smallButtonClass } from './Field';

interface Point {
  date: string;
  balance: string;
}
interface Result {
  from: string;
  to: string;
  accounts: {
    accountId: string;
    name: string;
    currency: string;
    startBalance: string;
    points: Point[];
    lowest: Point;
    firstBelowZero: string | null;
    flagged: boolean;
  }[];
}

/** Stepped line of the projected balance. Plain SVG, direction-neutral; the table below is the accessible form. */
function Line({
  start,
  from,
  to,
  points,
  label,
}: {
  start: string;
  from: string;
  to: string;
  points: Point[];
  label: string;
}) {
  const W = 240;
  const H = 48;
  const day = (d: string) => Date.parse(d) / 86400000;
  const span = Math.max(1, day(to) - day(from));
  const all = [{ date: from, balance: start }, ...points];
  const vals = all.map((p) => Number(p.balance));
  const lo = Math.min(0, ...vals);
  const hi = Math.max(0, ...vals);
  const y = (v: number) => H - ((v - lo) / Math.max(1, hi - lo)) * H;
  const x = (d: string) => ((day(d) - day(from)) / span) * W;
  let path = `M0 ${y(Number(start))}`;
  for (const p of points) path += ` H${x(p.date)} V${y(Number(p.balance))}`;
  path += ` H${W}`;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-12 w-60" role="img" aria-label={label}>
      <line
        x1="0"
        x2={W}
        y1={y(0)}
        y2={y(0)}
        stroke="currentColor"
        strokeOpacity="0.3"
        strokeDasharray="3"
      />
      <path d={path} fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

/** Scheduled cash flow forecast (#98): per account, own currency, scheduled payments only. */
export function ForecastSection() {
  const { t } = useTranslation();
  const digits = useDigits();
  const [months, setMonths] = useState<3 | 6 | 12>(6);
  const q = useQuery({
    queryKey: ['rep-forecast', months],
    queryFn: () => api<Result>('GET', `/reports/forecast?months=${months}`),
  });
  return (
    <section className="mt-4" aria-label={t('forecastTitle')}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="font-medium">{t('forecastTitle')}</h3>
        {([3, 6, 12] as const).map((m) => (
          <button
            key={m}
            className={smallButtonClass}
            aria-pressed={months === m}
            onClick={() => setMonths(m)}
          >
            {t('forecastMonths', { count: m })}
          </button>
        ))}
      </div>
      <p className="mb-2 text-sm text-faint">{t('forecastScope')}</p>
      {q.isPending ? (
        <p className="text-faint">{t('loading')}</p>
      ) : q.isError ? (
        <p role="alert" className="text-crit">
          {apiErrorMessage(q.error, t('failed'))}
        </p>
      ) : q.data.accounts.length === 0 ? (
        <p className="text-faint">{t('forecastEmpty')}</p>
      ) : (
        <ul className="space-y-3">
          {q.data.accounts.map((a) => {
            const d = digits(a.currency);
            const end = a.points.length ? a.points[a.points.length - 1]!.balance : a.startBalance;
            return (
              <li key={a.accountId} className="rounded border border-edge/30 p-2">
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <span className="font-medium">{a.name}</span>
                  <span className="text-faint">{a.currency}</span>
                  {a.flagged && a.firstBelowZero ? (
                    <span role="alert" className="text-crit">
                      {t('forecastBelowZero', { date: a.firstBelowZero })}
                    </span>
                  ) : null}
                </div>
                <Line
                  start={a.startBalance}
                  from={q.data.from}
                  to={q.data.to}
                  points={a.points}
                  label={t('forecastChartLabel', { name: a.name })}
                />
                <div className="table-wrap">
                  <table className="stack-sm w-full text-xs font-mono tabular-nums">
                    <caption className="sr-only">
                      {t('forecastChartLabel', { name: a.name })}
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col" className="text-start">
                          {t('forecastNow')}
                        </th>
                        <th scope="col" className="text-end">
                          {t('forecastLowest')}
                        </th>
                        <th scope="col" className="text-end">
                          {t('forecastEnd', { date: q.data.to })}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="text-start">{formatMinor(a.startBalance, d)}</td>
                        <td
                          className={`text-end ${a.lowest.balance.startsWith('-') ? 'text-crit' : ''}`}
                        >
                          {formatMinor(a.lowest.balance, d)} · {a.lowest.date}
                        </td>
                        <td className={`text-end ${end.startsWith('-') ? 'text-crit' : ''}`}>
                          {formatMinor(end, d)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
