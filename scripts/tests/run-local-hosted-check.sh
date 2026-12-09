#!/usr/bin/env bash
# A TLS-capable disposable PostgreSQL. No operator DSNs, no real data.
set -euo pipefail
umask 077
[[ $# == 1 && -d "$1" && $(id -u) != 0 ]] || { echo 'Usage (non-root): bash scripts/tests/run-local-hosted-check.sh <postgres-bin-directory>' >&2; exit 2; }
bin=$(realpath -- "$1")
cd -- "$(dirname -- "$0")/../.."
work=$(mktemp -d /tmp/karixo-release.XXXXXXXX)
clean() { env -i PATH="$PATH" HOME="$work" LC_ALL=C LD_LIBRARY_PATH="${LD_LIBRARY_PATH:-}" "$@"; }
cleanup() {
  if [[ -f "$work/data/postmaster.pid" ]] && ! clean "$bin/pg_ctl" -D "$work/data" -w -t 10 -m fast stop >/dev/null; then
    echo 'Cannot stop disposable PostgreSQL; workspace retained.' >&2
    return 1
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -m 700 "$work/sock"
port=$(clean node -e 'const s = require("node:net").createServer(); s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
password=$(clean node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')
id=$(clean node -e 'console.log(require("node:crypto").randomUUID())')
other_id=$(clean node -e 'console.log(require("node:crypto").randomUUID())')
clean openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=127.0.0.1 \
  -addext subjectAltName=DNS:localhost,IP:127.0.0.1 -keyout "$work/key.pem" -out "$work/cert.pem" > /dev/null 2>&1
clean "$bin/initdb" -D "$work/data" -U karixo_release_admin --auth-local=trust --auth-host=scram-sha-256 --no-locale --encoding=UTF8 > /dev/null
cat > "$work/data/pg_hba.conf" <<'CONF'
local all karixo_release_admin trust
hostssl postgres karixo_release_runtime 127.0.0.1/32 scram-sha-256
CONF
clean "$bin/pg_ctl" -D "$work/data" -l "$work/pg.log" -w -t 15 \
  -o "-c listen_addresses=127.0.0.1 -c port=$port -c unix_socket_directories=$work/sock -c unix_socket_permissions=0700 -c ssl=on -c ssl_cert_file=$work/cert.pem -c ssl_key_file=$work/key.pem" start >/dev/null
clean FIXTURE_SOCKET="$work/sock" FIXTURE_PORT="$port" FIXTURE_PASSWORD="$password" FIXTURE_ID="$id" node --input-type=module <<'JS'
import pg from 'pg';
import assert from 'node:assert/strict';
const { FIXTURE_SOCKET, FIXTURE_PORT, FIXTURE_PASSWORD, FIXTURE_ID } = process.env;
assert.match(FIXTURE_PASSWORD, /^[a-f0-9]{64}$/);
const client = new pg.Client({database:'postgres',host:FIXTURE_SOCKET,port:Number(FIXTURE_PORT),user:'karixo_release_admin'});
await client.connect();
try {
  assert.equal((await client.query('SELECT inet_server_addr() IS NULL AS local')).rows[0].local, true);
  await client.query(`CREATE ROLE karixo_release_runtime LOGIN PASSWORD '${FIXTURE_PASSWORD}';
    CREATE SCHEMA karixo_ops;
    CREATE TABLE karixo_ops.managed_target(singleton bool, target_id uuid, database_oid oid);
    GRANT USAGE ON SCHEMA karixo_ops TO karixo_release_runtime;
    GRANT SELECT ON karixo_ops.managed_target TO karixo_release_runtime;`);
  await client.query(`INSERT INTO karixo_ops.managed_target SELECT true,$1,oid FROM pg_catalog.pg_database WHERE datname='postgres'`, [FIXTURE_ID]);
} finally { await client.end(); }
JS
attempt() {
  local wanted=$1 marker=$2 ca=$3
  if clean CONTEXT=production DATABASE_SSL=verify-full NODE_EXTRA_CA_CERTS="$ca" \
    DATABASE_URL="postgresql://karixo_release_runtime:$password@127.0.0.1:$port/postgres" \
    KARIXO_MANAGED_TARGET_ID="$marker" KARIXO_MANAGED_TARGET_ENDPOINT="127.0.0.1:$port" \
    WEB_AUTHN_ORIGIN=https://stage.invalid NEXT_PUBLIC_SITE_URL=https://stage.invalid WEB_AUTHN_RP_ID=stage.invalid \
    AUTH_PASSWORD_PEPPER=fixture-only-password-pepper OTP_HMAC_SECRET=fixture-only-otp-secret-is-long-enough \
    node --import tsx scripts/hosted-build.mjs --check > "$work/check.log" 2>&1; then
    echo 'A deliberately blocked release check unexpectedly passed.' >&2; exit 1
  fi
  grep -Fq -- "$wanted" "$work/check.log" || { cat "$work/check.log" >&2; exit 1; }
}
attempt 'MANAGED_RELEASE_CHECK_FAILED' "$id" ''
attempt 'MANAGED_TARGET_REFUSED' "$other_id" "$work/cert.pem"
attempt 'LEDGER_MISSING' "$id" "$work/cert.pem"
clean FIXTURE_SOCKET="$work/sock" FIXTURE_PORT="$port" node --input-type=module <<'JS'
import pg from 'pg';
import assert from 'node:assert/strict';
const client = new pg.Client({database:'postgres',host:process.env.FIXTURE_SOCKET,port:Number(process.env.FIXTURE_PORT),user:'karixo_release_admin'});
await client.connect();
try { assert.equal((await client.query("SELECT to_regclass('public._karixo_migrations') AS ledger")).rows[0].ledger, null); }
finally { await client.end(); }
JS
printf '%s\n' 'Hosted gate: verified TLS is required, wrong target is refused, no ledger is created.'

capture() {
  local marker=$1 endpoint=$2 ca=$3
  clean BACKUP_DATABASE_URL="postgresql://karixo_release_runtime:$password@127.0.0.1:$port/postgres" \
    KARIXO_ALLOW_BACKUP_CAPTURE=YES KARIXO_BACKUP_ROLE=karixo_release_runtime \
    KARIXO_MANAGED_TARGET_ID="$marker" KARIXO_MANAGED_TARGET_ENDPOINT="$endpoint" NODE_EXTRA_CA_CERTS="$ca" \
    node scripts/capture-postgres-backup.mjs > "$work/capture.log" 2>&1
}
refuse_capture() {
  local phase=$1; shift
  if capture "$@"; then echo 'Expected backup refusal' >&2; exit 1; fi
  grep -Fq "\"phase\":\"$phase\"" "$work/capture.log" || { cat "$work/capture.log" >&2; exit 1; }
}
refuse_capture configuration "$id" "127.0.0.1:$((port - 1))" "$work/cert.pem"
refuse_capture configuration "$id" "127.0.0.1:$port" ''
refuse_capture target "$other_id" "127.0.0.1:$port" "$work/cert.pem"
clean FIXTURE_SOCKET="$work/sock" FIXTURE_PORT="$port" node --input-type=module <<'JS'
import pg from 'pg';
const client = new pg.Client({database:'postgres',host:process.env.FIXTURE_SOCKET,port:Number(process.env.FIXTURE_PORT),user:'karixo_release_admin'});
await client.connect();
try { await client.query('GRANT UPDATE ON karixo_ops.managed_target TO karixo_release_runtime'); }
finally { await client.end(); }
JS
refuse_capture target "$id" "127.0.0.1:$port" "$work/cert.pem"
printf '%s\n' 'Backup capture gate: independent endpoint, CA, marker and read-only privileges enforced.'
