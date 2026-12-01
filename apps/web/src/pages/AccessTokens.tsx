import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { buttonClass, Field, inputClass, panelClass } from './Field';

interface Row {
  id: string;
  name: string;
  prefix: string;
  scope: 'read' | 'write';
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
}
type Created = Row & { token: string };

/** Settings > Access tokens. The token is shown once; only its hash is stored. */
export function AccessTokensSettings() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);
  const [copied, setCopied] = useState(false);
  const list = useQuery({
    queryKey: ['access-tokens'],
    queryFn: () => api<Row[]>('GET', '/access-tokens'),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['access-tokens'] });
  const onError = (e: unknown) => setError(apiErrorMessage(e, t('failed')));
  const make = useMutation({
    mutationFn: (b: object) => api<Created>('POST', '/access-tokens', b),
    onSuccess: async (c) => {
      setError(null);
      setCopied(false);
      setCreated(c);
      await refresh();
    },
    onError,
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api('DELETE', `/access-tokens/${id}`),
    onSuccess: async () => {
      setError(null);
      await refresh();
    },
    onError,
  });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const days = Number(f.get('tokenDays'));
    make.mutate({
      name: String(f.get('tokenName')),
      scope: String(f.get('tokenScope')),
      ...(days > 0 ? { expiresInDays: days } : {}),
    });
    e.currentTarget.reset();
  };
  const fmt = (d: string | null) => (d ? new Date(d).toLocaleString() : t('tokenNever'));
  return (
    <section className={`${panelClass} space-y-3`} aria-labelledby="tokens-title">
      <h2 id="tokens-title" className="font-semibold text-fg">
        {t('tokensTitle')}
      </h2>
      <p className="text-sm text-faint">{t('tokensNote')}</p>
      {error && (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      )}
      <ul className="divide-y divide-edge/30 text-sm">
        {(list.data ?? []).map((k) => (
          <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="text-fg">
              {k.name} <code className="text-faint">{k.prefix}…</code>{' '}
              <span className="text-faint">
                ({t(k.scope === 'write' ? 'tokenScopeWrite' : 'tokenScopeRead')},{' '}
                {t('tokenLastUsed')}: {fmt(k.lastUsedAt)}
                {k.expiresAt ? `, ${t('tokenExpires')}: ${fmt(k.expiresAt)}` : ''}
                {k.revokedAt ? `, ${t('tokenRevoked')}` : ''})
              </span>
            </span>
            {!k.revokedAt && (
              <button
                type="button"
                className="text-faint underline underline-offset-2 hover:text-crit"
                aria-label={t('tokenRevokeAria', { name: k.name })}
                onClick={() => revoke.mutate(k.id)}
              >
                {t('tokenRevoke')}
              </button>
            )}
          </li>
        ))}
      </ul>
      <form onSubmit={submit} className="space-y-2">
        <Field label={t('tokenName')} name="tokenName" required maxLength={80} />
        <label className="block text-sm font-medium text-sub">
          {t('tokenScope')}
          <select name="tokenScope" className={inputClass} defaultValue="read">
            <option value="read">{t('tokenScopeRead')}</option>
            <option value="write">{t('tokenScopeWrite')}</option>
          </select>
        </label>
        <Field label={t('tokenDays')} name="tokenDays" type="number" min={1} max={3650} />
        <button className={buttonClass} disabled={make.isPending}>
          {t('tokenCreate')}
        </button>
      </form>
      {created && (
        <div role="status" className="space-y-1 rounded-xl border border-edge/60 p-3 text-sm">
          <p className="text-fg">{t('tokenShownOnce')}</p>
          <input
            readOnly
            aria-label={t('tokenValue')}
            value={created.token}
            className={inputClass}
            onFocus={(e) => e.currentTarget.select()}
          />
          <button
            type="button"
            className="text-brand underline underline-offset-2"
            onClick={() => {
              void navigator.clipboard.writeText(created.token).then(() => setCopied(true));
            }}
          >
            {t(copied ? 'tokenCopied' : 'tokenCopy')}
          </button>
        </div>
      )}
    </section>
  );
}
