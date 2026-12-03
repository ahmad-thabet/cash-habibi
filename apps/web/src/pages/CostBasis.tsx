import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { formatMinor } from '../money';
import { denseInputClass } from './Field';
import { useDigits } from './data';

type Method = 'average' | 'fifo' | 'specific';
interface Config {
  defaultMethod: Method;
  accountOverrides: Record<string, Method>;
}
interface Compare {
  currencies: {
    currency: string;
    beforeRealized: string;
    afterRealized: string;
    realizedChange: string;
  }[];
}
const METHODS: Method[] = ['average', 'fifo', 'specific'];

/** The active cost-basis method and a guarded way to change it (#115): compare first, then confirm. */
export function CostBasisSection() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const digits = useDigits();
  const q = useQuery({
    queryKey: ['cost-basis'],
    queryFn: () => api<Config>('GET', '/investments/cost-basis'),
  });
  const [pick, setPick] = useState<Method | null>(null);
  const cmp = useMutation({
    mutationFn: (m: Method) =>
      api<Compare>('POST', '/investments/cost-basis/compare', {
        defaultMethod: m,
        accountOverrides: q.data?.accountOverrides ?? {},
      }),
  });
  const apply = useMutation({
    mutationFn: (m: Method) =>
      api<Config>('PUT', '/investments/cost-basis', {
        defaultMethod: m,
        accountOverrides: q.data?.accountOverrides ?? {},
      }),
    onSuccess: async () => {
      setPick(null);
      cmp.reset();
      for (const k of ['cost-basis', 'positions', 'performance', 'inv-yearly', 'inv-yearly-drill'])
        await qc.invalidateQueries({ queryKey: [k] });
    },
  });
  const m = (v: string, cur: string) => `${formatMinor(v, digits(cur))} ${cur}`;
  if (q.isPending) return <p className="text-faint">{t('loading')}</p>;
  if (q.isError)
    return (
      <p role="alert" className="text-crit">
        {apiErrorMessage(q.error, t('failed'))}
      </p>
    );
  const active = q.data.defaultMethod;
  const err = cmp.error ?? apply.error;
  return (
    <section aria-label={t('costBasisTitle')}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="font-semibold text-fg">{t('costBasisTitle')}</h2>
        <span className="text-sm text-faint">
          {t('costBasisActive')}: <strong>{t(`costBasis_${active}`)}</strong>
        </span>
        <select
          aria-label={t('costBasisChoose')}
          className={denseInputClass}
          value={pick ?? active}
          onChange={(e) => {
            setPick(e.target.value as Method);
            cmp.reset();
          }}
        >
          {METHODS.map((x) => (
            <option key={x} value={x}>
              {t(`costBasis_${x}`)}
            </option>
          ))}
        </select>
        {pick && pick !== active && (
          <button type="button" className="text-sm underline" onClick={() => cmp.mutate(pick)}>
            {t('costBasisCompare')}
          </button>
        )}
      </div>
      {err && (
        <p role="alert" className="text-sm text-crit">
          {apiErrorMessage(err, t('failed'))}
        </p>
      )}
      {cmp.data && pick && (
        <div className="rounded border border-edge p-3 text-sm">
          {cmp.data.currencies.length === 0 ? (
            <p className="text-faint">{t('costBasisNoSells')}</p>
          ) : (
            <div className="table-wrap">
              <table className="stack-sm w-full font-mono tabular-nums">
                <thead>
                  <tr className="text-start text-xs text-faint">
                    <th scope="col">{t('currency')}</th>
                    <th scope="col" className="text-end">{t('costBasisBefore')}</th>
                    <th scope="col" className="text-end">{t('costBasisAfter')}</th>
                    <th scope="col" className="text-end">{t('costBasisChange')}</th>
                  </tr>
                </thead>
                <tbody>
                  {cmp.data.currencies.map((c) => (
                    <tr key={c.currency}>
                      <td>{c.currency}</td>
                      <td className="text-end">{m(c.beforeRealized, c.currency)}</td>
                      <td className="text-end">{m(c.afterRealized, c.currency)}</td>
                      <td className="text-end">{m(c.realizedChange, c.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-2 text-faint">{t('costBasisNote')}</p>
          <div className="mt-2 flex gap-3">
            <button
              type="button"
              className="rounded bg-brand px-3 py-1 text-on-brand"
              disabled={apply.isPending}
              onClick={() => apply.mutate(pick)}
            >
              {t('costBasisApply', { method: t(`costBasis_${pick}`) })}
            </button>
            <button
              type="button"
              className="underline"
              onClick={() => {
                setPick(null);
                cmp.reset();
              }}
            >
              {t('cancel')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
