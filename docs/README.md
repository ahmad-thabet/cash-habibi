# Cash-habibi documentation

## Using Cash-habibi

- **[User guide](user-guide.md)** — every screen, the daily routine, import, reconciliation, investments and notifications.
- **[API overview](api.md)** — conventions and route map; the exact live reference is `/api/docs` on your instance.

## Running Cash-habibi

- **[Self-hosting](self-hosting.md)** — Docker Compose setup, updates, reverse proxy.
- **[Configuration reference](configuration.md)** — every environment variable, what it defaults to and when to change it.
- **[Backup and restore](operations/backup.md)** — pg_dump backup and restore drills.
- **[Reverse proxy and HTTPS](operations/reverse-proxy.md)** — Caddy and nginx examples, the settings that must match, quick checks.
- **[Threat model](operations/threat-model.md)** — what Cash-habibi protects, and what encryption at rest does and does not do.
- **[Pre-publication audit](operations/pre-publication-audit.md)** — the checklist and scan to run before the repo goes public.
- **[Attachment storage](operations/storage.md)** — local disk vs S3-compatible object storage (Garage profile included).
- **[Import guides](import-guides/README.md)** — per-bank CSV quirks and profiles.

## Understanding Cash-habibi

- **[Architecture](architecture.md)** — how the monorepo fits together: money as integers, timezone-safe dates, hourly jobs, storage, encryption, testing.
- **[Plan](plan.md)** — the build plan and roadmap this repo implements.
- **[Decisions (ADRs)](decisions/0001-money.md)** — the twenty architectural decision records, short and dated.
