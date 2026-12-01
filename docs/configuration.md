# Configuration reference

Cash-habibi is configured entirely through environment variables. With Docker, put them in `.env` (see `.env.example`); anywhere else, export them before starting the API.

## Required

| Variable         | Description                                                                                                                                                                                                |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`   | Postgres 16 connection string, e.g. `postgres://ledger:secret@db:5432/ledger`.                                                                                                                             |
| `ENCRYPTION_KEY` | Base64-encoded 32-byte key for AES-256-GCM encryption at rest. Generate with `openssl rand -base64 32`. **Backups and encrypted values can only be restored with the same key — store it somewhere safe.** |

## Server

| Variable                | Default                 | Description                                                                                                                                              |
| ----------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_ORIGIN`            | `http://localhost:3000` | Public origin of the app. Used for cookies and links in notifications. Set it to your real URL when behind HTTPS.                                        |
| `PORT`                  | `3000`                  | Port the API and web app listen on.                                                                                                                      |
| `HOST`                  | `0.0.0.0`               | Bind address.                                                                                                                                            |
| `SESSION_COOKIE_SECURE` | `true`                  | Marks the session cookie `Secure`. Keep `true` behind HTTPS; set `false` only for plain-HTTP local use.                                                  |
| `TZ_DEFAULT`            | `Asia/Amman`            | Fallback timezone. Each account picks its own at setup; "today" for due dates and reminders is always in the user's timezone.                            |
| `WEB_DIST`              | unset                   | Path to a prebuilt web bundle to serve. The Docker image builds and bundles it; set this only when running the API from source against a separate build. |

## Attachments

| Variable                                    | Default              | Description                                                                        |
| ------------------------------------------- | -------------------- | ---------------------------------------------------------------------------------- |
| `ATTACHMENTS_DIR`                           | `./data/attachments` | Where receipt/invoice files live when `STORAGE_DRIVER=local`. Mount a volume here. |
| `ATTACHMENT_MAX_BYTES`                      | `10485760` (10 MB)   | Per-file upload limit.                                                             |
| `STORAGE_DRIVER`                            | `local`              | `local` or `s3`. With `s3`, the four `S3_*` values below are required.             |
| `S3_ENDPOINT`                               | —                    | S3-compatible endpoint (Garage, MinIO, R2, B2).                                    |
| `S3_REGION`                                 | `garage`             | Bucket region.                                                                     |
| `S3_BUCKET`                                 | —                    | Bucket name.                                                                       |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | —                    | Credentials.                                                                       |
| `S3_FORCE_PATH_STYLE`                       | `true`               | Path-style URLs, needed by most self-hosted S3.                                    |

See [operations/storage.md](operations/storage.md) for the Garage compose profile.

## Email (reminders)

| Variable    | Default            | Description                                                                                                                     |
| ----------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `SMTP_URL`  | unset              | `smtp://user:pass@host:port` for the email notification channel. Unset = email reminders disabled; ntfy and webhook still work. |
| `SMTP_FROM` | `cash-habibi@localhost` | From address for reminder emails.                                                                                               |

## Rates and prices

| Variable                       | Default | Description                                                                          |
| ------------------------------ | ------- | ------------------------------------------------------------------------------------ |
| `FX_FRANKFURTER_ENABLED`       | `true`  | Exchange rates from Frankfurter (primary). Can also be toggled per-user in Settings. |
| `FX_ERAPI_ENABLED`             | `true`  | Exchange rates from ER-API (fallback).                                               |
| `PRICE_YAHOO_ENABLED`          | `true`  | Stock/ETF prices from Yahoo Finance.                                                 |
| `PRICE_COINGECKO_ENABLED`      | `true`  | Crypto prices from CoinGecko.                                                        |
| `FX_REFRESH_INTERVAL_HOURS`    | `24`    | Hours between automatic rate refreshes per user. `0` = every hourly tick.            |
| `PRICE_REFRESH_INTERVAL_HOURS` | `24`    | Same for instrument prices.                                                          |

Server-side flags hard-disable a provider for everyone; the Settings toggles only enable providers the server allows. Refresh runs on an hourly tick with per-user cadence tracked in the `job_state` table.

## Security tuning

| Variable                  | Default    | Description                                                                                                                |
| ------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------- |
| `LOGIN_RATE_LIMIT_MAX`    | `5`        | Login attempts allowed per window per client.                                                                              |
| `LOGIN_RATE_LIMIT_WINDOW` | `1 minute` | Rate-limit window (Fastify duration syntax).                                                                               |
| `SETUP_TOKEN`             | unset      | Token that first-run setup asks for. Unset: a random token is generated at boot and printed to the server log while no user exists. |
| `SSO_ENABLED`             | `false`    | Turns on OpenID Connect sign-in (see docs/sso.md). Nothing is reachable until an admin sets a provider.                    |
| `LOCAL_LOGIN_FORCE`       | `false`    | Break-glass: `true` re-enables password login even if an admin disabled it.                                                |
| `TOKEN_RATE_LIMIT_MAX`    | `120`      | Requests per minute allowed for each personal access token.                                                                |
| `WEBHOOK_BLOCK_PRIVATE`   | `false`    | `true` also refuses private network addresses for outgoing webhooks. Link-local and metadata addresses are always refused. |
