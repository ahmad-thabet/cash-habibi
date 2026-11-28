# Translations

The web app is fully bilingual (English and Arabic, including right-to-left layout). Every user-facing string lives in a locale file, never inline in a component.

## Layout

- `apps/web/src/locales/en.ts` — English strings, the source of truth for the key set.
- `apps/web/src/locales/ar.ts` — Arabic strings. Must define exactly the same keys as `en.ts`.
- `apps/web/src/i18n.ts` — loads the locales, picks the initial language, keeps `<html lang>` and `dir` in sync.

## Add or change a string

1. Add the key to **every** locale file in `apps/web/src/locales/`, in the same section as its neighbors.
2. Use it with `t('yourKey')` in the component. Placeholders use i18next interpolation: `'Spent {{amount}}'`, read as `t('spent', { amount })`.
3. Run `pnpm --filter web exec vitest run src/i18n.test.ts` (also part of `pnpm test` in CI). It fails when a key is missing in any language, when placeholders differ between languages, or when a page uses a key that does not exist.

## Add a language

1. Copy `apps/web/src/locales/en.ts` to `<code>.ts` and translate every value. Keep the keys and the `{{placeholder}}` names unchanged.
2. Register it in `apps/web/src/i18n.ts`: add the import, add it to `resources`, and add an entry to `LANGS` (key = language code, value = the language's own name, e.g. `fr: 'Français'`).
3. If the language is right-to-left, extend `applyDocumentLang` in `i18n.ts` so `dir="rtl"` is set for it (numbers stay left-to-right automatically via the existing `.tabular-nums` rule).
4. The Settings page language dropdown and the parity tests pick the new language up automatically. Saved user profiles store the code in `locale`.

## Rules of thumb

- Keep strings short and neutral; Arabic translations should be idiomatic, not word-for-word.
- Numbers, dates and amounts are formatted by the app, not hardcoded in strings — pass them in as placeholders.
- Don't reorder words by concatenating keys; write one full sentence per key so each language controls its own word order.
