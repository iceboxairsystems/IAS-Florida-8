#!/usr/bin/env bash
# Development only: drops and recreates the local database from the current
# schema (no migrations), applies the integrity guards and loads demo data.
# Usage: bash scripts/dev-reset-db.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB_URL="${DATABASE_URL:-postgres://ias:ias_dev_password@127.0.0.1:54329/ias}"
ADMIN_URL="${DB_URL%/*}/postgres"
DB_NAME="${DB_URL##*/}"

bash "$ROOT/scripts/dev-db.sh" start >/dev/null
psql "$ADMIN_URL" -q -c "DROP DATABASE IF EXISTS $DB_NAME WITH (FORCE)" -c "CREATE DATABASE $DB_NAME OWNER ias"
cd "$ROOT/apps/api"
DATABASE_URL="$DB_URL" npx drizzle-kit push --force >/dev/null
psql "$DB_URL" -q -v ON_ERROR_STOP=1 -c "SET client_min_messages = warning" -f src/db/sql/guards.sql
DATABASE_URL="$DB_URL" SEED_DEMO=true npx tsx --env-file-if-exists=.env src/db/seed-cli.ts
echo "Database reset with demo data."
