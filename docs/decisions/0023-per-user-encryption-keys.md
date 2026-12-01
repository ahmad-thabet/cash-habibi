# 0023. Per-user encryption keys

Status: accepted (owner chose option A, v1.9.0).

## Decision

A user's secrets (two-factor secret, notification channel settings, import mappings, and later webhook secrets) are encrypted with a key derived per user: HKDF-SHA256 over `ENCRYPTION_KEY` with the user id as context. Stored values carry `v: 2`. Values written earlier (`v: 1`, instance key) still read and are re-sealed under the user key on their next write. No data migration is needed.

## Why this and not a password-wrapped key

Wrapping the data key with the user's own password would make a forgotten password destroy the data, and scheduled jobs (reminders, webhooks, backups) need the secrets while nobody is signed in. Deriving from the instance key keeps unattended jobs working and still stops one user's key from opening another's values.

## Limits

- Anyone with the database and `ENCRYPTION_KEY` can derive every user key. This is isolation between users, not protection from the host owner.
- The SSO client secret and the backup passphrase are instance-level settings and stay on the instance key.
- Rotating `ENCRYPTION_KEY` still requires re-sealing all values.
