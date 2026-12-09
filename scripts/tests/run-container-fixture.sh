#!/usr/bin/env bash
# Linux CI Docker only. All DSNs, marker, CA and object names are generated locally.
set -euo pipefail
umask 077
[[ $# == 1 && -d $1 && $(id -u) != 0 && -z ${DATABASE_URL:-}${MIGRATION_DATABASE_URL:-} ]]
bin=$(realpath "$1")
phase=setup
work=$(mktemp -d /tmp/karixo-containers.XXXXXXXX)
name="${work##*/}"
web="$name-web"; worker="$name-worker"
clean() { env -i PATH="$PATH" HOME="$work" LC_ALL=C LD_LIBRARY_PATH="${LD_LIBRARY_PATH:-}" "$@"; }
finish() {
  local code=$?
  if ((code)); then
    printf '::error title=Managed isolated runtime fixture::failure in %s (exit %s)\n' "$phase" "$code"
    docker logs --tail 25 "$web" 2>/dev/null || true; docker logs --tail 25 "$worker" 2>/dev/null || true
    if [[ "$phase" == web_liveness ]]; then
      printf 'web_liveness_debug %s\n' "$(cat "$work/liveness-debug.txt" 2>/dev/null || echo 'no response captured')"
      docker inspect --format 'web_state={{json .State}}' "$web" 2>/dev/null || true
    fi
  fi
  docker rm -f "$web" "$worker" "$name-refused" >/dev/null 2>&1 || true
  [[ ! -f "$work/db/postmaster.pid" ]] || clean "$bin/pg_ctl" -D "$work/db" -m fast -w stop >/dev/null
  rm -rf -- "$work"
}
trap finish EXIT
mkdir -m 700 "$work/sock"
ports=$(clean node --input-type=module -e 'import {createServer} from "node:net"; const ss=Array.from({length:2},()=>createServer()); await Promise.all(ss.map(s=>new Promise(r=>s.listen(0,"127.0.0.1",r)))); console.log(ss.map(s=>s.address().port).join(" ")); ss.forEach(s=>s.close());')
read -r pgport webport <<< "$ports"
secret() { clean node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))'; }
webpass=$(secret); workerpass=$(secret); rls_secret=$(secret)
marker=$(clean node -e 'console.log(require("node:crypto").randomUUID())')
clean openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=pg.fixture.invalid \
  -addext basicConstraints=critical,CA:TRUE -addext subjectAltName=DNS:pg.fixture.invalid -keyout "$work/key.pem" -out "$work/cert.pem" >/dev/null 2>&1
chmod 644 "$work/cert.pem"
clean "$bin/initdb" -D "$work/db" -U fixture_owner --auth-local=trust --auth-host=scram-sha-256 --no-locale --encoding=UTF8 >/dev/null
cat > "$work/db/pg_hba.conf" <<'CONF'
local all fixture_owner trust
hostssl postgres karixo_runtime,fixture_worker 127.0.0.1/32 scram-sha-256
CONF
phase=postgres_start
clean "$bin/pg_ctl" -D "$work/db" -l "$work/postgres.log" -w -t 20 \
  -o "-c listen_addresses=127.0.0.1 -c port=$pgport -c unix_socket_directories=$work/sock -c unix_socket_permissions=0700 -c ssl=on -c ssl_cert_file=$work/cert.pem -c ssl_key_file=$work/key.pem" start >/dev/null
phase=postgres_migrations
# Migration 0062 refuses to run without the least-privilege runtime login that
# a deployment provisions out of band. This private cluster owns that role.
clean PGHOST="$work/sock" PGPORT="$pgport" node --input-type=module <<'JS'
import pg from 'pg';
// This cluster listens on a random port, so the socket name is not the default.
const db = new pg.Client({ user: 'fixture_owner', database: 'postgres', port: Number(process.env.PGPORT) });
await db.connect();
try {
  await db.query("CREATE ROLE karixo_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT");
} finally { await db.end(); }
JS
clean DATABASE_URL="postgresql://fixture_owner@localhost:$pgport/postgres?host=$work/sock&sslmode=disable" PGPORT="$pgport" node scripts/migrate.mjs > "$work/migrate.log" 2>&1 || { tail -25 "$work/migrate.log"; exit 1; }
phase=postgres_fixture_grants
clean FIXTURE_DIR="$work" FIXTURE_PORT="$pgport" FIXTURE_WEB="$webpass" FIXTURE_WORKER="$workerpass" FIXTURE_MARKER="$marker" FIXTURE_RLS_SECRET="$rls_secret" node --input-type=module <<'JS'
import pg from 'pg';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {FIXTURE_DIR, FIXTURE_PORT, FIXTURE_WEB, FIXTURE_WORKER, FIXTURE_MARKER, FIXTURE_RLS_SECRET}=process.env;
assert.match(FIXTURE_WEB,/^[0-9a-f]{64}$/); assert.match(FIXTURE_WORKER,/^[0-9a-f]{64}$/);
const db=new pg.Client({host:FIXTURE_DIR+'/sock',port:Number(FIXTURE_PORT),database:'postgres',user:'fixture_owner'});
await db.connect();
try {
  assert.equal((await db.query('SELECT inet_server_addr() IS NULL AS isolated')).rows[0].isolated,true);
  await db.query(`CREATE ROLE karixo_worker NOLOGIN; CREATE ROLE fixture_worker LOGIN PASSWORD '${FIXTURE_WORKER}' IN ROLE karixo_worker;
    -- Production Web connects as the exact karixo_runtime role accepted by
    -- runtimePgConfig; a separate member login is intentionally not equivalent.
    ALTER ROLE karixo_runtime LOGIN PASSWORD '${FIXTURE_WEB}';
    GRANT SELECT ON public.users, public.sessions, public.rate_limit_buckets,
      public.payments, public.scheduled_runs, public.release_worker_heartbeat TO karixo_runtime;`);
  await db.query(`INSERT INTO karixo_ops.managed_target(target_id,database_oid)
    SELECT $1,oid FROM pg_database WHERE datname=current_database()`,[FIXTURE_MARKER]);
  await db.query(`INSERT INTO karixo_private.rls_signing_key(singleton,secret) VALUES(true,$1)
    ON CONFLICT(singleton) DO UPDATE SET secret=excluded.secret,updated_at=now()`,[Buffer.from(FIXTURE_RLS_SECRET,'hex')]);
  for (const s of readFileSync('drizzle/pending/0043_platform_schema_health.sql','utf8').split('--> statement-breakpoint')) if(s.trim()) await db.query(s);
  await db.query(readFileSync('deploy/runflare/worker-grants.sql','utf8'));
  await db.query(`INSERT INTO otp_challenges(phone,purpose,code_hash,created_at,expires_at)
    VALUES ('09000000091','login',repeat('f',64),now()-interval '3 days',now()-interval '2 days')`);
} finally {await db.end();}
JS
cat > "$work/common.env" <<CONF
DATABASE_SSL=verify-full
DATABASE_RLS_CONTEXT_ENABLED=true
DATABASE_RLS_CONTEXT_SECRET=$rls_secret
NODE_EXTRA_CA_CERTS=/run/fixture-ca.pem
KARIXO_MANAGED_TARGET_ID=$marker
KARIXO_MANAGED_TARGET_ENDPOINT=pg.fixture.invalid:$pgport
KARIXO_DEPLOYMENT_ENV=staging
CONF
cat "$work/common.env" > "$work/web.env"
cat >> "$work/web.env" <<CONF
DATABASE_URL=postgresql://karixo_runtime:$webpass@pg.fixture.invalid:$pgport/postgres
PORT=$webport
STORAGE_PROVIDER=s3
KARIXO_S3_ENDPOINT=https://objects.fixture.invalid
KARIXO_CLAMD_HOST=clamd.fixture.invalid
WEB_AUTHN_ORIGIN=https://fixture.invalid
WEB_AUTHN_RP_ID=fixture.invalid
AUTH_PASSWORD_PEPPER=fixture-only-password-pepper
OTP_HMAC_SECRET=fixture-only-hmac-secret-for-testing
KARIXO_API_LOGGING=true
KARIXO_API_LOG_SAMPLE_BPS=10000
CONF
cat "$work/common.env" > "$work/worker.env"
printf 'DATABASE_URL=postgresql://fixture_worker:%s@pg.fixture.invalid:%s/postgres\n' "$workerpass" "$pgport" >> "$work/worker.env"
options=(--network host --add-host pg.fixture.invalid:127.0.0.1 --mount "type=bind,source=$work/cert.pem,target=/run/fixture-ca.pem,readonly")
phase=missing_auth_configuration_refusal
grep -v '^WEB_AUTHN_ORIGIN=' "$work/web.env" > "$work/web-missing-auth.env"
status=0
timeout 15s docker run --rm --name "$name-refused" "${options[@]}" --env-file "$work/web-missing-auth.env" karixo-web:ci > "$work/web-refusal.log" 2>&1 || status=$?
[[ "$status" == 2 ]] && grep -Fq 'startup_blocked' "$work/web-refusal.log"
phase=start_images
docker run -d --name "$web" "${options[@]}" --env-file "$work/web.env" karixo-web:ci >/dev/null
docker run -d --name "$worker" "${options[@]}" --env-file "$work/worker.env" karixo-worker:ci >/dev/null
await() { local i; for i in {1..45}; do if "$@"; then return 0; fi; sleep 1; done; return 1; }
get() {
  local status body curl_error
  status=$(curl --silent --show-error --max-time 2 --noproxy '*' -o "$work/response" -w '%{http_code}' \
    "http://127.0.0.1:$webport$1" 2>"$work/curl-error.log") || status=curl-error
  body=$(head -c 256 "$work/response" 2>/dev/null | tr '\n\r' ' ')
  curl_error=$(head -c 256 "$work/curl-error.log" 2>/dev/null | tr '\n\r' ' ')
  printf 'status=%s body=%q curl=%q\n' "$status" "$body" "$curl_error" > "$work/liveness-debug.txt"
  [[ "$status" == 200 ]] && grep -Fq '"ok":true' "$work/response"
}
phase=web_liveness
await get /api/live
phase=web_readiness
await get /api/health
phase=web_private_health
[[ $(curl -s --noproxy '*' -o /dev/null -w '%{http_code}' "http://127.0.0.1:$webport/api/health/dependencies") == 404 ]]
audit() {
  clean FIXTURE_DIR="$work" FIXTURE_PORT="$pgport" node --input-type=module <<'JS'
import pg from 'pg';
const db=new pg.Client({host:process.env.FIXTURE_DIR+'/sock',port:Number(process.env.FIXTURE_PORT),database:'postgres',user:'fixture_owner'});
await db.connect();
try {
  const {rows:[row]}=await db.query(`SELECT (SELECT count(*) FROM release_jobs WHERE status='succeeded')=6 AND
    (SELECT count(*) FROM scheduled_runs WHERE trigger='worker')=6 AND EXISTS(SELECT 1 FROM release_worker_heartbeat) AND
    NOT EXISTS(SELECT 1 FROM otp_challenges WHERE phone='09000000091') AS ready,
    (SELECT extract(epoch FROM seen_at)::text FROM release_worker_heartbeat) AS beat`);
  if(!row.ready) process.exitCode=1;
  else console.log(row.beat);
} finally { await db.end(); }
JS
}
phase=worker_effects
await audit >/dev/null
old_beat=$(audit)
phase=worker_restart
docker restart --time 30 "$worker" >/dev/null
new_beat() { local current; current=$(audit) && [[ $current != "$old_beat" ]]; }
await new_beat
phase=web_metrics
docker logs "$web" 2>&1 | grep -F '"event":"api_completed","route":"health"' >/dev/null
phase=graceful_stop
docker stop --time 30 "$worker" "$web" >/dev/null
test "$(docker inspect -f '{{.State.ExitCode}}' "$worker")" = 0
docker logs "$worker" 2>&1 | grep -F '"event":"stopped"' >/dev/null
echo 'Web live/readiness and Worker effects, restart/idempotency and graceful shutdown passed against disposable verified TLS PostgreSQL.'
