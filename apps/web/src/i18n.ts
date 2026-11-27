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
      loadingEllipsis: 'Loading…',
      dashLoadError: 'Could not load the dashboard.',
      na: 'n/a',
      netWorthAsOf: 'Net worth ({{currency}}) as of {{date}}',
      missingRateFor: 'Missing exchange rate for {{list}}. Add one with PUT /fx/rates to see the total.',
      incomeMonth: 'Income this month',
      spendMonth: 'Spending this month',
      upcomingOverdue: 'Upcoming / overdue',
      needsReview: 'Needs review',
      balancesByCurrency: 'Balances by currency',
      accountsTitle: 'Accounts',
      noAccounts: 'No accounts yet.',
      addAccount: 'Add account',
      name: 'Name',
      type: 'Type',
      currency: 'Currency',
      openingBalance: 'Opening balance',
      openingDate: 'Opening date',
      restore: 'Restore',
      archive: 'Archive',
      failed: 'Failed',
      openingBalanceInvalid: 'Opening balance must be a number with at most {{digits}} decimals',
      accType_cash: 'cash',
      accType_checking: 'checking',
      accType_savings: 'savings',
      accType_credit_card: 'credit card',
      accType_brokerage: 'brokerage',
      accType_crypto: 'crypto',
      accType_loan: 'loan',
      accType_mortgage: 'mortgage',
      accType_property: 'property',
      accType_vehicle: 'vehicle',
      accType_precious_metal: 'precious metal',
      accType_other_asset: 'other asset',
      accType_other_liability: 'other liability',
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
      loadingEllipsis: 'جارٍ التحميل…',
      dashLoadError: 'تعذّر تحميل لوحة التحكم.',
      na: 'غير متاح',
      netWorthAsOf: 'صافي الثروة ({{currency}}) حتى {{date}}',
      missingRateFor: 'سعر الصرف مفقود لـ {{list}}. أضف سعرًا من الإعدادات لعرض الإجمالي.',
      incomeMonth: 'الدخل هذا الشهر',
      spendMonth: 'الإنفاق هذا الشهر',
      upcomingOverdue: 'القادمة / المتأخرة',
      needsReview: 'تحتاج مراجعة',
      balancesByCurrency: 'الأرصدة حسب العملة',
      accountsTitle: 'الحسابات',
      noAccounts: 'لا توجد حسابات بعد.',
      addAccount: 'إضافة حساب',
      name: 'الاسم',
      type: 'النوع',
      currency: 'العملة',
      openingBalance: 'الرصيد الافتتاحي',
      openingDate: 'تاريخ الافتتاح',
      restore: 'استعادة',
      archive: 'أرشفة',
      failed: 'فشل',
      openingBalanceInvalid: 'يجب أن يكون الرصيد الافتتاحي رقمًا بحد أقصى {{digits}} خانات عشرية',
      accType_cash: 'نقد',
      accType_checking: 'جاري',
      accType_savings: 'توفير',
      accType_credit_card: 'بطاقة ائتمان',
      accType_brokerage: 'وساطة',
      accType_crypto: 'عملات رقمية',
      accType_loan: 'قرض',
      accType_mortgage: 'رهن عقاري',
      accType_property: 'عقار',
      accType_vehicle: 'مركبة',
      accType_precious_metal: 'معادن ثمينة',
      accType_other_asset: 'أصل آخر',
      accType_other_liability: 'التزام آخر',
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
