import { useEffect } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useAccounts } from '../../src/accounts/useAccounts';
import { current } from '../../src/auth/manager';
import { DIRECTION_KEYS, STATUS_KEYS, direction, formatBytes, splitTitle, transactionTitle } from '../../src/transactions/display';
import {
  useTransaction,
  useTransactionAttachments,
  useTransactionLookups,
} from '../../src/transactions/useTransactions';
import { colors, fontSizes, spacing } from '../../src/theme/tokens';
import { Amount } from '../../src/ui/Amount';
import { Screen } from '../../src/ui/Screen';

function Row({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

// #439: read-only transaction detail with splits and the attachment list (no upload yet).
export default function TransactionDetailScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const session = current();
  const { id } = useLocalSearchParams<{ id: string }>();

  const txQuery = useTransaction(id);
  const attachmentsQuery = useTransactionAttachments(id);
  const lookupsQuery = useTransactionLookups();
  const accountsQuery = useAccounts();

  useEffect(() => {
    if (!session) return router.replace('/');
    const unsub = session.subscribe((state) => {
      if (state.kind === 'signedOut') router.replace('/sign-in');
    });
    return unsub;
  }, [session, router]);

  if (!session || session.state.kind !== 'signedIn') return null;

  const tx = txQuery.data;
  const lookups = lookupsQuery.data ?? { payees: {}, categories: {} };
  const accountName = (aid: string) =>
    accountsQuery.data?.accounts.find((a) => a.accountId === aid)?.name ?? '';
  const attachments = attachmentsQuery.data ?? [];

  if (txQuery.isPending) {
    return (
      <Screen>
        <ActivityIndicator color={colors.brand} style={styles.loading} />
      </Screen>
    );
  }
  if (!tx) {
    return (
      <Screen>
        <Text style={styles.dim}>{t('transactions.empty')}</Text>
      </Screen>
    );
  }

  const dir = direction(tx);

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.body}>
        <Text style={styles.title}>{transactionTitle(tx, lookups) ?? t('transactions.untitled')}</Text>
        <View style={styles.amountRow}>
          <Amount
            minor={tx.amount}
            currency={tx.currency}
            size="title"
            tone={dir === 'income' ? 'ok' : 'default'}
          />
        </View>
        <Text style={styles.dim}>{t(DIRECTION_KEYS[dir])}</Text>

        <Row
          label={t('transactions.detail.date')}
          value={new Intl.DateTimeFormat(i18n.language, { dateStyle: 'full' }).format(
            new Date(`${tx.postedDate}T00:00:00`),
          )}
        />
        <Row label={t('transactions.detail.account')} value={accountName(tx.accountId)} />
        <Row label={t('transactions.detail.payee')} value={tx.payeeId ? lookups.payees[tx.payeeId] : null} />
        <Row
          label={t('transactions.detail.category')}
          value={tx.categoryId ? lookups.categories[tx.categoryId] : null}
        />
        <Row
          label={t('transactions.detail.status')}
          value={STATUS_KEYS[tx.status] ? t(STATUS_KEYS[tx.status]) : tx.status}
        />
        <Row label={t('transactions.detail.notes')} value={tx.notes} />

        {tx.splits.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{t('transactions.detail.splits')}</Text>
            {tx.splits.map((s) => (
              <View key={s.id} style={styles.splitRow}>
                <Text style={styles.rowValue}>
                  {splitTitle(s.categoryId, lookups) ?? t('transactions.untitled')}
                  {s.note ? ` - ${s.note}` : ''}
                </Text>
                <Amount minor={s.amount} currency={tx.currency} />
              </View>
            ))}
          </View>
        ) : null}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('transactions.detail.attachments')}</Text>
          {attachments.length === 0 ? (
            <Text style={styles.dim}>{t('transactions.detail.none')}</Text>
          ) : (
            attachments.map((a) => (
              <View key={a.id} style={styles.splitRow}>
                <Text style={styles.rowValue}>{a.filename}</Text>
                <Text style={styles.dim}>{formatBytes(a.sizeBytes)}</Text>
              </View>
            ))
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing(3), paddingBottom: spacing(6) },
  title: { color: colors.fg, fontSize: fontSizes.heading, fontWeight: '700' },
  amountRow: { flexDirection: 'row' },
  row: { gap: spacing(1) },
  rowLabel: { color: colors.dim, fontSize: fontSizes.caption },
  rowValue: { color: colors.fg, fontSize: fontSizes.body, flex: 1 },
  section: { gap: spacing(2), paddingTop: spacing(2) },
  sectionTitle: { color: colors.sub, fontSize: fontSizes.small, fontWeight: '600' },
  splitRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing(2) },
  dim: { color: colors.dim, fontSize: fontSizes.small },
  loading: { marginTop: spacing(4) },
});
