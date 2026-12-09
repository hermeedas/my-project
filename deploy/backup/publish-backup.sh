#!/usr/bin/env bash
# Explicit job: take a pre-verified dump or file manifest archive from the
# private backup worker and publish a verified encrypted copy. No deletes/sync.
set -euo pipefail
umask 077
fail() { printf '{"component":"backup","state":"failed","phase":"%s"}\n' "$1" >&2; exit 1; }
[[ $# == 2 && ( "$1" == postgres || "$1" == objects ) && -f "$2" && ! -L "$2" ]] || fail input
: "${KARIXO_BACKUP_RCLONE_CONFIG:?Internal secret mount required}"
: "${KARIXO_BACKUP_DESTINATION:?Approved independent destination required}"
: "${KARIXO_BACKUP_AGE_RECIPIENT:?Public age recipient required}"
[[ "$KARIXO_BACKUP_DESTINATION" =~ ^independent-backup:[a-z0-9][a-z0-9/-]+$ && "$KARIXO_BACKUP_DESTINATION" != *..* ]] || fail destination
[[ "$KARIXO_BACKUP_AGE_RECIPIENT" =~ ^age1[a-z0-9]+$ ]] || fail recipient
work=$(mktemp -d); trap 'rm -rf -- "$work"' EXIT
cipher="$work/backup.age"
age -r "$KARIXO_BACKUP_AGE_RECIPIENT" -o "$cipher" -- "$2" >/dev/null 2>&1 || fail encrypt
sha=$(sha256sum "$cipher"); sha=${sha%% *}
stamp=$(date -u +%Y/%m/%d/%Y%m%dT%H%M%SZ)
target="${KARIXO_BACKUP_DESTINATION%/}/$1/$stamp-$sha.age"
# No endpoint or secret printed from storage tool output.
rclone --config "$KARIXO_BACKUP_RCLONE_CONFIG" --log-level ERROR copyto --immutable "$cipher" "$target" >/dev/null 2>&1 || fail publish
actual=$(rclone --config "$KARIXO_BACKUP_RCLONE_CONFIG" --log-level ERROR cat "$target" 2>/dev/null | sha256sum) || fail readback
[[ "${actual%% *}" == "$sha" ]] || fail checksum
printf '{"component":"backup","state":"verified_ciphertext","kind":"%s","sha256":"%s"}\n' "$1" "$sha"
