#!/usr/bin/env bash
# Builds the Docker image and uses it as docs/GETTING-STARTED.md says: start, administrator key, read-only program, stop during
# a collection, restart on the same data. Leaves nothing behind. Usage: scripts/check-container.sh [image name]
set -euo pipefail

image="${1:-aegis:check}"
name="aegis-check-$$"
root="$(cd "$(dirname "$0")/.." && pwd)"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true; docker volume rm "$name" >/dev/null 2>&1 || true' EXIT

fail() { echo "FAILED: $1" >&2; docker logs --tail 20 "$name" >&2 2>/dev/null || true; exit 1; }
status() { curl -s -o /dev/null -m 10 -w '%{http_code}' "$@" || true; }
ready() {
  base="http://$(docker port "$name" 3000/tcp | head -n 1)"
  for _ in $(seq 1 60); do
    health="$(curl -s -m 5 "$base/health" || true)"
    case "$health" in *'"bootstrap":"ready"'*) return ;; esac
    sleep 0.5
  done
  fail "AEGIS is not ready after 30 s"
}

docker build --quiet -t "$image" "$root" >/dev/null
# --read-only: the program must write nowhere but in its volume. The first start begins a real collection, with or without a network.
docker run -d --name "$name" --read-only -p 127.0.0.1::3000 -v "$name:/app/data" "$image" >/dev/null
ready
[ "$(docker exec "$name" id -u)" != 0 ] || fail "the application runs as root"
# The owner is what counts: --read-only is an option that few people use, and it would hide the problem here.
owned="$(docker exec "$name" find /app -path /app/data -prune -o ! -user root -print -quit)"
[ -z "$owned" ] || fail "the application can change its own program: $owned"

key="$(docker exec "$name" cat /app/data/admin-key.txt | grep -oE 'mrd_[A-Za-z0-9_]+' | head -n 1)"
[ -n "$key" ] || fail "no administrator key in the volume"
[ "$(status "$base/")" = 200 ] || fail "the home page does not answer"
[ "$(status "$base/api/v1/admin/jobs")" = 401 ] || fail "administration is open without a key"
[ "$(status -H "Authorization: Bearer $key" "$base/api/v1/admin/jobs")" = 200 ] || fail "the administrator key is refused"

started="$(date +%s)"
docker stop "$name" >/dev/null # 10 s, then Docker kills the process: exit code 137
code="$(docker inspect -f '{{.State.ExitCode}}' "$name")"
[ "$code" = 0 ] || fail "stop: exit code $code instead of 0"
echo "Stopped in $(($(date +%s) - started)) s, exit code 0"

docker start "$name" >/dev/null
ready
[ "$(status -H "Authorization: Bearer $key" "$base/api/v1/admin/jobs")" = 200 ] || fail "the data was lost at the restart"
echo "Container: started, protected, stopped and restarted on the same data."
