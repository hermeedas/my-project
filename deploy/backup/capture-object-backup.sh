#!/usr/bin/env bash
# Private backup image only; independent rclone read and append-only credentials.
set -euo pipefail
umask 077
fail() { printf '{"component":"backup","kind":"objects","state":"failed","phase":"%s"}\n' "$1" >&2; exit 1; }
[[ $# == 0 && ${KARIXO_ALLOW_OBJECT_CAPTURE:-} == YES ]] || fail approval
[[ ${KARIXO_OBJECT_BACKUP_SOURCE:-} =~ ^source-objects:[a-z0-9][a-zA-Z0-9/_-]+$ && $KARIXO_OBJECT_BACKUP_SOURCE != *..* ]] || fail source
[[ ${KARIXO_BACKUP_DESTINATION:-} =~ ^independent-backup:[a-z0-9][a-z0-9/-]+$ && $KARIXO_BACKUP_DESTINATION != *..* ]] || fail destination
[[ ${KARIXO_BACKUP_AGE_RECIPIENT:-} =~ ^age1[a-z0-9]+$ ]] || fail encryption
[[ -f ${KARIXO_BACKUP_RCLONE_CONFIG:-} ]] || fail configuration
rc() { rclone --config "$KARIXO_BACKUP_RCLONE_CONFIG" --log-level ERROR --retries 2 --low-level-retries 2 --timeout 30s --contimeout 10s "$@"; }
work=$(mktemp -d); trap 'rm -rf -- "$work"' EXIT
mkdir "$work/objects"
rc copy "$KARIXO_OBJECT_BACKUP_SOURCE" "$work/objects" --checkers 4 --transfers 2 >/dev/null 2>&1 || fail capture
[[ -n $(find "$work/objects" -type f -print -quit) ]] || fail empty_source
[[ -z $(find "$work/objects" ! -type f ! -type d -print -quit) ]] || fail unsupported_object
# Verify actual content, not just ETags (which may describe multipart chunks).
rc check "$KARIXO_OBJECT_BACKUP_SOURCE" "$work/objects" --download --checkers 4 >/dev/null 2>&1 || fail source_changed
(cd "$work" && find objects -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum > SHA256SUMS)
tar -C "$work" -cf "$work/objects.tar" objects SHA256SUMS || fail archive
bash "$(dirname -- "${BASH_SOURCE[0]}")/publish-backup.sh" objects "$work/objects.tar"
