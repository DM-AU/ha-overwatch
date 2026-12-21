#!/usr/bin/env bash
# Smoke test: syntax-check every JS file, start the server against a throwaway
# data directory, and confirm the health endpoint and dashboard page respond.
# Run from the repository root:  bash scripts/smoke-test.sh
set -euo pipefail

APP_DIR="ha-overwatch/dashboard"
PORT="${OW_SMOKE_PORT:-18099}"

echo "== Install server dependencies"
if [ ! -d ha-overwatch/node_modules ]; then
  (cd ha-overwatch && npm ci --no-audit --no-fund)
fi

echo "== Syntax check"
fail=0
while IFS= read -r f; do
  if ! node --check "$f"; then echo "Syntax error: $f"; fail=1; fi
done < <(find "$APP_DIR" -name '*.js' -not -path '*/node_modules/*')
[ "$fail" -eq 0 ] || exit 1

echo "== HA connection tests"
node scripts/test-ha-connection.js

echo "== Start server"
DATA_DIR="$(mktemp -d)"
mkdir -p "$DATA_DIR/config/zones"
cp "$APP_DIR/config/ui.yaml" "$DATA_DIR/config/ui.yaml"
cp "$APP_DIR/config/zones/index.json" "$DATA_DIR/config/zones/index.json"
node "$APP_DIR/server.js" "$PORT" "$DATA_DIR" > "$DATA_DIR/server.log" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null || true' EXIT

for _ in $(seq 1 20); do
  curl -sf "http://localhost:$PORT/ow/health" > /dev/null && break
  sleep 0.5
done

check() {
  local path="$1" code
  code="$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$PORT$path")"
  if [ "$code" != "200" ]; then
    echo "FAIL $path returned $code"; cat "$DATA_DIR/server.log"; exit 1
  fi
  echo "ok   $path"
}

check /ow/health
check /
check /cameras.html
check /ow/zones
check /ow/alarms
echo "== Smoke test passed"
