import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage, upload } from '../api';
import { formatMinor } from '../money';
import { buttonClass } from './Field';

interface F {
  value: string;
  confidence: 'high' | 'low';
  note: string | null;
}
interface Draft {
  merchant: F | null;
  date: F | null;
  total: F | null;
  currency: F | null;
  categoryId: string | null;
  readable: boolean;
}

const set = (form: HTMLFormElement, name: string, value: string) => {
  const el = form.elements.namedItem(name);
  if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) el.value = value;
};

/**
 * Receipt scan (#119): shown only when the server has OCR on. It fills the add-transaction form for review and
 * keeps the file so it is attached after the user saves. Nothing is created here.
 */
export function ReceiptScan({
  formId,
  file,
  onFile,
  digitsFor,
}: {
  formId: string;
  file: File | null;
  onFile: (f: File | null) => void;
  digitsFor: (currency: string) => number;
}) {
  const { t } = useTranslation();
  const status = useQuery({
    queryKey: ['receipt-status'],
    queryFn: () => api<{ enabled: boolean; maxBytes: number }>('GET', '/receipts/status'),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checks, setChecks] = useState<string[]>([]);
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!file || !file.type.startsWith('image/')) return setPreview(null);
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  if (!status.data?.enabled) return null;

  const scan = async (f: File) => {
    onFile(f); // kept even if reading fails, so it can still be attached
    setError(null);
    setChecks([]);
    if (f.size > status.data!.maxBytes) return setError(t('receiptTooBig'));
    const form = document.getElementById(formId) as HTMLFormElement | null;
    if (!form) return;
    setBusy(true);
    try {
      const cur = String(
        (form.elements.namedItem('accountId') as HTMLSelectElement | null)?.selectedOptions[0]
          ?.textContent ?? '',
      ).match(/\(([A-Z]{3})\)/)?.[1];
      const fd = new FormData();
      if (cur) fd.set('digits', String(digitsFor(cur)));
      fd.set('file', f);
      const d = await upload<Draft>('/receipts/scan', fd);
      if (!d.readable) return setError(t('receiptUnreadable'));
      const todo: string[] = [];
      if (d.merchant) {
        set(form, 'description', d.merchant.value);
        todo.push(t('receiptCheckMerchant'));
      }
      if (d.date) {
        set(form, 'postedDate', d.date.value);
        if (d.date.confidence === 'low') todo.push(t('receiptCheckDate'));
      } else todo.push(t('receiptMissingDate'));
      if (d.total) {
        set(form, 'direction', 'out');
        const digits = digitsFor(cur ?? d.currency?.value ?? 'USD');
        set(form, 'amount', formatMinor(d.total.value, digits));
        if (d.total.confidence === 'low') todo.push(t('receiptCheckTotal'));
      } else todo.push(t('receiptMissingTotal'));
      if (d.currency && cur && d.currency.value !== cur)
        todo.push(t('receiptCurrencyDiffers', { found: d.currency.value, account: cur }));
      if (d.categoryId) set(form, 'categoryId', d.categoryId);
      setChecks(todo);
    } catch (e) {
      setError(apiErrorMessage(e, t('failed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 rounded-xl border border-edge/40 p-3 text-sm">
      <p className="font-medium text-fg">{t('receiptTitle')}</p>
      <p className="text-xs text-faint">{t('receiptNote')}</p>
      <label className={`${buttonClass} inline-block cursor-pointer`}>
        {busy ? t('receiptReading') : t('receiptChoose')}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          capture="environment"
          className="sr-only"
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void scan(f);
          }}
        />
      </label>
      {file && (
        <p className="text-xs text-sub">
          {file.name}{' '}
          <button type="button" className="underline" onClick={() => onFile(null)}>
            {t('receiptRemove')}
          </button>
        </p>
      )}
      {preview && <img src={preview} alt={t('receiptImageAlt')} className="max-h-64 rounded-lg" />}
      <div aria-live="polite">
        {error && (
          <p role="alert" className="text-crit">
            {error}
          </p>
        )}
        {checks.length > 0 && (
          <ul className="list-disc ps-5 text-xs text-sub">
            {checks.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
