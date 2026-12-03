import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage, fetchMe } from '../api';
import { LANGS, setLanguage, type Lang } from '../i18n';
import { today } from '../dates';
import { useToast } from '../toast';
import { Dialog } from './Dialog';
import { buttonClass, denseInputClass } from './Field';
import { useAccounts, useCurrencies } from './data';

/**
 * First-run guide (#391): language, base currency, currencies, first account and optional demo
 * data. Shows only while the user has never finished or skipped it AND has no accounts, so
 * existing users never see it. Demo data is labelled and removable in one action from Accounts.
 */
export function Onboarding() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const me = useQuery({ queryKey: ['me'], queryFn: fetchMe });
  const accounts = useAccounts();
  const currencies = useCurrencies();
  const [lang, setLang] = useState<Lang | null>(null);
  const [base, setBase] = useState('');
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [accName, setAccName] = useState('');
  const [accCurrency, setAccCurrency] = useState('');
  const [demo, setDemo] = useState(false);

  const open =
    !!me.data && me.data.onboardedAt == null && !!accounts.data && accounts.data.length === 0;
  const baseCurrency = base || me.data?.baseCurrency || 'JOD';
  const picked = selected ?? new Set([baseCurrency]);
  const accountCurrency = accCurrency || baseCurrency;

  const finish = useMutation({
    mutationFn: async (skip: boolean) => {
      if (!skip) {
        await api('PATCH', '/me', {
          baseCurrency,
          ...(lang ? { locale: lang } : {}),
          onboarded: true as const,
        });
        for (const code of picked) await api('POST', '/settings/currencies', { code });
        if (accName.trim()) {
          await api('POST', '/accounts', {
            name: accName.trim(),
            type: 'cash',
            currency: accountCurrency,
            openingBalance: '0',
            openingDate: today(),
          });
        }
        if (demo) await api('POST', '/demo-data');
      } else {
        await api('PATCH', '/me', { onboarded: true as const });
      }
    },
    onSuccess: async () => {
      await qc.invalidateQueries();
    },
    onError: (e) => toast('error', apiErrorMessage(e, t('failed'))),
  });

  if (!open) return null;
  const toggle = (code: string) => {
    const next = new Set(picked);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    setSelected(next);
  };
  return (
    <Dialog open={open} onClose={() => finish.mutate(true)} title={t('obTitle')}>
      <div className="space-y-4 text-sm">
        <p className="text-sub">{t('obIntro')}</p>
        <label className="block font-medium text-sub">
          {t('obLanguage')}
          <select
            value={lang ?? me.data?.locale ?? 'en'}
            onChange={(e) => {
              const lng = e.target.value as Lang;
              setLang(lng);
              void setLanguage(lng);
            }}
            className={denseInputClass + ' mt-1 w-full'}
          >
            {Object.entries(LANGS).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="block font-medium text-sub">
          {t('obBaseCurrency')}
          <select
            value={baseCurrency}
            onChange={(e) => setBase(e.target.value)}
            className={denseInputClass + ' mt-1 w-full'}
          >
            {(currencies.data ?? []).map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} {c.name}
              </option>
            ))}
          </select>
        </label>
        <fieldset>
          <legend className="font-medium text-sub">{t('obCurrencies')}</legend>
          <div className="mt-1 grid max-h-32 grid-cols-3 gap-1 overflow-y-auto">
            {(currencies.data ?? []).map((c) => (
              <label key={c.code} className="flex items-center gap-1 text-xs text-sub">
                <input
                  type="checkbox"
                  checked={picked.has(c.code)}
                  onChange={() => toggle(c.code)}
                />
                {c.code}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid grid-cols-2 gap-2">
          <label className="block font-medium text-sub">
            {t('obFirstAccount')}
            <input
              value={accName}
              onChange={(e) => setAccName(e.target.value)}
              maxLength={100}
              placeholder={t('obFirstAccountHint')}
              className={denseInputClass + ' mt-1 w-full'}
            />
          </label>
          <label className="block font-medium text-sub">
            {t('currency')}
            <select
              value={accountCurrency}
              onChange={(e) => setAccCurrency(e.target.value)}
              className={denseInputClass + ' mt-1 w-full'}
            >
              {(currencies.data ?? []).map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="flex items-start gap-2 text-sub">
          <input id="onboarding-demo" type="checkbox" className="mt-1" checked={demo} onChange={(e) => setDemo(e.target.checked)} />
          <span>{t('obDemo')}</span>
        </label>
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            className="text-sm text-faint underline"
            disabled={finish.isPending}
            onClick={() => finish.mutate(true)}
          >
            {t('obSkip')}
          </button>
          <button
            className={buttonClass}
            disabled={finish.isPending || !accName.trim()}
            onClick={() => finish.mutate(false)}
          >
            {t('obStart')}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
