#!/usr/bin/env bash
# Run the rendered GEO suite against an existing offline release/preview build.
# Fresh private PostgreSQL only, no operator DSNs or provider credentials.
set -euo pipefail
umask 077
if [[ $# -ne 1 || ! -d "$1" || $(id -u) == 0 ]]; then
  echo 'Usage (non-root): bash scripts/tests/run-local-seo.sh <postgres-bin-directory>' >&2
  exit 2
fi
bin=$(realpath -- "$1")
for executable in initdb pg_ctl postgres; do [[ -x "$bin/$executable" ]]; done
cd -- "$(dirname -- "$0")/../.."
for envfile in .env .env.local .env.production .env.production.local; do
  if [[ -e "$envfile" || -L "$envfile" ]]; then
    echo 'SEO smoke requires an isolated checkout without dotenv files' >&2
    exit 2
  fi
done
[[ -f .next/BUILD_ID ]] || { echo 'Run the offline hosted build first' >&2; exit 2; }
port=${SEO_SMOKE_PORT:-3221}
[[ "$port" =~ ^[1-9][0-9]{3,4}$ ]] && (( port >= 1024 && port <= 65535 )) || exit 2
work=$(mktemp -d /tmp/karixo-seo-ci.XXXXXXXX)
app_pid=
clean() { env -i PATH="$PATH" HOME="$work/home" LC_ALL=C LD_LIBRARY_PATH="${LD_LIBRARY_PATH:-}" "$@"; }
cleanup() {
  local code=$?
  if [[ -n "$app_pid" ]]; then kill "$app_pid" 2>/dev/null || true; wait "$app_pid" 2>/dev/null || true; fi
  if [[ -f "$work/db/postmaster.pid" ]]; then clean "$bin/pg_ctl" -D "$work/db" -w -t 10 -m fast stop >/dev/null; fi
  if ((code != 0)) && [[ -f "$work/next.log" ]]; then tail -40 "$work/next.log" >&2; fi
  rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -m 700 "$work/sock" "$work/home"
clean "$bin/initdb" -D "$work/db" -U seo_test --auth=trust --no-locale --encoding=UTF8 >/dev/null
clean "$bin/pg_ctl" -D "$work/db" -l "$work/pg.log" -w -t 20 \
  -o "-c listen_addresses='' -c unix_socket_directories=$work/sock -c unix_socket_permissions=0700" start >/dev/null
dsn="postgresql://seo_test@localhost/postgres?host=$work/sock"
# Migration 0062 refuses to run without the least-privilege runtime login that
# a deployment provisions out of band. This private cluster owns that role.
clean PGHOST="$work/sock" node --input-type=module <<'JS'
import pg from 'pg';
const db = new pg.Client({ user: 'seo_test', database: 'postgres' });
await db.connect();
try {
  await db.query("CREATE ROLE karixo_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT");
} finally { await db.end(); }
JS
clean DATABASE_URL="$dsn" node scripts/migrate.mjs > "$work/migrate.log" 2>&1 || { tail -30 "$work/migrate.log"; exit 1; }
clean DATABASE_URL="$dsn" node --input-type=module <<'JS'
import pg from 'pg';
import { readFileSync } from 'node:fs';
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try { await db.query(readFileSync('scripts/tests/seo-fixture.sql', 'utf8')); } finally { await db.end(); }
JS
# Probe port availability first; do not attach to another app or remote target.
clean node --input-type=module - "$port" <<'JS'
import { createServer } from 'node:net';
const port = Number(process.argv[2]);
const listener = createServer().listen(port, '127.0.0.1');
listener.on('listening', () => listener.close());
JS
env -i PATH="$PATH" HOME="$work/home" LC_ALL=C LD_LIBRARY_PATH="${LD_LIBRARY_PATH:-}" \
  CONTEXT=deploy-preview DATABASE_URL="$dsn" DATABASE_SSL=false NEXT_TELEMETRY_DISABLED=1 \
  node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port "$port" > "$work/next.log" 2>&1 &
app_pid=$!
clean node --input-type=module - "$port" "$app_pid" <<'JS'
import { setTimeout } from 'node:timers/promises';
const [port, pid] = process.argv.slice(2).map(Number);
for (let attempt = 0; attempt < 100; attempt++) {
  process.kill(pid, 0);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/robots.txt`, { signal: AbortSignal.timeout(200), redirect: 'manual' });
    await response.body?.cancel();
    if (response.ok) process.exit(0);
  } catch { /* Next is still starting. */ }
  await setTimeout(250);
}
throw new Error('Loopback server did not start');
JS
clean SEO_SMOKE_PORT="$port" SEO_SMOKE_SUPPLY=1 SEO_SMOKE_HOSTED_PREVIEW="${SEO_SMOKE_HOSTED_PREVIEW:-1}" \
  node --import tsx scripts/tests/seo-http-smoke.ts
