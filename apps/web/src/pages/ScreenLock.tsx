import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { buttonClass, inputClass } from './Field';

const PIN_KEY = 'ledger.lockPin';
/** Lock after this much time without input (#390). Screen-only, per device (Q7). */
export const LOCK_AFTER_MS = 15 * 60 * 1000;

const hashPin = async (pin: string): Promise<string> => {
  const buf = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`cash-habibi-screen-lock:${pin}`),
  );
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
};

export const hasLockPin = () => localStorage.getItem(PIN_KEY) !== null;

/** Settings card: turn the screen lock on with a PIN, change it, or turn it off (#390). */
export function ScreenLockSettings() {
  const { t } = useTranslation();
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [on, setOn] = useState(hasLockPin);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaved(false);
    if (!/^\d{4,12}$/.test(pin)) return setError(t('lockPinInvalid'));
    if (pin !== confirm) return setError(t('lockPinMismatch'));
    localStorage.setItem(PIN_KEY, await hashPin(pin));
    setError(null);
    setSaved(true);
    setOn(true);
    setPin('');
    setConfirm('');
  };
  const remove = () => {
    localStorage.removeItem(PIN_KEY);
    setOn(false);
    setSaved(false);
  };

  return (
    <section className="space-y-3 glass-panel rounded-2xl p-5">
      <h2 className="text-lg font-semibold text-fg">{t('screenLock')}</h2>
      <p className="text-xs text-faint">{t('screenLockNote')}</p>
      <form onSubmit={(e) => void submit(e)} className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium text-sub">
          {t('lockPinNew')}
          <input
            type="password"
            inputMode="numeric"
            autoComplete="off"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            className={inputClass}
          />
        </label>
        <label className="block text-sm font-medium text-sub">
          {t('lockPinConfirm')}
          <input
            type="password"
            inputMode="numeric"
            autoComplete="off"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className={inputClass}
          />
        </label>
        <div className="flex items-center gap-3 sm:col-span-2">
          <button type="submit" className={buttonClass}>
            {on ? t('lockPinChange') : t('lockPinSet')}
          </button>
          {on && (
            <button
              type="button"
              onClick={remove}
              className="text-sm text-faint underline underline-offset-2 hover:text-fg"
            >
              {t('lockPinRemove')}
            </button>
          )}
        </div>
      </form>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="text-sm text-brand">
          {t('lockPinSaved')}
        </p>
      )}
    </section>
  );
}

/**
 * The lock screen itself (#390): after LOCK_AFTER_MS without input, an opaque cover asks for the
 * PIN. Nothing behind it is readable; unlocking needs the PIN set in Settings.
 */
export function ScreenLock() {
  const { t } = useTranslation();
  const [locked, setLocked] = useState(false);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!hasLockPin()) return;
    const arm = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setLocked(true), LOCK_AFTER_MS);
    };
    const onActivity = () => {
      if (!locked) arm();
    };
    arm();
    window.addEventListener('pointerdown', onActivity);
    window.addEventListener('keydown', onActivity);
    return () => {
      if (timer.current) clearTimeout(timer.current);
      window.removeEventListener('pointerdown', onActivity);
      window.removeEventListener('keydown', onActivity);
    };
  }, [locked]);

  useEffect(() => {
    if (locked) inputRef.current?.focus();
  }, [locked]);

  if (!locked) return null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = (await hashPin(pin)) === localStorage.getItem(PIN_KEY);
    if (!ok) {
      setError(t('lockPinWrong'));
      setPin('');
      return;
    }
    setError(null);
    setPin('');
    setLocked(false);
  };
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('lockTitle')}
      className="fixed inset-0 z-[100] grid place-items-center bg-ink"
    >
      <form onSubmit={(e) => void submit(e)} className="w-64 space-y-3 text-center">
        <h2 className="text-xl font-bold text-fg">{t('lockTitle')}</h2>
        <label className="block text-sm font-medium text-sub">
          {t('lockPinNew')}
          <input
            ref={inputRef}
            type="password"
            inputMode="numeric"
            autoComplete="off"
            aria-label={t('lockPinNew')}
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            className={inputClass}
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <button type="submit" className={buttonClass}>
          {t('lockUnlock')}
        </button>
      </form>
    </div>
  );
}
