import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, type User } from '../api';
import { LANGS, setLanguage, type Lang } from '../i18n';

interface Flags { fxFrankfurter: boolean; fxErapi: boolean; priceYahoo: boolean; priceCoingecko: boolean; lockedOff: string[] }
interface Channel { id: string; type: 'webhook' | 'ntfy' | 'email'; isActive: boolean; config: Record<string, string | undefined>; hasSecret: boolean }

const box = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-700 dark:bg-slate-900';
const btn = 'rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50';
const card = 'space-y-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800';
const msg = (e: unknown) => (e instanceof ApiError ? e.message : 'Failed');

const PROVIDERS: [keyof Omit<Flags, 'lockedOff'>, string][] = [
  ['fxFrankfurter', 'Exchange rates: Frankfurter (ECB)'], ['fxErapi', 'Exchange rates: open.er-api.com'],
  ['priceYahoo', 'Prices: Yahoo Finance'], ['priceCoingecko', 'Prices: CoinGecko'],
];

function Providers() {
  const qc = useQueryClient();
  const flags = useQuery({ queryKey: ['providers'], queryFn: () => api<Flags>('GET', '/settings/providers') });
  const patch = useMutation({ mutationFn: (b: Partial<Flags>) => api<Flags>('PATCH', '/settings/providers', b), onSuccess: (d) => qc.setQueryData(['providers'], d) });
  const refresh = useMutation({ mutationFn: () => api<{ updated: Record<string, string>; missing: string[] }>('POST', '/fx/refresh', {}) });
  return (
    <section className={card}>
      <h2 className="text-lg font-semibold">Data providers</h2>
      <p className="text-sm text-slate-500">Turn off any outside service you do not want this server to contact. Prices and rates can always be entered by hand.</p>
      {PROVIDERS.map(([k, label]) => (
        <label key={k} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={flags.data?.[k] ?? false} disabled={!flags.data || flags.data.lockedOff.includes(k) || patch.isPending} onChange={(e) => patch.mutate({ [k]: e.target.checked })} />
          {label}{flags.data?.lockedOff.includes(k) ? ' (disabled by the server)' : ''}
        </label>
      ))}
      <button className={btn} disabled={refresh.isPending} onClick={() => refresh.mutate()}>Refresh exchange rates now</button>
      {refresh.data ? <p className="text-sm">Updated {Object.keys(refresh.data.updated).length} rate(s).{refresh.data.missing.length ? ` No source for: ${refresh.data.missing.join(', ')}. Enter those by hand.` : ''}</p> : null}
      {refresh.error ? <p role="alert" className="text-sm text-red-600">{msg(refresh.error)}</p> : null}
    </section>
  );
}

