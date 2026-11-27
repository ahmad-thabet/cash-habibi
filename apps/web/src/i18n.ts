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
      navDashboard: 'Dashboard',
      navAccounts: 'Accounts',
      navTransactions: 'Transactions',
      navScheduled: 'Scheduled',
      navInvestments: 'Investments',
      navReports: 'Reports',
      navSettings: 'Settings',
      navImport: 'Import',
      language: 'Language',
      twoFactorCode: 'Two-factor code or recovery code',
    },
  },
  ar: {
    translation: {
      appName: 'دفتر',
      email: 'البريد الإلكتروني',
      password: 'كلمة المرور',
      passwordHint: '12 حرفًا على الأقل',
      displayName: 'اسمك',
      baseCurrency: 'العملة الأساسية',
      timezone: 'المنطقة الزمنية',
      signIn: 'تسجيل الدخول',
      signOut: 'تسجيل الخروج',
      setupTitle: 'إعداد دفتر',
      setupIntro: 'أنشئ حساب المالك. يعمل هذا مرة واحدة فقط على تثبيت جديد.',
      createAccount: 'إنشاء الحساب',
      loginTitle: 'تسجيل الدخول',
      firstTime: 'أول مرة هنا؟ إعداد دفتر',
      haveAccount: 'تم الإعداد مسبقًا؟ سجّل الدخول',
      welcome: 'تم تسجيل الدخول باسم {{email}}',
      loading: 'جارٍ التحميل',
      errorGeneric: 'حدث خطأ ما. حاول مرة أخرى.',
      errorLogin: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.',
      errorSetupDone: 'تم الإعداد مسبقًا. سجّل الدخول بدلًا من ذلك.',
      navDashboard: 'لوحة التحكم',
      navAccounts: 'الحسابات',
      navTransactions: 'المعاملات',
      navScheduled: 'المجدولة',
      navInvestments: 'الاستثمارات',
      navReports: 'التقارير',
      navSettings: 'الإعدادات',
      navImport: 'الاستيراد',
      language: 'اللغة',
      twoFactorCode: 'رمز التحقق بخطوتين أو رمز الاسترداد',
    },
  },
} as const;

export const LANGS = { en: 'English', ar: 'العربية' } as const;
export type Lang = keyof typeof LANGS;
const KEY = 'ledger.lang';
const initial = (): Lang => {
  const q = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('lng');
  if (q === 'ar' || q === 'en') return q;
  const saved = typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY);
  if (saved === 'ar' || saved === 'en') return saved;
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('ar') ? 'ar' : 'en';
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
