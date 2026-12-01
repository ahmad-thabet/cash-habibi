import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { panelClass } from './Field';

interface Session {
  id: string;
  device: string;
  ip: string | null;
  createdAt: string;
  lastActiveAt: string;
  current: boolean;
}
interface SecEvent {
  id: string;
  kind: string;
  at: string;
  device: string;
  ip?: string | null;
}

const when = (d: string) => new Date(d).toLocaleString();

/** Settings > Security: where you are signed in, and the last 90 days of sign-in and security events. */
export function SecuritySettings() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const sessions = useQuery({
    queryKey: ['sessions'],
    queryFn: () => api<Session[]>('GET', '/auth/sessions'),
  });
  const events = useQuery({
    queryKey: ['security-events'],
    queryFn: () => api<SecEvent[]>('GET', '/auth/security-events'),
  });
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['sessions'] });
    await qc.invalidateQueries({ queryKey: ['security-events'] });
  };
  const onError = (e: unknown) => setError(apiErrorMessage(e, t('failed')));
  const revoke = useMutation({
    mutationFn: (id: string) => api('DELETE', `/auth/sessions/${id}`),
    onSuccess: async () => {
      setError(null);
      await refresh();
    },
    onError,
  });
  const revokeOthers = useMutation({
    mutationFn: () => api('DELETE', '/auth/sessions'),
    onSuccess: async () => {
      setError(null);
      await refresh();
    },
    onError,
  });
  const list = sessions.data ?? [];
  return (
    <section className={`${panelClass} space-y-3`} aria-labelledby="security-title">
      <h2 id="security-title" className="font-semibold text-fg">
        {t('securityTitle')}
      </h2>
      <p className="text-sm text-faint">{t('securityNote')}</p>
      {error && (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      )}
      {sessions.isPending && <p className="text-sm text-faint">{t('loadingEllipsis')}</p>}
      {sessions.isError && (
        <p role="alert" className="text-sm text-crit">
          {t('failed')}
        </p>
      )}
      <ul className="divide-y divide-edge/30 text-sm">
        {list.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="text-fg">
              {s.device}
              {s.current ? <span className="text-ok"> ({t('securityThisDevice')})</span> : null}
              <span className="block text-xs text-faint">
                {t('securityCreated')}: {when(s.createdAt)} · {t('securityLastActive')}:{' '}
                {when(s.lastActiveAt)}
                {s.ip ? ` · ${s.ip}` : ''}
              </span>
            </span>
            {!s.current && (
              <button
                type="button"
                className="min-h-11 text-faint underline underline-offset-2 hover:text-crit"
                aria-label={t('securitySignOutAria', { device: s.device })}
                disabled={revoke.isPending}
                onClick={() => revoke.mutate(s.id)}
              >
                {t('securitySignOut')}
              </button>
            )}
          </li>
        ))}
      </ul>
      {list.length > 1 && (
        <button
          type="button"
          className="min-h-11 text-sm text-brand underline underline-offset-2"
          disabled={revokeOthers.isPending}
          onClick={() => revokeOthers.mutate()}
        >
          {t('securitySignOutOthers')}
        </button>
      )}
      <details>
        <summary className="cursor-pointer text-sm font-medium text-sub">
          {t('securityEvents')}
        </summary>
        {events.isPending && <p className="text-sm text-faint">{t('loadingEllipsis')}</p>}
        {events.data && events.data.length === 0 && (
          <p className="text-sm text-faint">{t('securityNoEvents')}</p>
        )}
        <ul className="mt-2 divide-y divide-edge/30 text-sm">
          {(events.data ?? []).map((e) => (
            <li key={e.id} className="py-1">
              <span className="text-fg">{t(`securityEvent_${e.kind}`)}</span>{' '}
              <span className="text-xs text-faint">
                {when(e.at)} · {e.device}
                {e.ip ? ` · ${e.ip}` : ''}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
