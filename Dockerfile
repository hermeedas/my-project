# syntax=docker/dockerfile:1

# Some Git-based PaaS builders do not expose the checked-out commit as a build arg.
# Derive one deterministic source identity when RELEASE_SHA is absent.
FROM node:22-bookworm-slim AS release-meta
WORKDIR /source
COPY . .
ARG RELEASE_SHA
RUN set -eu; \
    if [ -n "${RELEASE_SHA:-}" ]; then \
      printf '%s' "$RELEASE_SHA" | grep -Eq '^[a-f0-9]{40}$'; \
      resolved_sha="$RELEASE_SHA"; \
    else \
      resolved_sha="$(find . -type f -print0 | sort -z | xargs -0 sha256sum | sha1sum | cut -d ' ' -f 1)"; \
    fi; \
    printf '%s' "$resolved_sha" | grep -Eq '^[a-f0-9]{40}$'; \
    printf '%s\n' "$resolved_sha" > /release-sha

FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM deps AS build
COPY . .
# The reference-data bundle (scripts/.build/) is git-ignored and docker-ignored,
# so it is always generated here, from this exact commit, for the same node 22
# runtime the image runs. Nothing is generated at container start.
RUN npm run build:reference
COPY --from=release-meta /release-sha /tmp/karixo-release-sha
ARG NEXT_PUBLIC_SITE_URL=https://karixo.ir
ARG NEXT_PUBLIC_SENTRY_DSN
ARG NEXT_PUBLIC_ARVAN_DIRECT_ORIGIN
ARG NEXT_PUBLIC_KARIXO_S3_DIRECT_ORIGIN
ARG NEXT_PUBLIC_SENTRY_ENVIRONMENT
ENV NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_API_URL=/api NEXT_PUBLIC_USE_MOCK_API=false NEXT_PUBLIC_REALTIME_ENABLED=false
RUN set -eu; \
    RELEASE_SHA="$(cat /tmp/karixo-release-sha)"; \
    test "$(printf '%s' "$RELEASE_SHA" | grep -Ec '^[a-f0-9]{40}$')" = 1; \
    test "$(printf '%s' "$NEXT_PUBLIC_SITE_URL" | grep -Ec '^https://[a-zA-Z0-9.-]+$')" = 1; \
    CONTEXT=deploy-preview SEO_CANONICAL_ORIGIN="$NEXT_PUBLIC_SITE_URL" NEXT_PUBLIC_KARIXO_RELEASE_SHA="$RELEASE_SHA" npm run build:hosted

FROM node:22-bookworm-slim AS production-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
COPY --from=release-meta /release-sha /app/image-release-sha
RUN test "$(grep -Ec '^[a-f0-9]{40}$' /app/image-release-sha)" = 1
ENV NODE_ENV=production CONTEXT=production KARIXO_MANAGED_RUNTIME=true NEXT_TELEMETRY_DISABLED=1
COPY --from=production-deps /app/node_modules ./node_modules
COPY --from=deps /app/package.json ./package.json
COPY scripts/managed-postgres.mjs scripts/managed-target.mjs scripts/release-jobs.mjs scripts/run-worker.mjs scripts/enroll-managed-target.mjs ./scripts/
# ── Release surface (Runflare deploy command runs INSIDE this image) ─────────
# `scripts/release-runflare.mjs` (migrate --remote → reference data → workflow
# mirror) is executed as the platform's deploy command, after the image is
# built and before the service takes traffic. It therefore has to be present in
# the runtime layer, together with the drizzle journal and SQL, and the
# build-time bundle. Node only: nothing here needs a dev dependency.
COPY --from=build --chown=node:node /app/scripts/.build ./scripts/.build
COPY drizzle ./drizzle
COPY --chown=node:node scripts/release-runflare.mjs scripts/migrate.mjs scripts/managed-postgres.mjs \
     scripts/managed-target.mjs scripts/managed-migration-state.mjs scripts/managed-workflow-sync.mjs \
     scripts/workflow-profile-source.mjs scripts/sql-statements.mjs scripts/sync-workflow-mirror.mjs \
     ./scripts/
USER node

FROM deps AS worker-build
COPY . .
RUN npm run build:worker

