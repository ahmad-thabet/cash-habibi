# ledger

Self-hosted, multi-currency personal finance tracker. Accounts, transactions, scheduled payments, investments, reports and CSV/OFX/XLSX import, on your own server with your own Postgres. Licensed AGPL-3.0.

- Money is stored as integer minor units, never floats. Any currency, with a USD-pivot rate table and manual overrides.
- Works as an installable web app (PWA) with an offline shell. Your data is never cached offline.
- English and Arabic (right-to-left).
- Optional two-factor sign-in, reminders (ntfy, webhook, email) and attachments.

## Quick start

```
cp .env.example .env
# put a key in .env:  ENCRYPTION_KEY=$(openssl rand -base64 32)
docker compose up -d --build
```

Open http://localhost:3000, choose "First time here? Set up ledger" and create the owner account. API docs are at `/api/docs`.

More:

- [Self-hosting guide](docs/self-hosting.md): configuration, HTTPS, upgrades.
- [Backup and restore](docs/operations/backup.md)
- [User guide](docs/user-guide.md)
- [Import guides](docs/import-guides/README.md)
- [Design decisions](docs/decisions/) and the [plan](docs/final-plan.md)

## Develop

```
pnpm install
pnpm lint && pnpm typecheck
pnpm test        # API tests need Postgres 16: set TEST_DATABASE_URL
pnpm db:check    # schema and migrations in sync
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).
