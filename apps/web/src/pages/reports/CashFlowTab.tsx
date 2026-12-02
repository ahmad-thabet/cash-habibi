import { useQuery } from '@tanstack/react-query';
import { reportQueryString } from '@cash-habibi/core';
import { useTranslation } from 'react-i18next';
import { api } from '../../api';
import { formatMinor } from '../../money';
import { useDigits } from '../data';
import { IncomeSavingsSection } from '../IncomeSavings';
import { useReportSearch } from './search';

interface Flow {
  incomplete: boolean;
  missingRates: string[];
  totals: { income: string; expense: string; net: string };
  months: { month: string; income: string; expense: string; net: string }[];
}

/** Cash flow tab (#340): the monthly income/expense table with Income & savings stacked below. */
export function CashFlowTab() {
  const { t } = useTranslation();
  const digits = useDigits();
  const { from, to, currency } = useReportSearch();
  const flow = useQuery({
    queryKey: ['rep-flow', from, to, currency ?? null],
    queryFn: () =>
      api<Flow & { currency: string }>(
        'GET',
        `/reports/cashflow?${reportQueryString({ from, to, currency })}`,
      ),
  });
  const cur = flow.data?.currency ?? currency ?? 'USD';
  const m = (v: string | null) => (v === null ? '—' : `${formatMinor(v, digits(cur))} ${cur}`);

  return (
    <>
      <section>
        <h2 className="mb-2 font-semibold text-fg">{t('cashFlow')}</h2>
        {(flow.data?.missingRates.length ?? 0) > 0 && (
          <p className="mb-1 text-sm text-warn">
            {t('missingRatesWarn', { list: flow.data!.missingRates.join(', ') })}
          </p>
        )}
        <div className="table-wrap">
          <table className="stack-sm w-full text-sm font-mono tabular-nums">
            <thead>
              <tr className="text-start text-xs text-faint">
                <th>{t('month')}</th>
                <th className="text-end">{t('income')}</th>
                <th className="text-end">{t('expense')}</th>
                <th className="text-end">{t('net')}</th>
              </tr>
            </thead>
            <tbody>
              {(flow.data?.months ?? []).map((r) => (
                <tr key={r.month} className="border-t border-edge/30">
                  <td>{r.month}</td>
                  <td className="text-end">{m(r.income)}</td>
                  <td className="text-end">{m(r.expense)}</td>
                  <td className="text-end">{m(r.net)}</td>
                </tr>
              ))}
            </tbody>
            {flow.data && (
              <tfoot>
                <tr className="border-t border-edge/60 font-medium">
                  <td>{t('total')}</td>
                  <td className="text-end">{m(flow.data.totals.income)}</td>
                  <td className="text-end">{m(flow.data.totals.expense)}</td>
                  <td className="text-end">{m(flow.data.totals.net)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        <p className="mt-1 text-xs text-faint">{t('cashFlowNote')}</p>
      </section>

      <IncomeSavingsSection from={from} to={to} />
    </>
  );
}
