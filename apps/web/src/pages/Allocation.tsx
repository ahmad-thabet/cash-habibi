import { useQuery } from '@tanstack/react-query';
import { ListSkeleton } from './State';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { formatMinor } from '../money';
import { HorizontalBarChart } from '../charts/HorizontalBarChart';
import { useDigits } from './data';

interface Bucket {
  value: string;
  pct: string | null;
}
interface Allocation {
  asOf: string;
  baseCurrency: string;
  missingRates: string[];
  unpricedPositions: number;
  archivedPositions: number;
  total: string;
  byType: (Bucket & { type: string })[];
  byCurrency: (Bucket & { currency: string })[];
}

function useAllocation() {
  return useQuery({
    queryKey: ['allocation'],
    queryFn: () => api<Allocation>('GET', '/investments/allocation'),
  });
}

/** Portfolio allocation by instrument type and currency, valued in the base currency. */
export function AllocationSection() {
  const { t } = useTranslation();
  const digits = useDigits();
  const alloc = useAllocation();

  const money = (v: string) =>
    alloc.data
      ? `${formatMinor(v, digits(alloc.data.baseCurrency))} ${alloc.data.baseCurrency}`
      : v;

  return (
    <section aria-labelledby="allocation-heading">
      <h2 id="allocation-heading" className="mb-2 font-semibold text-fg">
        {t('allocTitle')}
      </h2>
      {alloc.isPending && <ListSkeleton rows={2} />}
      {alloc.isError && (
        <p role="alert" className="text-sm text-crit">
          {apiErrorMessage(alloc.error, t('failed'))}
        </p>
      )}
      {alloc.data && (
        <>
          {alloc.data.missingRates.length > 0 && (
            <p className="text-sm text-warn">
              {t('missingRatesList', { list: alloc.data.missingRates.join(', ') })}
            </p>
          )}
          {alloc.data.byType.length === 0 ? (
            <p className="text-faint">{t('allocEmpty')}</p>
          ) : (
            <>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="glass-panel rounded-2xl p-4 text-sm">
                  <h3 className="mb-2 font-medium text-fg">{t('allocByType')}</h3>
                  <table className="w-full">
                    <tbody>
                      {alloc.data.byType.map((b) => (
                        <tr key={b.type}>
                          <td className="py-0.5">{t(`it_${b.type}`, b.type)}</td>
                          <td className="py-0.5 text-end">{money(b.value)}</td>
                          <td className="py-0.5 text-end text-sub w-16">
                            {b.pct === null ? '—' : `${b.pct}%`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="glass-panel rounded-2xl p-4 text-sm">
                  <h3 className="mb-2 font-medium text-fg">{t('allocByCurrency')}</h3>
                  <table className="w-full">
                    <tbody>
                      {alloc.data.byCurrency.map((b) => (
                        <tr key={b.currency}>
                          <td className="py-0.5">{b.currency}</td>
                          <td className="py-0.5 text-end">{money(b.value)}</td>
                          <td className="py-0.5 text-end text-sub w-16">
                            {b.pct === null ? '—' : `${b.pct}%`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <p className="mt-2 text-sm text-sub">
                {t('allocTotal', { value: money(alloc.data.total) })}
                {alloc.data.unpricedPositions > 0 &&
                  ` ${t('allocUnpriced', { count: alloc.data.unpricedPositions })}`}
                {alloc.data.archivedPositions > 0 &&
                  ` ${t('allocArchived', { count: alloc.data.archivedPositions })}`}
              </p>
            </>
          )}
        </>
      )}
    </section>
  );
}

/**
 * Allocation as horizontal bars (#343): the same /investments/allocation data as the tables above,
 * one chart per breakdown, each with a table toggle that keeps the exact values and share.
 */
export function AllocationCharts() {
  const { t } = useTranslation();
  const digits = useDigits();
  const alloc = useAllocation();
  const money = (v: string) =>
    alloc.data
      ? `${formatMinor(v, digits(alloc.data.baseCurrency))} ${alloc.data.baseCurrency}`
      : v;

  if (alloc.isPending) return <ListSkeleton rows={2} />;
  if (alloc.isError)
    return (
      <p role="alert" className="text-sm text-crit">
        {apiErrorMessage(alloc.error, t('failed'))}
      </p>
    );
  if (!alloc.data) return null;
  const a = alloc.data;
  return (
    <section aria-labelledby="allocation-heading">
      <h2 id="allocation-heading" className="mb-2 font-semibold text-fg">
        {t('allocTitle')}
      </h2>
      {a.missingRates.length > 0 && (
        <p className="text-sm text-warn">{t('missingRatesList', { list: a.missingRates.join(', ') })}</p>
      )}
      {a.byType.length === 0 ? (
        <p className="text-faint">{t('allocEmpty')}</p>
      ) : (
        <>
          <HorizontalBarChart
            title={t('allocByType')}
            points={a.byType.map((b) => ({
              label: t(`it_${b.type}`, b.type),
              value: Number(b.value),
              detail: b.pct === null ? null : `${b.pct}%`,
            }))}
            formatValue={(v) => money(String(Math.round(v)))}
            detailHeader={t('allocShare')}
          />
          <HorizontalBarChart
            title={t('allocByCurrency')}
            points={a.byCurrency.map((b) => ({
              label: b.currency,
              value: Number(b.value),
              detail: b.pct === null ? null : `${b.pct}%`,
            }))}
            formatValue={(v) => money(String(Math.round(v)))}
            detailHeader={t('allocShare')}
          />
          <p className="mt-2 text-sm text-sub">
            {t('allocTotal', { value: money(a.total) })}
            {a.unpricedPositions > 0 && ` ${t('allocUnpriced', { count: a.unpricedPositions })}`}
            {a.archivedPositions > 0 && ` ${t('allocArchived', { count: a.archivedPositions })}`}
          </p>
        </>
      )}
    </section>
  );
}
