#!/bin/sh
# Backend checks: unit tests, then the Oracle comparison test (every demo SELECT on a real Oracle Free).
# Default: a fresh Oracle container via Testcontainers + Podman (~1 min), or the dev DB if it is running.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@21}"; export JAVA_HOME
cd "$ROOT/backend"
# Two Oracle instances do not fit into a 4 GiB Podman VM: use the dev DB when it is running.
if [ "${1:-}" != "--fresh" ] && podman ps --format '{{.Names}}' 2>/dev/null | grep -qx sqlbuehne-oracle; then
  set -- --dev
  echo "dev database is running: using it (--fresh forces a new container; stop the dev DB first)"
fi
if [ "${1:-}" = "--dev" ]; then
  SQLBUEHNE_DEV_DB=1; export SQLBUEHNE_DEV_DB
elif [ -z "${DOCKER_HOST:-}" ] && command -v podman >/dev/null 2>&1; then
  SOCK="$(podman machine inspect --format '{{.ConnectionInfo.PodmanSocket.Path}}' 2>/dev/null || true)"
  [ -n "$SOCK" ] && DOCKER_HOST="unix://$SOCK" && export DOCKER_HOST
  TESTCONTAINERS_RYUK_DISABLED=true; export TESTCONTAINERS_RYUK_DISABLED
fi
./gradlew --console=plain test oracleTest
for f in build/test-results/test/*.xml build/test-results/oracleTest/*.xml; do
  grep -o 'testsuite name="[^"]*" tests="[0-9]*" skipped="[0-9]*" failures="[0-9]*" errors="[0-9]*"' "$f"
done
grep -ho "[0-9]* [A-Z/]* demo files checked, [0-9]* differences" build/test-results/oracleTest/*.xml || true
# The step documents the backend produced in these tests must match the step format, like the demo files.
if [ -x "$ROOT/.venv/bin/python" ] && [ -d build/step-docs ]; then
  "$ROOT/.venv/bin/python" "$ROOT/tools/validate_json.py" build/step-docs/*.json | tail -1
fi
