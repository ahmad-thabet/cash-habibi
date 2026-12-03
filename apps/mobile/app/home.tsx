import { useEffect } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import type { AccountBalance } from '../src/accounts/data';
import { useAccounts } from '../src/accounts/useAccounts';
import { current } from '../src/auth/manager';
import { colors, fontSizes, spacing } from '../src/theme/tokens';
import { Amount } from '../src/ui/Amount';
import { Button } from '../src/ui/Button';
import { ListRow } from '../src/ui/ListRow';
import { Screen } from '../src/ui/Screen';

// #438: the accounts screen. Per-account balances plus the server-computed total (the
// web's conversion rule, shared via /api/v1/dashboard), pull-to-refresh, an offline
// banner with the last-sync time, and sign-out.
export default function HomeScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const session = current();
  const query = useAccounts();

  useEffect(() => {
    if (!session) return router.replace('/');
    const unsub = session.subscribe((state) => {
      if (state.kind === 'signedOut') router.replace('/sign-in');
    });
    return unsub;
  }, [session, router]);

  if (!session || session.state.kind !== 'signedIn') return null;

  const onSignOut = async () => {
    await session.logout();
    router.replace('/');
  };

  const data = query.data;
  // A failed fetch with cached data keeps the data on screen; the banner says it is stale.
  const offline = query.isError;
  const lastUpdated =
    query.dataUpdatedAt > 0
      ? new Intl.DateTimeFormat(i18n.language, {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(query.dataUpdatedAt)
      : null;

  const renderAccount = ({ item }: { item: AccountBalance }) => (
    <ListRow
      title={item.name}
      subtitle={item.type}
      onPress={() =>
        router.push({ pathname: '/transactions', params: { accountId: item.accountId } })
      }
      end={
        item.balance ? (
          <Amount minor={item.balance.amount} currency={item.balance.currency} />
        ) : (
          <Text style={styles.dim}>{t('accounts.noBalance')}</Text>
        )
      }
    />
  );

  return (
    <Screen>
      <View style={styles.header}>
        <Text style={styles.title}>{t('accounts.title')}</Text>
        <View style={styles.headerButtons}>
          <Button title={t('add.title')} onPress={() => router.push('/add')} />
          <Button title={t('transactions.title')} onPress={() => router.push('/transactions')} />
          <Button title={t('reports.title')} onPress={() => router.push('/reports')} />
          <Button title={t('auth.signOut')} onPress={() => void onSignOut()} />
        </View>
      </View>
      {data ? (
        <View style={styles.total}>
          <Text style={styles.totalLabel}>{t('accounts.total')}</Text>
          {data.total ? (
            <Amount minor={data.total.amount} currency={data.baseCurrency} size="heading" />
          ) : (
            <Text style={styles.dim}>{t('accounts.totalUnavailable')}</Text>
          )}
        </View>
      ) : null}
      {data && data.missingRates.length > 0 ? (
        <Text style={styles.warn} accessibilityLiveRegion="polite">
          {t('accounts.missingRates', { list: data.missingRates.join(', ') })}
        </Text>
      ) : null}
      {offline ? (
        <View style={styles.offlineBox}>
          <Text style={styles.banner}>{t('offline.banner')}</Text>
          {lastUpdated ? (
            <Text style={styles.dim}>{t('offline.lastUpdated', { time: lastUpdated })}</Text>
          ) : null}
        </View>
      ) : null}
      {!data && query.isPending ? (
        <ActivityIndicator color={colors.brand} style={styles.loading} />
      ) : null}
      <FlatList
        data={data?.accounts ?? []}
        keyExtractor={(a) => a.accountId}
        renderItem={renderAccount}
        refreshControl={
          <RefreshControl
            refreshing={query.isRefetching}
            onRefresh={() => void query.refetch()}
            tintColor={colors.brand}
          />
        }
        ListEmptyComponent={() =>
          data ? <Text style={styles.dim}>{t('accounts.empty')}</Text> : <View />
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing(2),
  },
  headerButtons: { flexDirection: 'row', gap: spacing(2), flexShrink: 1 },
  title: { color: colors.fg, fontSize: fontSizes.title, fontWeight: '700' },
  total: { gap: spacing(1) },
  totalLabel: { color: colors.dim, fontSize: fontSizes.body },
  warn: { color: colors.warn, fontSize: fontSizes.small },
  offlineBox: { gap: spacing(1) },
  banner: { color: colors.warn, fontSize: fontSizes.body, fontWeight: '600' },
  dim: { color: colors.dim, fontSize: fontSizes.small },
  loading: { marginTop: spacing(4) },
});
