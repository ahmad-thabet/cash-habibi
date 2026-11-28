import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import en from './locales/en';
import ar from './locales/ar';

export const resources = {
  en: { translation: en },
  ar: { translation: ar },
} as const;

export const LANGS = { en: 'English', ar: 'العربية' } as const;
export type Lang = keyof typeof LANGS;
const KEY = 'ledger.lang';
const initial = (): Lang => {
  const q =
    typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('lng');
  if (q === 'ar' || q === 'en') return q;
  const saved = typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY);
  if (saved === 'ar' || saved === 'en') return saved;
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('ar')
    ? 'ar'
    : 'en';
};

/** Keeps <html lang> and dir in step with the language so layout mirrors for right-to-left scripts. */
export const applyDocumentLang = (lng: string): void => {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lng;
  document.documentElement.dir = lng === 'ar' ? 'rtl' : 'ltr';
};
export const setLanguage = async (lng: Lang): Promise<void> => {
  localStorage.setItem(KEY, lng);
  await i18n.changeLanguage(lng);
};

void i18n
  .use(initReactI18next)
  .init({ resources, lng: initial(), fallbackLng: 'en', interpolation: { escapeValue: false } });
applyDocumentLang(i18n.language);
i18n.on('languageChanged', applyDocumentLang);

export default i18n;
