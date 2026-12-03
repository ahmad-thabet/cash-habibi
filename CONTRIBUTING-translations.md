# Translations

The web app is fully bilingual (English and Arabic, including right-to-left layout). Every user-facing string lives in a locale file, never inline in a component.

## Layout

- `apps/web/src/locales/en.ts` — English strings, the source of truth for the key set.
- `apps/web/src/locales/ar.ts` — Arabic strings. Must cover the same base keys as `en.ts`; count strings are plural families (see below).
- `apps/web/src/i18n.ts` — loads the locales, picks the initial language, keeps `<html lang>` and `dir` in sync.

## Add or change a string

1. Add the key to **every** locale file in `apps/web/src/locales/`, in the same section as its neighbors.
2. Use it with `t('yourKey')` in the component. Placeholders use i18next interpolation: `'Spent {{amount}}'`, read as `t('spent', { amount })`.
3. Run `pnpm --filter web exec vitest run src/i18n.test.ts` (also part of `pnpm test` in CI). It fails when a key is missing in any language, when placeholders differ between languages, when a page uses a key that does not exist, or when a key in the locale files is never referenced (dead keys are deleted, not kept).

## Count strings and plurals

Any string that mentions a number of things ("3 transactions") is a **plural family**, not one key. Pass `count` at the call site — `t('importN', { count })` — and i18next picks the form for the language's CLDR plural rules.

- English defines two forms: `key_one` and `key_other` (`'Import one transaction'`, `'Import {{count}} transactions'`).
- Arabic defines all six CLDR forms: `key_zero`, `key_one`, `key_two`, `key_few`, `key_many`, `key_other`. Zero, one and two read naturally without the numeral (`'استيراد معاملة واحدة'`); few/many/other keep `{{count}}`. Arabic grammar decides case and number of the noun (3-10: plural, 11-99: singular accusative) — never reuse the English shape.
- The i18n tests enforce the families: base-key parity between languages, one+other in English, all six forms in Arabic, and placeholders of Arabic-only forms must be a subset of the English `other` form.
- A key ending in `_one`/`_other`/… is only a plural when its base has the full family; ordinary keys like `accType_other_asset` are untouched.

## Add a language

1. Copy `apps/web/src/locales/en.ts` to `<code>.ts` and translate every value. Keep the keys and the `{{placeholder}}` names unchanged.
2. Register it in `apps/web/src/i18n.ts`: add the import, add it to `resources`, and add an entry to `LANGS` (key = language code, value = the language's own name, e.g. `fr: 'Français'`).
3. If the language is right-to-left, extend `applyDocumentLang` in `i18n.ts` so `dir="rtl"` is set for it (numbers stay left-to-right automatically via the existing `.tabular-nums` rule).
4. The Settings page language dropdown and the parity tests pick the new language up automatically. Saved user profiles store the code in `locale`.

## Rules of thumb

- Keep strings short and neutral; Arabic translations should be idiomatic, not word-for-word.
- Numbers, dates and amounts are formatted by the app, not hardcoded in strings — pass them in as placeholders.
- Don't reorder words by concatenating keys; write one full sentence per key so each language controls its own word order.
