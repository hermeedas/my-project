#!/usr/bin/env sh
# ─── KARIXO WEB ENTRYPOINT (Runflare Docker service) ────────────────────────
# This is the container command for a Runflare *Docker* service. Its sibling
# deploy/backup/ scripts carry the backup path; the database roles and grants
# live in deploy/runflare/*.sql.
#
# Order matters here:
#   1. Bounded preflight (scripts/startup-check.mjs) — one JSON line per fact,
#      never a secret. A configuration mistake stops the container now, with a
#      machine-readable reason code, instead of producing a 500 loop.
#   2. `next start` on 0.0.0.0 and the port the platform routes to.
#
# No migration and no reference-data write happens here: that is the deploy
# command (`node scripts/release-runflare.mjs`), which runs once per deployment
# and is visible in the deploy log. Starting a container must never mutate a
# database, and a container restart must never depend on one.
set -eu

# Release hooks may receive the deploy-only credential in the service context.
# Never pass it to the web process (including NEXT's child environment).
unset MIGRATION_DATABASE_URL || true

# Carry the image's verified build identity into the runtime environment. The
# file is written by the release-meta build stage and enforced to be 40-hex at
# image build time; the preflight (scripts/startup-check.mjs) refuses to boot
# in production when it is missing or malformed. A value supplied by the
# platform is never trusted here — only the image is authoritative. The path
# override exists for local verification only; production uses the default.
image_release_sha_file="${KARIXO_IMAGE_RELEASE_SHA_FILE:-/app/image-release-sha}"
image_release_sha="$(cat "$image_release_sha_file" 2>/dev/null || true)"
if [ -n "$image_release_sha" ]; then
  KARIXO_RELEASE_SHA="$image_release_sha"
  export KARIXO_RELEASE_SHA
fi

# Docker injects HOSTNAME=<container id> (the runner's hostname with host
# networking), which must never be used as a bind address — the platform would
# route to a name the app is not listening on. Always bind all interfaces;
# KARIXO_WEB_HOST exists for local debugging only.
KARIXO_WEB_HOST="${KARIXO_WEB_HOST:-0.0.0.0}"
PORT="${PORT:-3000}"
export PORT
HOSTNAME="$KARIXO_WEB_HOST"
export HOSTNAME

# Bounded log line: version facts only, nothing derived from the environment
# except the port the platform assigned.
printf '{"component":"web","event":"starting","port":"%s","node":"%s"}\n' "$PORT" "$(node -v)"

node scripts/startup-check.mjs

# `exec` matters: PID 1 must be Next itself so the platform's SIGTERM reaches it
# directly and in-flight requests drain during the stop grace period.
exec node node_modules/next/dist/bin/next start --hostname "$KARIXO_WEB_HOST" --port "$PORT"
