# ledger (personal finance tracker)

Self-hosted, multi-currency personal finance tracker. The source of truth is [docs/final-plan.md](docs/final-plan.md) (the earlier draft is kept in [docs/plan.md](docs/plan.md)). Decisions are in [docs/decisions/](docs/decisions/).

## Status

- M1 (foundations, auth, schema): in progress. Done: `packages/core`, Drizzle schema and migration for all of section 5, seed data, Fastify API with auth, health checks and OpenAPI, minimal web setup/login, Docker Compose, CI.

## Run with Docker

```
cp .env.example .env
docker compose up --build
```

Open http://localhost:3000, choose "First time here? Set up ledger", create the owner account, then sign in. API docs are at `/api/docs`.

## Develop

```
pnpm install
pnpm lint && pnpm typecheck
pnpm test        # API tests need Postgres 16: set TEST_DATABASE_URL, or run Docker for Testcontainers
pnpm db:check    # schema and migrations in sync
```
