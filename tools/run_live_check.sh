#!/bin/sh
# Live check: starts the backend, runs tests/e2e/live.spec.mjs in Chromium against the dev database
# (tools/dev_db.sh start), stops the backend again. Dev tool; credentials come from .local/dev-db.env.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$ROOT/.local/dev-db.env" ] || { echo "No dev database (tools/dev_db.sh start)"; exit 1; }
. "$ROOT/.local/dev-db.env"
JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@21}"; export JAVA_HOME
LOG="$(mktemp)"
URLFILE="$(mktemp)"; rm -f "$URLFILE"
# Own port, so a backend the developer started with ./start.sh (port 8421) keeps running untouched.
PORT=8431
if lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then echo "port $PORT is in use"; exit 1; fi
(cd "$ROOT/backend" && exec ./gradlew -q --console=plain bootRun -PurlFile="$URLFILE" --args="--server.port=$PORT" >"$LOG" 2>&1) &
PID=$!
# The app runs in a JVM forked by Gradle: stop exactly that one (matched by its port argument).
cleanup() { pkill -P $PID 2>/dev/null || true; kill $PID 2>/dev/null || true
  pkill -f "server.port=$PORT" 2>/dev/null || true; rm -f "$LOG" "$URLFILE"; }
trap cleanup EXIT INT TERM
i=0; while [ ! -s "$URLFILE" ] && [ $i -lt 240 ]; do sleep 0.5; i=$((i + 1)); done
[ -s "$URLFILE" ] || { echo "backend did not start"; cat "$LOG"; exit 1; }
cd "$ROOT/tests/e2e"
export npm_config_cache="$PWD/.npm-cache" PLAYWRIGHT_BROWSERS_PATH="$PWD/.browsers"
SQLBUEHNE_LIVE_URL="$(cat "$URLFILE")" SQLBUEHNE_LIVE_USER="$DB_USER" SQLBUEHNE_LIVE_PASSWORD="$DB_PASSWORD" \
  npx playwright test live.spec.mjs --project=chromium --reporter=line
if grep -qF "$DB_PASSWORD" "$LOG"; then echo "FAIL: password found in the backend log"; exit 1; fi
echo "backend log contains no password"
