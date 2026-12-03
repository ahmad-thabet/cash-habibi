import { Link } from '@tanstack/react-router';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { usePrivacy } from './privacy';
import { LANGS, setLanguage, type Lang } from '../i18n';
import type { Theme } from '../theme';

/**
 * Profile menu: language, theme, security and sign out. Sign out lives inside the menu, so it is never a stray tap.
 * Escape or a click outside closes it and returns focus to the trigger.
 */
export function ProfileMenu({
  theme,
  onToggleTheme,
  onSignOut,
  onNavigate,
}: {
  theme: Theme;
  onToggleTheme: () => void;
  onSignOut: () => void;
  onNavigate?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const privacy = usePrivacy();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);
  const other: Lang = i18n.language === 'ar' ? 'en' : 'ar';
  const item =
    'flex min-h-11 w-full items-center rounded-lg px-3 text-start text-sm text-fg hover:bg-white/5';
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <span
      ref={root}
      className="relative"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) close();
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={t('profileMenu')}
        title={t('profileMenu')}
        onClick={() => setOpen(!open)}
        className="rounded-lg border border-edge/60 p-2 text-dim transition hover:text-fg"
      >
        <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden>
          <circle cx="5" cy="12" r="1.6" />
          <circle cx="12" cy="12" r="1.6" />
          <circle cx="19" cy="12" r="1.6" />
        </svg>
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={t('profileMenu')}
          className="glass-panel absolute bottom-full end-0 z-30 mb-2 w-56 rounded-2xl p-2"
        >
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={() => {
              void setLanguage(other).then(() =>
                api('PATCH', '/me', { locale: other }).catch(() => undefined),
              );
              close();
            }}
          >
            {t('language')}: {LANGS[other]}
          </button>
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={() => {
              onToggleTheme();
              close();
            }}
          >
            {theme === 'dark' ? t('themeLight') : t('themeDark')}
          </button>
          <button
            type="button"
            role="menuitem"
            aria-pressed={privacy.hidden}
            className={item}
            onClick={() => {
              privacy.toggle();
              close();
            }}
          >
            {privacy.hidden ? t('privacyShow') : t('privacyHide')}
          </button>
          <Link
            to="/settings"
            role="menuitem"
            className={item}
            onClick={() => {
              setOpen(false);
              onNavigate?.();
            }}
          >
            {t('menuSecurity')}
          </Link>
          <button
            type="button"
            role="menuitem"
            className={`${item} text-crit`}
            onClick={() => {
              setOpen(false);
              onSignOut();
            }}
          >
            {t('signOut')}
          </button>
        </div>
      )}
    </span>
  );
}
