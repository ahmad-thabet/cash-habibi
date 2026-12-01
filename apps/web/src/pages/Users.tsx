import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ListSkeleton } from './State';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { buttonClass, Field, inputClass, panelClass } from './Field';

interface Row {
  id: string;
  email: string;
  displayName: string | null;
  role: 'admin' | 'member';
  isActive: boolean;
}
interface Action {
  id: string;
  createdAt: string;
  action: string;
  targetEmail: string;
  actorEmail: string;
  detail: string | null;
}
interface Invite {
  token: string;
  email: string;
  expiresAt: string;
}

/** Settings > Users. Administrators only: accounts, invites and an action list. Never another user's data. */
export function UsersSettings({ meId }: { meId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [invite, setInvite] = useState<Invite | null>(null);
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<Row[]>('GET', '/users') });
  const actions = useQuery({
    queryKey: ['users', 'actions'],
    queryFn: () => api<Action[]>('GET', '/users/actions'),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['users'] });
  const signOut = useMutation({
    mutationFn: (id: string) => api('POST', `/users/${id}/sign-out`, {}),
    onSuccess: () => setError(null),
    onError: (e: unknown) => setError(apiErrorMessage(e, t('failed'))),
  });
  const onError = (e: unknown) => setError(apiErrorMessage(e, t('failed')));
  const make = useMutation({
    mutationFn: (b: { email: string; role: string }) => api<Invite>('POST', '/users/invites', b),
    onSuccess: async (i) => {
      setError(null);
      setInvite(i);
      await refresh();
    },
    onError,
  });
  const patch = useMutation({
    mutationFn: (v: { id: string; body: object }) => api('PATCH', `/users/${v.id}`, v.body),
    onSuccess: async () => {
      setError(null);
      await refresh();
    },
    onError,
  });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    make.mutate({ email: String(f.get('inviteEmail')), role: String(f.get('inviteRole')) });
  };
  const link = invite ? `${window.location.origin}/invite/${invite.token}` : '';
  return (
    <section className={`${panelClass} space-y-3`} aria-labelledby="users-title">
      <h2 id="users-title" className="font-semibold text-fg">
        {t('usersTitle')}
      </h2>
      <p className="text-sm text-faint">{t('usersNote')}</p>
      {error && (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      )}
      {users.isPending && <ListSkeleton rows={2} />}
      <ul className="divide-y divide-edge/30 text-sm">
        {(users.data ?? []).map((u) => (
          <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="text-fg">
              {u.displayName ? `${u.displayName} · ` : ''}
              {u.email}{' '}
              <span className="text-faint">
                ({t(u.role === 'admin' ? 'usersRoleAdmin' : 'usersRoleMember')}
                {u.isActive ? '' : `, ${t('usersInactive')}`})
              </span>
            </span>
            <span className="flex gap-3">
              <button
                type="button"
                className="text-brand underline underline-offset-2"
                aria-label={t(u.role === 'admin' ? 'usersMakeMemberAria' : 'usersMakeAdminAria', {
                  email: u.email,
                })}
                onClick={() =>
                  patch.mutate({
                    id: u.id,
                    body: { role: u.role === 'admin' ? 'member' : 'admin' },
                  })
                }
              >
                {t(u.role === 'admin' ? 'usersMakeMember' : 'usersMakeAdmin')}
              </button>
              {u.id !== meId && (
                <button
                  type="button"
                  className="text-faint underline underline-offset-2 hover:text-crit"
                  aria-label={t('usersSignOutAria', { email: u.email })}
                  onClick={() => signOut.mutate(u.id)}
                >
                  {t('usersSignOut')}
                </button>
              )}
              {u.id !== meId && (
                <button
                  type="button"
                  className="text-faint underline underline-offset-2 hover:text-crit"
                  aria-label={t(u.isActive ? 'usersDeactivateAria' : 'usersReactivateAria', {
                    email: u.email,
                  })}
                  onClick={() => patch.mutate({ id: u.id, body: { isActive: !u.isActive } })}
                >
                  {t(u.isActive ? 'usersDeactivate' : 'usersReactivate')}
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      <form onSubmit={submit} className="space-y-2">
        <Field label={t('usersInviteEmail')} name="inviteEmail" type="email" required />
        <label className="block text-sm font-medium text-sub">
          {t('usersInviteRole')}
          <select name="inviteRole" className={inputClass} defaultValue="member">
            <option value="member">{t('usersRoleMember')}</option>
            <option value="admin">{t('usersRoleAdmin')}</option>
          </select>
        </label>
        <button className={buttonClass} disabled={make.isPending}>
          {t('usersCreateInvite')}
        </button>
      </form>
      {invite && (
        <div role="status" className="space-y-1 rounded-xl border border-edge/60 p-3 text-sm">
          <p className="text-fg">{t('usersInviteReady', { email: invite.email })}</p>
          <input
            readOnly
            aria-label={t('usersInviteLink')}
            value={link}
            className={inputClass}
            onFocus={(e) => e.currentTarget.select()}
          />
          <p className="text-xs text-faint">
            {t('usersInviteOnce', { date: invite.expiresAt.slice(0, 10) })}
          </p>
        </div>
      )}
      {(actions.data?.length ?? 0) > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-sub">
            {t('usersActions')}
          </summary>
          <ul className="mt-2 space-y-1 text-xs text-faint">
            {(actions.data ?? []).map((a) => (
              <li key={a.id}>
                {a.createdAt.slice(0, 16).replace('T', ' ')} · {a.actorEmail} · {a.action} ·{' '}
                {a.targetEmail}
                {a.detail ? ` (${a.detail})` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
