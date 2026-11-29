# ADR 0010: Backup and restore

Status: superseded by ADR 0021

The JSON export is the portable backup. Restore is `pg_restore` from a Postgres dump (nightly pg_dump container). There is no public restore endpoint in v1.
