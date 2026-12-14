#!/bin/sh
# SQL-Bühne mit lokalem Backend starten (macOS / Linux). Braucht Java 21.
# Öffnet den Browser mit dem Link für diesen Start. Beenden mit Strg+C.
cd "$(dirname "$0")/backend" || exit 1
if [ -z "${JAVA_HOME:-}" ] && [ -x /opt/homebrew/opt/openjdk@21/bin/java ]; then
  JAVA_HOME=/opt/homebrew/opt/openjdk@21; export JAVA_HOME
fi
JAVA="${JAVA_HOME:+$JAVA_HOME/bin/}java"
if ! "$JAVA" -version 2>&1 | grep -q 'version "21'; then
  echo "SQL-Bühne braucht Java 21 (JDK). Bitte installieren, z. B. Eclipse Temurin 21."
  exit 1
fi
URLFILE="$(mktemp "${TMPDIR:-/tmp}/sqlbuehne-url.XXXXXX")"
rm -f "$URLFILE"
(
  i=0
  while [ ! -s "$URLFILE" ] && [ $i -lt 600 ]; do sleep 0.5; i=$((i + 1)); done
  if [ -s "$URLFILE" ]; then
    if command -v open >/dev/null 2>&1; then open "$(cat "$URLFILE")"
    elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$(cat "$URLFILE")" >/dev/null 2>&1
    fi
    rm -f "$URLFILE"
  fi
) &
exec ./gradlew -q --console=plain bootRun -PurlFile="$URLFILE"
