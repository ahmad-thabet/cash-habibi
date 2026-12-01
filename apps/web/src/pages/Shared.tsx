import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { formatMinor } from '../money';
import { buttonClass, panelClass } from './Field';
import { useDigits } from './data';
import { ErrorState, ListSkeleton } from './State';

interface SharedAccount {
  id: string;
  name: string;
  type: string;
  currency: string;
  balance: string | null;
  owner: string;
  expiresOn: string | null;
  includeNotes: boolean;
}
interface Tx {
  id: string;
  postedDate: string;
  amount: string;
  description: string | null;
  category: string | null;
  notes: string | null;
}
interface Page {
  items: Tx[];
  nextCursor: string | null;
}

/** Shared with me: accounts other users shared read-only. Nothing here can be edited. */
export function SharedPage() {
  const { t } = useTranslation();
  const digits = useDigits();
  const [open, setOpen] = useState<string | null>(null);
  const list = useQuery({
    queryKey: ['shared-accounts'],
    queryFn: () => api<SharedAccount[]>('GET', '/shared/accounts'),
  });
  const tx = useInfiniteQuery({
    queryKey: ['shared-tx', open],
    enabled: open !== null,
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      api<Page>(
        'GET',
        `/shared/accounts/${open}/transactions?limit=50${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`,
      ),
    getNextPageParam: (l) => l.nextCursor ?? undefined,
  });
  const rows = tx.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-fg">{t('sharedTitle')}</h1>
      <p role="note" className={`${panelClass} text-sm text-sub`}>
        {t('sharedReadOnly')}
      </p>
      {list.isPending && <ListSkeleton />}
      {list.isError && <ErrorState error={list.error} onRetry={() => list.refetch()} />}
      {list.isError && (
        <p role="alert" className="text-sm text-crit">
          {t('failed')}
        </p>
      )}
      {list.isSuccess && list.data.length === 0 && (
        <p className="text-sm text-faint">{t('sharedEmpty')}</p>
      )}
      <ul className="space-y-2">
        {(list.data ?? []).map((a) => (
          <li key={a.id} className={`${panelClass} space-y-2`}>
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="font-medium text-fg">{a.name}</div>
                <div className="text-xs text-faint">
                  {t('sharedBy', { owner: a.owner })} · {a.currency}
                  {a.expiresOn ? ` · ${t('sharedUntil', { date: a.expiresOn })}` : ''}
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-mono tabular-nums text-fg">
                  {a.balance == null ? t('na') : formatMinor(a.balance, digits(a.currency))}
                </span>
                <button
                  className={buttonClass}
                  aria-expanded={open === a.id}
                  onClick={() => setOpen(open === a.id ? null : a.id)}
                >
                  {open === a.id ? t('sharedHide') : t('sharedShow')}
                </button>
              </div>
            </div>
            {open === a.id && (
              <div>
                {tx.isError && (
                  <p role="alert" className="text-sm text-crit">
                    {t('failed')}
                  </p>
                )}
                <ul className="divide-y divide-edge/30 text-sm">
                  {rows.map((r) => (
                    <li key={r.id} className="flex justify-between gap-3 py-1">
                      <span className="text-sub">
                        {r.postedDate} · {r.description ?? '-'}
                        {r.category ? ` · ${r.category}` : ''}
                        {a.includeNotes && r.notes ? ` · ${r.notes}` : ''}
                      </span>
                      <span className="font-mono tabular-nums text-fg">
                        {formatMinor(r.amount, digits(a.currency))}
                      </span>
                    </li>
                  ))}
                </ul>
                {tx.hasNextPage && (
                  <button className={buttonClass} onClick={() => void tx.fetchNextPage()}>
                    {t('activityMore')}
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
