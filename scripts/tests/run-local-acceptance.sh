#!/usr/bin/env bash
# Local integration runner: fresh private PostgreSQL; never uses operator DSNs.
set -euo pipefail
umask 077
if [[ $# -lt 2 || ! -d "$1" || $(id -u) == 0 ]]; then
  echo 'Usage (non-root): bash scripts/tests/run-local-acceptance.sh <postgres-bin-directory> <active|candidate|browser|disposable|rls> [optional browser project: chromium|firefox|webkit]' >&2
  exit 2
fi
bin=$(realpath -- "$1")
mode=$2
shift 2
case "$mode" in active|candidate|browser|disposable|rls) ;; *) exit 2 ;; esac
if [[ "$mode" == browser ]]; then
  [[ $# -le 1 ]] || exit 2
  project=${1:-chromium}
  case "$project" in chromium|firefox|webkit) ;; *) exit 2 ;; esac
else
  [[ $# == 0 ]] || exit 2
fi
# Prevent use of a remote/reusable webServer or PATH that depends on fixture HOME.
for executable in initdb pg_ctl postgres; do [[ -x "$bin/$executable" ]]; done
cd -- "$(dirname -- "$0")/../.."
# Next's browser build/start auto-loads dotenv files independently of the
# environment. Require a clean worktree for this command; do not rename or read secrets.
if [[ "$mode" == browser ]]; then
  for envfile in .env .env.local .env.production .env.production.local; do
    if [[ -e "$envfile" || -L "$envfile" ]]; then
      echo 'Use a clean checkout without dotenv files for isolated browser tests.' >&2
      exit 2
    fi
  done
fi
if [[ "$mode" == disposable ]]; then
  work=$(mktemp -d /tmp/karixo-pg.XXXXXXXX)
  role=karixo_test
else
  work=$(mktemp -d /tmp/karixo-qa.XXXXXXXX)
  role=karixo_qa
fi
clean() { env -i PATH="$PATH" HOME="$work/home" LC_ALL=C LD_LIBRARY_PATH="${LD_LIBRARY_PATH:-}" "$@"; }
cleanup() {
  local code=$?
  if [[ -f "$work/data/postmaster.pid" ]] && ! clean "$bin/pg_ctl" -D "$work/data" -w -t 10 -m fast stop >/dev/null; then
    echo 'Could not stop the isolated postgres process; workspace retained.' >&2
    exit 1
  fi
  if ((code != 0)); then echo "Local acceptance ($mode) failed (exit $code)" >&2; fi
  rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -m 700 "$work/home" "$work/sock"
rls_secret=$(openssl rand -hex 32)
clean "$bin/initdb" -D "$work/data" -U "$role" --auth=trust --no-locale --encoding=UTF8 >/dev/null
clean "$bin/pg_ctl" -D "$work/data" -l "$work/pg.log" -w -t 20 \
  -o "-c listen_addresses='' -c unix_socket_directories=$work/sock -c unix_socket_permissions=0700" start >/dev/null
# Migration 0062 requires the isolated runtime role before applying the RBAC
# contract. Create it only in this private, socket-only cluster.
clean PGHOST="$work/sock" KARIXO_LOCAL_ROLE="$role" node --input-type=module <<'JS'
import pg from 'pg';
import { strict as assert } from 'node:assert';
const db = new pg.Client({user:process.env.KARIXO_LOCAL_ROLE,database:'postgres'});
await db.connect();
try {
  const {rows:[row]}=await db.query("SELECT inet_server_addr() IS NULL AS unix,current_setting('listen_addresses') AS listen");
  assert.deepEqual(row,{unix:true,listen:''});
  await db.query("CREATE ROLE karixo_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT");
} finally { await db.end(); }
JS
url() { printf 'postgresql://%s@localhost/%s?host=%s/sock' "$role" "$1" "$work"; }
migrate() {
  clean DATABASE_URL="$(url "$1")" node scripts/migrate.mjs > "$work/migrate.log" 2>&1 || { tail -25 "$work/migrate.log" >&2; exit 1; }
  clean DATABASE_URL="$(url "$1")" KARIXO_TEST_RLS_SECRET="$rls_secret" node --input-type=module <<'JS'
import pg from 'pg';
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  await db.query(`INSERT INTO karixo_private.rls_signing_key(singleton,secret) VALUES(true,$1)
    ON CONFLICT(singleton) DO UPDATE SET secret=excluded.secret,updated_at=now()`, [Buffer.from(process.env.KARIXO_TEST_RLS_SECRET,'hex')]);
} finally { await db.end(); }
JS
}
if [[ "$mode" == rls ]]; then
  # This isolated fixture mirrors the role ownership and runtime/authenticated
  # boundary expected by the PostgreSQL RLS integration test.
  clean PGHOST="$work/sock" node --input-type=module <<'JS'
import pg from 'pg';
import { strict as assert } from 'node:assert';
const admin = new pg.Client({user:'karixo_qa',database:'postgres'});
await admin.connect();
try {
  const {rows:[row]} = await admin.query("SELECT current_user AS role, inet_server_addr() IS NULL AS unix, current_setting('listen_addresses') AS listen");
  assert.deepEqual(row,{role:'karixo_qa',unix:true,listen:''});
  await admin.query("CREATE ROLE karixo_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT");
  await admin.query("CREATE ROLE authenticated NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT");
  await admin.query("CREATE ROLE karixo_backend_api NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT");
  await admin.query("CREATE ROLE karixo_identity_job NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT");
  await admin.query("CREATE ROLE karixo_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT");
  await admin.query("CREATE DATABASE karixo_security_test OWNER karixo_migrator");
} finally { await admin.end(); }
const db = new pg.Client({user:'karixo_qa',database:'karixo_security_test'});
await db.connect();
try { await db.query("ALTER SCHEMA public OWNER TO karixo_migrator"); } finally { await db.end(); }
JS
  rls_migrator_url="postgresql://karixo_migrator@localhost/karixo_security_test?host=$work/sock"
  clean NODE_ENV=test DATABASE_URL="$rls_migrator_url" node scripts/migrate.mjs > "$work/migrate.log" 2>&1 || { tail -25 "$work/migrate.log" >&2; exit 1; }
  clean PGHOST="$work/sock" node --input-type=module <<'JS'
import { readFileSync } from 'node:fs';
import pg from 'pg';
const db = new pg.Client({ user: 'karixo_qa', database: 'karixo_security_test' });
await db.connect();
try {
  for (let pass = 0; pass < 2; pass++) {
    for (const tag of ['0048_chat_participant_state', '0049_chat_upload_reservations']) {
      const source = readFileSync(`drizzle/pending/${tag}.sql`, 'utf8');
      for (const statement of source.split('--> statement-breakpoint')) {
        if (statement.trim()) await db.query(statement);
      }
    }
  }
} finally { await db.end(); }
JS
  clean env \
    KARIXO_RLS_TEST_ADMIN_DATABASE_URL="postgresql://karixo_qa@localhost/karixo_security_test?host=$work/sock" \
    KARIXO_RLS_TEST_RUNTIME_DATABASE_URL="postgresql://karixo_runtime@localhost/karixo_security_test?host=$work/sock" \
    KARIXO_RLS_TEST_SECRET="$rls_secret" \
    node --import tsx --test scripts/tests/realtime-rbac.integration.test.mjs scripts/tests/rls-identity-disposable.test.mjs
  clean env \
    KARIXO_RLS_TEST_ADMIN_DATABASE_URL="postgresql://karixo_qa@localhost/karixo_security_test?host=$work/sock" \
    KARIXO_RLS_TEST_SECRET="$rls_secret" \
    node --input-type=module <<'JS'
import pg from 'pg';
const db = new pg.Client({ connectionString: process.env.KARIXO_RLS_TEST_ADMIN_DATABASE_URL });
await db.connect();
try {
  await db.query(`INSERT INTO karixo_private.rls_signing_key(singleton,secret) VALUES(true,$1)
    ON CONFLICT(singleton) DO UPDATE SET secret=excluded.secret,updated_at=now()`,
    [Buffer.from(process.env.KARIXO_RLS_TEST_SECRET,'hex')]);
} finally { await db.end(); }
JS
  clean env \
    KARIXO_RLS_TEST_ADMIN_DATABASE_URL="postgresql://karixo_qa@localhost/karixo_security_test?host=$work/sock" \
    KARIXO_RLS_TEST_RUNTIME_DATABASE_URL="postgresql://karixo_runtime@localhost/karixo_security_test?host=$work/sock" \
    KARIXO_RLS_TEST_SECRET="$rls_secret" \
    node --import tsx scripts/tests/service-booking-http-disposable.mjs
  exit
fi
if [[ "$mode" == disposable ]]; then
  dbs=(karixo_disposable karixo_worker_suite karixo_payable_writes_suite karixo_terminal_shadow_suite karixo_payout_shadow_suite karixo_capture_shadow_suite karixo_chat_payment_suite karixo_dispute_finance_suite karixo_payable_baseline_suite karixo_booking_preview_suite karixo_report_access_suite karixo_audit_append_only_suite)
  clean PGHOST="$work/sock" node --input-type=module - "${dbs[@]}" <<'JS'
import pg from 'pg';
import { strict as assert } from 'node:assert';
const db = new pg.Client({user:'karixo_test',database:'postgres'});
await db.connect();
try {
  const {rows: [row]} = await db.query("SELECT current_user AS role, inet_server_addr() IS NULL AS unix, current_setting('listen_addresses') AS listen");
  assert.deepEqual(row, {role:'karixo_test', unix:true, listen:''});
  for (const name of process.argv.slice(2)) {
    assert.match(name, /^karixo_[a-z_]+$/);
    await db.query(`CREATE DATABASE ${name}`);
  }
} finally { await db.end(); }
JS
  for database in "${dbs[@]}"; do migrate "$database"; done
  clean NODE_ENV=test DATABASE_RLS_CONTEXT_ENABLED=true DATABASE_RLS_CONTEXT_SECRET="$rls_secret" KARIXO_DISPOSABLE_TEST_SOCKET="$work/sock" node --import tsx --test scripts/tests/*-disposable.test.ts
  exit
fi
migrate postgres
site_url=http://localhost:3100
tls_dir=
if [[ "$mode" == browser && ( "$project" == webkit || "$project" == firefox || "${KARIXO_E2E_TLS_PROBE:-}" == 1 ) ]]; then
  site_url=https://localhost:3443
  tls_dir=$work
  clean openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost \
    -addext subjectAltName=DNS:localhost -keyout "$work/browser-key.pem" -out "$work/browser-cert.pem" > /dev/null 2>&1
fi
# The browser fixture runs the real Web configuration, and production startup
# refuses to serve the payment/chat/notification RLS migrations without the
# transaction-bound identity adapter. Without this flag the browser run would
# exercise unsigned fallback paths the deployed app cannot use (and its
# identity-bound writes, e.g. chat inbox notifications, would fail closed).
rls_context=()
if [[ "$mode" == browser ]]; then rls_context=(DATABASE_RLS_CONTEXT_ENABLED=true); fi
base() {
  clean DATABASE_URL="$(url postgres)" DATABASE_SSL=false DATABASE_RLS_CONTEXT_SECRET="$rls_secret" NEXT_TELEMETRY_DISABLED=1 \
    ${rls_context[@]+"${rls_context[@]}"} \
    NEXT_PUBLIC_SITE_URL="$site_url" NEXT_PUBLIC_API_URL=/api NEXT_PUBLIC_USE_MOCK_API=true \
    OTP_PROVIDER=melipayamak PAYMENT_GATEWAY=mock STORAGE_PROVIDER=mock BANK_PROVIDER=mock \
    NOTIFICATION_CHANNELS=in_app RATE_LIMIT_BACKEND=postgres DATABASE_POOL_MAX="${KARIXO_FIXTURE_POOL_MAX:-10}" "$@"
}
base node --import tsx src/db/seed-db.ts > "$work/seed.log" 2>&1 || { tail -25 "$work/seed.log" >&2; exit 1; }
if [[ "$mode" == candidate || "$mode" == browser ]]; then
  # This Unix-socket database belongs to this script, never a deployment target.
  clean PGHOST="$work/sock" node --input-type=module - "$mode" <<'JS'
import {readFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';
import pg from 'pg';
import {verifyCandidateIndexes} from './scripts/candidate-indexes.mjs';
const db = new pg.Client({user:'karixo_qa',database:'postgres'});
await db.connect();
try {
  const {rows: [row]} = await db.query("SELECT current_user AS role, inet_server_addr() IS NULL AS unix, current_setting('listen_addresses') AS listen");
  assert.deepEqual(row, {role:'karixo_qa', unix:true, listen:''});
  const candidates = ['0047_chat_history_indexes', '0048_chat_participant_state', '0049_chat_upload_reservations'];
  const includePlatform = process.argv[2] === 'candidate';
  if (includePlatform) candidates.unshift('0043_platform_schema_health');
  if (includePlatform) {
    await db.query('CREATE INDEX idx_messages_thread_history ON public.messages(sender_id)');
    await assert.rejects(verifyCandidateIndexes(db, {includePlatform, allowMissing: true}), /wrong definition/);
    await db.query('DROP INDEX public.idx_messages_thread_history');
  }
  await verifyCandidateIndexes(db, {includePlatform, allowMissing: true});
  for (let pass = 0; pass < 2; pass++) {
    for (const tag of candidates) {
      for (const sql of readFileSync(`drizzle/pending/${tag}.sql`, 'utf8').split('--> statement-breakpoint')) await db.query(sql);
    }
  }
  const status = await verifyCandidateIndexes(db, {includePlatform});
  assert.equal(status.present, status.expected);
  if (includePlatform) {
    await db.query("INSERT INTO public.agent_audit_logs (id, action_type, input_summary, output_summary) VALUES ('fixture-schema-health', 'fixture', 'before', 'after')");
    await db.query(readFileSync('drizzle/pending/0043_platform_schema_health.down.sql', 'utf8'));
    assert.equal((await db.query("SELECT id FROM public.agent_audit_logs WHERE id='fixture-schema-health'")).rowCount, 1);
    assert.deepEqual(await verifyCandidateIndexes(db, {includePlatform}), status);
  }
} finally { await db.end(); }
JS
fi
if [[ "$mode" == active || "$mode" == candidate ]]; then
  if [[ "$mode" == candidate ]]; then
    # Candidate mode has its own pending-migration and strict release-gate
    # rehearsal; this includes the fixture-only RBAC preservation checks.
    clean KARIXO_RBAC_TEST_SOCKET="$work/sock" node --import tsx scripts/tests/check-local-rbac.mjs
    clean KARIXO_RBAC_TEST_SOCKET="$work/sock" node scripts/tests/check-local-managed-grants.mjs
  else
    # The active application suite asserts canonical RBAC data. Reconcile only
    # the isolated fixture (insertion-only and transaction-verified), never a
    # deployment database.
    clean KARIXO_RBAC_TEST_SOCKET="$work/sock" node --import tsx scripts/sync-rbac.mjs --apply --local-test
  fi
  base NODE_ENV=test node --import tsx src/tests/run-all.ts
else
  # By default require Playwright to start its own loopback-only server; refuse
  # to attach to a running instance and never inherit E2E_BASE_URL or provider keys.
  base node --input-type=module - "$site_url" <<'JS'
import { createServer } from "node:net";
const ports = process.argv[2].startsWith("https:") ? [3100, 3443, 39876] : [3100, 39876];
for (const port of ports) {
  const s = createServer();
  await new Promise((resolve, reject) => { s.once("error", reject); s.listen(port, "127.0.0.1", resolve); });
  await new Promise(resolve => s.close(resolve));
}
JS
  hmac=$(clean node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')
  sms_secret=$(clean node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')
  base NODE_ENV=test OTP_HMAC_SECRET="$hmac" node --import tsx scripts/tests/prepare-local-browser-fixtures.ts "$work/sock" "$work/staff-totp" "$work/public-sessions"
  base CHAT_UPLOAD_QUOTA_ENABLED=true CHAT_PARTICIPANT_STATE=true npm run build:e2e
  browser_scope=()
  if [[ "${KARIXO_CHAT_LOAD_PROBE:-}" == 1 ]]; then
    browser_scope=(e2e/chat-load.spec.ts --workers=1)
  elif [[ "$project" == firefox || "$project" == webkit ]]; then
    # Keep these engines and the Next server from competing for hosted CI resources.
    browser_scope=(--workers=1)
  fi
  if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
    browser_scope+=(--reporter=list,github)
  fi
  base CHAT_UPLOAD_QUOTA_ENABLED=true CHAT_PARTICIPANT_STATE=true KARIXO_CHAT_LOAD_PROBE="${KARIXO_CHAT_LOAD_PROBE:-}" KARIXO_E2E_ISOLATED=1 KARIXO_E2E_TOTP_FILE="$work/staff-totp" KARIXO_E2E_PUBLIC_SESSIONS_FILE="$work/public-sessions" OTP_HMAC_SECRET="$hmac" \
    KARIXO_E2E_SMS_SECRET="$sms_secret" MELIPAYAMAK_USERNAME=isolated-browser-fixture MELIPAYAMAK_PASSWORD="$sms_secret" MELIPAYAMAK_PATTERN_ID=1 MELIPAYAMAK_API_URL=http://127.0.0.1:39876/send \
    E2E_BASE_URL="$site_url" KARIXO_E2E_TLS_DIR="$tls_dir" WEB_AUTHN_ORIGIN="$site_url" WEB_AUTHN_RP_ID=localhost \
    PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}" \
    PLAYWRIGHT_NO_VIDEO="${PLAYWRIGHT_NO_VIDEO:-}" PLAYWRIGHT_EXECUTABLE_PATH="${PLAYWRIGHT_EXECUTABLE_PATH:-}" \
    npm run test:e2e -- --project="$project" "${browser_scope[@]}"
fi
