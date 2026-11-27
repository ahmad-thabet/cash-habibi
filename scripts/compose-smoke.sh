#!/usr/bin/env bash
# Boots docker compose (db + app), waits for health, runs the setup flow, and fails on any break.
set -euo pipefail
BASE="${BASE:-http://localhost:3000}"
JAR="$(mktemp)"
cleanup() { docker compose logs --no-color app db | tail -80 || true; docker compose down -v || true; }
trap cleanup EXIT

export ENCRYPTION_KEY="${ENCRYPTION_KEY:-$(openssl rand -base64 32)}"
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
  -d '{"email":"ci@example.com","password":"correct horse battery","displayName":"CI","baseCurrency":"JOD","timezone":"Asia/Amman"}' \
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
