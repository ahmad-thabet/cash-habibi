import { describe, expect, it } from 'vitest';

import { resources } from './resources';

// Mirror of the web parity check: same base keys in both languages, full CLDR plural forms
// (English one/other; Arabic zero/one/two/few/many/other), and identical placeholders.
const PLURAL_RE = /_(zero|one|two|few|many|other)$/;
const AR_FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'] as const;
const baseKey = (k: string) => k.replace(PLURAL_RE, '');

const flatten = (o: object, prefix = ''): Record<string, string> =>
  Object.fromEntries(
    Object.entries(o).flatMap(([k, v]) =>
      typeof v === 'object' && v !== null
        ? Object.entries(flatten(v, `${prefix}${k}.`))
        : [[`${prefix}${k}`, v as string]],
    ),
  );

const en = flatten(resources.en.translation);
const ar = flatten(resources.ar.translation);

const pluralBases = new Set(
  Object.keys(en)
    .filter((k) => k.endsWith('_one') && `${baseKey(k)}_other` in en)
    .map(baseKey),
);
const isPluralKey = (k: string) => PLURAL_RE.test(k) && pluralBases.has(baseKey(k));
const baseKeys = (o: Record<string, string>) =>
  new Set(Object.keys(o).map((k) => (isPluralKey(k) ? baseKey(k) : k)));

describe('mobile translations', () => {
  it('Arabic and English cover the same base keys, with full plural forms', () => {
    expect([...baseKeys(ar)].sort()).toEqual([...baseKeys(en)].sort());
    for (const base of pluralBases) {
      expect(en, base).toHaveProperty(`${base}_one`);
      expect(en, base).toHaveProperty(`${base}_other`);
      for (const form of AR_FORMS) expect(ar, `${base}_${form}`).toHaveProperty(`${base}_${form}`);
    }
  });

  it('placeholders match between languages', () => {
    const ph = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort().join();
    for (const [k, v] of Object.entries(en)) {
      expect(ph(ar[k] ?? ''), k).toBe(ph(v));
    }
  });

  it('no empty translations', () => {
    for (const [k, v] of Object.entries(ar)) expect(v.trim(), `ar ${k}`).not.toBe('');
    for (const [k, v] of Object.entries(en)) expect(v.trim(), `en ${k}`).not.toBe('');
  });
});
