import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import i18n from 'i18next';
import { describe, expect, it } from 'vitest';
import { resources } from './i18n';

// #392: i18next plural suffixes. English uses one/other; Arabic needs all six CLDR forms.
const PLURAL_RE = /_(zero|one|two|few|many|other)$/;
const AR_FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'] as const;
const baseKey = (k: string) => k.replace(PLURAL_RE, '');
// A key is a plural family member only when its base really has the one+other pair: ordinary keys
// like `it_other` ("other" as a label) are not plurals.
const en_keys = Object.keys(resources.en.translation);
const pluralBases = new Set(
  en_keys
    .filter((k) => k.endsWith('_one') && en_keys.includes(`${baseKey(k)}_other`))
    .map(baseKey),
);
const isPluralKey = (k: string) => PLURAL_RE.test(k) && pluralBases.has(baseKey(k));
const baseKeys = (o: object) => new Set(Object.keys(o).map((k) => (isPluralKey(k) ? baseKey(k) : k)));

describe('translations', () => {
  it('Arabic and English cover the same base keys, with full plural forms', () => {
    const en = resources.en.translation as Record<string, string>;
    const ar = resources.ar.translation as Record<string, string>;
    expect([...baseKeys(ar)].sort()).toEqual([...baseKeys(en)].sort());
    for (const base of pluralBases) {
      // an English plural key requires one+other; Arabic requires every CLDR form
      expect(en, base).toHaveProperty(`${base}_one`);
      expect(en, base).toHaveProperty(`${base}_other`);
      for (const form of AR_FORMS) expect(ar, `${base}_${form}`).toHaveProperty(`${base}_${form}`);
    }
  });
  it('placeholders match between languages', () => {
    const ph = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort().join();
    const en = resources.en.translation as Record<string, string>;
    const ar = resources.ar.translation as Record<string, string>;
    for (const [k, v] of Object.entries(en)) {
      expect(ph(ar[k]!), k).toBe(ph(v));
      if (isPluralKey(k)) {
        // Arabic forms without an English twin may drop placeholders their grammar does not need
        // (zero/one/two read fine without the numeral), but never invent new ones.
        const allowed = new Set(ph(en[`${baseKey(k)}_other`]!));
        for (const form of AR_FORMS) {
          const ak = `${baseKey(k)}_${form}`;
          for (const placeholder of ph(ar[ak]!))
            expect(allowed.has(placeholder), `${ak}: ${placeholder}`).toBe(true);
        }
      }
    }
  });
  it('Arabic plural rules pick the right form for each CLDR category (#392)', async () => {
    await i18n.changeLanguage('ar');
    const t = (count: number) =>
      i18n.t('ruleTestSummaryNoCat', { count, total: count, shown: 1 });
    expect(t(0)).toContain('لا معاملات'); // zero
    expect(t(1)).toContain('واحدة'); // one
    expect(t(2)).toContain('معاملتان'); // two
    expect(t(3)).toContain('3 معاملات'); // few (3-10)
    expect(t(11)).toContain('11 معاملة'); // many (11-99)
    expect(t(100)).toContain('100 معاملة'); // other (100+)
    await i18n.changeLanguage('en');
    expect(i18n.t('ruleTestSummaryNoCat', { count: 1, total: 1, shown: 1 })).toContain('One');
    expect(i18n.t('ruleTestSummaryNoCat', { count: 5, total: 5, shown: 1 })).toContain('5');
    // the converted everyday count strings pick proper forms too
    await i18n.changeLanguage('ar');
    expect(i18n.t('importN', { count: 1 })).toContain('واحدة');
    expect(i18n.t('importN', { count: 2 })).toContain('معاملتين');
    expect(i18n.t('importN', { count: 5 })).toContain('معاملات');
    expect(i18n.t('bulkConfirmTitle', { count: 1 })).toContain('واحدة؟');
    await i18n.changeLanguage('en');
    expect(i18n.t('importN', { count: 1 })).toBe('Import one transaction');
    expect(i18n.t('importN', { count: 7 })).toBe('Import 7 transactions');
  });
});

describe('screens use only known keys', () => {
  it('every literal t("key") in the pages exists in both languages', () => {
    const dir = join(__dirname, 'pages');
    const missing: string[] = [];
    const exists = (o: object, k: string) => k in o || pluralBases.has(k);
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.tsx'))) {
      const src = readFileSync(join(dir, f), 'utf8');
      for (const m of src.matchAll(/\bt\('(\w+)'/g)) {
        const k = m[1]!;
        if (!exists(resources.en.translation, k) || !exists(resources.ar.translation, k))
          missing.push(`${f}: ${k}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe('no dead keys (#392)', () => {
  it('every key in the locale files is referenced somewhere in src', () => {
    const dir = __dirname;
    const files: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d, { withFileTypes: true })) {
        if (n.name === 'locales' || n.name.startsWith('.')) continue;
        const p = join(d, n.name);
        if (n.isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(n.name) && !n.name.endsWith('.test.ts') && !n.name.endsWith('.test.tsx'))
          files.push(p);
      }
    };
    walk(dir);
    const src = files.map((f) => readFileSync(f, 'utf8')).join('\n');
    const literal = new Set([...src.matchAll(/\bt\('(\w+)'/g)].map((m) => m[1]!));
    // dynamic keys like t(`accType_${ty}`) mark a whole prefix as used
    const dynPrefixes = [
      ...[...src.matchAll(/\bt\(`(\w+)_?\$\{/g)].map((m) => m[1]!),
      // prefix props passed to helper components, e.g. prefix="bulkSkip_"
      ...[...src.matchAll(/prefix="(\w+_)"/g)].map((m) => m[1]!.replace(/_$/, '')),
      // key templates built in variables first, e.g. const k = `ssoErr${code}`
      ...[...src.matchAll(/`(\w+)_?\$\{/g)].map((m) => m[1]!),
    ];
    const unused = Object.keys(resources.en.translation).filter(
      (k) =>
        !literal.has(k) &&
        !(isPluralKey(k) && literal.has(baseKey(k))) &&
        !dynPrefixes.some((pre) => k.startsWith(`${pre}_`) || k.startsWith(pre)) &&
        // a quoted mention anywhere (options lists, tests aside) counts as a reference
        !src.includes(`'${k}'`) &&
        !src.includes(`"${k}"`),
    );
    expect(unused).toEqual([]);
  });
});
