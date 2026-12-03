# Cash-habibi mobile changelog

One line per user-facing change. Tags and GitHub Releases are `mobile-vX.Y.Z`; web releases keep `vX.Y.Z`.

## mobile-v0.1.0

- Walking skeleton: Expo app with a server-connection screen, mobile CI, and the Android release pipeline (#431).
- Unsigned iOS IPA build on macOS runners, an on-demand `ci:ios` PR build, and sideload install docs (#432).
- English/Arabic catalogs with parity tests, RTL-aware base components (Screen, Button, TextField, ListRow, Amount), theme tokens, and a language picker (#433).
- API: native token auth for mobile clients - login, 2FA challenge, rotating refresh tokens with family revocation on reuse, session list/revoke - plus GET /api/v1/meta for version negotiation (#434).
