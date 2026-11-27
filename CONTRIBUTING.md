# Contributing

- Read `docs/final-plan.md`. It is the source of truth. Anything it does not settle needs a short ADR in `docs/decisions/`.
- Never use floating point for money. Never store a converted amount in place of an original amount.
- Behavior in plan sections 4, 6 and 7 needs unit tests in `packages/core` before any UI depends on it.
- Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`, `test:`).
- Before opening a PR: `pnpm typecheck && pnpm test`. If you changed `apps/api/src/db/schema.ts`, run `pnpm --filter @ledger/api db:generate` and commit the migration.
- Integration tests need Postgres 16. Set `TEST_DATABASE_URL` to a server you can create databases on, or have Docker running and they use Testcontainers.
