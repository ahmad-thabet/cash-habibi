import { useEffect } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { current } from '../src/auth/manager';
import { currentMonth, useBudgetProgress, useMonthlySummary, useTopCategories } from '../src/reports/useReports';
import { colors, fontSizes, spacing } from '../src/theme/tokens';
import { Amount } from '../src/ui/Amount';
import { Screen } from '../src/ui/Screen';

function ProgressBar({ percent }: { percent: number }) {
  const clamped = Math.max(0, Math.min(percent, 100));
  return (
    <View style={styles.barTrack}>
      <View
        style={[
          styles.barFill,
          { width: `${clamped}%`, backgroundColor: percent > 100 ? colors.crit : colors.brand },
        ]}
      />
    </View>
  );
}

// #441: read-only budgets + monthly summary, from the same endpoints as the web.
export default function ReportsScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const session = current();
  const month = currentMonth();

  const summary = useMonthlySummary(month);
  const top = useTopCategories(month);
  const budgets = useBudgetProgress(month);

  useEffect(() => {
    if (!session) return router.replace('/');
    const unsub = session.subscribe((state) => {
      if (state.kind === 'signedOut') router.replace('/sign-in');
    });
    return unsub;
  }, [session, router]);

  if (!session || session.state.kind !== 'signedIn') return null;

  const pending = summary.isPending && top.isPending && budgets.isPending;
  const offline = summary.isError || top.isError || budgets.isError;
  const missing = [
    ...new Set([
      ...(summary.data?.missingRates ?? []),
      ...(top.data?.missingRates ?? []),
      ...(budgets.data?.missingRates ?? []),
    ]),
  ];

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.body}>
        <Text style={styles.title}>{t('reports.title')}</Text>

        {offline ? <Text style={styles.warn}>{t('offline.banner')}</Text> : null}
        {missing.length > 0 ? (
          <Text style={styles.warn}>{t('accounts.missingRates', { list: missing.join(', ') })}</Text>
        ) : null}
        {pending ? <ActivityIndicator color={colors.brand} style={styles.loading} /> : null}

        {summary.data ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{t('reports.summary')}</Text>
            <View style={styles.row}>
              <Text style={styles.label}>{t('reports.income')}</Text>
              <Amount minor={summary.data.income.amount} currency={summary.data.currency} tone="ok" />
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>{t('reports.expense')}</Text>
              <Amount minor={summary.data.expense.amount} currency={summary.data.currency} />
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>{t('reports.net')}</Text>
              <Amount minor={summary.data.net.amount} currency={summary.data.currency} />
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>{t('reports.savingsRate')}</Text>
              <Text style={styles.value}>
                {summary.data.savingsRate === null ? '-' : `${summary.data.savingsRate}%`}
              </Text>
            </View>
          </View>
        ) : null}

        {top.data && top.data.top.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{t('reports.topCategories')}</Text>
            {top.data.top.map((c) => (
              <View key={c.name} style={styles.row}>
                <Text style={styles.value}>{c.name}</Text>
                <Amount minor={c.total.amount} currency={c.total.currency} />
              </View>
            ))}
          </View>
        ) : null}

        {budgets.data ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{t('budgets.title')}</Text>
            {budgets.data.incomplete ? (
              <Text style={styles.warn}>{t('budgets.incomplete')}</Text>
            ) : null}
            {budgets.data.rows.filter((r) => r.budget !== null).length === 0 ? (
              <Text style={styles.dim}>{t('budgets.noBudgets')}</Text>
            ) : (
              budgets.data.rows
                .filter((r) => r.budget !== null)
                .map((r) => (
                  <View key={r.categoryId} style={styles.budgetRow}>
                    <View style={styles.row}>
                      <Text style={styles.value}>{r.name}</Text>
                      <Text style={r.percentUsed !== null && r.percentUsed > 100 ? styles.over : styles.dim}>
                        {r.percentUsed === null ? '-' : t('budgets.used', { percent: r.percentUsed })}
                      </Text>
                    </View>
                    <ProgressBar percent={r.percentUsed ?? 0} />
                    <View style={styles.row}>
                      <Amount minor={r.actual.amount} currency={r.actual.currency} size="caption" />
                      <Amount minor={r.budget!.amount} currency={r.budget!.currency} size="caption" />
                    </View>
                  </View>
                ))
            )}
          </View>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing(4), paddingBottom: spacing(6) },
  title: { color: colors.fg, fontSize: fontSizes.title, fontWeight: '700' },
  section: { gap: spacing(2) },
  sectionTitle: { color: colors.sub, fontSize: fontSizes.small, fontWeight: '600' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing(2) },
  label: { color: colors.dim, fontSize: fontSizes.body },
  value: { color: colors.fg, fontSize: fontSizes.body, flexShrink: 1 },
  budgetRow: { gap: spacing(1) },
  barTrack: { height: 8, borderRadius: 4, backgroundColor: colors.panel, overflow: 'hidden' },
  barFill: { height: 8, borderRadius: 4 },
  warn: { color: colors.warn, fontSize: fontSizes.small },
  over: { color: colors.crit, fontSize: fontSizes.small, fontWeight: '600' },
  dim: { color: colors.dim, fontSize: fontSizes.small },
  loading: { marginTop: spacing(4) },
});
