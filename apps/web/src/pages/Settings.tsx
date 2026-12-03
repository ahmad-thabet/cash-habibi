import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage, fetchMe, type User } from '../api';
import { denseInputClass, smallButtonClass } from './Field';
import { LANGS, setLanguage, type Lang } from '../i18n';
import {
  applyTheme,
  effectiveTheme,
  getPageThemes,
  getTheme,
  setPageTheme,
  type PageThemes as PageThemesMap,
} from '../theme';
import { BackupsSettings } from './Backups';
import { AccessTokensSettings } from './AccessTokens';
import { SecuritySettings } from './Security';
import { Collapsible } from './Collapsible';
import { TabList } from './TabList';
import { APP_VERSION } from '../version';
import { WebhooksSettings } from './Webhooks';
import { SsoSettings } from './Sso';
import { UsersSettings } from './Users';
import { RestoreSettings } from './Restore';
import {
  useCategories,
  useCurrencies,
  useImportRules,
  useTags,
  type ImportRule,
  type Named,
  type RuleDryRunMatch,
  type RuleDryRunResult,
} from './data';
import { ScreenLockSettings } from './ScreenLock';
import { formatMinor } from '../money';

interface Flags {
  fxFrankfurter: boolean;
  fxErapi: boolean;
  priceYahoo: boolean;
  priceCoingecko: boolean;
  lockedOff: string[];
}
interface Channel {
  id: string;
  type: 'webhook' | 'ntfy' | 'email';
  isActive: boolean;
  config: Record<string, string | undefined>;
  hasSecret: boolean;
}

const card = 'space-y-3 glass-panel rounded-2xl p-5';
const msg = (e: unknown) => apiErrorMessage(e, 'Failed');

const PROVIDERS = ['fxFrankfurter', 'fxErapi', 'priceYahoo', 'priceCoingecko'] as const;

interface SelectedCurrencies {
  codes: string[];
}

