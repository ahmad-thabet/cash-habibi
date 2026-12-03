import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../../api';
import { formatMinor } from '../../money';
import { useDigits } from '../data';
import { denseInputClass } from '../Field';

interface Row {
  currency: string;
  native: string;
  inBase: string | null;
  shareBps: number | null;
  shockedInBase: string | null;
  delta: string | null;
}
interface Result {
  baseCurrency: string;
  asOf: string;
  pct: number | null;
  totalBase: string;
  missingCurrencies: string[];
  rows: Row[];
}

/** FX exposure (#398): balances by currency at today's rate, with a what-if rate shock. */
export function FxExposureSection() {
  const { t } = useTranslation();
  const digits = useDigits();
  const [pct, setPct] = useState('');
  const shock = pct.trim() === '' ? null : Number.parseInt(pct, 10);
  const q = useQuery({
    queryKey: ['rep-fx-exposure', shock],
    queryFn: () =>
      api<Result>(
        'GET',
        `/reports/fx-exposure${shock === null || Number.isNaN(shock) ? '' : `?pct=${shock}`}`,
      ),
  });
  const base = q.data?.baseCurrency;
  const bd = digits(base ?? 'USD');
  return (
    <section className="mt-4" aria-label={t('fxExposureTitle')}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="font-medium">{t('fxExposureTitle')}</h3>
        <label className="flex items-center gap-1 text-sm">
          {t('fxExposureWhatIf')}
          <input
            className={denseInputClass}
            type="number"
            min={-99}
            max={1000}
            step={1}
            value={pct}
            onChange={(e) => setPct(e.target.value)}
            aria-label={t('fxExposureWhatIf')}
          />
        </label>
      </div>
      <p className="mb-2 text-sm text-faint">{t('fxExposureScope')}</p>
      {q.isPending ? (
        <p className="text-faint">{t('loading')}</p>
      ) : q.isError ? (
        <p role="alert" className="text-crit">
          {apiErrorMessage(q.error, t('failed'))}
        </p>
      ) : q.data.rows.length === 0 ? (
        <p className="text-faint">{t('fxExposureEmpty')}</p>
      ) : (
        <>
          <div className="table-wrap">
            <table className="stack-sm w-full text-xs font-mono tabular-nums">
              <caption className="sr-only">{t('fxExposureTitle')}</caption>
              <thead>
                <tr>
                  <th scope="col" className="text-start">
                    {t('fxExposureCurrency')}
                  </th>
                  <th scope="col" className="text-end">
                    {t('fxExposureNative')}
                  </th>
                  <th scope="col" className="text-end">
                    {t('fxExposureInBase', { currency: base })}
                  </th>
                  <th scope="col" className="text-end">
                    {t('fxExposureShare')}
                  </th>
                  {q.data.pct !== null ? (
                    <>
                      <th scope="col" className="text-end">
                        {t('fxExposureShocked', { pct: q.data.pct })}
                      </th>
                      <th scope="col" className="text-end">
                        {t('fxExposureDelta')}
                      </th>
                    </>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {q.data.rows.map((r) => {
                  const nd = digits(r.currency);
                  return (
                    <tr key={r.currency}>
                      <td className="text-start">{r.currency}</td>
                      <td className="text-end">{formatMinor(r.native, nd)}</td>
                      <td className="text-end">
                        {r.inBase === null ? '—' : formatMinor(r.inBase, bd)}
                      </td>
                      <td className="text-end">
                        {r.shareBps === null ? '—' : `${(r.shareBps / 100).toFixed(1)}%`}
                      </td>
                      {q.data.pct !== null ? (
                        <>
                          <td className="text-end">
                            {r.shockedInBase === null ? '—' : formatMinor(r.shockedInBase, bd)}
                          </td>
                          <td
                            className={`text-end ${r.delta?.startsWith('-') ? 'text-crit' : ''}`}
                          >
                            {r.delta === null ? '—' : formatMinor(r.delta, bd)}
                          </td>
                        </>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {q.data.missingCurrencies.length > 0 ? (
            <p className="mt-1 text-sm text-faint">
              {t('fxExposureMissing', { list: q.data.missingCurrencies.join(', ') })}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
