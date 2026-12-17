#!/bin/sh
set -eu

export UPLOAD_DIR="${UPLOAD_DIR:-/app/uploads}"
export PGDATA="${PGDATA:-/var/lib/postgresql/data}"
command -v pg_dump >/dev/null
command -v pg_restore >/dev/null
fail() { echo "[MediaCenter] $*" >&2; exit 1; }
case "${MC_DB_MODE:-embedded}" in
  external)
    if [ -z "${DATABASE_URL:-}" ] && [ "${MC_COMPOSE_DB:-}" = true ]; then
      DATABASE_URL="$(node -e 'console.log("postgres://mediacenter:"+encodeURIComponent(process.env.POSTGRES_PASSWORD)+"@db:5432/mediacenter")')"
      export DATABASE_URL
    fi
    : "${DATABASE_URL:?external mode needs DATABASE_URL}"
    : "${MC_BACKUP_DIR:?external mode needs a mounted MC_BACKUP_DIR}"
    [ "$(id -u)" != 0 ] || fail "Start external mode as uid 10001"
    [ -w "$MC_BACKUP_DIR" ] && [ -w "$UPLOAD_DIR" ] || fail "Uploads and backups must be writable"
    umask 077
    node index.js --migrate-only
    umask 022
    exec node index.js
    ;;
  embedded) ;;
  *) fail "Unknown MC_DB_MODE" ;;
esac

export POSTGRES_USER="${POSTGRES_USER:-mediacenter}"
export POSTGRES_DB="${POSTGRES_DB:-mediacenter}"
export POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-change-me}"
export MC_BACKUP_DIR="$PGDATA/backups"
DATABASE_URL="$(node -e '
const { POSTGRES_USER: user, POSTGRES_PASSWORD: password, POSTGRES_DB: db } = process.env;
if (![user,db].every(s => /^[a-zA-Z_][a-zA-Z0-9_-]{0,62}$/.test(s))) throw Error("Invalid database name or role")
console.log("postgres://"+encodeURIComponent(user)+":"+encodeURIComponent(password)+"@127.0.0.1:5432/"+db)
')"
export DATABASE_URL
[ -n "$DATABASE_URL" ] || fail "Invalid database configuration"
mkdir -p /run/postgresql "$PGDATA"
chown postgres:postgres /run/postgresql
if [ ! -s "$PGDATA/PG_VERSION" ]; then
  [ -z "$(ls -A "$PGDATA")" ] || fail "Nonempty data directory missing PG_VERSION"
  chown postgres:postgres "$PGDATA"
  su-exec postgres initdb -D "$PGDATA" --auth-local=trust --auth-host=scram-sha-256
  touch "$PGDATA/.mc-initializing"
fi
major=$(pg_ctl --version | sed -n 's/.* \([0-9][0-9]*\)\..*/\1/p')
[ "$(cat "$PGDATA/PG_VERSION")" = "$major" ] || fail "PostgreSQL major version mismatch. Use matching binaries and migrate via dump/restore."

# Never remove a live postmaster.pid or change ownership recursively on an existing cluster.
su-exec postgres pg_ctl -D "$PGDATA" -o "-c listen_addresses=127.0.0.1" -w start
stop_db() { su-exec postgres pg_ctl -D "$PGDATA" -m fast -w stop; }
trap stop_db EXIT
if [ -f "$PGDATA/.mc-initializing" ]; then
  su-exec postgres psql -X -v ON_ERROR_STOP=1 -d postgres <<'SQL'
\getenv role POSTGRES_USER
\getenv db POSTGRES_DB
\getenv pwd POSTGRES_PASSWORD
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'role', :'pwd')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname=:'role') \gexec
SELECT format('CREATE DATABASE %I OWNER %I', :'db', :'role')
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname=:'db') \gexec
SQL
  su-exec postgres psql -X -v ON_ERROR_STOP=1 -d "$POSTGRES_DB" -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS vector;'
  rm "$PGDATA/.mc-initializing"
fi
# Existing data must already have the configured database. Do not create a replacement.
export MC_DB_MODE=embedded
umask 077
su-exec postgres node index.js --migrate-only
umask 022
mkdir -p "$UPLOAD_DIR"
if [ "$UPLOAD_DIR" = /app/uploads ]; then
  chown mediacenter:mediacenter "$UPLOAD_DIR"
fi
su-exec mediacenter test -w "$UPLOAD_DIR" || fail "UPLOAD_DIR must be writable by uid 10001"
su-exec mediacenter node index.js &
app=$!
trap 'kill -TERM "$app" 2>/dev/null || true; wait "$app" || true; exit 0' TERM INT
wait "$app"
