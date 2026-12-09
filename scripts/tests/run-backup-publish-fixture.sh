#!/usr/bin/env bash
# age+rclone integration using a synthetic file and rclone's local alias only.
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")/../.."
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
clean() { env -i PATH="$PATH" HOME="$work" LC_ALL=C "$@"; }
mkdir "$work/remote"
cat > "$work/rclone.conf" <<CONFIG
[independent-backup]
type = alias
remote = $work/remote
CONFIG
clean age-keygen -o "$work/fixture.key" 2>/dev/null
recipient=$(clean age-keygen -y "$work/fixture.key")
printf '%s\n' 'synthetic backup bytes' > "$work/payload"
publish() {
  clean KARIXO_BACKUP_RCLONE_CONFIG="$work/rclone.conf" KARIXO_BACKUP_DESTINATION="$1" \
    KARIXO_BACKUP_AGE_RECIPIENT="$recipient" bash deploy/backup/publish-backup.sh objects "$work/payload"
}
if publish 'independent-backup:fixture/../outside' > /dev/null 2>&1; then exit 1; fi
if publish 'unapproved:fixture/karixo' > /dev/null 2>&1; then exit 1; fi
publish 'independent-backup:fixture/karixo' | grep -q verified_ciphertext
mapfile -t files < <(find "$work/remote" -name '*.age' -type f)
[[ ${#files[@]} == 1 ]]
clean age -d -i "$work/fixture.key" -o "$work/restored" "${files[0]}"
cmp "$work/payload" "$work/restored"
printf '%s\n' 'Encrypted publisher fixture: independent remote, restricted path, read-back SHA and exact age decrypt.'
