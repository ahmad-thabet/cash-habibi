# Self-hosting

## Requirements

Docker with the compose plugin. About 300 MB of RAM for the app and Postgres.

## Configure

Copy `.env.example` to `.env`. The settings that matter:

| Variable                                                    | Notes                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ENCRYPTION_KEY`                                            | Required. Base64, 32 bytes: `openssl rand -base64 32`. It encrypts import mappings and notification settings. **Keep a copy outside the server.** Without it those fields cannot be read, and restoring a database backup onto a new install needs the same key.                                                                                                                                         |
| `APP_ORIGIN`                                                | The public URL, e.g. `https://ledger.example.com`.                                                                                                                                                                                                                                                                                                                                                       |
| `SESSION_COOKIE_SECURE`                                     | `true` behind HTTPS. Compose defaults to `false` for plain-HTTP local use.                                                                                                                                                                                                                                                                                                                               |
| `POSTGRES_PASSWORD`                                         | Change it from the default.                                                                                                                                                                                                                                                                                                                                                                              |
| `SMTP_URL`, `SMTP_FROM`                                     | Optional, for email reminders.                                                                                                                                                                                                                                                                                                                                                                           |
| `FX_*_ENABLED`, `PRICE_*_ENABLED`                           | Set to `false` to stop the server contacting a provider at all. Each can also be switched off in Settings.                                                                                                                                                                                                                                                                                               |
| `BACKUP_DIR`, `BACKUP_KEEP_DAYS`                            | Where nightly backups go (default `./backups`) and how long they are kept (default 14).                                                                                                                                                                                                                                                                                                                  |
| `FX_REFRESH_INTERVAL_HOURS`, `PRICE_REFRESH_INTERVAL_HOURS` | How often each user's FX rates and investment prices refresh (default 24). `0` refreshes on every hourly tick.                                                                                                                                                                                                                                                                                           |
| `STORAGE_DRIVER`, `S3_*`                                    | Attachments storage. Default `local` keeps files on the `ledger-attachments` volume. Set `s3` plus `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (and `S3_REGION`, `S3_FORCE_PATH_STYLE` when needed) for any S3-compatible service. Garage is available as `docker compose --profile s3 up -d`; swapping to MinIO, R2 or B2 is env-only. See [storage](operations/storage.md). |

## HTTPS

Put a reverse proxy (Caddy, nginx, Traefik) in front of port 3000 and set `APP_ORIGIN` and `SESSION_COOKIE_SECURE=true`. Do not expose the Postgres port.

## Upgrade

```
git pull
docker compose up -d --build
```

Migrations run at start. Take a backup first (see [backup](operations/backup.md)).

## Data locations

- Postgres: the `ledger-db` volume.
- Attachments: the `ledger-attachments` volume when `STORAGE_DRIVER=local` (the default), otherwise the configured S3 bucket. Local attachments are not inside the database dump; back the volume up too if you use attachments.
- Nightly dumps: `BACKUP_DIR`.
