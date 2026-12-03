import ar from './locales/ar.json';
import en from './locales/en.json';

// Kept free of react-native imports so node-based tests (parity, unused keys) can load it.
export const resources = {
  en: { translation: en },
  ar: { translation: ar },
} as const;

export const LANGS = { en: 'English', ar: 'العربية' } as const;
export type Lang = keyof typeof LANGS;

export const isRtl = (lang: Lang): boolean => lang === 'ar';
