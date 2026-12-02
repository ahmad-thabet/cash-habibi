import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { today } from '../dates';
import { formatMinor } from '../money';
import { ghostButtonClass, panelClass } from './Field';
import { useDigits } from './data';
import { BillForm, type BillEdit } from './BillForm';
import { ErrorState, ListSkeleton } from './State';

interface Person {
  id: string;
  name: string;
}
interface Share {
  id: string;
  counterpartyId: string | null;
  inputValue: string | null;
  amountMinor: string;
  position: number;
}
export interface Bill {
  id: string;
  title: string;
  currency: string;
  totalMinor: string;
  splitMode: 'equal' | 'exact' | 'percent';
  paidAt: string;
  payerCounterpartyId: string | null;
  transactionId: string | null;
  note: string | null;
}
export type BillDetail = Bill & { shares: Share[] };

/**
 * Bills tab (#334): the bill list, a per-bill detail with its shares, a record-repayment shortcut,
 * and edit/delete with a confirmation that says what happens to the ledger.
 */
export function BillsTab({ people, onError }: { people: Person[]; onError: (e: unknown) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const digits = useDigits();
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<BillEdit | null>(null);
  const bills = useQuery({ queryKey: ['bills'], queryFn: () => api<Bill[]>('GET', '/bills') });
  const detail = useQuery({
    queryKey: ['bills', openId],
    queryFn: () => api<BillDetail>('GET', `/bills/${openId}`),
    enabled: openId !== null,
  });
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['bills'] });
    await qc.invalidateQueries({ queryKey: ['people'] });
    await qc.invalidateQueries({ queryKey: ['people-balances'] });
    await qc.invalidateQueries({ queryKey: ['people-entries'] });
  };
  const del = useMutation({
    mutationFn: (id: string) => api('DELETE', `/bills/${id}`),
    onSuccess: async () => {
      setOpenId(null);
      await refresh();
    },
    onError,
  });
  const repay = useMutation({
    mutationFn: (v: { counterpartyId: string; amount: string; currency: string; title: string }) =>
      api('POST', `/people/${v.counterpartyId}/entries`, {
        kind: 'repay_received',
        amount: v.amount,
        currency: v.currency,
        date: today(),
        notes: v.title,
      }),
    onSuccess: refresh,
    onError,
  });

  const startEdit = async (id: string) => {
    const d = await qc.fetchQuery({
      queryKey: ['bills', id],
      queryFn: () => api<BillDetail>('GET', `/bills/${id}`),
    });
    setEditing(d);
  };

  const nameOf = (id: string | null) =>
    id === null ? t('billYou') : (people.find((p) => p.id === id)?.name ?? id);

  return (
    <section className="space-y-2">
      {bills.isPending ? <ListSkeleton rows={3} /> : null}
      {bills.isError ? <ErrorState error={bills.error} onRetry={() => bills.refetch()} /> : null}
      {bills.data && bills.data.length === 0 ? (
        <p className="text-sm text-faint">{t('noBills')}</p>
      ) : null}
      <ul className="space-y-2">
        {(bills.data ?? []).map((b) => (
          <li key={b.id} className={panelClass}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                className="text-start font-medium text-fg"
                onClick={() => setOpenId(openId === b.id ? null : b.id)}
              >
                {b.title}
                <span className="ms-2 text-sm font-normal text-faint">
                  {b.paidAt} · {formatMinor(b.totalMinor, digits(b.currency))} {b.currency}
                </span>
              </button>
              <span className="flex items-center gap-2">
                <button className={ghostButtonClass} onClick={() => void startEdit(b.id)}>
                  {t('edit')}
                </button>
                <button
                  className={ghostButtonClass}
                  onClick={() => {
                    if (window.confirm(t('billDeleteConfirm'))) del.mutate(b.id);
                  }}
                >
                  {t('delete')}
                </button>
              </span>
            </div>
            {openId === b.id && detail.data ? (
              <ul className="mt-2 grid gap-1 border-t border-edge/40 pt-2 text-sm">
                {detail.data.shares.map((sh) => (
                  <li key={sh.id} className="flex items-center justify-between gap-2">
                    <span className="text-fg">{nameOf(sh.counterpartyId)}</span>
                    <span className="flex items-center gap-2">
                      <span className="font-mono tabular-nums text-sub">
                        {formatMinor(sh.amountMinor, digits(b.currency))} {b.currency}
                      </span>
                      {sh.counterpartyId !== null ? (
                        <button
                          className={ghostButtonClass}
                          disabled={repay.isPending}
                          onClick={() =>
                            repay.mutate({
                              counterpartyId: sh.counterpartyId!,
                              amount: sh.amountMinor,
                              currency: b.currency,
                              title: b.title,
                            })
                          }
                        >
                          {t('billRepay')}
                        </button>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
      <BillForm
        key={editing?.id ?? 'new'}
        people={people}
        open={editing !== null}
        edit={editing}
        onClose={() => setEditing(null)}
      />
    </section>
  );
}
