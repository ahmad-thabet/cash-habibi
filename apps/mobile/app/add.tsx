import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { ApiError, NetworkError, TimeoutError } from '@cash-habibi/api-client';

import { ACCOUNTS_QUERY_KEY, } from '../src/accounts/query-client';
import { useAccounts } from '../src/accounts/useAccounts';
import { guardSubmit, validateAddForm, type AddError, type AddKind } from '../src/add/add-form';
import { submitAdd } from '../src/add/data';
import { keypadAppend } from '../src/add/keypad';
import { current } from '../src/auth/manager';
import { defaultCurrencies } from '@cash-habibi/core';
import { useTransactionLookups } from '../src/transactions/useTransactions';
import { todayLocal } from '../src/transactions/filters';
import { colors, fontSizes, spacing, TOUCH_TARGET } from '../src/theme/tokens';
import { Button } from '../src/ui/Button';
import { Screen } from '../src/ui/Screen';
import { TextField } from '../src/ui/TextField';

const ERROR_KEYS: Record<string, string> = {
  'amount:required': 'validation.amountRequired',
  'amount:invalid': 'validation.amountInvalid',
  'account:required': 'validation.accountRequired',
  'toAccount:required': 'validation.toAccountRequired',
  'toAccount:same-account': 'validation.sameAccount',
  'toAmount:required': 'validation.toAmountRequired',
  'toAmount:invalid': 'validation.amountInvalid',
  'date:invalid': 'validation.dateInvalid',
};

