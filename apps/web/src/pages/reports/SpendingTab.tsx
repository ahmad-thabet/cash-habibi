import { useQuery } from '@tanstack/react-query';
import { reportQueryString } from '@cash-habibi/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api';
import { formatMinor } from '../../money';
import { useDigits } from '../data';
import { useReportSearch } from './search';

interface Spend {
  total: string;
  incomplete: boolean;
  missingRates: string[];
  items: {
    key: string | null;
    name: string;
    parentId?: string | null;
    own: string;
    total: string;
  }[];
}
interface Matrix {
  currency: string;
  months: string[];
  incomplete: boolean;
  missingRates: string[];
  rows: {
    categoryId: string | null;
    name: string;
    cells: string[];
    total: string;
    average: string;
  }[];
  totals: { perMonth: string[]; grand: string; average: string };
}
interface Drill {
  lines: {
    transactionId: string;
    date: string;
    currency: string;
    amount: string;
    description: string | null;
    accountName: string | null;
  }[];
}

/** Spending tab (#340): the by-dimension spending report with the monthly matrix and drill-down. */
export function SpendingTab() {
  const { t } = useTranslation();
  const digits = useDigits();
  const { from, to, currency } = useReportSearch();
  const [groupBy, setGroupBy] = useState<'category' | 'month' | 'tag' | 'payee'>('category');
  const range = reportQueryString({ from, to, currency });
  const spend = useQuery({
    queryKey: ['rep-spend', from, to, currency ?? null, groupBy],
    queryFn: () =>
      api<Spend & { currency: string }>('GET', `/reports/spending?${range}&groupBy=${groupBy}`),
  });
  const matrix = useQuery({
    queryKey: ['rep-matrix', from, to, currency ?? null],
    queryFn: () => api<Matrix>('GET', `/reports/spending-matrix?${range}`),
  });
  const [cell, setCell] = useState<{
    categoryId: string | null;
    month: string;
    name: string;
  } | null>(null);
  const drill = useQuery({
    queryKey: ['rep-drill', cell?.categoryId, cell?.month],
    queryFn: () =>
      api<Drill>(
        'GET',
        `/reports/spending-matrix/drilldown?categoryId=${cell!.categoryId ?? ''}&month=${cell!.month}`,
      ),
    enabled: cell !== null,
  });
  const cur = spend.data?.currency ?? matrix.data?.currency ?? currency ?? 'USD';
  const m = (v: string | null) => (v === null ? '—' : `${formatMinor(v, digits(cur))} ${cur}`);
  const warn = [
    ...new Set([...(spend.data?.missingRates ?? []), ...(matrix.data?.missingRates ?? [])]),
  ];

  return (
    <>
      {warn.length > 0 && (
        <p className="mb-1 text-sm text-warn">{t('missingRatesWarn', { list: warn.join(', ') })}</p>
      )}
      <section>
        <div className="mb-1 flex items-center gap-2">
          <h2 className="font-semibold text-fg">{t('spendingBy')}</h2>
          <select
            aria-label={t('spendingBy')}
            value={groupBy}
            onChange={(e) => setGroupBy(e.target.value as typeof groupBy)}
            className="rounded-lg border border-edge/60 bg-panel px-2 py-1 text-sm text-fg outline-none focus:border-brand/60"
          >
            {['category', 'month', 'tag', 'payee'].map((g) => (
              <option key={g} value={g}>
                {t(`g_${g}`)}
              </option>
            ))}
          </select>
          <span className="ms-auto text-sm font-mono tabular-nums">
            {t('totalIncomplete', {
              value: m(spend.data?.total ?? null),
              flag: spend.data?.incomplete ? t('incompleteFlag') : '',
            })}
          </span>
        </div>
        {(spend.data?.items.length ?? 0) === 0 ? (
          <p className="text-faint">{t('noSpending')}</p>
        ) : (
          <div className="table-wrap">
            <table className="stack-sm w-full text-sm font-mono tabular-nums">
              <tbody>
                {spend.data!.items.map((i) => (
                  <tr key={i.key ?? i.name} className="border-t border-edge/30">
                    <td className={i.parentId ? 'ps-4 text-dim' : ''}>{i.name}</td>
                    <td className="text-end">{m(i.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {groupBy === 'tag' && <p className="mt-1 text-xs text-faint">{t('tagNote')}</p>}
      </section>

      <section>
        <div className="mb-1 flex items-center gap-2">
          <h2 className="font-semibold text-fg">{t('repMatrix')}</h2>
          <a className="ms-auto text-sm underline" href={`/api/v1/reports/spending-matrix.csv?${range}`}>
            {t('matrixCsv')}
          </a>
        </div>
        {(matrix.data?.rows.length ?? 0) === 0 ? (
          <p className="text-faint">{t('noSpending')}</p>
        ) : (
          <div className="overflow-x-auto">
            <div className="table-wrap">
              <table className="stack-sm w-full text-sm font-mono tabular-nums">
                <thead>
                  <tr className="text-start text-xs text-faint">
                    <th>{t('category')}</th>
                    {matrix.data!.months.map((mo) => (
                      <th key={mo} className="text-end">
                        {mo}
                      </th>
                    ))}
                    <th className="text-end">{t('total')}</th>
                    <th className="text-end">{t('colAvg')}</th>
                  </tr>
                </thead>
                <tbody>
                  {matrix.data!.rows.map((r) => (
                    <tr key={r.categoryId ?? 'uncat'} className="border-t border-edge/30">
                      <td>{r.name}</td>
                      {r.cells.map((v, i) => {
                        const prev = i > 0 ? BigInt(r.cells[i - 1]!) : null;
                        const cur2 = BigInt(v);
                        const delta =
                          prev !== null && prev !== 0n
                            ? Number(((cur2 - prev) * 1000n) / prev) / 10
                            : null;
                        return (
                          <td key={i} className="text-end">
                            {cur2 === 0n ? (
                              <span className="text-faint">—</span>
                            ) : (
                              <button
                                className="underline decoration-dotted"
                                onClick={() =>
                                  setCell({
                                    categoryId: r.categoryId,
                                    month: matrix.data!.months[i]!,
                                    name: r.name,
                                  })
                                }
                              >
                                {m(v)}
                              </button>
                            )}
                            {delta !== null && (
                              <div className={`text-xs ${delta > 0 ? 'text-crit' : 'text-ok'}`}>
                                {delta > 0 ? '+' : ''}
                                {delta}%
                              </div>
                            )}
                          </td>
                        );
                      })}
                      <td className="text-end font-medium">{m(r.total)}</td>
                      <td className="text-end text-dim">{m(r.average)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-edge/60 font-medium">
                    <td>{t('total')}</td>
                    {matrix.data!.totals.perMonth.map((v, i) => (
                      <td key={i} className="text-end">
                        {m(v)}
                      </td>
                    ))}
                    <td className="text-end">{m(matrix.data!.totals.grand)}</td>
                    <td className="text-end text-dim">{m(matrix.data!.totals.average)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}
        {matrix.data?.incomplete && (
          <p className="mt-1 text-xs text-faint">
            {t('incompleteFlag')}: {matrix.data.missingRates.join(', ')}
          </p>
        )}
        {cell && (
          <div className="mt-2 rounded-xl border border-edge/40 p-3">
            <div className="mb-1 flex items-center justify-between">
              <h3 className="text-sm font-medium">
                {t('drillTitle', { name: cell.name, month: cell.month })}
              </h3>
              <button className="text-xs underline" onClick={() => setCell(null)}>
                {t('close')}
              </button>
            </div>
            {(drill.data?.lines.length ?? 0) === 0 ? (
              <p className="text-sm text-faint">{t('loading')}</p>
            ) : (
              <ul className="divide-y divide-edge/30 text-sm">
                {drill.data!.lines.map((l, i) => (
                  <li key={`${l.transactionId}-${i}`} className="flex justify-between gap-2 py-1">
                    <span>
                      {l.date} · {l.description ?? '—'}{' '}
                      <span className="text-xs text-faint">{l.accountName}</span>
                    </span>
                    <span className="font-mono tabular-nums">
                      {formatMinor(l.amount, digits(l.currency))} {l.currency}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </>
  );
}
