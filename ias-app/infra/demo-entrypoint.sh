#!/usr/bin/env bash
# Entrypoint of the PRIVATE DEMO image (infra/Dockerfile.demo; Blueprint render.yaml at the
# repository root; docs/DEMO-RENDER.md). Not used by the production image.
#
#   1. derives APP_ENCRYPTION_KEY and APP_HMAC_KEY from DEMO_KEY_SEED (HKDF-SHA256, 32 bytes,
#      base64, distinct info strings) when they are not set, so nobody pastes keys anywhere;
#   2. fills the public URLs from Render's RENDER_EXTERNAL_URL (this service) and
#      DEMO_OTHER_APP_URL (the other app's service, a Blueprint `fromService` reference), and
#      CORS_ORIGINS from both;
#   3. checks the whole configuration (demo-preflight: gate code, demo password on the team
#      service, build present, database file storage), applies the migrations and, on the team
#      service, loads the demo data once (migrate.js, serialized with a database lock so the two
#      services starting together take turns; DEMO_MIGRATE_ONLY=true on the customer service);
#   4. starts the API (DEMO_SERVE_APP=client) or the API and the worker (DEMO_RUN_WORKER=true).
#
# Never prints a secret: only variable names and public URLs.
set -euo pipefail
cd "$(dirname "$0")/.."

log() { printf '[demo] %s\n' "$*"; }
fail() { printf '[demo] ERROR: %s\n' "$*" >&2; exit 1; }

# 1. Keys ---------------------------------------------------------------------------------
if [ -z "${APP_ENCRYPTION_KEY:-}" ]; then
  APP_ENCRYPTION_KEY="$(node infra/demo-derive-key.cjs 'IAS Florida demo v1: APP_ENCRYPTION_KEY')" || fail "could not derive APP_ENCRYPTION_KEY"
  export APP_ENCRYPTION_KEY
  log "APP_ENCRYPTION_KEY derived from DEMO_KEY_SEED"
fi
if [ -z "${APP_HMAC_KEY:-}" ]; then
  APP_HMAC_KEY="$(node infra/demo-derive-key.cjs 'IAS Florida demo v1: APP_HMAC_KEY')" || fail "could not derive APP_HMAC_KEY"
  export APP_HMAC_KEY
  log "APP_HMAC_KEY derived from DEMO_KEY_SEED"
fi

# 2. Public URLs ---------------------------------------------------------------------------
own="${RENDER_EXTERNAL_URL:-${DEMO_PUBLIC_URL:-}}"
[ -n "$own" ] || fail "RENDER_EXTERNAL_URL is not set (Render sets it on web services); outside Render set DEMO_PUBLIC_URL to this service's https URL"
own="${own%/}"
other="${DEMO_OTHER_APP_URL:-}"
case "$other" in
  "") ;;
  http://*|https://*) ;;
  *.*) other="https://$other" ;;
  # A bare service name (a Blueprint `fromService: property: host` reference): Render's public hostname.
  *) other="https://$other.onrender.com" ;;
esac
if [ -z "$other" ]; then
  case "$own" in
    *ias-demo-team*) other="${own//ias-demo-team/ias-demo-client}" ;;
    *ias-demo-client*) other="${own//ias-demo-client/ias-demo-team}" ;;
    *) other="$own" ;;
  esac
  log "DEMO_OTHER_APP_URL is not set; assuming the other app at $other (set it in the dashboard if that is wrong)"
fi
other="${other%/}"
case "${DEMO_SERVE_APP:-}" in
  team)
    export PUBLIC_TEAM_APP_URL="${PUBLIC_TEAM_APP_URL:-$own}"
    export PUBLIC_CLIENT_APP_URL="${PUBLIC_CLIENT_APP_URL:-$other}"
    ;;
  client)
    export PUBLIC_CLIENT_APP_URL="${PUBLIC_CLIENT_APP_URL:-$own}"
    export PUBLIC_TEAM_APP_URL="${PUBLIC_TEAM_APP_URL:-$other}"
    ;;
  *) fail "DEMO_SERVE_APP must be \"team\" or \"client\" (render.yaml sets it per service)" ;;
esac
export PUBLIC_API_URL="${PUBLIC_API_URL:-$own}"
if [ -z "${CORS_ORIGINS:-}" ]; then
  if [ "$own" = "$other" ]; then CORS_ORIGINS="$own"; else CORS_ORIGINS="$own,$other"; fi
  export CORS_ORIGINS
fi
log "this service: $own (${DEMO_SERVE_APP} app at /, API at /api/v1); the other app: $other"

# 3. Checks, migrations, demo data -----------------------------------------------------------
node apps/api/dist/scripts/demo-preflight.js
node apps/api/dist/db/migrate.js

# 4. Run ---------------------------------------------------------------------------------------
if [ "${DEMO_RUN_WORKER:-false}" = "true" ]; then
  log "starting the API and the worker"
  exec bash infra/start.sh
fi
log "starting the API"
exec node apps/api/dist/server.js
