#!/bin/sh
# Nightly logical backup: pg_dump custom format, kept for BACKUP_KEEP_DAYS. Runs once at start, then every 24 h.
set -eu
KEEP="${BACKUP_KEEP_DAYS:-14}"
mkdir -p /backups
while true; do
  f="/backups/ledger-$(date -u +%Y%m%dT%H%M%SZ).dump"
  if pg_dump -Fc -h db -U ledger -d ledger -f "$f.tmp"; then mv "$f.tmp" "$f"; echo "backup ok: $f"; else rm -f "$f.tmp"; echo "backup FAILED" >&2; fi
  find /backups -name 'ledger-*.dump' -mtime +"$KEEP" -delete
  sleep "${BACKUP_INTERVAL_SECONDS:-86400}"
done
