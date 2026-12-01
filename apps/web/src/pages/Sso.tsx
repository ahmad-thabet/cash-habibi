import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage, type User } from '../api';
import { buttonClass, Field, panelClass } from './Field';

export interface SsoConfig {
  enabled: boolean;
  buttonLabel?: string | null;
  localLogin: boolean;
  linked: boolean;
}
interface Settings {
  issuer: string;
  clientId: string;
  scopes: string;
  buttonLabel: string;
  autoProvision: boolean;
  allowedEmailDomain: string | null;
  localLoginDisabled: boolean;
}
interface SettingsReply {
  callbackUrl: string;
  settings: Settings | null;
}

/** Settings > Single sign-in. Everyone can link or unlink their own identity; admins also configure the provider. */
export function SsoSettings({ user }: { user: User }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const cfg = useQuery({
    queryKey: ['sso-config'],
    queryFn: () => api<SsoConfig>('GET', '/auth/sso/config'),
  });
  const isAdmin = user.role === 'admin';
  const admin = useQuery({
    queryKey: ['sso-settings'],
    queryFn: () => api<SettingsReply>('GET', '/auth/sso/settings'),
    enabled: isAdmin && cfg.data !== undefined,
    retry: false,
  });
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['sso-config'] });
    void qc.invalidateQueries({ queryKey: ['sso-settings'] });
  };
  const onError = (e: unknown) => {
    setSaved(false);
    setError(apiErrorMessage(e, t('failed')));
  };
  const save = useMutation({
    mutationFn: (b: object) => api('PUT', '/auth/sso/settings', b),
    onSuccess: () => {
      setError(null);
      setSaved(true);
      done();
    },
    onError,
  });
  const test = useMutation({
    mutationFn: (issuer: string) => api('POST', '/auth/sso/settings/test', { issuer }),
    onSuccess: () => {
      setError(null);
      setSaved(false);
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => api('DELETE', '/auth/sso/settings'),
    onSuccess: done,
    onError,
  });
  const unlink = useMutation({
    mutationFn: () => api('DELETE', '/auth/sso/identity'),
    onSuccess: () => {
      setError(null);
      done();
    },
    onError,
  });
  // Without SSO_ENABLED the settings route answers 404 and nothing is shown.
  const settingsLoaded = admin.data !== undefined;
  if (!cfg.data || (!cfg.data.enabled && !settingsLoaded)) return null;
  const s = admin.data?.settings ?? null;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const secret = String(f.get('ssoSecret') ?? '');
    const domain = String(f.get('ssoDomain') ?? '').trim();
    save.mutate({
      issuer: String(f.get('ssoIssuer')).trim(),
      clientId: String(f.get('ssoClientId')).trim(),
      ...(secret ? { clientSecret: secret } : {}),
      scopes: String(f.get('ssoScopes')).trim() || 'openid email profile',
      buttonLabel: String(f.get('ssoLabel')).trim() || 'SSO',
      autoProvision: f.get('ssoAuto') === 'on',
      allowedEmailDomain: domain || null,
      localLoginDisabled: f.get('ssoLocalOff') === 'on',
    });
  };
  return (
    <section className={`${panelClass} space-y-3`} aria-labelledby="sso-title">
      <h2 id="sso-title" className="font-semibold text-fg">
        {t('ssoTitle')}
      </h2>
      <p className="text-sm text-faint">{t('ssoNote')}</p>
      {error && (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="text-sm text-fg">
          {t('ssoSaved')}
        </p>
      )}
      {cfg.data.enabled && (
        <p className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-fg">{t(cfg.data.linked ? 'ssoLinked' : 'ssoNotLinked')}</span>
          {cfg.data.linked ? (
            <button
              type="button"
              className="text-faint underline underline-offset-2 hover:text-crit"
              onClick={() => unlink.mutate()}
            >
              {t('ssoUnlink')}
            </button>
          ) : (
            <a
              className="text-brand underline underline-offset-2"
              href="/api/v1/auth/sso/start?link=1"
            >
              {t('ssoLink', { label: cfg.data.buttonLabel ?? 'SSO' })}
            </a>
          )}
        </p>
      )}
      {isAdmin && settingsLoaded && (
        <form onSubmit={submit} className="space-y-2" key={s?.issuer ?? 'new'}>
          <p className="text-sm text-faint">
            {t('ssoCallback')} <code className="break-all">{admin.data?.callbackUrl}</code>
          </p>
          <Field
            label={t('ssoIssuer')}
            name="ssoIssuer"
            type="url"
            required
            defaultValue={s?.issuer ?? ''}
          />
          <Field
            label={t('ssoClientId')}
            name="ssoClientId"
            required
            defaultValue={s?.clientId ?? ''}
          />
          <Field
            label={t('ssoClientSecret')}
            name="ssoSecret"
            type="password"
            autoComplete="off"
            required={!s}
            placeholder={s ? t('ssoSecretKeep') : ''}
          />
          <Field
            label={t('ssoScopes')}
            name="ssoScopes"
            defaultValue={s?.scopes ?? 'openid email profile'}
          />
          <Field label={t('ssoLabel')} name="ssoLabel" defaultValue={s?.buttonLabel ?? 'SSO'} />
          <Field
            label={t('ssoDomain')}
            name="ssoDomain"
            defaultValue={s?.allowedEmailDomain ?? ''}
          />
          <label className="flex items-center gap-2 text-sm text-fg">
            <input type="checkbox" name="ssoAuto" defaultChecked={s?.autoProvision ?? true} />
            {t('ssoAuto')}
          </label>
          <label className="flex items-center gap-2 text-sm text-fg">
            <input
              type="checkbox"
              name="ssoLocalOff"
              defaultChecked={s?.localLoginDisabled ?? false}
            />
            {t('ssoLocalOff')}
          </label>
          <p className="text-xs text-faint">{t('ssoLocalOffNote')}</p>
          <div className="flex flex-wrap gap-3">
            <button className={buttonClass} disabled={save.isPending}>
              {t('ssoSave')}
            </button>
            <button
              type="button"
              className="text-brand underline underline-offset-2"
              onClick={(e) => {
                const form = e.currentTarget.form;
                const v = form ? String(new FormData(form).get('ssoIssuer') ?? '') : '';
                if (v) test.mutate(v.trim());
              }}
            >
              {t('ssoTest')}
            </button>
            {s && (
              <button
                type="button"
                className="text-faint underline underline-offset-2 hover:text-crit"
                onClick={() => remove.mutate()}
              >
                {t('ssoRemove')}
              </button>
            )}
          </div>
          {test.isSuccess && (
            <p role="status" className="text-sm text-fg">
              {t('ssoTestOk')}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
