#!/usr/bin/env bash
# CI only; run as postgres in the backup image with --network none and no secrets.
set -euo pipefail
umask 077
[[ $(id -u) != 0 && -z ${DATABASE_URL:-}${BACKUP_DATABASE_URL:-}${MIGRATION_DATABASE_URL:-} ]]
work=$(mktemp -d)
export HOME="$work" TMPDIR="$work" LC_ALL=C
stop() { [[ ! -f "$1/postmaster.pid" ]] || pg_ctl -D "$1" -m fast -w stop >/dev/null; }
cleanup() { stop "$work/restore"; stop "$work/source"; rm -rf -- "$work"; }
trap cleanup EXIT
mkdir "$work/source-socket" "$work/restore-socket" "$work/remote"
initdb -D "$work/source" --auth-local=trust --auth-host=scram-sha-256 >/dev/null
# Both loopback identities: the capture connects to 127.0.0.1, and Node can
# derive "localhost" as the TLS identity name, so the fixture certificate must
# cover the IP and that name instead of accepting whichever one it compares.
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=127.0.0.1 \
  -addext subjectAltName=DNS:localhost,IP:127.0.0.1 \
  -keyout "$work/tls.key" -out "$work/tls.crt" >/dev/null 2>&1
pg_ctl -D "$work/source" -l "$work/source.log" -w -o "-c listen_addresses=127.0.0.1 -c unix_socket_directories=$work/source-socket -c ssl=on -c ssl_cert_file=$work/tls.crt -c ssl_key_file=$work/tls.key" start >/dev/null
psql -X -v ON_ERROR_STOP=1 -h "$work/source-socket" -d postgres <<'SQL' >/dev/null
CREATE ROLE fixture_backup LOGIN PASSWORD 'not-a-real-credential';
CREATE SCHEMA karixo_ops;
CREATE TABLE karixo_ops.managed_target(singleton bool, target_id uuid, database_oid oid);
INSERT INTO karixo_ops.managed_target SELECT true,'10000000-0000-4000-8000-000000000001',oid FROM pg_database WHERE datname='postgres';
CREATE TABLE public.users (id text PRIMARY KEY, status text NOT NULL);
INSERT INTO public.users VALUES ('fixture-stable-id','confirmed');
CREATE TABLE public._karixo_migrations (tag text PRIMARY KEY);
INSERT INTO public._karixo_migrations VALUES ('fixture-ledger');
GRANT USAGE ON SCHEMA karixo_ops TO fixture_backup;
GRANT SELECT ON karixo_ops.managed_target, public.users, public._karixo_migrations TO fixture_backup;
SQL
cat > "$work/rclone.conf" <<CONF
[independent-backup]
type = alias
remote = $work/remote
CONF
age-keygen -o "$work/decrypt.key" 2>/dev/null
recipient=$(age-keygen -y "$work/decrypt.key")
BACKUP_DATABASE_URL=postgresql://fixture_backup:not-a-real-credential@127.0.0.1/postgres \
  KARIXO_BACKUP_ROLE=fixture_backup KARIXO_ALLOW_BACKUP_CAPTURE=YES NODE_EXTRA_CA_CERTS="$work/tls.crt" \
  KARIXO_MANAGED_TARGET_ID=10000000-0000-4000-8000-000000000001 KARIXO_MANAGED_TARGET_ENDPOINT=127.0.0.1:5432 \
  KARIXO_BACKUP_AGE_RECIPIENT="$recipient" KARIXO_BACKUP_RCLONE_CONFIG="$work/rclone.conf" \
  KARIXO_BACKUP_DESTINATION=independent-backup:fixture/karixo node scripts/capture-postgres-backup.mjs
mapfile -t files < <(find "$work/remote" -name '*.age' -type f)
[[ ${#files[@]} == 1 ]]
age -d -i "$work/decrypt.key" -o "$work/restored.dump" "${files[0]}"
initdb -D "$work/restore" --auth-local=trust --auth-host=scram-sha-256 >/dev/null
pg_ctl -D "$work/restore" -l "$work/restore.log" -w -o "-c listen_addresses='' -c unix_socket_directories=$work/restore-socket" start >/dev/null
pg_restore --exit-on-error --no-owner --no-acl -h "$work/restore-socket" -d postgres "$work/restored.dump"
[[ $(psql -XAt -h "$work/restore-socket" -d postgres -c 'SELECT id||status FROM public.users') == fixture-stable-idconfirmed ]]
[[ $(psql -XAt -h "$work/restore-socket" -d postgres -c 'SELECT tag FROM public._karixo_migrations') == fixture-ledger ]]
echo 'Native TLS snapshot -> age/ciphertext readback -> isolated pg_restore: fixture and ledger match.'
# Synthetic local object source and independent archive remote inside the air-gapped container.
mkdir -p "$work/source-objects/fixture/chat/s3/v1" "$work/unpacked"
printf '%s\n' 'fixture-object-bytes' > "$work/source-objects/fixture/chat/s3/v1/fixture.pdf"
cat >> "$work/rclone.conf" <<CONF
[source-objects]
type = alias
remote = $work/source-objects
CONF
KARIXO_ALLOW_OBJECT_CAPTURE=YES KARIXO_OBJECT_BACKUP_SOURCE=source-objects:fixture \
  KARIXO_BACKUP_DESTINATION=independent-backup:fixture/karixo KARIXO_BACKUP_RCLONE_CONFIG="$work/rclone.conf" \
  KARIXO_BACKUP_AGE_RECIPIENT="$recipient" bash deploy/backup/capture-object-backup.sh
mapfile -t objects < <(find "$work/remote/fixture/karixo/objects" -name '*.age' -type f)
[[ ${#objects[@]} == 1 ]]
age -d -i "$work/decrypt.key" -o "$work/restored-objects.tar" "${objects[0]}"
tar --no-same-owner --no-same-permissions -xf "$work/restored-objects.tar" -C "$work/unpacked"
(cd "$work/unpacked" && sha256sum -c SHA256SUMS)
cmp "$work/source-objects/fixture/chat/s3/v1/fixture.pdf" "$work/unpacked/objects/chat/s3/v1/fixture.pdf"
echo 'Object capture -> age/ciphertext readback -> isolated extraction: original key and bytes match.'
