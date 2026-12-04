import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLocales } from 'expo-localization';
import i18n from 'i18next';
import { I18nManager } from 'react-native';
import { initReactI18next } from 'react-i18next';

import { isRtl, resources } from './resources';
import type { Lang } from './resources';

export { isRtl, LANGS, resources } from './resources';
export type { Lang } from './resources';

const STORAGE_KEY = 'cashhabibi.lang';

export const loadStoredLanguage = async (): Promise<Lang | null> => {
  const saved = await AsyncStorage.getItem(STORAGE_KEY);
  return saved === 'ar' || saved === 'en' ? saved : null;
};

export const storeLanguage = async (lang: Lang): Promise<void> => {
  await AsyncStorage.setItem(STORAGE_KEY, lang);
};

const systemLanguage = (): Lang =>
  getLocales()[0]?.languageCode?.toLowerCase().startsWith('ar') ? 'ar' : 'en';

/** Picks the stored or system language, sets the native layout direction, then starts i18next. */
export const initI18n = async (): Promise<Lang> => {
  const lang = (await loadStoredLanguage()) ?? systemLanguage();
  I18nManager.allowRTL(true);
  I18nManager.forceRTL(isRtl(lang));
  await i18n.use(initReactI18next).init({
    resources,
    lng: lang,
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    returnNull: false,
  });
  return lang;
};

export default i18n;
