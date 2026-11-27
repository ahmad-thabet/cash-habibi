# ADR 0011: Tooling choices that the plan leaves open

Status: accepted

- Drizzle schema in `apps/api/src/db/schema.ts` is the source for migrations (`drizzle-kit generate`). CI runs `drizzle-kit generate` and fails if it produces a diff (migration check). `updated_at` is set by the application on update, not by a trigger.
- bigint columns use `{ mode: 'bigint' }`; bigint column defaults are written as `sql\`0\`` because drizzle-kit cannot serialize a JS bigint.
- Password hashing: `@node-rs/argon2` (Argon2id, prebuilt binaries, no node-gyp).
- Integration tests use `TEST_DATABASE_URL` when set (CI uses a `postgres:16` service container). Without it they use Testcontainers. Both run real Postgres 16.
- The plan lists `fastify-type-provider-zod`; its current major needs Zod 4, so the repo uses Zod 4.
- `.env.example`, Dependabot and issue templates are added in M1; `CONTRIBUTING.md` and `SECURITY.md` are added in M1 and expanded in M8.
