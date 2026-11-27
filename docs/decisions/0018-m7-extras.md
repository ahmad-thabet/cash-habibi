# ADR 0018: M7 extras

Status: accepted

## Decisions

- **ENCRYPTION_KEY is required** (base64, 32 bytes). The server refuses to start without it. Compose and the smoke script supply one; `.env.example` explains how to generate it. Losing the key makes the encrypted columns unreadable.
- **Encrypted columns**: `import_profiles.mapping` and `notification_channels.config`. AES-256-GCM, stored as JSON `{v:1, enc}` with a random IV per value. Plaintext rows from before M7 still read, and are encrypted the next time they are written. From psql the columns show only ciphertext (tested).
- **Backup and restore**: JSON export decrypts import mappings and restore encrypts them again. Notification channel settings and attachment files are not in the backup: they hold secrets or are large, and a restored install re-enters channels.
- **Attachments**: local disk only (`ATTACHMENTS_DIR`, volume in compose) behind a `Storage` interface. Rows keep `storage_key` (`userId/uuid`, never user-supplied), `sha256` and a sanitized `filename` (new column). Allowed: PDF, PNG, JPEG, WebP, checked by magic bytes. Downloads are `attachment` with `nosniff` and a locked-down CSP, and verify the hash. **S3-compatible storage is not implemented**; the interface is the seam for it. The web UI for attachments is not built either.
- **Reminders**: hourly job with the other jobs. For each pending occurrence of an active rule, in the user's timezone: a "before" reminder once today is within `remind_days_before` of the due date, and a "due" reminder on the due date. With `remind_days_before = 0` only "due" is sent. `reminder_log` (occurrence, kind) is written only after at least one channel accepted the message, so a failed delivery retries on the next run.
- **Channels**: webhook (`url`, optional bearer `secret`), ntfy (`server`, `topic`, optional `token`), email via SMTP (`SMTP_URL`, `SMTP_FROM`). Secrets are write-only through the API. **Webhook and ntfy URLs are not blocked from private addresses**: this is a single-user self-hosted app and the user chooses the URL. Revisit if it ever becomes multi-tenant.
- **TOTP**: RFC 6238, SHA-1, 6 digits, 30 s, one step of drift. The last used step is stored, so a code cannot be replayed. Eight single-use recovery codes are stored as SHA-256 hashes. Disabling needs the password and a code.
- **Provider settings**: `users.provider_settings` holds four toggles (two FX, two price). An env flag set to false is a hard off the UI cannot turn on.
- **FX refresh**: `POST /fx/refresh` fills today's rate for every currency the user holds, Frankfurter first, then open.er-api.com (ADR-0002). Pegged currencies are left to the peg rows, manual rows are never overwritten, and a currency no provider covers is reported as missing, never defaulted. It runs on demand; it is not scheduled yet.
