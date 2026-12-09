#!/usr/bin/env bash
# Creates and removes throwaway PostgreSQL clusters and an offline object fixture.
set -euo pipefail
umask 077
[[ $# == 1 && -d "$1" && $(id -u) != 0 ]] || { echo 'Usage (non-root): bash scripts/tests/run-synthetic-recovery.sh <postgres-bin-directory>' >&2; exit 2; }
cd -- "$(dirname -- "$0")/../.."
bin=$(realpath -- "$1")
for executable in initdb pg_ctl postgres; do [[ -x "$bin/$executable" ]]; done
# No configured endpoints, session keys, PG* variables, or credentials are inherited.
clean() { env -i PATH="$PATH" HOME="$work" LC_ALL=C LD_LIBRARY_PATH="${LD_LIBRARY_PATH:-}" "$@"; }
work=$(mktemp -d /tmp/karixo-recovery.XXXXXXXX)
stop() { clean "$bin/pg_ctl" -D "$1" -w -t 10 -m fast stop >/dev/null 2>&1; }
cleanup() {
  local result=$?
  for cluster in source restored latest; do
    if [[ -f "$work/$cluster/postmaster.pid" ]] && ! stop "$work/$cluster"; then
      echo 'Could not stop an isolated cluster; private workspace retained.' >&2
      exit 1
    fi
  done
  if (( result != 0 )); then
    echo 'Synthetic recovery failed. Tail of isolated PostgreSQL logs:' >&2
    for log in "$work/"{source,restored,latest}.log; do [[ ! -f "$log" ]] || tail -12 -- "$log" >&2; done
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -m 700 "$work/"{src-sock,dst-sock,late-sock,archive,bundle,files}
start() {
  local cluster=$1 socket=$2
  clean "$bin/pg_ctl" -D "$work/$cluster" -l "$work/$cluster.log" -w -t 20 \
    -o "-c listen_addresses='' -c port=5432 -c unix_socket_directories=$work/$socket -c unix_socket_permissions=0700" start >/dev/null
}
fixture() { clean node --import tsx scripts/tests/synthetic-recovery-fixture.ts "$1" "$work"; }

clean "$bin/initdb" -D "$work/source" -U karixo_recovery --auth=trust --no-locale --encoding=UTF8 > "$work/init.log" 2>&1
# The only trusted connections are via sockets in this 0700 sandbox. TCP is disabled even on restart.
cat >> "$work/source/postgresql.conf" <<CONF
listen_addresses = ''
wal_level = replica
archive_mode = on
archive_command = 'test ! -f $work/archive/%f && cp %p $work/archive/%f'
CONF
start source src-sock
# Migration 0062 refuses to run without the least-privilege runtime login that
# a deployment provisions out of band. This private cluster owns that role.
clean PGHOST="$work/src-sock" node --input-type=module <<'JS'
import pg from 'pg';
const db = new pg.Client({ user: 'karixo_recovery', database: 'postgres' });
await db.connect();
try {
  await db.query("CREATE ROLE karixo_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT");
} finally { await db.end(); }
JS
clean DATABASE_URL="postgresql://karixo_recovery@localhost/postgres?host=$work/src-sock" node scripts/migrate.mjs > "$work/migrate.log" 2>&1 || { tail -12 "$work/migrate.log" >&2; exit 1; }
stop "$work/source"
tar -C "$work/source" -cf "$work/bundle/base.tar" .
start source src-sock
fixture seed
# The post-target deletion is confirmed on the source and archived too: absence of
# newer WAL cannot explain why the original record survives in the recovery.
fixture damage
stop "$work/source"
tar -C "$work/archive" -cf "$work/bundle/wal.tar" .
pin=$(fixture manifest)
clean node scripts/verify-restore-artifacts.mjs "$work/bundle" "$work/manifest.json" "$pin"
mkdir -m 700 "$work/"{restored,latest,restore-wal,restored-objects}
tar -xf "$work/bundle/wal.tar" -C "$work/restore-wal"
fixture restore-object
replay() {
  local cluster=$1 socket=$2 target=$3
  tar -xf "$work/bundle/base.tar" -C "$work/$cluster"
  cat >> "$work/$cluster/postgresql.conf" <<CONF
archive_mode = off
restore_command = 'cp $work/restore-wal/%f %p'
recovery_target_name = '$target'
recovery_target_timeline = 'current'
recovery_target_action = 'promote'
CONF
  touch "$work/$cluster/recovery.signal"
  start "$cluster" "$socket"
}
replay restored dst-sock karixo_before_synthetic_delete
fixture verify
stop "$work/restored"
replay latest late-sock karixo_after_synthetic_delete
fixture verify-late
# PostgreSQL must report the exact stopping points, not just a consistent startup.
grep -q 'recovery stopping at restore point "karixo_before_synthetic_delete"' "$work/restored.log"
grep -q 'recovery stopping at restore point "karixo_after_synthetic_delete"' "$work/latest.log"
echo 'Synthetic recovery passed: two archived WAL targets straddling deletion, exact object bytes, and restored chat authorization. No managed RPO/RTO measured.'
