#!/bin/sh
# Runs tests/browser/{core,ui}.test.html in headless Chrome and prints the results.
# Dev tool (needs Google Chrome). Usage: tools/run_browser_tests.sh
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
PORT="${PORT:-8799}"
PROFILE="$(mktemp -d)"
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$ROOT" >/dev/null 2>&1 &
SERVER=$!
sleep 1
RC=0
for PAGE in core ui; do
  echo "== $PAGE"
  DOM="$("$CHROME" --headless=new --disable-gpu --user-data-dir="$PROFILE" --window-size=1300,1000 --virtual-time-budget=60000 \
    --dump-dom "http://127.0.0.1:$PORT/tests/browser/$PAGE.test.html" 2>/dev/null)"
  echo "$DOM" | python3 -c '
import html, re, sys
dom = sys.stdin.read()
for line in re.findall(r"<div class=\"(?:pass|fail)\">(.*?)</div>", dom):
    print(html.unescape(line))
m = re.search(r"\d+ tests, \d+ failed", dom)
print(m.group(0) if m else "no result (page did not finish)")'
  echo "$DOM" | grep -q 'data-result="pass"' || RC=1
done
kill $SERVER 2>/dev/null; wait $SERVER 2>/dev/null || true
rm -rf "$PROFILE"
exit $RC
