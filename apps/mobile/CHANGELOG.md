# Cash-habibi mobile changelog

One line per user-facing change. Tags and GitHub Releases are `mobile-vX.Y.Z`; web releases keep `vX.Y.Z`.

## mobile-v0.1.1

- Quick Add preserves the draft if the session expires and returns to it after the same account signs in on the same server (#514).
- If a save response is lost, check the transaction list before entering it again. The app does not resend an unconfirmed save.
- Same native-auth compatibility as mobile-v0.1.0: Cash-habibi server v1.21.0 or later, with API v1 and native auth.
- Real iOS/Android testing and installed-build airplane-mode checks were not verified. Keep mobile-v0.1.0 available for rollback.

## mobile-v0.1.0

- Walking skeleton: Expo app with a server-connection screen, mobile CI, and the Android release pipeline (#431).
- Unsigned iOS IPA build on macOS runners, an on-demand `ci:ios` PR build, and sideload install docs (#432).
- English/Arabic catalogs with parity tests, RTL-aware base components (Screen, Button, TextField, ListRow, Amount), theme tokens, and a language picker (#433).
- API: native token auth for mobile clients - login, 2FA challenge, rotating refresh tokens with family revocation on reuse, session list/revoke - plus GET /api/v1/meta for version negotiation (#434).
- Shared @cash-habibi/api-client package: typed API calls with bearer auth, single-flight refresh-on-401, timeouts and typed errors; CI fails when the OpenAPI snapshot drifts from the generated types (#435).
- Server connection policy: HTTPS everywhere, local-network HTTP behind a toggle, /meta compatibility check, saved servers and tokens in the OS secure store (#436).
- Sign-in with email and password, two-factor and recovery codes, silent token refresh, forced sign-out when the server revokes a session, and sessions that survive app restarts (#437).
- Accounts screen: per-account balances and the server-computed total (same conversion rule as the web), pull-to-refresh, a persisted read cache with an offline banner and last-updated time, and cache wipe on sign-out (#438).
- Transactions: an infinite list grouped by day with search, account and date filters, screen-reader row labels, and a read-only detail screen with splits and attachments (#439).
- Quick add: expense, income and cross-currency transfer with a keypad entering integer minor units, locale-aware amount parsing, field validation, an offline message, and double-submit protection (#440).
- Reports: current-month budget progress bars and a monthly summary (income, expense, net, savings rate, top categories) from the same endpoints as the web (#441).
- Settings and About: language picker, server info, signed-in devices with revoke, sign-out, and an About screen with the build version, licence, and links to Releases and signing verification (#442).
- Install guide with illustrative screenshots, an accessibility baseline (screen-reader labels, 200% font scale), and a dependency licence audit in CI (#443).
