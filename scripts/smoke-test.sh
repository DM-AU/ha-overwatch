#!/usr/bin/env bash
# Smoke test: syntax-check every JS file, start the server against a throwaway
# data directory, and confirm the health endpoint and dashboard page respond.
# Run from the repository root:  bash scripts/smoke-test.sh
set -euo pipefail

APP_DIR="ha-overwatch/overwatch"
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

echo "== Update page notes"
node scripts/update-page-notes.js --check

echo "== HA integration checks"
bash scripts/check-integration.sh
PICTURE_PYTHON=python3
if ! python3 -c 'import PIL' 2>/dev/null; then   # Home Assistant has Pillow, a build machine may not
  PICTURE_VENV="$(mktemp -d)"
  python3 -m venv "$PICTURE_VENV" && "$PICTURE_VENV/bin/pip" install -q pillow
  PICTURE_PYTHON="$PICTURE_VENV/bin/python"
fi
"$PICTURE_PYTHON" scripts/test-picture-check.py

echo "== HA connection tests"
node scripts/test-ha-connection.js

echo "== Alarm rules tests"
node scripts/test-alarm-rules.js
node scripts/test-alarm-delete.js
node scripts/test-alarm-auto.js
node scripts/test-alarm-arming-editor.js
node scripts/test-zone-outlook.js
node scripts/test-zone-switch-quiet.js
node scripts/test-alarm-timers.js
node scripts/test-ws-frames.js
node scripts/test-alarm-responses.js
node scripts/test-alarm-triggers.js
node scripts/test-alarm-lasting.js
node scripts/test-alarm-editor-parts.js
node scripts/test-alarm-arming.js
node scripts/test-alarm-members.js
node scripts/test-group-floors.js
node scripts/test-alarm-pause.js
node scripts/test-door-flicker.js
node scripts/test-gate-access.js
node scripts/test-alarm-pins.js
node scripts/test-notifications.js
node scripts/test-alert-picture.js
node scripts/test-sensor-groups.js
node scripts/test-sensor-picker.js
node scripts/test-incident-watch.js
node scripts/test-alarm-sirens.js
node scripts/test-alarm-incidents.js
node scripts/test-severity.js
node scripts/test-report-blocks.js
node scripts/test-detection-reports.js
node scripts/test-history.js
node scripts/test-shared-reports.js
node scripts/test-report-reason.js
node scripts/test-joined-events.js
node scripts/test-alarm-summary.js
node scripts/test-picture-room.js
node scripts/test-colours.js
node scripts/test-who-changed.js
node scripts/test-automation-alarms.js
node scripts/test-automation-sync.js
node scripts/test-step-scope.js
node scripts/test-action-sets.js
node scripts/test-alarm-set-steps.js
node scripts/test-automation-problems.js

echo "== Device changes tests"
node scripts/test-device-changes.js
node scripts/test-report-problems.js
node scripts/test-device-inbox.js
node scripts/test-zone-devices.js
node scripts/test-camera-merges.js

echo "== Camera layout tests"
node scripts/test-cam-layout.js
node scripts/test-camera-snapshots.js

echo "== Camera order tests"
node scripts/test-cam-order.js

echo "== Zone rename tests"
node scripts/test-zone-rename.js
node scripts/test-zone-timers.js
node scripts/test-door-log.js

echo "== HA area filter tests"
node scripts/test-ha-filters.js
node scripts/test-detection-kind.js
node scripts/test-zone-colours.js
node scripts/test-pin-merge.js
node scripts/test-one-light.js

echo "== Direct-port state delta tests"
node scripts/test-states-delta.js

echo "== Zone trigger push tests"
node scripts/test-zone-trigger-push.js
node scripts/test-ha-email.js

