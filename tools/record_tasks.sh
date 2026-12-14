#!/bin/sh
# Records the solution animations of the practice tasks (tasks/*.json) for demo mode:
# writes frontend/demo/tasks/<set>/<task>.json and frontend/demo/tasks/index.json. Never hand-edit those files.
# Uses the dev DB if it is running (a throwaway user is created and dropped), otherwise a fresh Oracle container.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@21}"; export JAVA_HOME
cd "$ROOT/backend"
if podman ps --format '{{.Names}}' 2>/dev/null | grep -qx sqlbuehne-oracle; then
  SQLBUEHNE_DEV_DB=1; export SQLBUEHNE_DEV_DB
elif [ -z "${DOCKER_HOST:-}" ] && command -v podman >/dev/null 2>&1; then
  SOCK="$(podman machine inspect --format '{{.ConnectionInfo.PodmanSocket.Path}}' 2>/dev/null || true)"
  [ -n "$SOCK" ] && DOCKER_HOST="unix://$SOCK" && export DOCKER_HOST
  TESTCONTAINERS_RYUK_DISABLED=true; export TESTCONTAINERS_RYUK_DISABLED
fi
./gradlew --console=plain -q recordTasks
echo "recorded: $(ls "$ROOT"/frontend/demo/tasks/*/*.json | wc -l | tr -d ' ') solution files"