const KIND_KEYS: Record<AddKind, string> = {
  expense: 'add.expense',
  income: 'add.income',
  transfer: 'add.transfer',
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

// #440: quick add. Expense/income/transfer, keypad amounts in integer minor units, no
// optimistic writes: the save goes to the server and the refreshed lists show it.
export default function AddScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const session = current();
  const queryClient = useQueryClient();
  const accountsQuery = useAccounts();
  const lookupsQuery = useTransactionLookups();

  const [kind, setKind] = useState<AddKind>('expense');
  const [amountText, setAmountText] = useState('');
  const [toAmountText, setToAmountText] = useState('');
  const [accountId, setAccountId] = useState<string | undefined>();
  const [toAccountId, setToAccountId] = useState<string | undefined>();
  const [categoryId, setCategoryId] = useState<string | undefined>();
  const [date, setDate] = useState(todayLocal());
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<AddError[]>([]);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const accounts = useMemo(
    () => (accountsQuery.data?.accounts ?? []).map((a) => ({ accountId: a.accountId, name: a.name, currency: a.currency })),
    [accountsQuery.data],
  );
  const account = accounts.find((a) => a.accountId === accountId);
  const toAccount = accounts.find((a) => a.accountId === toAccountId);
  const digits = defaultCurrencies.digits(account?.currency ?? 'JOD');
  const crossCurrency = kind === 'transfer' && account && toAccount && account.currency !== toAccount.currency;

  const fieldError = (field: AddError['field']) => {
    const e = errors.find((x) => x.field === field);
    return e ? t(ERROR_KEYS[`${e.field}:${e.reason}`] ?? 'validation.amountInvalid') : null;
  };

  const save = useMemo(
    () =>
      guardSubmit(async () => {
        if (!session) return;
        const v = validateAddForm(
          { kind, amountText, toAmountText, accountId, toAccountId, categoryId, date, note },
          accounts,
        );
        if (!v.ok) {
          setErrors(v.errors);
          return;
        }
        setErrors([]);
        setSaving(true);
        try {
          await submitAdd(session.api, v.value);
          // The lists refetch from the server; nothing optimistic is written locally.
          await queryClient.invalidateQueries({ queryKey: ['transactions'] });
          await queryClient.invalidateQueries({ queryKey: ACCOUNTS_QUERY_KEY });
          router.back();
        } catch (err) {
          if (err instanceof NetworkError || err instanceof TimeoutError)
            setSubmitError(t('add.offline'));
          else if (err instanceof ApiError)
            setSubmitError(t('add.failed', { message: err.message }));
          else throw err;
        } finally {
          setSaving(false);
        }
      }),
    [session, kind, amountText, toAmountText, accountId, toAccountId, categoryId, date, note, accounts, queryClient, router, t],
  );

  if (!session || session.state.kind !== 'signedIn') return null;

  const keypadKeys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'decimal', '0', 'backspace'];

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>{t('add.title')}</Text>
        <View style={styles.chips}>
          {(['expense', 'income', 'transfer'] as const).map((k) => (
            <Chip key={k} label={t(KIND_KEYS[k])} active={kind === k} onPress={() => setKind(k)} />
          ))}
        </View>

        <Text style={styles.amountPreview}>
          {amountText || '0'} {account?.currency ?? ''}
        </Text>
        <View style={styles.keypad}>
          {keypadKeys.map((k) => (
            <Pressable
              key={k}
              accessibilityRole="button"
              accessibilityLabel={k === 'backspace' ? '⌫' : k === 'decimal' ? '.' : k}
              onPress={() => setAmountText((s) => keypadAppend(s, k, digits))}
              style={styles.key}
            >
              <Text style={styles.keyText}>{k === 'backspace' ? '⌫' : k === 'decimal' ? '.' : k}</Text>
            </Pressable>
          ))}
        </View>
        {fieldError('amount') ? <Text style={styles.error}>{fieldError('amount')}</Text> : null}

        <Text style={styles.label}>{t('add.account')}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {accounts.map((a) => (
            <Chip key={a.accountId} label={a.name} active={accountId === a.accountId} onPress={() => setAccountId(a.accountId)} />
          ))}
        </ScrollView>
        {fieldError('account') ? <Text style={styles.error}>{fieldError('account')}</Text> : null}

        {kind === 'transfer' ? (
          <>
            <Text style={styles.label}>{t('add.toAccount')}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              {accounts.map((a) => (
                <Chip key={a.accountId} label={a.name} active={toAccountId === a.accountId} onPress={() => setToAccountId(a.accountId)} />
              ))}
            </ScrollView>
            {fieldError('toAccount') ? <Text style={styles.error}>{fieldError('toAccount')}</Text> : null}
            {crossCurrency ? (
              <>
                <TextField
                  label={t('add.toAmount')}
                  value={toAmountText}
                  onChangeText={setToAmountText}
                  placeholder={`0 (${toAccount?.currency ?? ''})`}
                />
                {fieldError('toAmount') ? <Text style={styles.error}>{fieldError('toAmount')}</Text> : null}
              </>
            ) : null}
          </>
        ) : (
          <>
            <Text style={styles.label}>{t('add.category')}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              <Chip label={t('add.noCategory')} active={!categoryId} onPress={() => setCategoryId(undefined)} />
              {Object.entries(lookupsQuery.data?.categories ?? {}).map(([id, name]) => (
                <Chip key={id} label={name} active={categoryId === id} onPress={() => setCategoryId(id)} />
              ))}
            </ScrollView>
          </>
        )}

        <TextField label={t('add.date')} value={date} onChangeText={setDate} placeholder="YYYY-MM-DD" />
        {fieldError('date') ? <Text style={styles.error}>{fieldError('date')}</Text> : null}
        <TextField label={t('add.note')} value={note} onChangeText={setNote} placeholder={t('add.notePlaceholder')} />

        {submitError ? <Text style={styles.error}>{submitError}</Text> : null}
        <Button title={t('add.save')} onPress={() => void save()} loading={saving} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing(3), paddingBottom: spacing(6) },
  title: { color: colors.fg, fontSize: fontSizes.title, fontWeight: '700' },
  amountPreview: {
    color: colors.fg,
    fontSize: fontSizes.title,
    fontVariant: ['tabular-nums'],
    writingDirection: 'ltr',
    alignSelf: 'flex-end',
  },
  keypad: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing(2), justifyContent: 'center' },
  key: {
    width: '30%',
    minHeight: TOUCH_TARGET + 8,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 12,
    backgroundColor: colors.panel,
  },
  keyText: { color: colors.fg, fontSize: fontSizes.heading },
  chips: { flexDirection: 'row', gap: spacing(2), flexWrap: 'wrap' },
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
  label: { color: colors.dim, fontSize: fontSizes.small },
  error: { color: colors.crit, fontSize: fontSizes.small },
});