function CurrencySettings() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState('');
  const selected = useQuery({
    queryKey: ['settings', 'currencies'],
    queryFn: () => api<SelectedCurrencies>('GET', '/settings/currencies'),
  });
  const all = useCurrencies();
  const refresh = async (d: SelectedCurrencies) => {
    qc.setQueryData(['settings', 'currencies'], d);
    await qc.invalidateQueries({ queryKey: ['currencies'] });
  };
  const add = useMutation({
    mutationFn: (code: string) => api<SelectedCurrencies>('POST', '/settings/currencies', { code }),
    onSuccess: async (d) => {
      setError(null);
      setPick('');
      await refresh(d);
    },
    onError: (e) => setError(apiErrorMessage(e, t('failed'))),
  });
  const remove = useMutation({
    mutationFn: (code: string) => api<SelectedCurrencies>('DELETE', `/settings/currencies/${code}`),
    onSuccess: async (d) => {
      setError(null);
      await refresh(d);
    },
    onError: (e) => setError(apiErrorMessage(e, t('failed'))),
  });
  const codes = selected.data?.codes ?? [];
  const addable = (all.data ?? []).filter((c) => !codes.includes(c.code));
  return (
    <Collapsible id="settings.settingsCurrencies" title={t('settingsCurrencies')}>
      <p className="text-sm text-faint">{t('settingsCurrenciesHelp')}</p>
      {codes.length === 0 ? (
        <p className="text-sm text-faint">{t('settingsCurrenciesAllShown')}</p>
      ) : (
        <ul className="space-y-1">
          {codes.map((code) => (
            <li key={code} className="flex items-center justify-between text-sm">
              <span className="font-mono text-fg">{code}</span>
              <button
                className={smallButtonClass}
                onClick={() => remove.mutate(code)}
                disabled={remove.isPending}
              >
                {t('removeCurrency')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <select
          aria-label={t('addCurrency')}
          value={pick}
          onChange={(e) => setPick(e.target.value)}
          className={denseInputClass}
        >
          <option value="">{t('chooseCurrency')}</option>
          {addable.map((c) => (
            <option key={c.code} value={c.code}>
              {c.code} {c.name}
            </option>
          ))}
        </select>
        <button
          className={smallButtonClass}
          onClick={() => pick && add.mutate(pick)}
          disabled={!pick || add.isPending}
        >
          {t('addCurrency')}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      )}
    </Collapsible>
  );
}


interface JobsStatusOut {
  jobs: {
    name: string;
    label: string;
    lastRunAt: string | null;
    lastError: string | null;
    lastErrorAt: string | null;
  }[];
  storage: { attachmentsBytes: string };
}

const fmtBytes = (b: string) => {
  const n = Number(b); // float-ok: display-only size
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
};

/** #401: background job health (last success, last failure) and attachment storage usage. */
function JobsStatus() {
  const { t, i18n } = useTranslation();
  const status = useQuery({
    queryKey: ['settings-status'],
    queryFn: () => api<JobsStatusOut>('GET', '/settings/status'),
  });
  const when = (x: string | null) =>
    x ? new Date(x).toLocaleString(i18n.language) : t('jobNeverRan');
  return (
    <Collapsible id="settings.jobsTitle" title={t('jobsTitle')}>
      {(status.data?.jobs ?? []).map((j) => (
        <div key={j.name} className="text-sm">
          <span className="font-medium text-fg">{j.label}</span>
          <span className="text-sub">
            {' '}
            &middot; {t('jobLastRun')}: {when(j.lastRunAt)}
          </span>
          {j.lastError ? (
            <p className="text-warn">
              {t('jobLastError', { when: when(j.lastErrorAt) })}: {j.lastError}
            </p>
          ) : null}
        </div>
      ))}
      {status.data ? (
        <p className="text-sm text-sub">
          {t('storageUsage', { size: fmtBytes(status.data.storage.attachmentsBytes) })}
        </p>
      ) : null}
    </Collapsible>
  );
}

function Providers() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const flags = useQuery({
    queryKey: ['providers'],
    queryFn: () => api<Flags>('GET', '/settings/providers'),
  });
  const patch = useMutation({
    mutationFn: (b: Partial<Flags>) => api<Flags>('PATCH', '/settings/providers', b),
    onSuccess: (d) => qc.setQueryData(['providers'], d),
  });
  const refresh = useMutation({
    mutationFn: () =>
      api<{ updated: Record<string, string>; missing: string[] }>('POST', '/fx/refresh', {}),
  });
  return (
    <Collapsible id="settings.dataProviders" title={t('dataProviders')}>
      <p className="text-sm text-faint">{t('providersHelp')}</p>
      {PROVIDERS.map((k) => (
        <label key={k} className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={flags.data?.[k] ?? false}
            disabled={!flags.data || flags.data.lockedOff.includes(k) || patch.isPending}
            onChange={(e) => patch.mutate({ [k]: e.target.checked })}
          />
          {t(`p_${k}`)}
          {flags.data?.lockedOff.includes(k) ? t('lockedByServer') : ''}
        </label>
      ))}
      <button
        className={smallButtonClass}
        disabled={refresh.isPending}
        onClick={() => refresh.mutate()}
      >
        {t('refreshRates')}
      </button>
      {refresh.data ? (
        <p className="text-sm">
          {t('ratesUpdated', { count: Object.keys(refresh.data.updated).length })}
          {refresh.data.missing.length
            ? t('ratesMissing', { list: refresh.data.missing.join(', ') })
            : ''}
        </p>
      ) : null}
      {refresh.error ? (
        <p role="alert" className="text-sm text-crit">
          {msg(refresh.error)}
        </p>
      ) : null}
    </Collapsible>
  );
}

function TwoFactor({ user }: { user: User & { totpEnabled?: boolean } }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const done = async () => {
    setError(null);
    setCode('');
    setPassword('');
    await qc.invalidateQueries({ queryKey: ['me'] });
  };
  const start = useMutation({
    mutationFn: () => api<{ secret: string; otpauthUrl: string }>('POST', '/auth/totp/setup', {}),
    onSuccess: (d) => {
      setSetup(d);
      setError(null);
    },
    onError: (e) => setError(msg(e)),
  });
  const enable = useMutation({
    mutationFn: () => api<{ recoveryCodes: string[] }>('POST', '/auth/totp/enable', { code }),
    onSuccess: async (d) => {
      setCodes(d.recoveryCodes);
      setSetup(null);
      await done();
    },
    onError: (e) => setError(msg(e)),
  });
  const disable = useMutation({
    mutationFn: () => api('POST', '/auth/totp/disable', { password, code }),
    onSuccess: done,
    onError: (e) => setError(msg(e)),
  });
  return (
    <Collapsible id="settings.twoFactor" title={t('twoFactor')}>
      {codes ? (
        <div>
          <p className="text-sm">{t('saveRecovery')}</p>
          <pre className="mt-2 rounded-lg bg-panel p-3 font-mono text-sm bg-panel">
            {codes.join('\n')}
          </pre>
          <button className={smallButtonClass} onClick={() => setCodes(null)}>
            {t('savedThem')}
          </button>
        </div>
      ) : user.totpEnabled ? (
        <div className="space-y-2">
          <p className="text-sm">{t('twoFactorOn')}</p>
          <input
            className={denseInputClass}
            type="password"
            placeholder={t('passwordPh')}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <input
            className={denseInputClass}
            inputMode="numeric"
            placeholder={t('code')}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <button
            className={smallButtonClass}
            disabled={!password || !code || disable.isPending}
            onClick={() => disable.mutate()}
          >
            {t('turnOff')}
          </button>
        </div>
      ) : setup ? (
        <div className="space-y-2">
          <p className="text-sm">{t('addKeyHelp')}</p>
          <code className="block break-all rounded-lg bg-panel p-3 font-mono text-sm bg-panel">
            {setup.secret}
          </code>
          <a className="text-sm text-ok underline" href={setup.otpauthUrl}>
            {t('openAuthApp')}
          </a>
          <input
            className={denseInputClass}
            inputMode="numeric"
            placeholder={t('sixDigit')}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <button
            className={smallButtonClass}
            disabled={!code || enable.isPending}
            onClick={() => enable.mutate()}
          >
            {t('turnOn')}
          </button>
        </div>
      ) : (
        <button
          className={smallButtonClass}
          disabled={start.isPending}
          onClick={() => start.mutate()}
        >
          {t('setUp2fa')}
        </button>
      )}
      {error ? (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      ) : null}
    </Collapsible>
  );
}

function Channels() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ['channels'],
    queryFn: () => api<Channel[]>('GET', '/notification-channels'),
  });
  const [type, setType] = useState<Channel['type']>('ntfy');
  const [f, setF] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [tested, setTested] = useState<Record<string, string>>({});
  const refresh = () => qc.invalidateQueries({ queryKey: ['channels'] });
  const add = useMutation({
    mutationFn: () =>
      api('POST', '/notification-channels', {
        type,
        config: Object.fromEntries(Object.entries(f).filter(([, v]) => v)),
      }),
    onSuccess: async () => {
      setF({});
      setError(null);
      await refresh();
    },
    onError: (e) => setError(msg(e)),
  });
  const del = useMutation({
    mutationFn: (id: string) => api('DELETE', `/notification-channels/${id}`),
    onSuccess: refresh,
  });
  const toggle = useMutation({
    mutationFn: (c: Channel) =>
      api('PATCH', `/notification-channels/${c.id}`, { isActive: !c.isActive }),
    onSuccess: refresh,
  });
  const test = useMutation({
    mutationFn: async (id: string) => ({
      id,
      r: await api<{ ok: boolean; error: string | null }>(
        'POST',
        `/notification-channels/${id}/test`,
        {},
      ),
    }),
    onSuccess: ({ id, r }) =>
      setTested((prev) => ({
        ...prev,
        [id]: r.ok ? t('sent') : t('testFailed', { error: r.error ?? '' }),
      })),
  });
  const fields: Record<Channel['type'], string[]> = {
    webhook: ['url', 'secret'],
    ntfy: ['server', 'topic', 'token'],
    email: ['to'],
  };
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<User>('GET', '/me') });
  const amounts = useMutation({
    mutationFn: (on: boolean) => api('PATCH', '/me', { notificationAmounts: on }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['me'] }),
  });
  return (
    <Collapsible id="settings.reminders" title={t('reminders')}>
      <p className="text-sm text-faint">{t('remindersHelp')}</p>
      <label className="flex items-center gap-2 text-sm text-sub">
        <input
          type="checkbox"
          checked={me.data?.notificationAmounts ?? true}
          onChange={(e) => amounts.mutate(e.target.checked)}
        />
        {t('notifAmounts')}
      </label>
      <ul className="space-y-2">
        {(list.data ?? []).map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">{c.type}</span>
            <span className="text-faint">{c.config.url ?? c.config.topic ?? c.config.to}</span>
            <button className="underline" onClick={() => toggle.mutate(c)}>
              {c.isActive ? t('pause') : t('resume')}
            </button>
            <button className="underline" onClick={() => test.mutate(c.id)}>
              {t('sendTest')}
            </button>
            <button className="underline text-crit" onClick={() => del.mutate(c.id)}>
              {t('delete')}
            </button>
            {tested[c.id] ? <span>{tested[c.id]}</span> : null}
          </li>
        ))}
      </ul>
      <div className="space-y-2">
        <select
          className={denseInputClass}
          value={type}
          onChange={(e) => {
            setType(e.target.value as Channel['type']);
            setF({});
          }}
        >
          <option value="ntfy">{t('ch_ntfy')}</option>
          <option value="webhook">{t('ch_webhook')}</option>
          <option value="email">{t('ch_email')}</option>
        </select>
        {fields[type].map((k) => (
          <input
            key={k}
            className={denseInputClass}
            placeholder={t(`fld_${k}`)}
            value={f[k] ?? ''}
            onChange={(e) => setF({ ...f, [k]: e.target.value })}
          />
        ))}
        <button className={smallButtonClass} disabled={add.isPending} onClick={() => add.mutate()}>
          {t('addChannel')}
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      ) : null}
    </Collapsible>
  );
}

