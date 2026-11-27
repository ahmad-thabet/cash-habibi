import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

export const resources = {
  en: {
    translation: {
      appName: 'ledger',
      email: 'Email',
      password: 'Password',
      passwordHint: 'At least 12 characters',
      displayName: 'Your name',
      baseCurrency: 'Base currency',
      timezone: 'Timezone',
      signIn: 'Sign in',
      signOut: 'Sign out',
      setupTitle: 'Set up ledger',
      setupIntro: 'Create the owner account. This only works once, on a fresh install.',
      createAccount: 'Create account',
      loginTitle: 'Sign in',
      firstTime: 'First time here? Set up ledger',
      haveAccount: 'Already set up? Sign in',
      welcome: 'Signed in as {{email}}',
      loading: 'Loading',
      errorGeneric: 'Something went wrong. Try again.',
      errorLogin: 'Wrong email or password.',
      errorSetupDone: 'Setup is already complete. Sign in instead.',
    },
  },
} as const;

void i18n
  .use(initReactI18next)
  .init({ resources, lng: 'en', fallbackLng: 'en', interpolation: { escapeValue: false } });

export default i18n;
