#!/bin/sh
# Dev-only: Playwright smoke tests in Chromium + WebKit (desktop, iPhone, iPad, Android).
# Everything stays inside tests/e2e/ (npm cache, browsers). Needs Node.
# First run: tools/run_e2e.sh --install
set -e
cd "$(dirname "$0")/../tests/e2e"
export npm_config_cache="$PWD/.npm-cache"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.browsers"
if [ "$1" = "--install" ]; then
  npm ci
  npx playwright install chromium webkit
  shift
fi
npx playwright test "$@"
