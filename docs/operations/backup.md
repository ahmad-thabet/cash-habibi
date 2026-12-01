# Backup and restore

## In-app backups (v1.8.0)

Settings, Backups: turn on a daily or weekly backup, choose how many to keep and a sub-folder, and set a backup passphrase. Files (`ledger-<time>.ledgerbak`) are written under `/data/backups` in the app container (the `ledger-backups` volume in the compose file). The passphrase is separate from `ENCRYPTION_KEY`: it encrypts the file (AES-256-GCM). An unencrypted backup is possible only after an explicit acknowledgement. Settings shows the last success, its size, and the last failure with the reason; failures are also sent through your notification channels.

A `.ledgerbak` file holds the database only. Attachment files are not included (or are in S3): copy the attachments volume too. There is no built-in cloud upload: copy the backup folder offsite yourself, for example with `rsync` or `rclone` on a schedule. Keep `ENCRYPTION_KEY` with your backups, stored separately, since import mappings and notification settings inside the database are encrypted with it. See ADR 0021 for the design.

### Restore in the app

Settings, Restore from a backup: pick a file from the backup folder (copy a file there first if it came from elsewhere), enter the passphrase, check the preview (date, version, counts), type `RESTORE` and confirm. Cash-habibi first writes a safety backup (`ledger-<time>-safety.ledgerbak`, never pruned), then replaces the whole database and runs any newer migrations. A backup from a newer Cash-habibi version is refused. You sign in again afterwards. The clearing and loading happen in one transaction, so a failed restore changes nothing. Restore needs the same `ENCRYPTION_KEY` as when the backup was made, and attachment files are restored separately.

## What runs (compose `backup` service)

The `backup` service in `docker-compose.yml` writes a `pg_dump` custom-format file to `BACKUP_DIR` (default `./backups`) at start and every 24 hours, and deletes dumps older than `BACKUP_KEEP_DAYS` (14). A dump is written to a temporary name and renamed only when it completes, so a half-written file is never mistaken for a backup.

Copy the folder off the server. A backup on the same disk is not a backup.

## What is not in the dump

- Attachment files (the `ledger-attachments` volume). Back them up with the dump.
- `ENCRYPTION_KEY`. Import mappings and notification settings are encrypted in the database, so keep the key with your backups, stored separately.

## Restore

Into a fresh install (same `ENCRYPTION_KEY`):

```
docker compose up -d db
docker compose exec -T db dropdb -U ledger --if-exists ledger
docker compose exec -T db createdb -U ledger ledger
docker compose exec -T db pg_restore -U ledger -d ledger --no-owner < backups/ledger-YYYYMMDDTHHMMSSZ.dump
docker compose up -d
```

## Drill

CI runs `scripts/compose-smoke.sh`, which writes data through the API, dumps the database, restores it into a separate database and compares row counts and checksums for users, accounts, transactions and import profiles. Run the same script on your machine to check a change to the backup setup.

## JSON export

`GET /api/v1/export/json` is a portable, schema-versioned export, and `GET /api/v1/export/csv?resource=...` exports single tables. Restoring from the JSON export is not available over HTTP in v1; use the Postgres dump above.
