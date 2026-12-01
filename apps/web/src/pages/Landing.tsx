import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { LANGS, setLanguage, type Lang } from '../i18n';
import { buttonClass } from './Field';

const SOURCE_URL = 'https://github.com/ahmad-thabet/personal-finance-tracker';
const FEATURES = ['accounts', 'transactions', 'budgets', 'scheduled', 'investments', 'reports'];

/** Public front door for signed-out visitors. Static content only: no requests to other sites, no analytics, no app version. */
export default function Landing() {
  const { t, i18n } = useTranslation();
  return (
    <div className="mx-auto max-w-5xl space-y-12 p-6">
      <header className="flex items-center justify-between gap-3">
        <span className="text-lg font-bold text-fg">Cash-habibi</span>
        <div className="flex items-center gap-3">
          <div role="group" aria-label={t('landingLanguage')} className="flex gap-1 text-sm">
            {(Object.keys(LANGS) as Lang[]).map((l) => (
              <button
                key={l}
                type="button"
                lang={l}
                aria-pressed={i18n.language === l}
                onClick={() => void setLanguage(l)}
                className={`rounded-lg px-2 py-1 ${i18n.language === l ? 'bg-white/10 text-fg' : 'text-faint hover:text-fg'}`}
              >
                {LANGS[l]}
              </button>
            ))}
          </div>
          <Link to="/login" className={buttonClass}>
            {t('landingSignIn')}
          </Link>
        </div>
      </header>

      <section className="space-y-4 py-8">
        <h1 className="text-4xl font-extrabold text-fg sm:text-5xl">{t('landingTagline')}</h1>
        <p className="max-w-2xl text-lg text-sub">{t('landingLead')}</p>
        <Link to="/login" className={`${buttonClass} !w-auto inline-block px-6`}>
          {t('landingSignIn')}
        </Link>
        <p className="text-sm text-faint">{t('landingNoSignup')}</p>
      </section>

      <section aria-labelledby="landing-features" className="space-y-4">
        <h2 id="landing-features" className="text-2xl font-bold text-fg">
          {t('landingFeaturesTitle')}
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <li key={f} className="glass-panel rounded-2xl p-5">
              <h3 className="font-semibold text-fg">{t(`landingFeature_${f}`)}</h3>
              <p className="mt-1 text-sm text-sub">{t(`landingFeature_${f}_desc`)}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="landing-privacy" className="glass-panel space-y-2 rounded-2xl p-6">
        <h2 id="landing-privacy" className="text-2xl font-bold text-fg">
          {t('landingPrivacyTitle')}
        </h2>
        <p className="text-sub">{t('landingPrivacyBody')}</p>
      </section>

      <section aria-labelledby="landing-oss" className="space-y-2">
        <h2 id="landing-oss" className="text-2xl font-bold text-fg">
          {t('landingOssTitle')}
        </h2>
        <p className="text-sub">
          {t('landingOssBody')}{' '}
          <a className="underline" href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
            {t('aboutSourceLink')}
          </a>
        </p>
      </section>

      <footer className="border-t border-edge/40 pt-4 text-sm text-faint">
        {t('landingFooter')}
      </footer>
      <noscript>
        <p>{t('landingNoScript')}</p>
      </noscript>
    </div>
  );
}
