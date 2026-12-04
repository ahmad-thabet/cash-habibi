import { useQuery } from '@tanstack/react-query';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { matchPreset, presetRange, REPORT_PRESETS, type ReportPreset } from '@cash-habibi/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchMe } from '../../api';
import { today } from '../../dates';
import { denseInputClass } from '../Field';
import { usePickerCurrencies } from '../data';
import { saveWindow, useReportSearch } from './search';

/**
 * Shared reports range picker and currency control (#341): a preset fills the URL window, the
 * date inputs edit a custom window directly, and every choice is remembered on this device for
 * the next visit. The date inputs only show for a custom window, so a visible control always
 * means what it says.
 */
export function RangeControls() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { from, to, currency, compare } = useReportSearch();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const canCompare = /\/reports\/(net-worth|cash-flow|spending)$/.test(pathname);
  const me = useQuery({ queryKey: ['me'], queryFn: fetchMe });
  const currencies = usePickerCurrencies();
  const cur = currency ?? me.data?.baseCurrency ?? 'USD';
  const preset = matchPreset(from, to, today());
  const [editing, setEditing] = useState(false);
  const apply = (patch: Record<string, string>) => {
    saveWindow({ from, to, currency: cur, ...patch });
    void navigate({
      to: '.',
      search: (prev: Record<string, unknown>) => ({ ...prev, ...patch }),
      replace: true,
    });
  };
  const PRESET_LABELS: Record<ReportPreset, string> = {
    'this-month': t('presetThisMonth'),
    '3m': t('preset3m'),
    '6m': t('preset6m'),
    '12m': t('preset12m'),
    ytd: t('presetYtd'),
  };
  const options = currencies.data ?? [];
  const codes = options.some((c) => c.code === cur) ? options : [...options, { code: cur } as (typeof options)[number]];
  return (
    <>
      <label className="min-w-0 flex-1 basis-36 text-sm sm:basis-auto sm:flex-none">
        {t('reportRange')}
        <select
          aria-label={t('reportRange')}
          value={preset === null || editing ? 'custom' : preset}
          onChange={(e) => {
            const v = e.target.value;
            if (v === 'custom') return setEditing(true);
            setEditing(false);
            apply(presetRange(v as ReportPreset, today()));
          }}
          className={denseInputClass}
        >
          {REPORT_PRESETS.map((p) => (
            <option key={p} value={p}>
              {PRESET_LABELS[p]}
            </option>
          ))}
          <option value="custom">{t('presetCustom')}</option>
        </select>
      </label>
      {(preset === null || editing) && (
        <>
          <label className="min-w-0 flex-1 basis-36 text-sm sm:basis-auto sm:flex-none">
            {t('from')}
            <input
              type="date"
              value={from}
              onChange={(e) => apply({ from: e.target.value })}
              className={denseInputClass}
            />
          </label>
          <label className="min-w-0 flex-1 basis-36 text-sm sm:basis-auto sm:flex-none">
            {t('to')}
            <input
              type="date"
              value={to}
              onChange={(e) => apply({ to: e.target.value })}
              className={denseInputClass}
            />
          </label>
        </>
      )}
      <label className="min-w-0 flex-1 basis-36 text-sm sm:basis-auto sm:flex-none">
        {t('currency')}
        <select
          aria-label={t('currency')}
          value={cur}
          onChange={(e) => apply({ currency: e.target.value })}
          className={denseInputClass}
        >
          {codes.map((c) => (
            <option key={c.code} value={c.code}>
              {c.code}
            </option>
          ))}
        </select>
      </label>
      {canCompare && (
        <label className="flex items-center gap-1 self-end pb-1.5 text-sm">
          <input
            type="checkbox"
            checked={compare}
            onChange={(e) =>
              void navigate({
                to: '.',
                search: (prev: Record<string, unknown>) => ({
                  ...prev,
                  compare: e.target.checked ? true : undefined,
                }),
                replace: true,
              })
            }
          />
          {t('compareToggle')}
        </label>
      )}
    </>
  );
}