function LanguagePicker() {
  const { t, i18n } = useTranslation();
  const pick = async (lng: Lang) => {
    await setLanguage(lng);
    await api('PATCH', '/me', { locale: lng }); // the saved preference applies on every sign-in
  };
  return (
    <section className={card}>
      <label className="block text-sm font-medium">
        {t('language')}
        <select
          className={denseInputClass}
          value={i18n.language}
          onChange={(e) => void pick(e.target.value as Lang)}
        >
          {Object.entries(LANGS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <p className="mt-1 text-xs text-faint">{t('languageSavedNote')}</p>
    </section>
  );

}

/** Date display format (#392): ISO, day-first or month-first; saved on the profile. */
function DateFormatPicker() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: fetchMe });
  const pick = useMutation({
    mutationFn: (dateFormat: 'ymd' | 'dmy' | 'mdy') => api('PATCH', '/me', { dateFormat }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['me'] });
    },
  });
  return (
    <section className={card}>
      <label className="block text-sm font-medium">
        {t('dateFormat')}
        <select
          className={denseInputClass}
          value={me.data?.dateFormat ?? 'ymd'}
          disabled={pick.isPending}
          onChange={(e) => pick.mutate(e.target.value as 'ymd' | 'dmy' | 'mdy')}
        >
          <option value="ymd">2026-12-31 ({t('dfYmd')})</option>
          <option value="dmy">31/12/2026 ({t('dfDmy')})</option>
          <option value="mdy">12/31/2026 ({t('dfMdy')})</option>
        </select>
      </label>
      <p className="mt-1 text-xs text-faint">{t('dateFormatNote')}</p>
    </section>
  );
}

const THEME_PAGES = [
  ['dash', 'navDashboard'],
  ['accounts', 'navAccounts'],
  ['transactions', 'navTransactions'],
  ['investments', 'navInvestments'],
  ['scheduled', 'navScheduled'],
  ['import', 'navImport'],
  ['reports', 'navReports'],
  ['people', 'navPeople'],
  ['settings', 'navSettings'],
] as const;

function PageThemes() {
  const { t } = useTranslation();
  const [map, setMap] = useState<PageThemesMap>(getPageThemes);
  const pick = (page: string, value: string) => {
    const theme = value === 'light' || value === 'dark' ? value : null;
    setPageTheme(page, theme);
    setMap(getPageThemes());
    if (page === 'settings') applyTheme(effectiveTheme(getTheme(), '/settings'));
  };
  return (
    <Collapsible id="settings.pageThemes" title={t('pageThemes')}>
      <p className="text-xs text-faint">{t('pageThemesNote')}</p>
      <ul className="divide-y divide-edge/30 text-sm">
        {THEME_PAGES.map(([page, labelKey]) => (
          <li key={page} className="flex items-center justify-between gap-2 py-1.5">
            <span>{t(labelKey)}</span>
            <select
              aria-label={t('pageThemeFor', { page: t(labelKey) })}
              className={denseInputClass}
              value={map[page] ?? ''}
              onChange={(e) => pick(page, e.target.value)}
            >
              <option value="">{t('themeFollowGlobal')}</option>
              <option value="light">{t('themeLight')}</option>
              <option value="dark">{t('themeDark')}</option>
            </select>
          </li>
        ))}
      </ul>
    </Collapsible>
  );
}

