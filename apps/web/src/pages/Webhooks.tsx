import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { buttonClass, Field, inputClass, panelClass } from './Field';

interface Hook {
  id: string;
  url: string;
  events: string[];
  enabled: boolean;
  consecutiveFailures: number;
  disabledReason: string | null;
}
interface Delivery {
  id: string;
  event: string;
  status: 'ok' | 'failed';
  responseCode: number | null;
  durationMs: number;
  attempts: number;
  error: string | null;
  createdAt: string;
}
interface List {
  events: string[];
  webhooks: Hook[];
}

function Log({ id }: { id: string }) {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ['webhook-log', id],
    queryFn: () => api<Delivery[]>('GET', `/webhooks/${id}/deliveries`),
  });
  if (q.isPending) return <p className="text-faint">{t('loading')}</p>;
  if (q.isError)
    return (
      <p role="alert" className="text-crit">
        {apiErrorMessage(q.error, t('failed'))}
      </p>
    );
  if (q.data.length === 0) return <p className="text-faint">{t('hookLogEmpty')}</p>;
  return (
    <table className="w-full text-xs">
      <thead>
        <tr className="text-start text-faint">
          <th scope="col">{t('hookWhen')}</th>
          <th scope="col">{t('hookEvent')}</th>
          <th scope="col">{t('hookResult')}</th>
          <th scope="col">{t('hookAttempts')}</th>
          <th scope="col">{t('hookDuration')}</th>
        </tr>
      </thead>
      <tbody>
        {q.data.map((d) => (
          <tr key={d.id}>
            <td>{new Date(d.createdAt).toLocaleString()}</td>
            <td>{d.event}</td>
            <td className={d.status === 'ok' ? 'text-ok' : 'text-crit'}>
              {d.status === 'ok' ? t('hookOk') : t('hookFailed')} {d.responseCode ?? ''}
            </td>
            <td>{d.attempts}</td>
            <td>{d.durationMs} ms</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Settings > Webhooks (#112). Opt-in: nothing is sent until one is added. The secret is shown once. */
export function WebhooksSettings() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const list = useQuery({
    queryKey: ['webhooks'],
    queryFn: () => api<List>('GET', '/webhooks'),
  });
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['webhooks'] });
    await qc.invalidateQueries({ queryKey: ['webhook-log'] });
  };
  const onError = (e: unknown) => setError(apiErrorMessage(e, t('failed')));
  const make = useMutation({
    mutationFn: (b: object) => api<{ webhook: Hook; secret: string }>('POST', '/webhooks', b),
    onSuccess: async (c) => {
      setError(null);
      setSecret(c.secret);
      await refresh();
    },
    onError,
  });
  const patch = useMutation({
    mutationFn: (v: { id: string; enabled: boolean }) =>
      api('PATCH', `/webhooks/${v.id}`, { enabled: v.enabled }),
    onSuccess: async () => {
      setError(null);
      await refresh();
    },
    onError,
  });
  const del = useMutation({
    mutationFn: (id: string) => api('DELETE', `/webhooks/${id}`),
    onSuccess: refresh,
    onError,
  });
  const test = useMutation({
    mutationFn: (id: string) =>
      api<{ ok: boolean; status: number | null; error: string | null }>(
        'POST',
        `/webhooks/${id}/test`,
      ),
    onSuccess: async (r) => {
      setError(null);
      setNote(r.ok ? t('hookTestOk') : t('hookTestFailed', { detail: r.error ?? '' }));
      await refresh();
    },
    onError,
  });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const events = f.getAll('hookEvent').map(String);
    if (events.length === 0) {
      setError(t('hookPickEvent'));
      return;
    }
    make.mutate({ url: String(f.get('hookUrl')), events });
    e.currentTarget.reset();
  };
  return (
    <section className={`${panelClass} space-y-3`} aria-labelledby="webhooks-title">
      <h2 id="webhooks-title" className="font-semibold text-fg">
        {t('hooksTitle')}
      </h2>
      <p className="text-sm text-faint">{t('hooksNote')}</p>
      {error && (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      )}
      {note && (
        <p role="status" className="text-sm text-fg">
          {note}
        </p>
      )}
      <ul className="divide-y divide-edge/30 text-sm">
        {(list.data?.webhooks ?? []).map((h) => (
          <li key={h.id} className="space-y-1 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-fg">
                <code>{h.url}</code>{' '}
                <span className="text-faint">
                  ({h.events.join(', ')}; {h.enabled ? t('hookOn') : t('hookOff')})
                </span>
              </span>
              <span className="flex gap-3 text-faint">
                <button
                  type="button"
                  className="underline underline-offset-2"
                  onClick={() => test.mutate(h.id)}
                >
                  {t('hookTest')}
                </button>
                <button
                  type="button"
                  className="underline underline-offset-2"
                  onClick={() => patch.mutate({ id: h.id, enabled: !h.enabled })}
                >
                  {h.enabled ? t('hookTurnOff') : t('hookTurnOn')}
                </button>
                <button
                  type="button"
                  className="underline underline-offset-2"
                  onClick={() => setOpen(open === h.id ? null : h.id)}
                >
                  {t('hookLog')}
                </button>
                <button
                  type="button"
                  className="underline underline-offset-2 hover:text-crit"
                  aria-label={t('hookDeleteAria', { url: h.url })}
                  onClick={() => {
                    if (window.confirm(t('hookDeleteConfirm'))) del.mutate(h.id);
                  }}
                >
                  {t('hookDelete')}
                </button>
              </span>
            </div>
            {h.disabledReason && (
              <p role="alert" className="text-warn">
                {t('hookDisabledNotice', { reason: h.disabledReason })}
              </p>
            )}
            {open === h.id && <Log id={h.id} />}
          </li>
        ))}
      </ul>
      <form onSubmit={submit} className="space-y-2">
        <Field label={t('hookUrl')} name="hookUrl" type="url" required maxLength={2000} />
        <fieldset className="text-sm">
          <legend className="font-medium text-sub">{t('hookEvents')}</legend>
          {(list.data?.events ?? []).map((ev) => (
            <label key={ev} className="me-4 inline-flex items-center gap-1">
              <input type="checkbox" name="hookEvent" value={ev} defaultChecked />
              {ev}
            </label>
          ))}
        </fieldset>
        <button className={buttonClass} disabled={make.isPending}>
          {t('hookAdd')}
        </button>
      </form>
      {secret && (
        <div role="status" className="space-y-1 rounded-xl border border-edge/60 p-3 text-sm">
          <p className="text-fg">{t('hookSecretOnce')}</p>
          <input
            readOnly
            aria-label={t('hookSecret')}
            value={secret}
            className={inputClass}
            onFocus={(e) => e.currentTarget.select()}
          />
          <p className="text-faint">{t('hookVerify')}</p>
        </div>
      )}
    </section>
  );
}
