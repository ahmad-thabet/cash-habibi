/**
 * Typed or pasted amount text to integer minor units (#129). String and BigInt only, no floats.
 * Never rounds: too many decimals and unclear separators are reported, not guessed.
 */
export type AmountParse =
  | { ok: true; minor: string }
  | { ok: false; reason: 'empty' | 'invalid' | 'too_many_decimals' | 'ambiguous' };

const INDIC = '٠١٢٣٤٥٦٧٨٩';
const EXT = '۰۱۲۳۴۵۶۷۸۹';

export function parseAmountInput(text: string, digits: number): AmountParse {
  let s = text
    .trim()
    .replace(/[٠-٩]/g, (c) => String(INDIC.indexOf(c)))
    .replace(/[۰-۹]/g, (c) => String(EXT.indexOf(c)))
    .replace(/٫/g, '\u0001') // Arabic decimal separator
    .replace(/٬/g, ',') // Arabic thousands separator
    .replace(/[\s\u00a0\u202f']/g, '');
  if (s === '') return { ok: false, reason: 'empty' };
  let neg = false;
  if (s.startsWith('-') || s.startsWith('\u2212')) {
    neg = true;
    s = s.slice(1);
  }
  // eslint-disable-next-line no-control-regex -- \u0001 is an internal marker for an ambiguous separator
  if (!/^[\d.,\u0001]+$/.test(s) || !/^\d/.test(s)) return { ok: false, reason: 'invalid' };
  let intPart: string;
  let frac = '';
  const grouped = (t: string, sep: string) => new RegExp(`^\\d{1,3}(\\${sep}\\d{3})+$`).test(t);
  if (s.includes('\u0001')) {
    const [a, b, ...rest] = s.split('\u0001');
    if (rest.length || !/^\d*$/.test(b ?? '')) return { ok: false, reason: 'invalid' };
    const ip = (a ?? '').replace(/,/g, '');
    if (!/^\d+$/.test(ip)) return { ok: false, reason: 'invalid' };
    intPart = ip;
    frac = b ?? '';
  } else {
    const dots = s.split('.').length - 1;
    const commas = s.split(',').length - 1;
    if (dots && commas) {
      // both present: the last one is the decimal separator
      const dec = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',';
      const thou = dec === '.' ? ',' : '.';
      const [a, b, ...rest] = s.split(dec);
      if (rest.length || !grouped(a ?? '', thou) || !/^\d*$/.test(b ?? ''))
        return { ok: false, reason: 'invalid' };
      intPart = (a ?? '').split(thou).join('');
      frac = b ?? '';
    } else if (dots) {
      const [a, b] = s.split('.');
      if (dots === 1) {
        if (!/^\d*$/.test(b ?? '')) return { ok: false, reason: 'invalid' };
        intPart = a ?? '';
        frac = b ?? '';
      } else if (grouped(s, '.')) {
        intPart = s.split('.').join(''); // 1.234.567: thousands
      } else return { ok: false, reason: 'invalid' };
    } else if (commas) {
      if (grouped(s, ',')) intPart = s.split(',').join('');
      else if (commas === 1)
        return { ok: false, reason: 'ambiguous' }; // 1,5 or 12,50: decimal or typo
      else return { ok: false, reason: 'invalid' };
    } else intPart = s;
  }
  if (frac.length > digits) return { ok: false, reason: 'too_many_decimals' };
  if (!/^\d+$/.test(intPart)) return { ok: false, reason: 'invalid' };
  const v = BigInt(intPart + frac.padEnd(digits, '0'));
  return { ok: true, minor: `${neg && v !== 0n ? '-' : ''}${v.toString()}` };
}
