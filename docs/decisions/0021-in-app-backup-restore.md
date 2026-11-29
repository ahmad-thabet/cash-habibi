# ADR 0021: In-app backup and restore

Status: accepted. Supersedes ADR 0010.

## Context

ADR 0010 said restore is `pg_restore` from the nightly dump and there is no restore endpoint in v1. The owner wants scheduled backups with a status and a verified restore in the app (#100).

## Decision

- **Mechanism: `pg_dump -Fc` and `pg_restore`.** The API image gets `postgresql16-client` (matching the `postgres:16` database image). A dump is exact in integer minor units, covers every table including encrypted columns, and needs no second serializer. The JSON export stays a portable export and is not a restore source, because it would need a hand-written loader for every table and would drift.
- **File format (`.ledgerbak`).** One header line of JSON (`format`, created time, app version, schema version, entity counts, whether the payload is encrypted, KDF salt, IV and tag) followed by the payload. The header carries only counts and versions, so the restore preview can be shown before the passphrase is used to decrypt.
- **Encryption: a separate owner passphrase, not `ENCRYPTION_KEY`.** Payload is AES-256-GCM with a key from scrypt over the passphrase. Opening the file needs only the passphrase. The restored data still contains values encrypted with `ENCRYPTION_KEY` (import mappings, notification settings), so a restore into a fresh install needs the original key as well. The preview says so. An unencrypted backup is allowed only after an explicit acknowledgement.
- **Passphrase storage.** Scheduled backups need the passphrase unattended, so it is stored encrypted with `ENCRYPTION_KEY` and never returned by the API. Anyone with both the database and `ENCRYPTION_KEY` can read it; that is the same trust boundary as the other secrets already stored this way.
- **Scope.** The database only. Attachment files live in a volume (or S3, ADR 0020) and are not in the file; the UI and docs say to copy that volume. The dump is held in memory while encrypting, which is fine for a personal ledger and is capped.
- **Destination.** A sub-folder of `BACKUP_DIR` (default `./data/backups`) inside the container volume. No built-in cloud upload; docs explain copying the folder offsite.
- **Failures** are recorded in `backup_runs` and sent through the existing notification channels.
- **Restore** ships in a second PR: validation preview, typed confirmation, an automatic safety backup first, refusal of a newer schema version.
- **Access.** Backups cover the whole instance. Today every account is the owner; when multi-user arrives (v1.9.0) these endpoints must be limited to the instance owner.

## Consequences

The image grows by the Postgres client. The existing `backup` compose service stays as a second, independent copy.
