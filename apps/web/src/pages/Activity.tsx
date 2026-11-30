import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { formatMinor } from '../money';
import { buttonClass, inputClass, panelClass } from './Field';
import { useDigits } from './data';
import { ErrorState, ListSkeleton } from './State';

interface Entry {
  id: string;
  at: string;
  entityType: string;
  entityId: string;
  action: 'create' | 'update' | 'delete';
  actor: 'user' | 'import';
  actorRef: string | null;
  currency: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

const ENTITIES = [
  'transaction',
  'account',
  'category',
  'budget',
  'scheduled_payment',
  'investment_event',
];
const PAGE = 50;

/** Activity: the user's own log of changes. Reads are never logged; nothing here shows another user's entries. */
export function ActivityPage() {
  const { t } = useTranslation();
  const digitsOf = useDigits();
  const [entityType, setEntityType] = useState('');
  const [actor, setActor] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const q = useInfiniteQuery({
    queryKey: ['activity', entityType, actor, from, to],
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: String(PAGE) });
      if (entityType) p.set('entityType', entityType);
      if (actor) p.set('actor', actor);
      if (from) p.set('from', new Date(`${from}T00:00:00`).toISOString());
      if (to) p.set('to', new Date(`${to}T23:59:59.999`).toISOString());
      if (pageParam) p.set('before', pageParam);
      return api<Entry[]>('GET', `/activity?${p.toString()}`);
    },
    getNextPageParam: (last) => (last.length === PAGE ? last[last.length - 1]!.at : undefined),
  });
  const rows = q.data?.pages.flat() ?? [];
  const show = (e: Entry, k: string, v: unknown): string => {
    if (v === null || v === undefined) return '-';
    if (e.currency && /amount|balance/.test(k) && typeof v === 'number' && Number.isInteger(v))
      return `${formatMinor(String(v), digitsOf(e.currency))} ${e.currency}`;
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  };
  const keys = (e: Entry) =>
    Object.keys(e.after ?? e.before ?? {}).filter((k) => k !== 'id' && k !== 'user_id');
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-fg">{t('activityTitle')}</h1>
      <p className="text-sm text-faint">{t('activityNote')}</p>
      <div className={`${panelClass} grid gap-2 sm:grid-cols-4`}>
        <label className="text-sm font-medium">
          {t('activityEntity')}
          <select
            className={inputClass}
            value={entityType}
            onChange={(e) => setEntityType(e.target.value)}
          >
            <option value="">{t('activityAll')}</option>
            {ENTITIES.map((x) => (
              <option key={x} value={x}>
                {t(`activityEntity_${x}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium">
          {t('activityActor')}
          <select className={inputClass} value={actor} onChange={(e) => setActor(e.target.value)}>
            <option value="">{t('activityAll')}</option>
            <option value="user">{t('activityActor_user')}</option>
            <option value="import">{t('activityActor_import')}</option>
          </select>
        </label>
        <label className="text-sm font-medium">
          {t('activityFrom')}
          <input
            type="date"
            className={inputClass}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label className="text-sm font-medium">
          {t('activityTo')}
          <input
            type="date"
            className={inputClass}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
      </div>
      {q.isPending && <ListSkeleton />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isError && (
        <p role="alert" className="text-sm text-crit">
          {t('failed')}
        </p>
      )}
      {q.isSuccess && rows.length === 0 && (
        <p className="text-sm text-faint">{t('activityEmpty')}</p>
      )}
      <ul className="space-y-2">
        {rows.map((e) => (
          <li key={e.id} className={`${panelClass} space-y-1 text-sm`}>
            <p className="text-fg">
              <span className="font-medium">
                {t(`activityAction_${e.action}`)} {t(`activityEntity_${e.entityType}`)}
              </span>{' '}
              <span className="text-xs text-faint">
                {new Date(e.at).toLocaleString()} · {t(`activityActor_${e.actor}`)}
                {e.actor === 'import' && e.actorRef ? (
                  <>
                    {' · '}
                    <Link to="/import" className="text-brand underline underline-offset-2">
                      {t('activityUndoImport')}
                    </Link>
                  </>
                ) : null}
              </span>
            </p>
            <dl className="grid gap-x-3 text-xs sm:grid-cols-[auto_1fr]">
              {keys(e).map((k) => (
                <div key={k} className="contents">
                  <dt className="text-faint">{k}</dt>
                  <dd className="break-words text-sub">
                    {e.action === 'update'
                      ? `${show(e, k, e.before?.[k])} → ${show(e, k, e.after?.[k])}`
                      : show(e, k, (e.after ?? e.before)?.[k])}
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      {q.hasNextPage && (
        <button
          className={buttonClass}
          disabled={q.isFetchingNextPage}
          onClick={() => void q.fetchNextPage()}
        >
          {t('activityMore')}
        </button>
      )}
    </div>
  );
}