echo "== Start server"
DATA_DIR="$(mktemp -d)"
mkdir -p "$DATA_DIR/config/zones"
cp "$APP_DIR/config/ui.yaml" "$DATA_DIR/config/ui.yaml"
cp "$APP_DIR/config/zones/index.json" "$DATA_DIR/config/zones/index.json"
node "$APP_DIR/server.js" "$PORT" "$DATA_DIR" > "$DATA_DIR/server.log" 2>&1 &
PID=$!
PID2=""
trap 'kill $PID $PID2 2>/dev/null || true' EXIT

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

# expect <code> <method> <path> [curl args...]: run against $BASE
expect() {
  local want="$1" method="$2" path="$3" code; shift 3
  code="$(curl -s -o /dev/null -w '%{http_code}' -X "$method" "$@" "$BASE$path")"
  if [ "$code" != "$want" ]; then
    echo "FAIL $method $path returned $code, expected $want"; cat "$DATA_DIR/server.log" "$DATA_DIR/server2.log" 2>/dev/null; exit 1
  fi
  echo "ok   $method $path -> $code"
}

check /ow/health
check /
check /cameras.html
check /ow/zones
check /ow/alarms
check /ow/ui-config
check /ow/zone-files/index.json
check /ow/device-changes
check /ow/device-changes/settings
check /ow/device-inbox
check /ow/camera-merges
check /ow/history
check /ow/history/review
check /ow/zone-links

echo "== Idle connections outlive the integration's 5 s poll"
curl -s -D - -o /dev/null "http://localhost:$PORT/ow/health" | grep -qi '^keep-alive: timeout=65' || { echo "FAIL keep-alive timeout is not 65 s"; exit 1; }
echo "ok   keep-alive"

echo "== Config files are not served statically"
BASE="http://localhost:$PORT"
expect 404 GET /config/ui.yaml
expect 404 GET /config/zones/index.json
expect 404 GET /config/auth.json
expect 404 GET /config/alarm_pins.json
expect 404 GET /server-modules/routes/auth.js

echo "== Access control (second server without the local-admin shortcut)"
PORT2=$((PORT + 1))
OW_LOOPBACK_ADMIN=0 node "$APP_DIR/server.js" "$PORT2" "$DATA_DIR" > "$DATA_DIR/server2.log" 2>&1 &
PID2=$!
for _ in $(seq 1 20); do
  curl -sf "http://localhost:$PORT2/ow/health" > /dev/null && break
  sleep 0.5
done
BASE="http://localhost:$PORT2"
expect 200 GET /ow/health
expect 200 GET /ow/auth/status
expect 401 GET /ow/zones
expect 401 GET /ow/states
expect 401 GET /ow/ui-config
expect 401 GET /ow/history
expect 401 GET /ow/zone-links
expect 401 GET /ow/alarm-summary
expect 401 GET /img/floorplan.png
expect 401 GET /ow/camera-stream/camera.x
expect 401 GET /ow/hls/abcdefgh12345678/master_playlist.m3u8
expect 401 POST /ow/call-service -H 'Content-Type: application/json' -d '{"domain":"switch","service":"turn_on","entity_id":"switch.x"}'
expect 401 POST /ow/save-config -H 'Content-Type: application/json' -d '{"filename":"config/x.txt","content":"x"}'
expect 401 POST /ow/arm-allowed-ips -H 'Content-Type: application/json' -d '{"ips":["0.0.0.0/0"]}'
if ! curl -s "$BASE/" | grep -q 'Pair this device'; then echo "FAIL unpaired / did not show the pairing page"; exit 1; fi
echo "ok   unpaired / shows the pairing page"
expect 403 POST /ow/auth/pair -H 'Content-Type: application/json' -d '{"code":"000000"}'

