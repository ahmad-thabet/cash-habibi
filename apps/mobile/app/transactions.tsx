import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useAccounts } from '../src/accounts/useAccounts';
import { current } from '../src/auth/manager';
import { formatAmount } from '../src/lib/amount';
import { DIRECTION_KEYS, direction, transactionTitle, type Lookups } from '../src/transactions/display';
import { presetRange, todayLocal, type DatePreset } from '../src/transactions/filters';
import { groupByDay, type TransactionFilters, type TransactionItem } from '../src/transactions/grouping';
import { useTransactionLookups, useTransactions } from '../src/transactions/useTransactions';
import { colors, fontSizes, spacing, TOUCH_TARGET } from '../src/theme/tokens';
import { Amount } from '../src/ui/Amount';
import { ListRow } from '../src/ui/ListRow';
import { Screen } from '../src/ui/Screen';
import { TextField } from '../src/ui/TextField';

const EMPTY_LOOKUPS: Lookups = { payees: {}, categories: {} };

const PRESET_KEYS: Record<DatePreset, string> = {
  all: 'filters.all',
  thisMonth: 'filters.thisMonth',
  last30: 'filters.last30Days',
};

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={[styles.chip, active && styles.chipActive]}
    >
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </Pressable>
  );
}

// #439: infinite transactions list grouped by day, with search, account and date-preset
// filters. Opens from an account row (prefiltered) or the accounts screen header (all).
export default function TransactionsScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const session = current();
  const params = useLocalSearchParams<{ accountId?: string }>();

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [accountId, setAccountId] = useState<string | undefined>(params.accountId);
  const [preset, setPreset] = useState<DatePreset>('all');

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const range = presetRange(preset, todayLocal());
  const filters: TransactionFilters = useMemo(
    () => ({ search, accountId, from: range.from, to: range.to }),
    [search, accountId, range.from, range.to],
  );

  const query = useTransactions(filters);
  const lookupsQuery = useTransactionLookups();
  const accountsQuery = useAccounts();

  useEffect(() => {
    if (!session) return router.replace('/');
    const unsub = session.subscribe((state) => {
      if (state.kind === 'signedOut') router.replace('/sign-in');
    });
    return unsub;
  }, [session, router]);

  const lookups = lookupsQuery.data ?? EMPTY_LOOKUPS;
  const accountName = useMemo(() => {
    const map = new Map((accountsQuery.data?.accounts ?? []).map((a) => [a.accountId, a.name]));
    return (id: string) => map.get(id) ?? '';
  }, [accountsQuery.data]);

  const items = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);
  const sections = useMemo(
    () => groupByDay(items).map((d) => ({ title: d.day, data: d.items })),
    [items],
  );

  if (!session || session.state.kind !== 'signedIn') return null;

  const offline = query.isError;
  const lastUpdated =
    query.dataUpdatedAt > 0
      ? new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(
          query.dataUpdatedAt,
        )
      : null;

  const renderItem = ({ item }: { item: TransactionItem }) => {
    const dir = direction(item);
    const amountStr = formatAmount(BigInt(item.amount), item.currency, i18n.language);
    const account = accountName(item.accountId);
    return (
      <ListRow
        title={transactionTitle(item, lookups) ?? t('transactions.untitled')}
        subtitle={account}
        end={
          <Amount
            minor={item.amount}
            currency={item.currency}
            tone={dir === 'income' ? 'ok' : 'default'}
          />
        }
        onPress={() => router.push(`/transaction/${item.id}`)}
        accessibilityLabel={t('transactions.a11y.row', {
          direction: t(DIRECTION_KEYS[dir]),
          amount: amountStr,
          currency: item.currency,
          account,
        })}
      />
    );
  };

  const header = (
    <View style={styles.headerBox}>
      <TextField
        label={t('transactions.searchPlaceholder')}
        value={searchInput}
        onChangeText={setSearchInput}
        placeholder={t('transactions.searchPlaceholder')}
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        <Chip label={t('filters.all')} active={!accountId} onPress={() => setAccountId(undefined)} />
        {(accountsQuery.data?.accounts ?? []).map((a) => (
          <Chip
            key={a.accountId}
            label={a.name}
            active={accountId === a.accountId}
            onPress={() => setAccountId(accountId === a.accountId ? undefined : a.accountId)}
          />
        ))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {(['all', 'thisMonth', 'last30'] as const).map((p) => (
          <Chip
            key={p}
            label={t(PRESET_KEYS[p])}
            active={preset === p}
            onPress={() => setPreset(p)}
          />
        ))}
      </ScrollView>
      {offline ? (
        <View style={styles.offlineBox}>
          <Text style={styles.banner}>{t('offline.banner')}</Text>
          {lastUpdated ? (
            <Text style={styles.dim}>{t('offline.lastUpdated', { time: lastUpdated })}</Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );

  return (
    <Screen>
      <View style={styles.header}>
        <Text style={styles.title}>{t('transactions.title')}</Text>
      </View>
      {!query.data && query.isPending ? (
        <ActivityIndicator color={colors.brand} style={styles.loading} />
      ) : null}
      <SectionList
        sections={sections}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        renderSectionHeader={({ section }) => (
          <Text style={styles.dayHeader}>
            {new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }).format(
              new Date(`${section.title}T00:00:00`),
            )}
          </Text>
        )}
        ListHeaderComponent={header}
        ListEmptyComponent={() =>
          query.data ? <Text style={styles.dim}>{t('transactions.empty')}</Text> : <View />
        }
        onEndReached={() => {
          if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
        }}
        onEndReachedThreshold={0.5}
        ListFooterComponent={() =>
          query.isFetchingNextPage ? <ActivityIndicator color={colors.brand} /> : <View />
        }
        stickySectionHeadersEnabled={false}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { color: colors.fg, fontSize: fontSizes.title, fontWeight: '700' },
  headerBox: { gap: spacing(2), paddingBottom: spacing(2) },
  chips: { gap: spacing(2), paddingVertical: spacing(1) },
  chip: {
    minHeight: TOUCH_TARGET,
    justifyContent: 'center',
    paddingHorizontal: spacing(3),
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.edge,
  },
  chipActive: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipText: { color: colors.sub, fontSize: fontSizes.small },
  chipTextActive: { color: colors.onBrand, fontWeight: '600' },
  dayHeader: {
    color: colors.dim,
    fontSize: fontSizes.caption,
    paddingTop: spacing(3),
    paddingBottom: spacing(1),
    textAlign: 'auto',
  },
  offlineBox: { gap: spacing(1) },
  banner: { color: colors.warn, fontSize: fontSizes.body, fontWeight: '600' },
  dim: { color: colors.dim, fontSize: fontSizes.small },
  loading: { marginTop: spacing(4) },
});