FROM runtime AS worker
COPY --from=worker-build /app/worker-build ./worker-build
STOPSIGNAL SIGTERM
CMD ["node", "scripts/run-worker.mjs"]

FROM runtime AS web
COPY --from=build --chown=node:node /app/.next ./.next
# Runflare entrypoint (preflight + `next start` on 0.0.0.0). It never
# migrates: the deploy command does, so a slow database cannot become a restart
# loop. The `runflare-web` target below serves the same image on the port a
# Runflare Next.js preset routes to (3000); `web` serves it on 8080.
COPY --chown=node:node deploy/runflare/web-start.sh ./deploy/runflare/web-start.sh
COPY --chown=node:node scripts/startup-check.mjs ./scripts/startup-check.mjs
COPY --from=build /app/public ./public
COPY --from=build /app/next.config.ts ./next.config.ts
# Next reloads its source config at start; keep its local imports in the image.
COPY --from=build /app/src/core/realtime/endpoint.ts ./src/core/realtime/endpoint.ts
COPY --from=build /app/src/services/seo/crawlPolicy.ts /app/src/services/seo/site.ts ./src/services/seo/
COPY --from=build /app/tsconfig.json ./tsconfig.json
ARG NEXT_PUBLIC_SITE_URL=https://karixo.ir
ARG NEXT_PUBLIC_SENTRY_DSN
ARG NEXT_PUBLIC_ARVAN_DIRECT_ORIGIN
ARG NEXT_PUBLIC_KARIXO_S3_DIRECT_ORIGIN
ENV PORT=8080 NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL SEO_CANONICAL_ORIGIN=$NEXT_PUBLIC_SITE_URL NEXT_PUBLIC_SENTRY_DSN=$NEXT_PUBLIC_SENTRY_DSN NEXT_PUBLIC_ARVAN_DIRECT_ORIGIN=$NEXT_PUBLIC_ARVAN_DIRECT_ORIGIN NEXT_PUBLIC_KARIXO_S3_DIRECT_ORIGIN=$NEXT_PUBLIC_KARIXO_S3_DIRECT_ORIGIN
COPY scripts/check-managed-auth.mjs ./scripts/check-managed-auth.mjs
EXPOSE 8080 3000
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/api/live',{signal:AbortSignal.timeout(3500)}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["sh", "deploy/runflare/web-start.sh"]

# ── Runflare web target ─────────────────────────────────────────────────────
# Same application image as `web`, with the Runflare entrypoint and the port
# Runflare's default Next.js preset expects. Use this target when the platform
# lets you choose one (see docs/RUNFLARE-DEPLOY-FA.md); the default target below
# is already this image.
FROM web AS runflare-web
ENV PORT=3000 KARIXO_ENTRYPOINT=runflare
CMD ["sh", "deploy/runflare/web-start.sh"]

# Job only. Do not attach to public ingress. Inject migration privileges only here.
FROM deps AS release
WORKDIR /app
COPY --from=release-meta /release-sha /app/image-release-sha
COPY scripts ./scripts
COPY src ./src
COPY drizzle ./drizzle
COPY tsconfig.json ./tsconfig.json
# The release command requires the build-time reference-data bundle; it fails
# closed without one, so it must come from this exact commit's build stage.
COPY --from=build --chown=node:node /app/scripts/.build ./scripts/.build
USER node
CMD ["node", "scripts/release-runflare.mjs"]

# Private backup job. pg_dump 18 can read older supported PostgreSQL servers.
# Mount CA and rclone config read-only, a quota-sized private TMPDIR, and
# inject backup-only credentials; never mount the age decrypt key here.
FROM postgres:18-bookworm AS backup
WORKDIR /app
COPY --from=release-meta /release-sha /app/image-release-sha
RUN apt-get update && apt-get install -y --no-install-recommends age rclone openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=production-deps /app/node_modules ./node_modules
COPY scripts/managed-postgres.mjs scripts/managed-target.mjs scripts/capture-postgres-backup.mjs ./scripts/
COPY deploy/backup/publish-backup.sh deploy/backup/capture-object-backup.sh ./deploy/backup/
USER postgres
ENTRYPOINT ["node", "scripts/capture-postgres-backup.mjs"]


# Default target for PaaS builders that do not expose a Docker target selector.
# A normal build must produce the public Web service, never the private backup job.
FROM runflare-web AS default