function Categories() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const cats = useCategories();
  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [targets, setTargets] = useState<Record<string, string>>({});
  const mut = useMutation({
    mutationFn: (v: { method: string; path: string; body?: unknown }) =>
      api(v.method, v.path, v.body),
    onSuccess: async () => {
      setError(null);
      setRenaming(null);
      await qc.invalidateQueries({ queryKey: ['categories'] });
    },
    onError: (e) => setError(msg(e)),
  });

  const active = (cats.data ?? []).filter((x) => !x.isArchived);
  const archived = (cats.data ?? [])
    .filter((x) => x.isArchived)
    .sort((a, b) => a.name.localeCompare(b.name));
  const rows = [...active.filter((x) => !x.parentId), ...active.filter((x) => x.parentId)].sort(
    (a, b) =>
      (a.parentId ?? a.id) === (b.parentId ?? b.id)
        ? Number(Boolean(a.parentId)) - Number(Boolean(b.parentId)) || a.name.localeCompare(b.name)
        : a.name.localeCompare(b.name),
  );

  return (
    <Collapsible id="settings.settingsCategories" title={t('settingsCategories')}>
      {error ? (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      ) : null}
      <ul className="divide-y divide-edge/30 text-sm">
        {rows.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            {renaming === x.id ? (
              <form
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const name = String(new FormData(e.currentTarget).get('name') ?? '').trim();
                  if (name)
                    mut.mutate({ method: 'PATCH', path: `/categories/${x.id}`, body: { name } });
                }}
              >
                <input
                  name="name"
                  defaultValue={x.name}
                  required
                  maxLength={100}
                  className={denseInputClass}
                  aria-label={t('name')}
                />
                <button className={smallButtonClass} disabled={mut.isPending}>
                  {t('save')}
                </button>
                <button
                  type="button"
                  className={smallButtonClass}
                  onClick={() => setRenaming(null)}
                >
                  {t('cancel')}
                </button>
              </form>
            ) : (
              <span>
                {x.parentId ? <span className="me-1 text-faint">↳</span> : null}
                <span className="font-medium text-fg">{x.name}</span>
                <span className="ms-2 text-xs text-faint">{t(x.kind)}</span>
              </span>
            )}
            <span className="flex items-center gap-2">
              <button className="text-xs underline" onClick={() => setRenaming(x.id)}>
                {t('rename')}
              </button>
              <select
                className={denseInputClass}
                value={targets[x.id] ?? ''}
                onChange={(e) => setTargets({ ...targets, [x.id]: e.target.value })}
                aria-label={t('mergeInto')}
              >
                <option value="">{t('mergeInto')}</option>
                {active
                  .filter(
                    (y) =>
                      y.id !== x.id &&
                      y.kind === x.kind &&
                      (y.parentId ?? null) === (x.parentId ?? null),
                  )
                  .map((y) => (
                    <option key={y.id} value={y.id}>
                      {y.name}
                    </option>
                  ))}
              </select>
              <button
                className="text-xs underline"
                disabled={!targets[x.id] || mut.isPending}
                onClick={() => {
                  if (window.confirm(t('mergeCategoryConfirm', { name: x.name })))
                    mut.mutate({
                      method: 'POST',
                      path: `/categories/${x.id}/merge`,
                      body: { targetId: targets[x.id] },
                    });
                }}
              >
                {t('merge')}
              </button>
            </span>
          </li>
        ))}
      </ul>
      {archived.length > 0 ? (
        <>
          <h3 className="mt-3 text-sm font-medium text-sub">{t('archivedCategories')}</h3>
          <ul className="divide-y divide-edge/30 text-sm">
            {archived.map((x) => (
              <li key={x.id} className="flex items-center justify-between gap-2 py-2">
                <span>
                  {x.parentId ? <span className="me-1 text-faint">↳</span> : null}
                  <span className="text-sub">{x.name}</span>
                  <span className="ms-2 text-xs text-faint">{t(x.kind)}</span>
                </span>
                <button
                  className="text-xs underline"
                  disabled={mut.isPending}
                  onClick={() =>
                    mut.mutate({
                      method: 'PATCH',
                      path: `/categories/${x.id}`,
                      body: { isArchived: false },
                    })
                  }
                >
                  {t('restore')}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </Collapsible>
  );
}

interface RuleTestResult {
  total: number;
  matches: {
    id: string;
    postedDate: string;
    payee: string | null;
    description: string | null;
    amount: string;
    currency: string;
    category: string | null;
  }[];
  proposedCategory: { id: string; name: string } | null;
}

type RuleTestState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; error: string; lastBody: Record<string, string> }
  | { status: 'done'; data: RuleTestResult };

type SplitRow = { categoryId: string; percent: string };

/** Create/edit form for one import rule (#388): match fields plus the action the rule performs. */
function RuleForm({
  editing,
  pending,
  onSubmit,
  onTest,
  testing,
  onCancel,
}: {
  editing: ImportRule | null;
  pending: boolean;
  onSubmit: (body: Record<string, unknown>) => void;
  onTest: (form: HTMLFormElement) => void;
  testing: boolean;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const cats = useCategories();
  const tags = useTags();
  const payees = useQuery({ queryKey: ['payees'], queryFn: () => api<Named[]>('GET', '/payees') });
  const activeCats = (cats.data ?? []).filter((c) => !c.isArchived);
  const [action, setAction] = useState<ImportRule['action']>(editing?.action ?? 'category');
  const [splitRows, setSplitRows] = useState<SplitRow[]>(
    editing?.splitSpec?.map((sp) => ({ categoryId: sp.categoryId, percent: String(sp.percent) })) ?? [
      { categoryId: '', percent: '50' },
      { categoryId: '', percent: '50' },
    ],
  );
  const [formError, setFormError] = useState<string | null>(null);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);
    const f = new FormData(e.currentTarget);
    const base = {
      name: String(f.get('name') ?? '').trim(),
      priority: Number(f.get('priority') ?? 100),
      matchField: String(f.get('matchField')),
      matchType: String(f.get('matchType')),
      pattern: String(f.get('pattern') ?? '').trim(),
      enabled: f.get('enabled') === 'on',
      action,
      // clear the payloads of the other actions so switching actions leaves no stale data (#388)
      categoryId: null,
      tagId: null,
      payeeId: null,
      splitSpec: null,
    };
    if (action === 'category') {
      onSubmit({ ...base, categoryId: String(f.get('categoryId') ?? '') });
    } else if (action === 'tag') {
      const tagId = String(f.get('tagId') ?? '');
      if (!tagId) return setFormError(t('ruleTagRequired'));
      onSubmit({ ...base, tagId });
    } else if (action === 'payee') {
      const payeeId = String(f.get('payeeId') ?? '');
      if (!payeeId) return setFormError(t('rulePayeeRequired'));
      onSubmit({ ...base, payeeId });
    } else {
      const spec = splitRows.map((row) => ({ categoryId: row.categoryId, percent: Number(row.percent) }));
      const sum = spec.reduce((n, sp) => n + sp.percent, 0);
      if (
        spec.some(
          (sp) => !sp.categoryId || !Number.isInteger(sp.percent) || sp.percent < 1 || sp.percent > 99,
        ) ||
        sum !== 100
      )
        return setFormError(t('ruleSplitSum', { sum }));
      onSubmit({ ...base, splitSpec: spec });
    }
  };

  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
      <input
        name="name"
        required
        maxLength={100}
        defaultValue={editing?.name ?? ''}
        placeholder={t('name')}
        className={denseInputClass}
        aria-label={t('name')}
      />
      <select
        name="matchField"
        defaultValue={editing?.matchField ?? 'description'}
        className={denseInputClass}
        aria-label={t('ruleMatchField')}
      >
        <option value="description">{t('ruleField_description')}</option>
        <option value="payee">{t('ruleField_payee')}</option>
      </select>
      <select
        name="matchType"
        defaultValue={editing?.matchType ?? 'contains'}
        className={denseInputClass}
        aria-label={t('ruleMatchType')}
      >
        <option value="contains">{t('ruleType_contains')}</option>
        <option value="starts_with">{t('ruleType_starts_with')}</option>
        <option value="equals">{t('ruleType_equals')}</option>
      </select>
      <input
        name="pattern"
        required
        maxLength={500}
        defaultValue={editing?.pattern ?? ''}
        placeholder={t('rulePattern')}
        className={denseInputClass}
        aria-label={t('rulePattern')}
      />
      <input
        name="priority"
        type="number"
        min={0}
        max={1000000}
        defaultValue={editing?.priority ?? 100}
        className={denseInputClass + ' w-24'}
        aria-label={t('rulePriority')}
      />
      <select
        name="action"
        value={action}
        onChange={(e) => {
          setAction(e.target.value as ImportRule['action']);
          setFormError(null);
        }}
        className={denseInputClass}
        aria-label={t('ruleAction')}
      >
        <option value="category">{t('ruleAction_category')}</option>
        <option value="tag">{t('ruleAction_tag')}</option>
        <option value="payee">{t('ruleAction_payee')}</option>
        <option value="split">{t('ruleAction_split')}</option>
      </select>
      {action === 'category' ? (
        <select
          name="categoryId"
          required
          defaultValue={editing?.categoryId ?? ''}
          className={denseInputClass}
          aria-label={t('category')}
        >
          <option value="" disabled>
            {t('category')}
          </option>
          {activeCats.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      ) : null}
      {action === 'tag' ? (
        <select
          name="tagId"
          required
          defaultValue={editing?.tagId ?? ''}
          className={denseInputClass}
          aria-label={t('tag')}
        >
          <option value="" disabled>
            {t('tag')}
          </option>
          {(tags.data ?? []).map((tg) => (
            <option key={tg.id} value={tg.id}>
              {tg.name}
            </option>
          ))}
        </select>
      ) : null}
      {action === 'payee' ? (
        <select
          name="payeeId"
          required
          defaultValue={editing?.payeeId ?? ''}
          className={denseInputClass}
          aria-label={t('g_payee')}
        >
          <option value="" disabled>
            {t('g_payee')}
          </option>
          {(payees.data ?? []).map((py) => (
            <option key={py.id} value={py.id}>
              {py.name}
            </option>
          ))}
        </select>
      ) : null}
      {action === 'split' ? (
        <span className="flex flex-col gap-1">
          {splitRows.map((row, i) => (
            <span key={i} className="flex items-center gap-1">
              <select
                value={row.categoryId}
                onChange={(e) =>
                  setSplitRows(splitRows.map((r, j) => (j === i ? { ...r, categoryId: e.target.value } : r)))
                }
                className={denseInputClass}
                aria-label={t('category')}
              >
                <option value="" disabled>
                  {t('category')}
                </option>
                {activeCats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={1}
                max={99}
                value={row.percent}
                onChange={(e) =>
                  setSplitRows(splitRows.map((r, j) => (j === i ? { ...r, percent: e.target.value } : r)))
                }
                className={denseInputClass + ' w-20'}
                aria-label={t('ruleSplitPercent')}
              />
              <button
                type="button"
                className={smallButtonClass}
                disabled={splitRows.length <= 2}
                onClick={() => setSplitRows(splitRows.filter((_, j) => j !== i))}
                aria-label={t('ruleSplitRemove')}
              >
                ×
              </button>
            </span>
          ))}
          <span>
            <button
              type="button"
              className={smallButtonClass}
              disabled={splitRows.length >= 5}
              onClick={() => setSplitRows([...splitRows, { categoryId: '', percent: '' }])}
            >
              {t('ruleSplitAdd')}
            </button>
          </span>
        </span>
      ) : null}
      {formError ? (
        <p role="alert" className="w-full text-xs text-red-400">
          {formError}
        </p>
      ) : null}
      <label className="flex items-center gap-1 text-xs text-sub">
        <input name="enabled" type="checkbox" defaultChecked={editing?.enabled ?? true} />
        {t('ruleEnabled')}
      </label>
      <button className={smallButtonClass} disabled={pending}>
        {editing ? t('save') : t('add')}
      </button>
      {action === 'category' ? (
        <button
          type="button"
          className={smallButtonClass}
          disabled={testing}
          onClick={(e) => onTest(e.currentTarget.form!)}
        >
          {t('ruleTest')}
        </button>
      ) : null}
      {editing ? (
        <button type="button" className={smallButtonClass} onClick={onCancel}>
          {t('cancel')}
        </button>
      ) : null}
    </form>
  );
}

function ImportRulesSettings() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const rules = useImportRules();
  const cats = useCategories();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ImportRule | null>(null);
  const [test, setTest] = useState<RuleTestState>({ status: 'idle' });
  const catName = (id: string | null | undefined) =>
    (cats.data ?? []).find((c) => c.id === id)?.name ?? '?';
  const tags = useTags();
  const payees = useQuery({ queryKey: ['payees'], queryFn: () => api<Named[]>('GET', '/payees') });
  const tagName = (id: string | null | undefined) =>
    (tags.data ?? []).find((tg) => tg.id === id)?.name ?? '?';
  const payeeName = (id: string | null | undefined) =>
    (payees.data ?? []).find((py) => py.id === id)?.name ?? '?';
  const currencies = useCurrencies();
  const digitsOf = (code: string) =>
    (currencies.data ?? []).find((c) => c.code === code)?.minorUnit ?? 2;
  const ruleSummary = (r: ImportRule) => {
    const common = {
      field: t(`ruleField_${r.matchField}`),
      type: t(`ruleType_${r.matchType}`),
      pattern: r.pattern,
      priority: r.priority,
    };
    if (r.action === 'tag') return t('ruleSummaryTag', { ...common, tag: tagName(r.tagId) });
    if (r.action === 'payee') return t('ruleSummaryPayee', { ...common, payee: payeeName(r.payeeId) });
    if (r.action === 'split')
      return t('ruleSummarySplit', {
        ...common,
        splits: (r.splitSpec ?? []).map((sp) => `${catName(sp.categoryId)} ${sp.percent}%`).join(' + '),
      });
    return t('ruleSummary', { ...common, category: catName(r.categoryId) });
  };
  const afterText = (m: RuleDryRunMatch) => {
    const a = m.after;
    if (a.action === 'tag') return `+ ${a.tag ?? '?'}`;
    if (a.action === 'payee') return a.payee ?? '?';
    if (a.action === 'split')
      return a.splits.map((sp) => `${sp.category} ${formatMinor(sp.amount, digitsOf(m.currency))}`).join(' + ');
    return a.category ?? '?';
  };
  // #388: preview what the saved rules would do to the most recent transactions (read-only).
  const [dry, setDry] = useState<
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'error'; error: string }
    | { status: 'done'; data: RuleDryRunResult }
  >({ status: 'idle' });
  const runDry = async () => {
    setDry({ status: 'loading' });
    try {
      setDry({
        status: 'done',
        data: await api<RuleDryRunResult>('POST', '/import-rules/dry-run', { limit: 20 }),
      });
    } catch (e) {
      setDry({ status: 'error', error: msg(e) });
    }
  };

  const mut = useMutation({
    mutationFn: (v: { method: string; path: string; body?: unknown }) =>
      api(v.method, v.path, v.body),
    onSuccess: async () => {
      setError(null);
      setEditing(null);
      await qc.invalidateQueries({ queryKey: ['import-rules'] });
    },
    onError: (e) => setError(msg(e)),
  });

  const [dragId, setDragId] = useState<string | null>(null);
  // #94: reorder optimistically; the server is authoritative, so a failure restores the previous list.
  const reorder = useMutation({
    mutationFn: (ids: string[]) => api<ImportRule[]>('POST', '/import-rules/reorder', { ids }),
    onMutate: async (ids) => {
      await qc.cancelQueries({ queryKey: ['import-rules'] });
      const prev = qc.getQueryData<ImportRule[]>(['import-rules']);
      if (prev)
        qc.setQueryData(
          ['import-rules'],
          ids.map((id) => prev.find((r) => r.id === id)!),
        );
      return { prev };
    },
    onError: (_e, _ids, ctx) => {
      if (ctx?.prev) qc.setQueryData(['import-rules'], ctx.prev);
      setError(t('ruleReorderFailed'));
    },
    onSuccess: () => setError(null),
    onSettled: () => qc.invalidateQueries({ queryKey: ['import-rules'] }),
  });

  // null = IMPORT_RULES_ENABLED off: render nothing, exactly like v1.5.0.
  if (!rules.data) return null;
  const list = rules.data;
  const ruleName = (id: string) => list.find((r) => r.id === id)?.name ?? '?';
  const moveTo = (from: number, to: number) => {
    const ids = list.map((r) => r.id);
    if (to < 0 || to >= ids.length || from === to) return;
    const [moved] = ids.splice(from, 1);
    ids.splice(to, 0, moved!);
    reorder.mutate(ids);
  };

  const submitBody = (body: Record<string, unknown>) => {
    if (editing) mut.mutate({ method: 'PATCH', path: `/import-rules/${editing.id}`, body });
    else mut.mutate({ method: 'POST', path: '/import-rules', body });
  };

  // #93: dry-run the current draft against existing transactions (read-only).
  const runTest = async (body: Record<string, string>) => {
    setTest({ status: 'loading' });
    try {
      const data = await api<RuleTestResult>('POST', '/import-rules/test', body);
      setTest({ status: 'done', data });
    } catch (e) {
      setTest({ status: 'error', error: msg(e), lastBody: body });
    }
  };
  const testFromForm = (form: HTMLFormElement) => {
    const f = new FormData(form);
    const categoryId = String(f.get('categoryId') ?? '');
    return runTest({
      matchField: String(f.get('matchField')),
      matchType: String(f.get('matchType')),
      pattern: String(f.get('pattern') ?? '').trim(),
      ...(categoryId ? { categoryId } : {}),
    });
  };

  return (
    <Collapsible id="settings.rulesTitle" title={t('rulesTitle')}>
      <p className="text-sm text-faint">{t('rulesHint')}</p>
      {error ? (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      ) : null}
      <ul className="divide-y divide-edge/30 text-sm">
        {list.map((r, i) => (
          <li
            key={r.id}
            className="flex flex-wrap items-center justify-between gap-2 py-2"
            draggable
            onDragStart={() => setDragId(r.id)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              const from = list.findIndex((x) => x.id === dragId);
              setDragId(null);
              if (from >= 0) moveTo(from, i);
            }}
            onDragEnd={() => setDragId(null)}
            title={t('ruleDrag')}
          >
            <span>
              <span className="font-medium text-fg">{r.name}</span>
              <span className="ms-2 text-xs text-faint">
{ruleSummary(r)}
              </span>
              {r.shadowedBy ? (
                <span className="block text-xs text-warn">
                  {t('ruleShadowed', { name: ruleName(r.shadowedBy) })}
                </span>
              ) : null}
            </span>
            <span className="flex items-center gap-2">
              <button
                type="button"
                className={smallButtonClass}
                disabled={i === 0 || reorder.isPending}
                aria-label={`${t('ruleMoveUp')}: ${r.name}`}
                onClick={() => moveTo(i, i - 1)}
              >
                ↑
              </button>
              <button
                type="button"
                className={smallButtonClass}
                disabled={i === list.length - 1 || reorder.isPending}
                aria-label={`${t('ruleMoveDown')}: ${r.name}`}
                onClick={() => moveTo(i, i + 1)}
              >
                ↓
              </button>
              <label className="flex items-center gap-1 text-xs text-sub">
                <input
                  type="checkbox"
                  checked={r.enabled}
                  onChange={(e) =>
                    mut.mutate({
                      method: 'PATCH',
                      path: `/import-rules/${r.id}`,
                      body: { enabled: e.target.checked },
                    })
                  }
                />
                {t('ruleEnabled')}
              </label>
              <button className={smallButtonClass} onClick={() => setEditing(r)}>
                {t('ruleEdit')}
              </button>
              <button
                className={smallButtonClass}
                onClick={() => mut.mutate({ method: 'DELETE', path: `/import-rules/${r.id}` })}
              >
                {t('delete')}
              </button>
            </span>
          </li>
        ))}
      </ul>
      <RuleForm
        key={editing?.id ?? 'new'}
        editing={editing}
        pending={mut.isPending}
        onSubmit={submitBody}
        onTest={testFromForm}
        testing={test.status === 'loading'}
        onCancel={() => setEditing(null)}
      />
      <div className="mt-2">
        <button
          type="button"
          className={smallButtonClass}
          disabled={dry.status === 'loading'}
          onClick={runDry}
        >
          {t('ruleDryRun')}
        </button>
      </div>
      {dry.status === 'error' ? (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {dry.error}
        </p>
      ) : null}
      {dry.status === 'done' && dry.data.matches.length === 0 ? (
        <p className="mt-2 text-sm text-sub">{t('ruleDryRunEmpty', { scanned: dry.data.scanned })}</p>
      ) : null}
      {dry.status === 'done' && dry.data.matches.length > 0 ? (
        <div className="mt-2">
          <p className="text-sm text-sub">
            {t('ruleDryRunSummary', { matched: dry.data.matches.length, scanned: dry.data.scanned })}
          </p>
          <div className="mt-1 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-start text-xs text-faint">
                  <th scope="col" className="py-1 text-start font-medium">{t('date')}</th>
                  <th scope="col" className="py-1 text-start font-medium">{t('g_payee')}</th>
                  <th scope="col" className="py-1 text-start font-medium">{t('description')}</th>
                  <th scope="col" className="py-1 text-start font-medium">{t('ruleBefore')}</th>
                  <th scope="col" className="py-1 text-start font-medium">{t('ruleAfter')}</th>
                  <th scope="col" className="py-1 text-start font-medium">{t('ruleColRule')}</th>
                </tr>
              </thead>
              <tbody>
                {dry.data.matches.map((m) => (
                  <tr key={m.id} className="border-t border-edge/30">
                    <td className="py-1">{m.postedDate}</td>
                    <td className="py-1">{m.payee ?? '—'}</td>
                    <td className="py-1">{m.description ?? '—'}</td>
                    <td className="py-1">{m.before.category ?? '—'}</td>
                    <td className="py-1">{afterText(m)}</td>
                    <td className="py-1">{m.after.ruleName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      {test.status === 'loading' ? (
        <p className="mt-2 text-sm text-sub" role="status">
          {t('loading')}…
        </p>
      ) : null}
      {test.status === 'error' ? (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {test.error}{' '}
          <button className="underline" onClick={() => runTest(test.lastBody)}>
            {t('ruleTestRetry')}
          </button>
        </p>
      ) : null}
      {test.status === 'done' && test.data.total === 0 ? (
        <p className="mt-2 text-sm text-sub">{t('ruleTestEmpty')}</p>
      ) : null}
      {test.status === 'done' && test.data.total > 0 ? (
        <div className="mt-2">
          <p className="text-sm text-sub">
            {test.data.proposedCategory
              ? t('ruleTestSummary', {
                  count: test.data.total,
                  total: test.data.total,
                  shown: test.data.matches.length,
                  category: test.data.proposedCategory.name,
                })
              : t('ruleTestSummaryNoCat', {
                  count: test.data.total,
                  total: test.data.total,
                  shown: test.data.matches.length,
                })}
          </p>
          <div className="mt-1 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-start text-xs text-faint">
                  <th scope="col" className="py-1 text-start font-medium">{t('date')}</th>
                  <th scope="col" className="py-1 text-start font-medium">{t('g_payee')}</th>
                  <th scope="col" className="py-1 text-start font-medium">{t('description')}</th>
                  <th scope="col" className="py-1 text-start font-medium">{t('ruleCurrentCategory')}</th>
                </tr>
              </thead>
              <tbody>
                {test.data.matches.map((m) => (
                  <tr key={m.id} className="border-t border-edge/30">
                    <td className="py-1">{m.postedDate}</td>
                    <td className="py-1">{m.payee ?? '—'}</td>
                    <td className="py-1">{m.description ?? '—'}</td>
                    <td className="py-1">{m.category ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </Collapsible>
  );
}

/** AGPL: users of a network service should be able to find the source (#106). */
const SOURCE_URL = 'https://github.com/ahmad-thabet/cash-habibi';
function About() {
  const { t } = useTranslation();
  return (
    <Collapsible id="settings.aboutTitle" title={t('aboutTitle')}>
      <p className="mt-1 text-sm text-sub">
        {t('aboutVersion')}: <span dir="ltr">{APP_VERSION}</span>
      </p>
      <p className="mt-1 text-sm text-sub">
        {t('aboutSource')}{' '}
        <a className="underline" href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
          {t('aboutSourceLink')}
        </a>
      </p>
    </Collapsible>
  );
}

const TAB_KEY = 'ledger.settingsTab';
const TAB_IDS = ['general', 'rules', 'notifications', 'security', 'data', 'advanced'] as const;
type TabId = (typeof TAB_IDS)[number];
const isTab = (v: string | null | undefined): v is TabId => TAB_IDS.includes(v as TabId);

/** A deep link (#security) wins, then the tab last opened in this browser, then the first tab. */
function initialTab(): TabId {
  const hash = window.location.hash.slice(1);
  if (isTab(hash)) return hash;
  try {
    const saved = localStorage.getItem(TAB_KEY);
    if (isTab(saved)) return saved;
  } catch {
    /* storage blocked */
  }
  return 'general';
}

export function SettingsPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<TabId>(initialTab);
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => api<User & { totpEnabled?: boolean }>('GET', '/me'),
  });
  const choose = (id: string) => {
    if (!isTab(id)) return;
    setTab(id);
    window.history.replaceState(null, '', `#${id}`);
    try {
      localStorage.setItem(TAB_KEY, id);
    } catch {
      /* storage blocked: the tab still works */
    }
  };
  const admin = me.data?.role === 'admin';
  // Every panel stays mounted and only the active one is shown, so unsaved edits survive a tab switch.
  const panel = (id: TabId, body: ReactNode) => (
    <div hidden={tab !== id} className="space-y-4">
      {body}
    </div>
  );
  return (
    <div className="space-y-4 p-4">
      <h1 className="text-2xl font-bold text-fg">{t('settingsTitle')}</h1>
      <TabList
        label={t('settingsTitle')}
        active={tab}
        onChange={choose}
        tabs={TAB_IDS.map((id) => ({ id, label: t(`settingsTab_${id}`) }))}
      >
        {panel(
          'general',
          <>
            <LanguagePicker />
          <DateFormatPicker />
            <PageThemes />
            <CurrencySettings />
          </>,
        )}
        {panel(
          'rules',
          <>
            <Categories />
            <ImportRulesSettings />
          </>,
        )}
        {panel('notifications', <Channels />)}
        {panel(
          'security',
          <>
            {me.data ? <TwoFactor user={me.data} /> : null}
            <ScreenLockSettings />
            <SecuritySettings />
            {me.data ? <SsoSettings user={me.data} /> : null}
            <AccessTokensSettings />
          </>,
        )}
        {panel(
          'data',
          <>
            <Providers />
            <JobsStatus />
            {admin ? (
              <>
                <BackupsSettings />
                <RestoreSettings />
              </>
            ) : null}
          </>,
        )}
        {panel(
          'advanced',
          <>
            <WebhooksSettings />
            {admin && me.data ? <UsersSettings meId={me.data.id} /> : null}
            <About />
          </>,
        )}
      </TabList>
    </div>
  );
}
