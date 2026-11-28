import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * History/Manage tab switch for pages that both list records and add them:
 * the list (with its filters) lives under History, the add/edit forms under Manage,
 * so adding no longer means scrolling past the whole list.
 */
export function HistoryManageTabs(props: { history: ReactNode; manage: ReactNode }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<'history' | 'manage'>('history');
  const btn = (id: 'history' | 'manage', label: string) => (
    <button
      role="tab"
      aria-selected={tab === id}
      onClick={() => setTab(id)}
      className={`rounded-lg px-3 py-1.5 text-sm transition ${
        tab === id ? 'bg-white/10 font-medium text-fg' : 'text-faint hover:text-fg'
      }`}
    >
      {label}
    </button>
  );
  return (
    <>
      <div role="tablist" aria-label={t('pageSections')} className="flex gap-1">
        {btn('history', t('historyTab'))}
        {btn('manage', t('manageTab'))}
      </div>
      {tab === 'history' ? props.history : props.manage}
    </>
  );
}
