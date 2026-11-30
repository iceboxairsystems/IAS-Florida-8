#!/usr/bin/env bash
# Local PostgreSQL for development and tests, without Docker.
# Usage: bash scripts/dev-db.sh start|stop|status
# Data lives in .local/pg (git-ignored). Listens on 127.0.0.1:54329.
# Connection: postgres://ias:ias_dev_password@127.0.0.1:54329/ias
# (Docker users can run `docker compose -f infra/docker-compose.yml up -d` instead.)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DATA="$ROOT/.local/pg"
PORT=54329
PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
[ -n "$PGBIN" ] || PGBIN="$(dirname "$(command -v pg_ctl)")"

run() {
  if [ "$(id -u)" = "0" ]; then su postgres -s /bin/bash -c "$*"; else bash -c "$*"; fi
}

case "${1:-start}" in
  start)
    if [ ! -f "$DATA/PG_VERSION" ]; then
      mkdir -p "$DATA"
      [ "$(id -u)" = "0" ] && chown -R postgres:postgres "$ROOT/.local"
      run "'$PGBIN/initdb' -D '$DATA' -U postgres --auth=trust --encoding=UTF8 --locale=C.UTF-8 >/dev/null"
      echo "listen_addresses = '127.0.0.1'" >> "$DATA/postgresql.conf"
      echo "port = $PORT" >> "$DATA/postgresql.conf"
      echo "unix_socket_directories = '/tmp'" >> "$DATA/postgresql.conf"
      echo "max_connections = 200" >> "$DATA/postgresql.conf"
      # Local only: password auth over TCP.
      printf 'local all all trust\nhost all all 127.0.0.1/32 scram-sha-256\n' > "$DATA/pg_hba.conf"
      [ "$(id -u)" = "0" ] && chown -R postgres:postgres "$DATA"
    fi
    if run "'$PGBIN/pg_ctl' -D '$DATA' status" >/dev/null 2>&1; then
      echo "PostgreSQL already running on port $PORT"
    else
      run "'$PGBIN/pg_ctl' -D '$DATA' -l '$DATA/server.log' -w start" >/dev/null
      echo "PostgreSQL started on port $PORT"
    fi
    run "psql -h /tmp -p $PORT -U postgres -tAc \"SELECT 1 FROM pg_roles WHERE rolname='ias'\"" | grep -q 1 || \
      run "psql -h /tmp -p $PORT -U postgres -c \"CREATE ROLE ias LOGIN CREATEDB PASSWORD 'ias_dev_password'\"" >/dev/null
    run "psql -h /tmp -p $PORT -U postgres -tAc \"SELECT 1 FROM pg_database WHERE datname='ias'\"" | grep -q 1 || \
      run "psql -h /tmp -p $PORT -U postgres -c 'CREATE DATABASE ias OWNER ias'" >/dev/null
    ;;
  stop)
    run "'$PGBIN/pg_ctl' -D '$DATA' -w stop" || true
    ;;
  status)
    run "'$PGBIN/pg_ctl' -D '$DATA' status" || true
    ;;
  *)
    echo "usage: $0 start|stop|status" >&2; exit 1
    ;;
esac
