<div align="center">

# Cash-habibi

**Your money, your server.** A self-hosted, multi-currency personal finance tracker.

[![CI](https://github.com/ahmad-thabet/cash-habibi/actions/workflows/ci.yml/badge.svg)](https://github.com/ahmad-thabet/cash-habibi/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/ahmad-thabet/cash-habibi)](https://github.com/ahmad-thabet/cash-habibi/releases)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)

<img src="docs/assets/dashboard.png" alt="Cash-habibi dashboard — net worth, KPI cards, balances by currency and cash flow in the Industrial Dark UI" width="900" />

</div>

---

## Why Cash-habibi

Most finance apps want your data on their servers. Cash-habibi keeps everything — accounts, transactions, investments, files — on your own machine, behind your own login, encrypted with your own key.

- **Every currency, done right.** Money is stored as integer minor units, never floats. Any ISO 4217 currency works, with a USD-pivot rate table, live rates (Frankfurter / ER-API) and manual overrides. JOD, USD and ILS come pre-seeded.
- **The full picture.** Bank accounts, cash, credit cards, loans, property, gold. Stocks, ETFs and crypto with live prices (Yahoo / CoinGecko). Net worth over time, cash flow, budgets, spending by category, tag or payee.
- **Never miss a bill.** Recurring and one-off scheduled payments with weekend shifting, auto-matching against imported statements, and reminders through ntfy, webhook or email.
- **Imports that forgive.** CSV/OFX statement import with a preview step, duplicate detection and one-click revert. Receipts and invoices attach right to transactions.
- **Yours, or your household's.** An owner-administered instance: the owner invites people, and each user's ledger is separate. Argon2id passwords, optional TOTP two-factor, optional OpenID Connect single sign-on, AES-256-GCM encryption at rest. English and Arabic, fully right-to-left. Installable as a PWA.

<div align="center">
<img src="docs/assets/dashboard-ar.png" alt="Cash-habibi dashboard in Arabic, right-to-left" width="720" />
<img src="docs/assets/reports.png" alt="Cash-habibi reports — net worth over time, cash flow and income and savings by month" width="720" />
<img src="docs/assets/settings.png" alt="Cash-habibi settings — language, per-page themes, notifications, security and data" width="720" />
</div>

## Quick start

The only hard requirements are Docker and two minutes:

```bash
cp .env.example .env
# put a key in .env:  ENCRYPTION_KEY=$(openssl rand -base64 32)
docker compose up -d --build
```

Open <http://localhost:3000>, tap **"First time here? Set up Cash-habibi"** and create the owner account. Setup asks for the setup token: with no `SETUP_TOKEN` in `.env` it is a random value printed to the server log on first boot (`docker compose logs app`); set `SETUP_TOKEN` yourself to choose it. Interactive API docs live at `/api/docs`.

> [!IMPORTANT]
> Save your `ENCRYPTION_KEY` somewhere safe. Backups and the values encrypted at rest can only be restored with the same key.

## Documentation

| Guide                                                     | What it covers                                                      |
| --------------------------------------------------------- | ------------------------------------------------------------------- |
| [Self-hosting](docs/self-hosting.md)                      | Configuration, HTTPS, upgrades                                      |
| [Backup & restore](docs/operations/backup.md)             | JSON/CSV export, restoring, key handling                            |
| [Reverse proxy & HTTPS](docs/operations/reverse-proxy.md) | Caddy and nginx examples, required settings                         |
| [Threat model](docs/operations/threat-model.md)           | What is protected, and the limits of encryption at rest             |
| [Storage](docs/operations/storage.md)                     | Local disk or S3-compatible (Garage, MinIO, R2, B2) for attachments |
| [User guide](docs/user-guide.md)                          | Day-to-day use, every screen                                        |
| [Import guides](docs/import-guides/README.md)             | Per-bank CSV mapping recipes                                        |
| [Plan](docs/plan.md) & [ADRs](docs/decisions/)            | The design and why it is the way it is                              |

## Develop

```bash
pnpm install
pnpm lint && pnpm typecheck
pnpm test        # API tests need Postgres 16: set TEST_DATABASE_URL
pnpm db:check    # schema and migrations in sync
pnpm --filter @cash-habibi/e2e exec playwright test   # full e2e suite
```

TypeScript everywhere: Fastify 5 + Drizzle + Postgres 16 on the API, React 19 + TanStack + Tailwind 4 on the web, shared money/date logic in `packages/core`. Want to see it with data? On an empty instance run `pnpm seed:demo` for a demo owner and two years of fake data. See [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), [SECURITY.md](SECURITY.md) and [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

## License

[AGPL-3.0](LICENSE) — run it, study it, improve it; share your improvements back.
