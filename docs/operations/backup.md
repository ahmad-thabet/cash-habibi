# Backup and restore

## What runs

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
