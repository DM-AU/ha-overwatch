#!/usr/bin/env bash
# Checks the ha_overwatch Home Assistant integration in ha-overwatch/integration/:
# every Python file compiles, every JSON file parses, the manifest names the
# right domain, and const.py still has the key placeholder server.js fills in.
# Run from the repository root:  bash scripts/check-integration.sh
set -euo pipefail

DIR="ha-overwatch/integration/ha_overwatch"
[ -d "$DIR" ] || { echo "FAIL $DIR is missing"; exit 1; }

for f in __init__.py const.py config_flow.py switch.py binary_sensor.py sensor.py alarm_control_panel.py card.py report.py still.py picture_check.py camera.py www/overwatch-alarm-card.js www/overwatch-report-page.js services.yaml manifest.json strings.json translations/en.json brand/icon.png brand/icon@2x.png; do
  [ -f "$DIR/$f" ] || { echo "FAIL missing $DIR/$f"; exit 1; }
done
echo "ok   required files present"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
for f in "$DIR"/*.py; do
  python3 -c 'import sys; compile(open(sys.argv[1]).read(), sys.argv[1], "exec")' "$f"
done
echo "ok   Python files compile"
node --check "$DIR/www/overwatch-alarm-card.js"
node --check "$DIR/www/overwatch-report-page.js"
echo "ok   alarm card and report page scripts parse"

while IFS= read -r f; do
  node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' "$f" || { echo "FAIL bad JSON: $f"; exit 1; }
done < <(find "$DIR" -name '*.json')
echo "ok   JSON files parse"

node -e 'const m=require(process.argv[1]); if (m.domain !== "ha_overwatch") { console.error("FAIL manifest domain is " + m.domain); process.exit(1); }' "$PWD/$DIR/manifest.json"
echo "ok   manifest domain is ha_overwatch"

grep -q '__OW_INTEGRATION_KEY__' "$DIR/const.py" || { echo "FAIL const.py lost the __OW_INTEGRATION_KEY__ placeholder"; exit 1; }
echo "ok   const.py has the integration key placeholder"
