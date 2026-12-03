# Contributing

- Read `docs/plan.md`. It is the source of truth. Anything it does not settle needs a short ADR in `docs/decisions/`.
- Never use floating point for money. Never store a converted amount in place of an original amount.
- Behavior in plan sections 4, 6 and 7 needs unit tests in `packages/core` before any UI depends on it.
- Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`, `test:`).
- Before opening a PR: `pnpm typecheck && pnpm test`. If you changed `apps/api/src/db/schema.ts`, run `pnpm --filter @cash-habibi/api db:generate` and commit the migration.
- Integration tests need Postgres 16. Set `TEST_DATABASE_URL` to a server you can create databases on, or have Docker running and they use Testcontainers.
- Be kind: see [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Report vulnerabilities privately: see [SECURITY.md](SECURITY.md).
- Try it with fake data: on an empty instance run `pnpm seed:demo` (API configured through `.env`/environment). It creates a demo owner and about two years of made-up data. It refuses to run if an owner already exists.
- Use only fake data in code, tests, screenshots and issues. No real account numbers, balances or tickers.
- Issues use the forms in `.github/ISSUE_TEMPLATE` (they set the issue type; no type labels). Each milestone has a `release/vX.Y.Z` branch cut from `main`: branch from it, open the PR back against it with `Closes #N` (squash-merged), and add one line to `CHANGELOG.md`. When the milestone is done, a release PR takes the release branch to `main` as a merge commit and the release workflow tags and publishes it. The mobile app (`apps/mobile`) follows the same flow on its own track: a `release/mobile-vX.Y.Z` branch per mobile milestone, its own `apps/mobile/CHANGELOG.md`, and `mobile-vX.Y.Z` tags from the mobile release workflow - web CI and web versioning ignore mobile-only changes (`paths-ignore`) and vice versa. The old long-lived `integration` branch is retired; do not branch from it or target it.
- Third-party licenses: after changing dependencies run `pnpm licenses:generate` and commit `THIRD_PARTY_LICENSES.md`.
