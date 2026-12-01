#!/usr/bin/env bash
# Runs the API and the background worker in one container: the cheapest
# setup (one small server). If either process exits, the other is stopped and
# the container exits so the host restarts it.
# Usage (image CMD override): infra/start.sh
set -euo pipefail
cd "$(dirname "$0")/.."

node apps/api/dist/worker.js &
worker=$!
node apps/api/dist/server.js &
api=$!

stop() {
  kill -TERM "$api" "$worker" 2>/dev/null || true
}
trap stop TERM INT

set +e
wait -n "$api" "$worker"
code=$?
stop
wait
exit "$code"
