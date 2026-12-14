#!/bin/sh
# Dev database: Oracle Free in Podman (gvenzl/oracle-free), port 1521 on 127.0.0.1 only.
# The password is generated once into .local/dev-db.env (gitignored) and never printed.
# Usage: tools/dev_db.sh start | stop | status | load | env
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NAME="sqlbuehne-oracle"
IMAGE="docker.io/gvenzl/oracle-free:23-slim-faststart"
ENVFILE="$ROOT/.local/dev-db.env"
APP_USER="sqlbuehne"

ensure_env() {
  if [ ! -f "$ENVFILE" ]; then
    mkdir -p "$ROOT/.local"
    umask 077
    PW="$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 24)"
    printf 'DB_HOST=127.0.0.1\nDB_PORT=1521\nDB_SERVICE=FREEPDB1\nDB_USER=%s\nDB_PASSWORD=%s\n' "$APP_USER" "$PW" >"$ENVFILE"
  fi
  # shellcheck disable=SC1090
  . "$ENVFILE"
}

wait_ready() {
  printf 'Waiting for Oracle'
  i=0
  until podman logs "$NAME" 2>&1 | grep -q 'DATABASE IS READY TO USE'; do
    i=$((i + 1)); [ $i -gt 120 ] && { echo " timeout"; exit 1; }
    printf '.'; sleep 2
  done
  echo " ready"
}

sqlplus_stdin() { # runs a script as the app user; credentials go via stdin, not argv
  { printf 'CONNECT %s/"%s"@//localhost:1521/%s\nWHENEVER SQLERROR EXIT FAILURE\nSET FEEDBACK OFF\n' "$DB_USER" "$DB_PASSWORD" "$DB_SERVICE"
    cat "$1"; printf '\nEXIT\n'; } | podman exec -i "$NAME" sqlplus -s /nolog
}

case "${1:-status}" in
  start)
    ensure_env
    if podman container exists "$NAME"; then podman start "$NAME" >/dev/null
    else
      podman run -d --name "$NAME" -p 127.0.0.1:1521:1521 \
        -e ORACLE_PASSWORD="$DB_PASSWORD" -e APP_USER="$DB_USER" -e APP_USER_PASSWORD="$DB_PASSWORD" \
        "$IMAGE" >/dev/null
      NEW=1
    fi
    wait_ready
    [ "${NEW:-0}" = 1 ] && "$0" load
    echo "Oracle Free on 127.0.0.1:1521/$DB_SERVICE, user $DB_USER (password in .local/dev-db.env)"
    ;;
  load)
    ensure_env
    for f in "$ROOT"/data/oracle/*_setup.sql; do echo "loading $(basename "$f")"; sqlplus_stdin "$f"; done
    ;;
  stop) podman stop "$NAME" >/dev/null && echo stopped ;;
  status) podman ps -a --filter "name=$NAME" --format '{{.Names}} {{.Status}} {{.Ports}}' ;;
  env) ensure_env; echo "$ENVFILE" ;;
  *) echo "usage: $0 start|stop|status|load|env"; exit 2 ;;
esac
