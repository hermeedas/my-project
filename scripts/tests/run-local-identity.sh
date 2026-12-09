#!/usr/bin/env bash
# Private Unix-socket PostgreSQL only. Scrub environment; no HTTP or external DB.
set -euo pipefail
umask 077
[[ $# -ge 1 && $# -le 2 && $(id -u) != 0 ]] || { echo 'Usage (non-root): bash scripts/tests/run-local-identity.sh <postgres-bin-directory> [--browser]' >&2; exit 2; }
[[ $# -eq 1 || "$2" == "--browser" ]] || exit 2
bin=$(realpath -- "$1")
for executable in initdb pg_ctl postgres; do [[ -x "$bin/$executable" ]]; done
cd -- "$(dirname -- "$0")/../.."
if [[ $# -eq 2 ]]; then
  for envfile in .env .env.local .env.production .env.production.local; do
    [[ ! -e "$envfile" && ! -L "$envfile" ]] || { echo 'Browser fixture forbids dotenv files' >&2; exit 2; }
  done
  [[ -f .next/BUILD_ID ]] || { echo 'Run offline hosted build before browser test' >&2; exit 2; }
fi
work=$(mktemp -d /tmp/karixo-identity-fixture.XXXXXXXX)
clean() { env -i PATH="$PATH" HOME="$work/home" LC_ALL=C LD_LIBRARY_PATH="${LD_LIBRARY_PATH:-}" "$@"; }
cleanup() {
  if [[ -f "$work/db/postmaster.pid" ]]; then clean "$bin/pg_ctl" -D "$work/db" -w -t 10 -m fast stop >/dev/null; fi
  rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -m 700 "$work/sock" "$work/home"
clean "$bin/initdb" -D "$work/db" -U identity_test --auth-local=trust --auth-host=scram-sha-256 --no-locale --encoding=UTF8 > /dev/null
clean "$bin/pg_ctl" -D "$work/db" -l "$work/pg.log" -w -t 20 \
  -o "-c listen_addresses='' -c unix_socket_directories=$work/sock -c unix_socket_permissions=0700" start > /dev/null
dsn="postgresql://identity_test@localhost/postgres?host=$work/sock"
# Migration 0062 refuses to run without the least-privilege runtime login that
# a deployment provisions out of band. This private cluster owns that role.
clean PGHOST="$work/sock" node --input-type=module <<'JS'
import pg from 'pg';
const db = new pg.Client({ user: 'identity_test', database: 'postgres' });
await db.connect();
try {
  await db.query("CREATE ROLE karixo_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT");
} finally { await db.end(); }
JS
clean DATABASE_URL="$dsn" node scripts/migrate.mjs > "$work/migrate.log" 2>&1 || { tail -30 "$work/migrate.log" >&2; exit 1; }
# Signed auth/identity database operations need the same 256-bit context key a
# deployment provisions out of band; this key exists only in this cluster.
rls_secret=$(openssl rand -hex 32)
clean DATABASE_URL="$dsn" KARIXO_TEST_RLS_SECRET="$rls_secret" node --input-type=module <<'JS'
import pg from 'pg';
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  await db.query(`INSERT INTO karixo_private.rls_signing_key(singleton,secret) VALUES(true,$1)
    ON CONFLICT(singleton) DO UPDATE SET secret=excluded.secret,updated_at=now()`, [Buffer.from(process.env.KARIXO_TEST_RLS_SECRET,'hex')]);
} finally { await db.end(); }
JS
clean NODE_ENV=test DATABASE_URL="$dsn" DATABASE_RLS_CONTEXT_ENABLED=true DATABASE_RLS_CONTEXT_SECRET="$rls_secret" node --import tsx --test src/tests/identity-pilot.test.ts src/tests/identity-assurance.test.ts
clean NODE_ENV=test DATABASE_URL="$dsn" DATABASE_RLS_CONTEXT_ENABLED=true DATABASE_RLS_CONTEXT_SECRET="$rls_secret" IDENTITY_FIXTURE_SOCKET="$work/sock" node --import tsx --test scripts/tests/identity-pg.ts
if [[ $# -eq 2 ]]; then
  clean openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost \
    -addext subjectAltName=DNS:localhost,IP:127.0.0.1 \
    -keyout "$work/browser-key.pem" -out "$work/browser-cert.pem" >/dev/null 2>&1
  # TOTP enrollment and step-up are signed database operations now; the fixture
  # process and the Web process it starts both need the cluster's context key.
  clean DATABASE_URL="$dsn" DATABASE_RLS_CONTEXT_SECRET="$rls_secret" IDENTITY_FIXTURE_SOCKET="$work/sock" IDENTITY_TEST_BROWSER="${IDENTITY_TEST_BROWSER:-chromium}" IDENTITY_TEST_CHROMIUM="${IDENTITY_TEST_CHROMIUM:-}" \
    PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}" node --import tsx scripts/tests/identity-browser.mts
fi
