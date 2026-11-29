import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TabList } from './TabList';

/**
 * History/Manage tab switch for pages that both list records and add them:
 * the list (with its filters) lives under History, the add/edit forms under Manage,
 * so adding no longer means scrolling past the whole list.
 */
export function HistoryManageTabs(props: { history: ReactNode; manage: ReactNode }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState('history');
  return (
    <TabList
      label={t('pageSections')}
      active={tab}
      onChange={setTab}
      tabs={[
        { id: 'history', label: t('historyTab') },
        { id: 'manage', label: t('manageTab') },
      ]}
    >
      {tab === 'history' ? props.history : props.manage}
    </TabList>
  );
}
