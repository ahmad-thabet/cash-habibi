import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, apiErrorMessage } from '../api';
import { smallButtonClass } from './Field';

interface AlertState {
  budgetId: string;
  categoryId: string;
  currency: string;
  reached: number | null;
  incomplete: boolean;
  missingRates: string[];
}
interface AlertSettings {
  accepted: boolean;
  enabled: boolean;
  thresholds: number[];
  suggested: number[];
  states: AlertState[];
}

/** Budget alerts (#96). Renders nothing when BUDGET_ALERTS_ENABLED is off (the endpoint 404s). */
export function BudgetAlertsPanel({ catName }: { catName: Map<string, string> }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const q = useQuery({
    queryKey: ['budget-alerts'],
    queryFn: () =>
      api<AlertSettings>('GET', '/budget-alerts').catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }),
  });
  const save = useMutation({
    mutationFn: (v: { enabled: boolean; thresholds: number[] }) => api('PUT', '/budget-alerts', v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['budget-alerts'] }),
    onError: (e) => setMsg({ ok: false, text: apiErrorMessage(e, t('failed')) }),
  });
  const test = useMutation({
    mutationFn: () => api<{ ok: boolean; error: string | null }>('POST', '/budget-alerts/test'),
    onSuccess: (r) =>
      setMsg(r.ok ? { ok: true, text: t('alertTestSent') } : { ok: false, text: r.error ?? '' }),
    onError: (e) => setMsg({ ok: false, text: apiErrorMessage(e, t('failed')) }),
  });
  const s = q.data;
  if (!s) return null;
  const pct = (a: number[]) => a.map((n) => `${n}%`).join(', ');
  const over = s.states.filter((x) => x.reached !== null || x.incomplete);
  return (
    <div className="mb-3 rounded border border-edge/30 p-2 text-sm" aria-label={t('budgetAlerts')}>
      <h3 className="font-medium">{t('budgetAlerts')}</h3>
      {!s.accepted ? (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span className="text-faint">{t('alertSuggest', { thresholds: pct(s.suggested) })}</span>
          <button
            className={smallButtonClass}
            disabled={save.isPending}
            onClick={() => save.mutate({ enabled: true, thresholds: s.suggested })}
          >
            {t('alertTurnOn')}
          </button>
        </div>
      ) : (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span>
            {s.enabled ? t('alertOn', { thresholds: pct(s.thresholds) }) : t('alertOff')}
          </span>
          <button
            className={smallButtonClass}
            disabled={save.isPending}
            onClick={() => save.mutate({ enabled: !s.enabled, thresholds: s.thresholds })}
          >
            {s.enabled ? t('alertTurnOff') : t('alertTurnOn')}
          </button>
          <button className={smallButtonClass} disabled={test.isPending} onClick={() => test.mutate()}>
            {t('alertTest')}
          </button>
        </div>
      )}
      {msg && (
        <p role="status" className={msg.ok ? 'mt-1 text-ok' : 'mt-1 text-crit'}>
          {msg.text}
        </p>
      )}
      {s.enabled && over.length > 0 && (
        <ul className="mt-1">
          {over.map((x) => (
            <li key={x.budgetId} className={x.incomplete ? 'text-faint' : 'text-crit'}>
              {x.incomplete
                ? t('alertCannotCheck', {
                    category: catName.get(x.categoryId) ?? t('category'),
                    rates: x.missingRates.join(', '),
                  })
                : t('alertReached', {
                    category: catName.get(x.categoryId) ?? t('category'),
                    percent: x.reached,
                  })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
