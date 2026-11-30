#!/usr/bin/env bash
# Image checks (#140): non-root, healthcheck present, no secrets baked into env or layers, size recorded.
# Usage: scripts/image-check.sh IMAGE   (appends a size line to $GITHUB_STEP_SUMMARY when set)
set -euo pipefail
img="${1:?usage: image-check.sh IMAGE}"
fail=0
bad() { echo "FAIL: $1" >&2; fail=1; }
user=$(docker image inspect "$img" --format '{{.Config.User}}')
case "$user" in ''|0|root|0:*|root:*) bad "image runs as root (User='$user')" ;; *) echo "ok: runs as '$user'" ;; esac
hc=$(docker image inspect "$img" --format '{{json .Config.Healthcheck}}')
[ "$hc" != null ] && [ -n "$hc" ] && echo "ok: healthcheck present" || bad "no HEALTHCHECK"
# Env names that look like secrets must not carry a baked-in value.
if docker image inspect "$img" --format '{{range .Config.Env}}{{println .}}{{end}}' | grep -iE '^[A-Z_]*(SECRET|PASSWORD|TOKEN|API_?KEY|ENCRYPTION_KEY|PRIVATE)[A-Z_]*=.+' >/dev/null; then
  bad "a secret-like environment variable has a value baked in"
else echo "ok: no secret-like env values"; fi
if docker history --no-trunc --format '{{.CreatedBy}}' "$img" | grep -iE '(SECRET|PASSWORD|TOKEN|API_?KEY|ENCRYPTION_KEY)=[^ ]+' >/dev/null; then
  bad "a secret-like value appears in the image history"
else echo "ok: no secret-like values in history"; fi
size=$(docker image inspect "$img" --format '{{.Size}}')
mb=$((size / 1024 / 1024))
echo "image size: ${mb} MB"
[ -z "${GITHUB_STEP_SUMMARY:-}" ] || echo "Image size: **${mb} MB** (\`$img\`)" >> "$GITHUB_STEP_SUMMARY"
exit $fail
