# ADR 0019: M8 polish and 1.0

Status: accepted

- **PWA**: web manifest, icons and a small service worker that caches the app shell and static assets only. `/api` and `/healthz` are never cached, so financial data is not kept in a browser cache and nothing survives sign-out.
- **i18n**: English and Arabic through i18next. Language is chosen in Settings, stored in the browser, falls back to the browser language, and can be forced with `?lng=ar`. `<html lang>` and `dir` follow the language. Layout uses logical CSS (`text-start`, `text-end`, `ms-*`, `me-*`, `ps-*`): a grep audit found no physical left/right utilities left. A test checks that Arabic has every English key and the same placeholders. **Coverage**: navigation, sign-in and setup are translated. The data screens (dashboard, accounts, transactions, scheduled, investments, reports, import, settings) are still English text inside a right-to-left layout; they are the next translation pass.
- **Backups**: a `backup` compose service runs `pg_dump -Fc` at start and every 24 h with retention (`BACKUP_KEEP_DAYS`, default 14), written atomically. The restore drill is the tail of `scripts/compose-smoke.sh` (CI job compose-smoke): write data through the API, dump, restore into a second database, compare counts and checksums. The final-plan wording "weekly against the backup artifact" is met on every CI run instead.
- **Not done**: a Lighthouse run in CI. Installability was checked by the manifest and service worker being served; a Lighthouse audit is manual for now.