function TwoFactor({ user }: { user: User & { totpEnabled?: boolean } }) {
  const qc = useQueryClient();
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const done = async () => { setError(null); setCode(''); setPassword(''); await qc.invalidateQueries({ queryKey: ['me'] }); };
  const start = useMutation({ mutationFn: () => api<{ secret: string; otpauthUrl: string }>('POST', '/auth/totp/setup', {}), onSuccess: (d) => { setSetup(d); setError(null); }, onError: (e) => setError(msg(e)) });
  const enable = useMutation({ mutationFn: () => api<{ recoveryCodes: string[] }>('POST', '/auth/totp/enable', { code }), onSuccess: async (d) => { setCodes(d.recoveryCodes); setSetup(null); await done(); }, onError: (e) => setError(msg(e)) });
  const disable = useMutation({ mutationFn: () => api('POST', '/auth/totp/disable', { password, code }), onSuccess: done, onError: (e) => setError(msg(e)) });
  return (
    <section className={card}>
      <h2 className="text-lg font-semibold">Two-factor sign-in</h2>
      {codes ? (
        <div>
          <p className="text-sm">Save these recovery codes now. Each works once and they are not shown again.</p>
          <pre className="mt-2 rounded bg-slate-100 p-2 text-sm dark:bg-slate-900">{codes.join('\n')}</pre>
          <button className={btn} onClick={() => setCodes(null)}>I saved them</button>
        </div>
      ) : user.totpEnabled ? (
        <div className="space-y-2">
          <p className="text-sm">Two-factor sign-in is on. To turn it off, enter your password and a current code or a recovery code.</p>
          <input className={box} type="password" placeholder="Password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <input className={box} inputMode="numeric" placeholder="Code" value={code} onChange={(e) => setCode(e.target.value)} />
          <button className={btn} disabled={!password || !code || disable.isPending} onClick={() => disable.mutate()}>Turn off</button>
        </div>
      ) : setup ? (
        <div className="space-y-2">
          <p className="text-sm">Add this key to an authenticator app (time-based, 6 digits), then enter the code it shows.</p>
          <code className="block break-all rounded bg-slate-100 p-2 text-sm dark:bg-slate-900">{setup.secret}</code>
          <a className="text-sm text-emerald-700 underline" href={setup.otpauthUrl}>Open in authenticator app</a>
          <input className={box} inputMode="numeric" placeholder="6-digit code" value={code} onChange={(e) => setCode(e.target.value)} />
          <button className={btn} disabled={!code || enable.isPending} onClick={() => enable.mutate()}>Turn on</button>
        </div>
      ) : (
        <button className={btn} disabled={start.isPending} onClick={() => start.mutate()}>Set up two-factor</button>
      )}
      {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
    </section>
  );
}

function Channels() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['channels'], queryFn: () => api<Channel[]>('GET', '/notification-channels') });
  const [type, setType] = useState<Channel['type']>('ntfy');
  const [f, setF] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [tested, setTested] = useState<Record<string, string>>({});
  const refresh = () => qc.invalidateQueries({ queryKey: ['channels'] });
  const add = useMutation({ mutationFn: () => api('POST', '/notification-channels', { type, config: Object.fromEntries(Object.entries(f).filter(([, v]) => v)) }), onSuccess: async () => { setF({}); setError(null); await refresh(); }, onError: (e) => setError(msg(e)) });
  const del = useMutation({ mutationFn: (id: string) => api('DELETE', `/notification-channels/${id}`), onSuccess: refresh });
  const toggle = useMutation({ mutationFn: (c: Channel) => api('PATCH', `/notification-channels/${c.id}`, { isActive: !c.isActive }), onSuccess: refresh });
  const test = useMutation({ mutationFn: async (id: string) => ({ id, r: await api<{ ok: boolean; error: string | null }>('POST', `/notification-channels/${id}/test`, {}) }), onSuccess: ({ id, r }) => setTested((t) => ({ ...t, [id]: r.ok ? 'Sent' : `Failed: ${r.error}` })) });
  const fields: Record<Channel['type'], [string, string][]> = { webhook: [['url', 'URL'], ['secret', 'Secret (optional)']], ntfy: [['server', 'Server, e.g. https://ntfy.sh'], ['topic', 'Topic'], ['token', 'Token (optional)']], email: [['to', 'Send to']] };
  return (
    <section className={card}>
      <h2 className="text-lg font-semibold">Reminders</h2>
      <p className="text-sm text-slate-500">Scheduled payments send a reminder to every active channel before they are due and on the due date. Email needs SMTP_URL set on the server.</p>
      <ul className="space-y-2">
        {(list.data ?? []).map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">{c.type}</span>
            <span className="text-slate-500">{c.config.url ?? c.config.topic ?? c.config.to}</span>
            <button className="underline" onClick={() => toggle.mutate(c)}>{c.isActive ? 'Pause' : 'Resume'}</button>
            <button className="underline" onClick={() => test.mutate(c.id)}>Send test</button>
            <button className="underline text-red-700" onClick={() => del.mutate(c.id)}>Delete</button>
            {tested[c.id] ? <span>{tested[c.id]}</span> : null}
          </li>
        ))}
      </ul>
      <div className="space-y-2">
        <select className={box} value={type} onChange={(e) => { setType(e.target.value as Channel['type']); setF({}); }}>
          <option value="ntfy">ntfy</option><option value="webhook">Webhook</option><option value="email">Email</option>
        </select>
        {fields[type].map(([k, label]) => <input key={k} className={box} placeholder={label} value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} />)}
        <button className={btn} disabled={add.isPending} onClick={() => add.mutate()}>Add channel</button>
      </div>
      {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
    </section>
  );
}

function LanguagePicker() {
  const { t, i18n } = useTranslation();
  return (
    <section className={card}>
      <label className="block text-sm font-medium">{t('language')}
        <select className={box} value={i18n.language} onChange={(e) => void setLanguage(e.target.value as Lang)}>
          {Object.entries(LANGS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </label>
    </section>
  );
}

export function SettingsPage() {
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<User & { totpEnabled?: boolean }>('GET', '/me') });
  return (
    <div className="space-y-4 p-4">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <LanguagePicker />
      {me.data ? <TwoFactor user={me.data} /> : null}
      <Channels />
      <Providers />
    </div>
  );
}
