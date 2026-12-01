#!/usr/bin/env bash
# Boots docker compose (db + app), waits for health, runs the setup flow, and fails on any break.
set -euo pipefail
BASE="${BASE:-http://localhost:3000}"
JAR="$(mktemp)"
cleanup() { docker compose logs --no-color app db | tail -80 || true; docker compose down -v || true; }
trap cleanup EXIT

export ENCRYPTION_KEY="${ENCRYPTION_KEY:-$(openssl rand -base64 32)}"
export SETUP_TOKEN="compose-smoke-setup-token"
docker compose up -d --build

wait_for() { # url, tries
  for _ in $(seq 1 "$2"); do
    if curl -fsS "$1" >/dev/null 2>&1; then echo "ok: $1"; return 0; fi
    sleep 3
  done
  echo "FAIL: $1 never became healthy" >&2; return 1
}
wait_for "$BASE/healthz" 40
wait_for "$BASE/readyz" 40

csrf() { curl -fsS -c "$JAR" -b "$JAR" "$BASE/api/v1/auth/csrf" | sed -n 's/.*"csrfToken":"\([^"]*\)".*/\1/p'; }
T=$(csrf); [ -n "$T" ] || { echo "FAIL: no csrf token" >&2; exit 1; }
curl -fsS -c "$JAR" -b "$JAR" -H "x-csrf-token: $T" -H 'content-type: application/json' \
  -d '{"email":"ci@example.com","password":"correct horse battery","setupToken":"compose-smoke-setup-token","displayName":"CI","baseCurrency":"JOD","timezone":"Asia/Amman"}' \
  "$BASE/api/v1/auth/setup" >/dev/null
echo "ok: setup"
T=$(csrf)
curl -fsS -c "$JAR" -b "$JAR" -H "x-csrf-token: $T" -H 'content-type: application/json' \
  -d '{"email":"ci@example.com","password":"correct horse battery"}' "$BASE/api/v1/auth/login" >/dev/null
echo "ok: login"
ME=$(curl -fsS -b "$JAR" "$BASE/api/v1/me")
echo "$ME" | grep -q 'ci@example.com' || { echo "FAIL: /me did not return the user: $ME" >&2; exit 1; }
echo "ok: /me"
# second setup must be refused
CODE=$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" -H "x-csrf-token: $T" -H 'content-type: application/json' \
  -d '{"email":"x@example.com","password":"correct horse battery","baseCurrency":"JOD","timezone":"Asia/Amman"}' "$BASE/api/v1/auth/setup")
[ "$CODE" = "409" ] || [ "$CODE" = "403" ] || { echo "FAIL: second setup returned $CODE" >&2; exit 1; }
echo "ok: setup is guarded"

# --- backup and restore drill: data written through the API must survive dump -> restore into a fresh database ---
T=$(csrf)
ACC=$(curl -fsS -c "$JAR" -b "$JAR" -H "x-csrf-token: $T" -H 'content-type: application/json' \
  -d '{"name":"Drill","type":"checking","currency":"JOD","openingBalance":"100000","openingDate":"2026-01-01"}' "$BASE/api/v1/accounts" | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')
[ -n "$ACC" ] || { echo "FAIL: could not create the drill account" >&2; exit 1; }
for n in 1 2 3; do
  curl -fsS -c "$JAR" -b "$JAR" -H "x-csrf-token: $T" -H 'content-type: application/json' \
    -d "{\"accountId\":\"$ACC\",\"amount\":\"-${n}500\",\"postedDate\":\"2026-02-0${n}\",\"description\":\"drill $n\"}" "$BASE/api/v1/transactions" >/dev/null
done
curl -fsS -c "$JAR" -b "$JAR" -H "x-csrf-token: $T" -H 'content-type: application/json' \
  -d '{"name":"Drill profile","mapping":{"dateColumn":"Booking date"}}' "$BASE/api/v1/import-profiles" >/dev/null
echo "ok: drill data written"
SUMSQL="select 'users', count(*), coalesce(md5(string_agg(id::text||email, ',' order by id)),'') from users
 union all select 'accounts', count(*), coalesce(md5(string_agg(id::text||name||currency, ',' order by id)),'') from accounts
 union all select 'transactions', count(*), coalesce(md5(string_agg(id::text||amount::text||posted_date::text, ',' order by id)),'') from transactions
 union all select 'import_profiles', count(*), coalesce(md5(string_agg(id::text||mapping::text, ',' order by id)),'') from import_profiles"
dbq() { docker compose exec -T db psql -U ledger -d "$1" -At -c "$2"; }
BEFORE=$(dbq ledger "$SUMSQL")
docker compose exec -T db pg_dump -U ledger -Fc -d ledger -f /tmp/drill.dump
docker compose exec -T db createdb -U ledger drill_restore
docker compose exec -T db pg_restore -U ledger -d drill_restore --no-owner /tmp/drill.dump
AFTER=$(dbq drill_restore "$SUMSQL")
[ "$BEFORE" = "$AFTER" ] || { echo "FAIL: restored data differs" >&2; echo "$BEFORE" >&2; echo "$AFTER" >&2; exit 1; }
echo "$BEFORE" | grep -q '^transactions|3|' || { echo "FAIL: drill transactions missing" >&2; echo "$BEFORE" >&2; exit 1; }
echo "ok: backup/restore drill, zero data loss"