echo "== Pairing"
CODE="$(curl -s -X POST "http://localhost:$PORT/ow/auth/pairing-code" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>process.stdout.write(JSON.parse(d).code||""))')"
[ -n "$CODE" ] || { echo "FAIL no pairing code"; exit 1; }
JAR="$DATA_DIR/cookies.txt"
expect 200 POST /ow/auth/pair -c "$JAR" -H 'Content-Type: application/json' -d "{\"code\":\"$CODE\",\"name\":\"smoke\"}"
expect 403 POST /ow/auth/pair -H 'Content-Type: application/json' -d "{\"code\":\"$CODE\"}"
expect 200 GET /ow/zones -b "$JAR"
expect 200 GET /ow/ui-config -b "$JAR"
expect 403 GET /ow/arm-allowed-ips -b "$JAR"
echo "== Live camera routes (standalone: no HA stream, so 503; unknown tokens 404)"
expect 503 GET /ow/camera-stream/camera.x -b "$JAR"
expect 400 GET /ow/camera-stream/light.x -b "$JAR"
expect 200 GET /ow/camera-stream-check/camera.x -b "$JAR"
expect 404 GET /ow/hls/abcdefgh12345678/master_playlist.m3u8 -b "$JAR"
expect 200 GET /ow/vendor/hls.light.min.js -b "$JAR"
expect 403 POST /ow/arm-allowed-ips -b "$JAR" -H 'Content-Type: application/json' -d '{"ips":["0.0.0.0/0"]}'
echo "== PINs: only admins list or add people"
expect 403 GET /ow/alarm-pins -b "$JAR"
expect 403 GET /ow/alarm-reports -b "$JAR"
expect 403 POST /ow/alarm-reports/test -b "$JAR" -H 'Content-Type: application/json' -d '{}'
expect 403 POST /ow/alarm-pins -b "$JAR" -H 'Content-Type: application/json' -d '{"name":"x","pin":"1234"}'
expect 403 POST /ow/alarm-pins/remove -b "$JAR" -H 'Content-Type: application/json' -d '{"id":"x"}'
echo "== Notifications: only admins send a test"
expect 403 GET /ow/notify-targets -b "$JAR"
expect 403 POST /ow/notify-test -b "$JAR" -H 'Content-Type: application/json' -d '{"options":{"targets":["notify.x"]}}'
echo "== Device changes: panels read the list, only admins see or change settings"
expect 200 GET /ow/device-changes -b "$JAR"
expect 403 GET /ow/device-changes/settings -b "$JAR"
expect 403 POST /ow/device-changes/settings -b "$JAR" -H 'Content-Type: application/json' -d '{"ha_notification":true}'
expect 403 POST /ow/device-changes/test-email -b "$JAR"
expect 403 GET /ow/device-inbox -b "$JAR"
expect 403 POST /ow/device-inbox -b "$JAR"
expect 200 GET /ow/camera-merges -b "$JAR"
expect 403 GET /ow/history -b "$JAR"
expect 403 GET /ow/zone-links -b "$JAR"
expect 403 GET /ow/alarm-summary -b "$JAR"
expect 403 POST /ow/alarm-summary/test -b "$JAR"
expect 403 POST /ow/zone-links -b "$JAR" -H 'Content-Type: application/json' -d '{"gap_s":30}'
expect 403 GET '/ow/history/entry?id=x' -b "$JAR"
expect 403 GET '/ow/history/file?id=x' -b "$JAR"
expect 403 GET /ow/history/review -b "$JAR"
expect 403 POST /ow/history/review -b "$JAR"
expect 403 POST /ow/history/send -b "$JAR"
expect 403 POST /ow/history/settings -b "$JAR"
expect 403 POST /ow/camera-merges -b "$JAR"
expect 403 POST /ow/save-config -b "$JAR" -H 'Content-Type: application/json' -d '{"filename":"config/x.txt","content":"x"}'
if ! curl -s -b "$JAR" "$BASE/" | grep -q 'id="floorplanImage"'; then echo "FAIL paired / did not show the dashboard"; exit 1; fi
echo "ok   paired / shows the dashboard"
if curl -s -b "$JAR" "$BASE/ow/ui-config" | grep -q 'ha_token: "[^"_]'; then echo "FAIL ui-config leaked a token"; exit 1; fi
echo "ok   ui-config does not reveal the token"
echo "== Smoke test passed"
