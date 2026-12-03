import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { formatMinor } from '../money';
import { useDigits } from './data';
import { denseInputClass } from './Field';

interface Amounts {
  proceeds: string;
  costBasis: string;
  fees: string;
  realized: string;
  dividends: string;
}
interface Row extends Amounts {
  accountId: string;
  accountName: string;
  currency: string;
  instrumentId: string;
  symbol: string;
}
interface Yearly {
  year: number;
  method: string;
  rows: Row[];
  totals: (Amounts & { currency: string })[];
}
interface Ev {
  id: string;
  type: string;
  tradeDate: string;
  quantity: string | null;
  grossAmount: string | null;
  feeAmount: string;
}

function Drill({ row, year }: { row: Row; year: number }) {
  const { t } = useTranslation();
  const digits = useDigits();
  const q = useQuery({
    queryKey: ['inv-yearly-drill', row.accountId, row.instrumentId, year],
    queryFn: () =>
      api<Ev[]>(
        'GET',
        `/investment-events?accountId=${row.accountId}&instrumentId=${row.instrumentId}&from=${year}-01-01&to=${year}-12-31`,
      ),
  });
  if (q.isPending) return <p className="text-faint">{t('loading')}</p>;
  if (q.isError)
    return (
      <p role="alert" className="text-crit">
        {apiErrorMessage(q.error, t('failed'))}
      </p>
    );
  return (
    <ul className="text-xs">
      {q.data.map((e) => (
        <li key={e.id} className="flex justify-between gap-2">
          <span>
            {e.tradeDate} · {t(`ev_${e.type}`)}
            {e.quantity ? ` × ${e.quantity.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')}` : ''}
          </span>
          <span className="font-mono tabular-nums">
            {e.grossAmount
              ? `${formatMinor(e.grossAmount, digits(row.currency))} ${row.currency}`
              : ''}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Realized gains and dividends for one calendar year (#104). Information only. */
export function InvestmentYearlySection() {
  const { t } = useTranslation();
  const digits = useDigits();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['inv-yearly', year],
    queryFn: () => api<Yearly>('GET', `/investments/yearly?year=${year}`),
  });
  const m = (v: string, cur: string) => `${formatMinor(v, digits(cur))} ${cur}`;
  const cols = ['proceeds', 'costBasis', 'fees', 'realized', 'dividends'] as const;
  return (
    <section aria-label={t('invYearlyTitle')}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="font-semibold text-fg">{t('invYearlyTitle')}</h2>
        <select
          aria-label={t('year')}
          className={denseInputClass}
          value={year}
          onChange={(e) => setYear(Number(e.target.value))}
        >
          {Array.from({ length: 11 }, (_, i) => thisYear - i).map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <a
          className="ms-auto text-sm underline"
          href={`/api/v1/investments/yearly.csv?year=${year}`}
        >
          {t('invYearlyCsv')}
        </a>
      </div>
      {q.data && (
        <p className="mb-2 text-xs text-faint">
          {t('costBasisActive')}:{' '}
          {t(
            q.data.method === 'weighted-average'
              ? 'costBasis_average'
              : `costBasis_${q.data.method}`,
          )}
        </p>
      )}
      {q.isPending ? (
        <p className="text-faint">{t('loading')}</p>
      ) : q.isError ? (
        <p role="alert" className="text-crit">
          {apiErrorMessage(q.error, t('failed'))}
        </p>
      ) : q.data.rows.length === 0 ? (
        <p className="text-faint">{t('invYearlyEmpty', { year })}</p>
      ) : (
        <div className="table-wrap">
          <table className="w-full text-sm font-mono tabular-nums">
            <thead>
              <tr className="text-start text-xs text-faint">
                <th scope="col">{t('symbol')}</th>
                <th scope="col" className="text-end">{t('proceeds')}</th>
                <th scope="col" className="text-end">{t('costBasis')}</th>
                <th scope="col" className="text-end">{t('fees')}</th>
                <th scope="col" className="text-end">{t('realized')}</th>
                <th scope="col" className="text-end">{t('dividends')}</th>
              </tr>
            </thead>
            <tbody>
              {q.data.rows.map((r) => {
                const k = `${r.accountId}|${r.instrumentId}`;
                return (
                  <tr key={k} className="border-t border-edge/30 align-top">
                    <td>
                      <button
                        className="underline"
                        aria-expanded={open === k}
                        onClick={() => setOpen(open === k ? null : k)}
                      >
                        {r.symbol}
                      </button>{' '}
                      <span className="text-xs text-faint">{r.accountName}</span>
                      {open === k && <Drill row={r} year={year} />}
                    </td>
                    {cols.map((c) => (
                      <td key={c} className="text-end">
                        {m(r[c], r.currency)}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              {q.data.totals.map((tt) => (
                <tr key={tt.currency} className="border-t border-edge/60 font-medium">
                  <td>
                    {t('total')} {tt.currency}
                  </td>
                  {cols.map((c) => (
                    <td key={c} className="text-end">
                      {m(tt[c], tt.currency)}
                    </td>
                  ))}
                </tr>
              ))}
            </tfoot>
          </table>
        </div>
      )}
      <p className="mt-1 text-xs text-faint">{t('invYearlyNote')}</p>
    </section>
  );
}
