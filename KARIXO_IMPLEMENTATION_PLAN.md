> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# Karixo Technical Implementation Plan — Critical & High Findings

**Date:** 2026-08-31
**Status:** PLANNING ONLY. Approved for planning; **no code, dependencies, migrations, or deployments were changed** to produce this document.
**Base:** Benchmark report `KARIXO_BENCHMARK_REPORT.md` (approved). Findings F1–F10 mapped to plans P1–P10 below in the mandated priority order.

---

## How to read this plan

- Each plan (P1–P10) covers the 16 required sections: Current State → Proposed State → External Reference → Dependencies → File-Level Impact → Database Impact → Security Impact → Financial Safety → Failure Modes → Rollback → Test Plan → Observability → Performance → Migration Strategy → Risk → Acceptance Criteria.
- Where the benchmark left two viable options, both are compared and one is recommended with justification.
- Architectural constraints from the approval are treated as hard invariants: **financial architecture, OTP architecture, server-authoritative money math, append-only ledger, RBAC guards, migration discipline, Persian-first RTL, design language, custom admin, Drizzle, transition tables, frame-sequence animation, and fail-closed production behavior are all preserved.** Nothing below replaces them.

### Verified codebase facts this plan depends on (read-only audit, 2026-08-31)

1. **Chat** (`src/app/chat/page.tsx`): messages are fetched **once on mount / on conversation switch** (`fetch("/api/chat/messages?...")`). There is **no polling and no socket**. `src/core/services/wsService.ts` is a mock (`MockWebSocket` with fake typing events, no network). README's "Real-Time Chat" claim is aspirational.
2. **Notifications**: `notificationService.startPolling(30s)` polls `/api/notifications`. A **multi-channel notification service already exists** (`src/services/notification/notification-channels.ts` with `InAppNotificationChannel`, `SmsNotificationChannel`, `EmailNotificationChannel`, selected via `NOTIFICATION_CHANNELS` env) — push/realtime can ride this seam.
3. **Search split**: `src/app/api/search/route.ts` and `src/app/sitemap.ts` use the **static seeded registry** `querySpecialists()` from `src/db/specialists.ts`. The AI agent matchmaker (`src/core/agent/KarixoAgentCore.ts`) **already queries Postgres** (`specialistProfiles` ⋈ `users`). So the inconsistency is confined to the global search route + sitemap + taxonomy in-memory matching.
4. **Payments**: `src/app/api/_lib/payments.ts` already has server-derived amounts, an idempotency key (`pay:{requestId}:full`), `SELECT … FOR UPDATE` locks, a unique `gateway_ref`, and an idempotent confirm short-circuit. **No payment-idempotency work is needed.**
5. **Bookings**: `src/app/api/bookings/route.ts` already handles the unique-index conflict `idx_bookings_no_double_booking` (23505) — a DB-level double-booking backstop exists. `bookingSettings` has **no timezone column**; `src/core/booking/availabilityEngine.ts` parses dates with `new Date(dateStr + "T12:00:00")` and `addDays()` uses `toISOString()` (UTC) — a **DST/day-boundary risk**. There is **no slot reservation lease** (the "slot shown but not yet booked" window).
6. **Sessions**: `sessions` table already stores `ipAddress`, `userAgent`, `lastUsedAt`, `revokedAt` — a session-list/revoke-other-devices UX needs endpoints + UI only.
7. **RBAC**: runtime guards use the **static TS matrix** (`src/core/auth/rbac.ts`); DB tables `roles/permissions/rolePermissions/systemUsers` are written by `src/app/api/admin/roles*` and `system-users*` — two sources can drift.
8. **Data fetching**: `apiService` is used by only 4 service files (`authService`, `notificationService`, `paymentService`, `storageService`); pages call raw `fetch` + `authHeaders()`.
9. **Scheduling**: `src/core/booking/autoRelease.ts`, `src/services/maintenance/request-expiry-service.ts`, `src/services/maintenance/cleanup-service.ts`, and OTP challenge cleanup exist as idempotent/batched functions with **no scheduler**; `/api/bookings/auto-release` is admin-triggered.
10. **Deployment**: Netlify (`netlify.toml`: `migrate.mjs && next build`), GitHub Actions CI with a real Postgres service, 23 `node:assert` suites run via tsx (call functions directly — no HTTP boot).

---

# P1 — Realtime delivery (benchmark F1 — CRITICAL)

## 1. Current state
- Chat workspace (`src/app/chat/page.tsx`) fetches conversations and messages once per mount/switch; a user never sees a peer's new message without reloading or switching conversations. Unread badges (`/api/chat/conversations` `unreadCount`) refresh only on navigation.
- Notifications poll every 30 s (`notificationService.startPolling`), on-demand from `src/components/layout/*` nav components.
- `wsService.ts` is a mock; nothing opens a socket.
- Server-side: messages/notifications are persisted (`src/app/api/chat/messages/route.ts`, `src/app/api/_lib/notify.ts`) and side-effects (notification rows, activity logs) are written inline in each route — no event publisher exists.

## 2. Proposed state
Introduce a **push delivery layer only**. REST + DB remain the system of record; realtime is a delivery optimization, additive and non-authoritative:

- A self-hosted **Centrifugo** server (Go binary; WebSocket/SSE) reachable by browsers at a dedicated origin.
- Next.js backend mints short-lived **realtime JWTs** after session validation: `POST /api/realtime/token` → verifies `getCaller()` → returns a JWT signed with `KARIXO_REALTIME_SECRET` (HS256), claims: `sub` (userId), `exp` (5 min), no extra privileges.
- Channels: per-conversation `conv:{id}` (subscribed only by members, enforced by the backend at token-claim time and re-checked by Centrifugo channel permissions), per-user `user:{id}` (notifications, escrow/settlement events), `presence` on chat.
- **Publish path via a lightweight transactional outbox** (scoped sub-component): routes that already persist messages/notifications/escrow/booking events also insert a row into `outbox_events` **in the same DB transaction**; a small publisher (in-process `setImmediate` drain + scheduled job from P2 as backstop) delivers to Centrifugo and marks `delivered_at`. This gives at-least-once semantics without a broker.
- Client: replace the mock in `wsService.ts` with a real Centrifugo client (SDK or raw WebSocket + JWT), keep the same `on(type, handler)` API so components don't change; on reconnect, re-fetch REST snapshot (recovery via Centrifugo history is optional v2).
- **Nothing financial is decided by realtime events.** They are notifications of already-committed DB state.

### Approach comparison
| | **A: Centrifugo (recommended)** | B: Supabase Realtime |
|---|---|---|
| Fit with custom auth | Backend mints HS256 JWT with our secret; channel auth is ours | Realtime auth is tied to Supabase Auth users/RLS; Karixo uses **custom** auth — no Supabase user rows exist to key policies on; would require minting Supabase-format JWTs and writing RLS policies keyed on claims (workaround, brittle) |
| History/recovery | Built-in (per-channel history, reconnect recovery) | DB-change based; recovery best-effort |
| Ops | One Go binary (small VPS / Railway / Fly) | Already hosted if staying on Supabase |
| Transport | WebSocket + SSE fallback | WebSocket |
| License | Apache-2.0 | Source-available (hosted) |
| Why rejected for B | The custom-auth mismatch makes channel authorization the hard part; Centrifugo's JWT+namespace permissions fit the existing `getCaller()` model exactly | — |

## 3. External reference
- **Centrifugo** (`github.com/centrifugal/centrifugo`, Apache-2.0): borrow **channel namespaces + JWT auth + history/recovery + presence**; do **not** borrow its chat-storage model (we keep Postgres as the store) and do **not** move business logic into it (it is a transport layer only).
- **Transactional outbox pattern** (Saleor's event layer / Medusa's event bus subscribers): borrow **write-then-publish-in-one-transaction**; do not borrow a full message broker (Kafka/NATS) — overkill at this scale.

## 4. Dependencies
- `centrifugo` (self-hosted server, one binary) — the transport. **Without it:** SSE from serverless Netlify is unreliable (no persistent connections), long-polling is polling in disguise; a realtime product requires a persistent-connection server, so a dependency here is **necessary**, and Centrifugo is the lightest viable one (single Go binary, no Redis required at low scale).
- `jose` (npm, ~15 KB) — mint HS256 JWTs server-side (crypto-grade, edge-safe). Alternative: `jsonwebtoken`. Can be implemented with `node:crypto` HMAC manually (~40 lines), but `jose` is audited and tiny — acceptable. **Necessary?** No — manual HS256 is feasible; `jose` is recommended for auditability.
- Client: Centrifugo official JS SDK (`centrifuge`) — or a ~150-line raw WebSocket client implementing the Centrifugo protocol; SDK recommended. **Necessary?** No.

## 5. File-level impact
- **New:** `src/core/realtime/realtimeToken.ts` (JWT mint/verify, claims), `src/core/realtime/channelNames.ts` (channel taxonomy + member resolution), `src/services/realtime/centrifugo-publisher.ts` (HTTP API client to Centrifugo), `src/services/realtime/outbox-service.ts` (drainer), `src/app/api/realtime/token/route.ts`, `src/app/api/realtime/outbox/drain/route.ts` (protected, admin/system — also wired to P2), `src/tests/realtime.test.ts`.
- **Modified:** `src/core/services/wsService.ts` (real client behind same interface), `src/app/chat/page.tsx` (subscribe to `conv:{id}` + optimistic-unread), `src/components/layout/*` nav unread badge (subscribe to `user:{id}`), `src/services/notification/notification-service.ts` (optional push fan-out), `src/app/api/_lib/notify.ts` + `src/app/api/chat/messages/route.ts` + escrow/settlement routes (outbox insert in same tx), `.env.example`, `netlify.toml` (if proxying `/realtime/*`), `ci/github-actions-ci.yml` (config check), `drizzle/0026_realtime_outbox.sql` (new).
- **Removed:** nothing (mock `wsService` is replaced in place, same public API).

## 6. Database impact
- **New table** `outbox_events`: `id uuid pk`, `event_type`, `channel` (nullable), `payload jsonb`, `created_at`, `delivered_at` nullable, `attempts int default 0`, `last_error text`, `dedupe_key text unique` (nullable — event-level idempotency for publishers).
- Index: `(delivered_at, created_at)` for drain scans; unique `dedupe_key`.
- No backfill (realtime only affects new events). No change to `messages`, `notifications`, `escrows` tables.
- Integrity: outbox rows are written **inside** the originating transaction (rollback ⇒ event never published ⇒ no phantom events). This is the only new write path; it is not authoritative for any money state.

## 7. Security impact
- **Auth:** `/api/realtime/token` uses the existing `getCaller()` session validation (HttpOnly cookie) — no new auth surface; JWT is short-lived (5 min) and contains only `sub` + `exp`; refresh on reconnect.
- **Authorization:** channel membership is enforced server-side when the token is issued **and** Centrifugo channel-permission (per-namespace) restricts `conv:{id}` subscription to the token's `sub`; the chat route's existing membership checks remain authoritative for reads.
- **Rate limiting:** reuse `enforceRateLimit` on `/api/realtime/token` (e.g. 30/min/user); Centrifugo per-connection limits via config.
- **Secrets:** `KARIXO_REALTIME_SECRET` in env; never client-visible.
- **Webhook/security implications:** none (no new webhooks).
- **Failure behavior:** if token mint fails ⇒ 500; if Centrifugo is down ⇒ publisher returns error, outbox rows stay `delivered_at = null`, drain retries with backoff — **fail-open to REST polling**, which remains the source of truth. **Fail-closed property preserved:** no privileged action ever depends on realtime availability.

## 8. Financial safety
- Realtime events are **read-only notifications of committed state**. No escrow/ledger/wallet/payment code path is altered. Settlement/auto-release decisions remain server-side, DB-locked, and executed by existing services — realtime only broadcasts the outcome.
- The outbox insert is a plain insert; it cannot modify financial rows. Publisher failures cannot double-spend because publishing never mutates balances.
- Existing idempotency (payments), `FOR UPDATE` locks (escrow process), and dispute-blocks-settlement all untouched.

## 9. Failure modes
- **Centrifugo unavailable:** chat/notifications fall back to REST (mount-time fetch + existing 30 s polling); outbox accumulates; P2 drain retries. Users see stale data, not errors.
- **DB fails:** outbox insert fails ⇒ originating route already fails (same transaction) — unchanged behavior.
- **Request duplicated (double message POST):** unchanged — chat POST has its own guards; outbox `dedupe_key` prevents duplicate publish.
- **Job runs twice (outbox drain):** `dedupe_key` + `delivered_at IS NULL` predicate + `UPDATE … WHERE delivered_at IS NULL RETURNING` (atomic claim) make it at-most-once per event.
- **Webhook delivered multiple times:** outbox has no webhooks; existing payment webhook idempotency untouched.
- **Half-deployed migration:** migration is additive (new table only); old code ignores it; safe.

## 10. Rollback
- Disable: set env `REALTIME_ENABLED=false` → client `wsService` falls back to fetch-only mode; outbox stops draining (rows accumulate harmlessly). Zero code revert needed.
- Revert: drop `outbox_events` table + remove publisher calls (publisher is non-authoritative; no data loss). **Zero-downtime** — the feature is purely additive.

## 11. Test plan
- Unit: JWT mint/verify (expiry, tamper, claim shape), channel-name resolution (member-only), outbox claim/retry semantics.
- Integration: message POST ⇒ outbox row in same tx (rollback test: force route failure ⇒ no outbox row); drain marks delivered once.
- E2E (Playwright, with Centrifugo in test mode): two browser contexts — client sends message, specialist receives it without reload (waits on WS event); unread badge updates.
- Security: token endpoint rate-limited; forged/expired JWT rejected; non-member cannot subscribe to `conv:{id}` (test via direct Centrifugo connect with a token for another user).
- Concurrency: 2 parallel drains claim disjoint events.
- Failure: Centrifugo stopped mid-test ⇒ REST fallback works; restart ⇒ drain catches up.

## 12. Observability
- Logs: publisher failures (`loggerService.error`), drain progress.
- Metrics: outbox backlog count/age (admin `GET /api/realtime/outbox/drain` returns stats), delivered vs failed.
- Errors: Centrifugo HTTP errors surfaced; alert if backlog age > 5 min (P5 alerting).
- Health: `GET /api/health` extended with optional Centrifugo ping; Centrifugo has its own `/health` + Prometheus metrics endpoint.
- Tracing: JWT mint + publish logged with event ids (P5 OTel later).

## 13. Performance
- Latency: chat delivery 30 s polling → <500 ms push; unread badges realtime.
- DB load: removes 30 s poll fan-out (N users × M components); adds 1 outbox insert per event + drain queries (small).
- Network: one persistent WS per user instead of periodic REST polling.
- Bundle: +~5–10 KB gzip (Centrifuge SDK or raw WS).
- Memory/server cost: one small Centrifugo process; outbox rows pruned by existing cleanup service (add retention).
- Scalability: Centrifugo scales with Redis/NATS when needed; until then single node is fine.

## 14. Migration strategy
- Additive: new table + new endpoint + real client behind the same `wsService` interface; feature flag `REALTIME_ENABLED` (default off for one release, then on).
- Ship REST-first: publish events into outbox from day one (cheap), enable Centrifugo in staging, then production. No dual-write of domain data — only event notifications.

## 15. Risk
- Technical: **Medium** (new service, new protocol) · Security: **Low** (JWT scoped, short-lived) · Data-integrity: **Low** (non-authoritative) · Regression: **Low** (mock→real behind same API; fallback) · Operational complexity: **Medium** (one new process + secret).

## 16. Acceptance criteria
- Two authenticated users exchange messages; both see them <1 s without reload (E2E).
- Realtime disabled (`REALTIME_ENABLED=false`) ⇒ chat still fully functional via REST.
- Outbox backlog drains to zero; no outbox row delivered twice (asserted by test).
- Forged/expired tokens rejected; non-member channel subscription denied (tests green).
- No financial test suite regression; existing 23 suites pass.

---

# P2 — Background & scheduled jobs (benchmark F2 — CRITICAL)

## 1. Current state
- `src/core/booking/autoRelease.ts` (`autoReleaseExpiredConfirmations`) — auto-confirms `waiting_confirmation` bookings past `autoReleaseAt`; reads `systemSettings.booking.auto_release_hours`; writes `bookingEvents`; **only runs when an admin calls** `POST/GET /api/bookings/auto-release`.
- `src/services/maintenance/request-expiry-service.ts` (`expireStaleRequests`) — 7/30-day request expiry; no trigger at all.
- `src/services/maintenance/cleanup-service.ts` — sessions/notifications/activity/OTP-challenge retention cleanup; no trigger.
- `src/services/otp/otp-challenge-service.ts` — `cleanupExpiredOtpChallenges`; no trigger.
- Deployment is **Netlify serverless** — no persistent process can host a Node worker.

## 2. Proposed state
**Phase 2a (immediate, zero new infra):** Netlify **Scheduled Functions** — one exported handler with a `schedule` in `netlify.toml` (`[functions]` + `schedule` config on the function) that sequentially invokes the existing idempotent services (auto-release hourly, request-expiry daily, cleanup nightly, OTP cleanup hourly). All services are already batched and idempotent; wrap each call in the existing pattern (per-row `WHERE status/…` predicates).
**Phase 2b (when event-driven needs arrive — P1 outbox, webhooks, email):** graduate to **Inngest** (Netlify-native SDK, durable steps, retries, dashboard, OSS self-host option) — but **P1's outbox drain is the only current event consumer**, so 2b can wait until P1 ships or another async consumer appears. Do not adopt BullMQ: it requires Redis + a persistent worker host, which Netlify cannot provide without adding a second deployment target.

### Approach comparison
| | **A: Netlify Scheduled Functions (recommended for now)** | B: Inngest | C: BullMQ |
|---|---|---|---|
| Infra | Uses existing Netlify deploy; zero new services | Managed orchestrator (free tier) or self-host OSS engine | Needs Redis + persistent Node worker (Railway/Fly) — new deployment target |
| Retries/backoff | Framework-level retries only (HTTP); our services are idempotent so re-run is safe | Step-level retries + dead-letter + dashboard | Rich queue semantics |
| Fits now | Yes — jobs are simple cron wrappers around idempotent functions | Overkill until outbox/webhooks/email need event orchestration | Rejected: adds infra Karixo does not have |
| Why | Smallest step, immediately removes the manual-trigger risk | Keep as upgrade path | — |

## 3. External reference
- **Saleor's process separation** (API / Worker / Scheduler via Celery + Celery Beat) and **Medusa v2 scheduled jobs**: borrow the *concept* that periodic work runs on a scheduler, not inside request handlers; do **not** borrow the multi-process architecture (serverless cron is sufficient at this scale).

## 4. Dependencies
- **Netlify Scheduled Functions: none** (platform feature; `schedule: "@hourly"` in `netlify.toml` or exported config). 
- **Inngest (later):** `inngest` npm package + optional self-host — **not required now**; can be added without code changes to the service layer because the services are plain functions.
- Everything else is implementable without dependencies.

## 5. File-level impact
- **New:** `netlify/functions/scheduled-maintenance.mjs` (single scheduled function dispatching by phase/key), or `src/app/api/cron/...` route + `netlify.toml` scheduled entry; `scripts/run-maintenance.mjs` (local/CI invocation of the same orchestration for testing); `src/tests/scheduled-jobs.test.ts`.
- **Modified:** `netlify.toml` (schedule entries + `[functions]` config); optionally a shared orchestrator `src/services/maintenance/scheduler-run.ts` that calls the four services sequentially with per-job try/catch so one failure doesn't kill the batch; `.env.example` (cron key if Netlify requires `CRON_SECRET` for auth).
- **Removed:** nothing. Keep `/api/bookings/auto-release` as a manual override (admin).

## 6. Database impact
- **None.** The services already own their queries and batch sizes. Optionally add an `scheduled_runs` audit table (job name, started_at, finished_at, processed counts, error) — small, additive, aids observability (recommended).
- No indexes, no backfill, no data migration.

## 7. Security impact
- Auth: Netlify scheduled functions are invoked by the platform; protect with a secret header (Netlify signature or `CRON_SECRET` header) and **reject unauthenticated calls** (fail-closed: no secret ⇒ 401) so the endpoint cannot be used as an open trigger.
- RBAC: no user context (system-level); must never accept user-supplied params.
- Rate limiting: n/a (platform-invoked); if also exposed as a route, keep admin-only + rate limit.
- Failure behavior: one job failing (e.g. DB down) must not cascade — per-job try/catch, log, continue; the platform retries the next scheduled tick; services are idempotent so a missed tick is safe to catch up.

## 8. Financial safety
- Auto-release **changes booking status to `customer_confirmed`** — this is a financial-adjacent state (it precedes settlement eligibility). The existing function already: only touches `waiting_confirmation` rows with `autoReleaseAt <= now`, skips `disputed`, inserts a `bookingEvents` audit row, and clears `autoReleaseAt`. It must be **re-run-safe**: adding `WHERE status = 'waiting_confirmation' AND autoReleaseAt IS NOT NULL AND autoReleaseAt <= now` (idempotent predicate — re-run after partial failure processes only remaining rows; no double status flip because after the first run the row is no longer `waiting_confirmation`).
- Verify the update uses a status guard in the WHERE (not just select-then-update) to avoid lost-update between two overlapping runs; wrap the per-booking update + event insert in a transaction (or rely on the status predicate). **No ledger/wallet/escrow code is touched.**
- Settlement eligibility (staff approve) remains unchanged; auto-release only confirms completion — it never moves money.

## 9. Failure modes
- **Scheduler unavailable (platform outage):** missed ticks; next tick catches up (idempotent); worst case auto-release delayed — acceptable, and the admin override endpoint remains.
- **DB fails:** job logs error, ends; next tick retries. No partial harm (batches are small, per-row).
- **Job runs twice (overlapping ticks / platform retry):** status-predicate updates make the second run a no-op for already-processed rows.
- **Webhook multi-delivery:** n/a.
- **Half-deployed migration:** none in this plan (no migration); safe.

## 10. Rollback
- Disable by removing the `netlify.toml` schedule entries (or unsetting `CRON_SECRET`) — reverts to the current manual behavior; **zero-downtime**, no code removal required; drop `scheduled_runs` table if added (optional).

## 11. Test plan
- Unit/integration (existing pattern, real Postgres in CI): each service runs twice ⇒ identical outcome on second run (idempotency); auto-release skips `disputed` and non-`waiting_confirmation` rows; request expiry never touches rows with payments/disputes.
- Orchestrator test: one job throws ⇒ others still run, error recorded.
- Security: scheduled route without secret ⇒ 401.
- Concurrency: two concurrent `autoReleaseExpiredConfirmations()` on overlapping rows ⇒ no double event (unique `bookingEvents` guard or status predicate).

## 12. Observability
- `scheduled_runs` table = history (name, duration, processed, error) → visible in admin `audit` page.
- Logs per job; alert on consecutive failures (P5).
- Health: admin page shows last-run times; Netlify function logs capture invocation results.

## 13. Performance
- Negligible: a few batched queries per hour/day; auto-release is hourly with tiny candidate sets. No impact on request latency, bundle, or memory. Server cost: Netlify scheduled invocations are free/cheap.

## 14. Migration strategy
- Additive, no schema change, no flag needed (adding a scheduler only automates what exists). Roll out in staging first (schedule in staging env), verify `scheduled_runs`, then production.

## 15. Risk
- Technical: **Low** · Security: **Low** (secret-gated) · Data-integrity: **Low-Medium** (auto-release is financial-adjacent; mitigated by status predicates + tests) · Regression: **Low** · Operational complexity: **Low**.

## 16. Acceptance criteria
- Auto-release/expiry/cleanup run on schedule in staging without manual triggers (observed via `scheduled_runs`).
- Idempotency tests pass (double-run = same result).
- Unauthenticated trigger attempts return 401.
- Existing financial test suites green; dispute rows never auto-released (test).

---

# P3 — Search & index consistency (benchmark F3 — HIGH)

## 1. Current state
- `/api/specialists` and `/api/explore/specialists`: **DB-first** (Drizzle queries on `specialistProfiles ⋈ users`, verified+available filters, SQL pagination/sort).
- `/api/search` (global): **mixes** DB-independent taxonomy arrays (`CATEGORIES`, `ALL_SPECIALTIES` from `src/db/taxonomy.ts`) with **static seed specialists** via `querySpecialists()` from `src/db/specialists.ts` (marked "the seam that will be swapped for real database queries" — never swapped).
- `src/app/sitemap.ts`: builds specialist URLs from the **static registry** (SEO lists fake seeded specialists).
- AI agent matchmaker (`KarixoAgentCore.ts`): **already DB-backed** for specialists (joins `specialistProfiles`, filters `isAvailable`, orders by `rating/trustScore`) but category/specialty matching still uses static taxonomy terms.
- `persianSearch.ts` normalizes ZWNJ/Arabic letterforms/digits — used only in-memory.

## 2. Proposed state
**Make every user-facing search path read the database.**
- `GET /api/search`: replace `querySpecialists()` with a DB query (same verified+active filters as `/api/specialists`); keep taxonomy/geography matching from static arrays only where those arrays are the canonical source (they are — `taxonomy.ts`/`geography.ts` are intentional catalog modules; that is fine and correct as long as *people* are queried from Postgres).
- `sitemap.ts`: fetch verified+active specialists from Postgres (bounded LIMIT with pagination; cap sitemap size).
- Keep `src/db/specialists.ts` **only** if it has non-search consumers (check: it is imported by `/api/search`, `sitemap.ts`, `/api/explore/specialists`; the explore route uses it only as a filter helper — remove the data usage). The seed data file may be deleted or reduced to a dev-seed-only module; its data is duplicated in the DB seed already (`seed-db.ts` seeds specialists).
- Persian search quality: add a **Postgres-side Persian-aware search** — `pg_trgm` (already present, migration 0024/0025 added it) with `ILIKE '%q%'` on `firstName/lastName/bio` plus the existing `matchesQuery` normalization applied at query-build time (normalize both query and stored values via a generated `search_normalized` column). Optional later: `pg_search` (ParadeDB) or Meilisearch at >100k rows — **not now**.

### Approach comparison
| | **A: Postgres FTS + pg_trgm (recommended now)** | B: Meilisearch |
|---|---|---|
| Infra | Zero new services; uses existing PG + pg_trgm | New binary/index + sync pipeline (outbox → index) |
| Typo tolerance | Trgm gives substring/fuzzy-ish; no typo trie | Built-in typo tolerance, sub-50 ms |
| Effort | Days; removes the correctness bug | Weeks; more moving parts |
| When | Correctness + consistency now | Only when corpus/complexity demands (facets, highlight, relevance tuning) |

## 3. External reference
- **Meilisearch/Typesense** and **Postgres FTS+trgm**: borrow the *principle* "search reads the same data the product reads" and typo tolerance as a goal; do **not** borrow a full search engine now (infra cost > benefit at current scale).
- The agent's existing DB-first matchmaking is the pattern to extend.

## 4. Dependencies
- **None required.** `pg_trgm` extension already in the schema/migrations. `pg_search` or Meilisearch are deferred and optional.

## 5. File-level impact
- **Modified:** `src/app/api/search/route.ts` (specialist branch → DB query with same filters/pagination as `/api/specialists`; keep taxonomy branch), `src/app/sitemap.ts` (DB-backed specialist URLs, bounded), `src/core/agent/KarixoAgentCore.ts` (verify it uses DB for specialist lookup — it does; ensure category fallback doesn't reference seed specialists), `src/db/specialists.ts` (remove seed-array data or mark dev-only; delete if unused), `src/db/seed-db.ts` (ensure DB seed covers all previously-static specialists — check; backfill if not), `src/tests/search-consistency.test.ts` (new).
- **New:** optional migration `0027_search_normalized.sql` (generated column + trgm index on users/specialist_profiles name+bio).

## 6. Database impact
- Optional additive migration: `CREATE EXTENSION IF NOT EXISTS pg_trgm` (idempotent), generated column `specialist_profiles.search_normalized` (lower(unaccent(normalize(first_name||' '||last_name||' '||bio)))) or simpler: a `GIN` trgm index over `(coalesce(users.first_name,'')||' '||coalesce(users.last_name,''))` and `specialist_profiles.bio`.
- **Backfill:** run `UPDATE` to populate generated column (auto on migration); verify the DB seed contains the previously-static seed specialists so sitemap/search don't lose entries on cutover (compare counts pre/post).
- No transaction/integrity impact beyond read queries.

## 7. Security impact
- None new: search stays public, rate-limited (`RATE_LIMITS.search`, 60/min/IP); the DB query must keep the `verified = approved AND isAvailable` filter (avoids leaking unverified accounts) — same as today; parameterized queries (Drizzle) throughout; no new auth surface.

## 8. Financial safety
- None: search is read-only; no money state touched.

## 9. Failure modes
- DB down: search 500s (same as today's DB-first routes); no degradation beyond existing behavior.
- Duplicated requests: read-only; rate limiter unchanged.
- Migration half-applied: migration is additive (index/column); old code unaffected; generated column populated on write — safe.
- Sitemap fetch fails: sitemap route returns error (Next.js revalidates); safe.

## 10. Rollback
- Revert code: restore `querySpecialists` import in search/sitemap (git revert of 2 files); drop index/column via a reverse migration (indexes are cheap to drop; column drop is safe after code revert). Zero-downtime.

## 11. Test plan
- Integration (real PG): insert a specialist in DB ⇒ appears in `/api/search` and sitemap; remove seed file ⇒ no crash; unverified/inactive specialists never appear; Persian normalization (ZWNJ) returns expected rows; pagination/limit respected.
- Regression: agent matchmaker still returns DB specialists after refactor.
- E2E (later, P4): search UI finds a newly registered specialist.

## 12. Observability
- Log slow search queries (statement_timeout already 15 s); admin analytics shows search QPS (optional); no new services.

## 13. Performance
- Search becomes DB-bound (trgm index) instead of in-memory scan: latency similar at small scale, **correct at scale**; sitemap query bounded (e.g., 50k rows cap + `lastModified`); no bundle impact.

## 14. Migration strategy
- Cutover is a two-file code change + additive index. Ship index first (migration), verify seed parity, then swap code. Feature flag optional (`SEARCH_DB_ONLY=true`) for one release.

## 15. Risk
- Technical: **Low** · Security: **Low** · Data-integrity: **Low-Medium** (seed parity risk — mitigate with count check test) · Regression: **Medium** (search is user-visible; covered by integration tests) · Operational complexity: **Low**.

## 16. Acceptance criteria
- Newly registered + approved specialist appears in global search and sitemap without code changes.
- Sitemap contains only verified/active specialists, bounded.
- Search integration tests green; seed parity test (pre/post counts) passes.
- No performance regression on `/api/search` (p95 < 200 ms with 10k specialists).

---

# P4 — Critical E2E coverage (benchmark F5 — HIGH)

## 1. Current state
- 23 suites run via `node --env-file=.env.local tsx src/tests/run-all.ts`; they call **functions directly** (no HTTP, no browser). CI (`ci/github-actions-ci.yml`) has a `test` job with a Postgres 16 service, writes `.env.local` (mock providers, dev flags), applies migrations, runs the suites.
- No browser-level test exists; the flows that broke in production (OTP echo, unguarded routes, payment fail-closed) were caught by unit tests, not by user-journey tests.

## 2. Proposed state
Add **Playwright E2E** for the highest-value journeys, in the existing CI shape:
- Critical journeys: (1) OTP login → create request → publish; (2) client ↔ specialist chat (with P1 realtime or REST fallback); (3) specialist offer → client accept → mock payment → escrow → completion → customer confirmation → settlement (staff); (4) dispute open blocks settlement; (5) staff admin: user management + RBAC guard check (non-admin cannot open admin).
- Harness: `next start` against the built app in CI + seeded Postgres (reuse migration + seed scripts); dev-only test accounts (fixed OTP `603770` for allowlisted phones — already exists, dev-gated) and mock payment gateway (allowed in dev only — matches existing `allowMockPaymentProvider`).
- Keep Playwright specs in `e2e/`; wire `npm run test:e2e` + CI job (sharded).
- **MSW not needed** — the real API + real DB is the point.

## 3. External reference
- **Playwright** (Apache-2.0): borrow sharding, tracing on failure, web-first assertions, per-test project isolation; do **not** borrow visual-regression-as-gate (flakey; keep optional).
- Testing-pyramid guidance (Vitest base + focused Playwright top): borrow the split; do **not** migrate the existing suites (they encode incident knowledge and run in seconds).

## 4. Dependencies
- `@playwright/test` + browser binaries (devDependency). **Necessary?** Yes — real-browser E2E cannot be built without a browser driver; this is the standard, cross-browser, OSS option. Vitest alone cannot render async server components (documented limitation) and cannot drive a browser.
- CI runner: `mcr.microsoft.com/playwright` image or `npx playwright install --with-deps` (ubuntu runner). No other deps.

## 5. File-level impact
- **New:** `playwright.config.ts`, `e2e/auth.flow.spec.ts`, `e2e/marketplace-payment.flow.spec.ts`, `e2e/dispute.flow.spec.ts`, `e2e/staff-rbac.spec.ts`, `e2e/chat.flow.spec.ts`, `e2e/helpers/seed.ts` (idempotent test fixtures), `e2e/helpers/dev-login.ts` (uses dev-login/OTP path).
- **Modified:** `package.json` (`test:e2e` script), `ci/github-actions-ci.yml` (new `e2e` job: build → start → seed → run sharded), `.env.example` (E2E env block: `E2E_BASE_URL`, `E2E_OTP`), `netlify.toml` (none — E2E runs in CI only).
- **Removed:** nothing.

## 6. Database impact
- **None** (test-only DB seeded per run). Test fixtures must be idempotent (unique phones per run, cleanup or fresh schema).

## 7. Security impact
- Auth: E2E uses the dev-only OTP path; ensure `E2E` runs are gated by `NODE_ENV !== 'production'` (test account allowlist already fails closed in production). No production credentials in tests.
- RBAC: the staff-RBAC spec asserts guards — this *strengthens* security by regression-testing authorization.
- Secrets: none; `.env.local` for tests already uses mock providers.

## 8. Financial safety
- E2E uses **mock payment gateway** (dev-allowed) and seeded amounts; assertions verify the *flow* (status transitions, ledger rows created, settlement requires staff) — these tests are the safety net for future financial changes. They never touch real money.

## 9. Failure modes
- App build fails in CI ⇒ E2E job fails (correct — blocks merge).
- Flaky network in test ⇒ retries (Playwright default 2) + tracing; sharding isolates.
- Test DB conflicts (parallel runs) ⇒ unique fixture identifiers + dedicated schema per shard.
- Half-deployed migration in test env ⇒ migration runner fails fast (existing behavior).

## 10. Rollback
- Remove the CI job + `e2e/` dir + devDependency — zero runtime impact; zero-downtime.

## 11. Test plan
- The E2E specs *are* the test plan (auth, marketplace money flow, dispute, RBAC, chat).
- Plus: run existing 23 suites unchanged (regression gate); add one `integration` step in E2E seeding that asserts ledger invariants after the payment journey (debits=credits per account, append-only).

## 12. Observability
- Playwright HTML report + traces on failure (CI artifact); test durations tracked (flakiness watch); no prod telemetry impact.

## 13. Performance
- CI time +3–6 min (sharded); zero prod impact.

## 14. Migration strategy
- Additive. Start with `auth.flow` + `marketplace-payment.flow`; add dispute/RBAC/chat in the same PR or next; run nightly + on PR. No feature flag needed (CI-only).

## 15. Risk
- Technical: **Low-Medium** (browser automation flakiness — mitigated by sharding/traces) · Security: **Low** · Data-integrity: **Low** (test DB) · Regression: **Low** (positive gate) · Operational complexity: **Low**.

## 16. Acceptance criteria
- Full payment journey E2E passes end-to-end in CI: OTP → request → offer → accept → mock payment → escrow → complete → confirm → staff settlement → ledger row asserted.
- Non-admin cannot open admin routes (E2E assertion).
- Existing 23 suites still pass; Playwright suite green 3 consecutive CI runs (flakiness check).

---

# P5 — Observability (benchmark F4 — HIGH)

## 1. Current state
- `src/core/services/loggerService.ts`: in-memory ring (1000), `console.*` in dev, and in production only `error` level posts to `POST /api/logs` (a client-relative URL — **this is a broken sink on the server side**: there is no `/api/logs` route registered, so server-side error logs go nowhere). No error grouping, no alerting, no tracing, no metrics.
- Audit trails (`userActivityLogs`, `adminActivityLogs`, `financialAuditLogs`, `agentAuditLogs`) are excellent *domain* records — separate concern, keep.
- Netlify provides basic function logs, but nothing aggregates/derives alerts.

## 2. Proposed state
- **Sentry** (`@sentry/nextjs`) for errors + performance: wrap the app (`instrumentation.ts`), capture server exceptions in Route Handlers (via a shared `errorHandler`/try-catch wrapper — there is a `src/core/utils/errorHandler.ts`; wire it), capture client errors, releases tied to deploys, alert rules (payment webhook failures, OTP provider failures, pool errors, 5xx spikes).
- PII policy: scrub phone numbers/IPs from event payloads (Sentry `beforeSend` + `sendDefaultPii: false`; our log messages already mask via `maskMobile` — keep it).
- Optional: replace `POST /api/logs` with nothing (remove dead code) or point it at the outbox → P2 job → Sentry; simpler: delete the client-relative post and log server-side only.
- Metrics: Netlify function metrics + a few custom counters (outbox backlog, scheduled-run failures) exposed via an admin endpoint; alerting via Sentry or Netlify alerts.
- Alternative (data-residency/OSS): **GlitchTip** (MIT, Sentry-SDK-compatible) — same SDK, different backend; decision deferred to infra owner; the integration code is identical.

### Approach comparison
| | **A: Sentry (recommended)** | B: GlitchTip | C: SigNoz (OTel) |
|---|---|---|---|
| Integration effort | Hours (`@sentry/nextjs`) | Same SDK; host a small service | Full OTel instrumentation — days; overkill for one serverless app |
| Ops | Managed (free tier 5k errors/mo) | Self-host (small VPS) | Self-host ClickHouse — heavy |
| Why | Fastest path to alerting; Next.js-first | Pick if data residency demands it | Rejected for now; note as OTel upgrade path |

## 3. External reference
- Sentry's Next.js SDK + OTel: borrow **error capture + release tracking + alerts**; do **not** borrow its tracing sprawl — instrument only route handlers + DB queries (via `@sentry/nextjs` auto-instrumentation) at first.

## 4. Dependencies
- `@sentry/nextjs` (or GlitchTip-compatible `@sentry/nextjs` with DSN override). **Necessary?** Yes for grouped error alerting; the alternative (custom) is a log aggregator with dashboards — a new product, not a weekend task.

## 5. File-level impact
- **New:** `src/instrumentation.ts` (Sentry init), `sentry.client.config.ts`, `sentry.server.config.ts`, `src/core/observability/scrub.ts` (PII scrub), `src/tests/observability.test.ts` (scrub correctness).
- **Modified:** `src/core/services/loggerService.ts` (server-side error → `Sentry.captureException`; remove dead `POST /api/logs` or redirect), `src/app/api/_lib/*` error paths (central `withErrorHandling` wrapper — a few routes already pattern-match; standardize), `src/app/error.tsx` + `global-error.tsx` (client capture), `package.json`, `.env.example` (`SENTRY_DSN`, `SENTRY_ENVIRONMENT`), `ci/github-actions-ci.yml` (sourcemaps upload, `SENTRY_AUTH_TOKEN` secret).
- **Removed:** the dead `POST /api/logs` call path.

## 6. Database impact
- **None.**

## 7. Security impact
- Secrets: `SENTRY_DSN` is public (client) but harmless; `SENTRY_AUTH_TOKEN` server-only (CI secret). PII scrubbing is mandatory (phones are personal data — Iranian privacy expectations + GDPR-style care).
- Failure behavior: Sentry outage must never break the app (`captureException` is fire-and-forget); no data path depends on it. **Fail-closed property preserved** (observability is out-of-band).

## 8. Financial safety
- None directly; but alerting on webhook/payment failures is a *financial safety improvement* — alert rules: `payment:webhook` 5xx spike, `PAYMENT_WEBHOOK_UNCONFIGURED` (fail-closed breach), pool errors.

## 9. Failure modes
- Sentry down: no impact on app.
- DSN misconfigured: SDK no-ops; log a warning.
- High error volume: rate-limit Sentry events (SDK default `maxBreadcrumbs`, plus `tracesSampleRate` budget) to avoid cost spikes.

## 10. Rollback
- Remove `instrumentation.ts` + config; unset DSN — zero runtime behavior change; zero-downtime.

## 11. Test plan
- Unit: scrubber removes phone/email/IP patterns; masks match `maskMobile`.
- Integration: forced error in a route handler → captured event contains no PII (assert against a local Sentry/GlitchTip test DSN or mocked transport).
- E2E: none needed.

## 12. Observability (of the observability)
- Sentry dashboards (error rate by route, release), alert rules, `SENTRY_ENVIRONMENT` = `production|staging|preview`.

## 13. Performance
- Client bundle +~35–60 KB gzip (SDK, tree-shaken `@sentry/nextjs` client); server overhead negligible; `tracesSampleRate: 0.1` default. Memory: minimal.

## 14. Migration strategy
- Additive; enable `tracesSampleRate: 0` first (errors only), then 0.1; staging first.

## 15. Risk
- Technical: **Low** · Security: **Low** (PII scrub is the watch-item) · Data-integrity: **None** · Regression: **Low** · Operational complexity: **Low**.

## 16. Acceptance criteria
- A forced 500 in staging appears in Sentry within 1 min with a full stack trace, no PII in payloads (asserted).
- Webhook failure alert fires on staging mock failure.
- All 23 suites green; `POST /api/logs` dead code removed.

---

# P6 — TanStack Query / server-state layer (benchmark F7 — HIGH)

## 1. Current state
- `apiService` (used by 4 service files) and raw `fetch` + `authHeaders()` in ~30 client pages; each mount refetches; no cache, no dedup, no retry, no optimistic updates, no invalidation; loading states are bespoke per page.
- Server components are used for some pages (SEO surfaces) — those stay untouched.

## 2. Proposed state
- Add TanStack Query **client-side only** for the interactive dashboards (client/specialist dashboards, chat, notifications, offers, payment pages): one `QueryClientProvider` in `src/app/providers.tsx`; `useQuery`/`useMutation` over the existing `apiService` (keep its error normalization as the `queryFn`), with sensible defaults (`staleTime` 30–60 s for dashboards, `retry: 1`), optimistic updates for favorites/offers/read-state, and `queryKey` discipline.
- Keep server components and raw `fetch` for public/SEO pages (no change). Keep `apiService` as the transport; TanStack adds caching/invalidation on top.
- Do **not** migrate the 4 core service files to TanStack (they are logic services, not components).

## 3. External reference
- **TanStack Query v5** with the official Next.js App Router prefetch/hydrate pattern: borrow **cache + stale-while-revalidate + mutation invalidation**; do **not** borrow server-side prefetch/dehydrate complexity initially (add later only where SSR data is needed client-side).

## 4. Dependencies
- `@tanstack/react-query` (+ `@tanstack/react-query-devtools` dev). **Necessary?** Implementable without it (hand-rolled SWR cache hook), but that recreates a subtle, battle-tested cache incorrectly; the dependency is justified. ~13 KB gzip.

## 5. File-level impact
- **New:** `src/app/providers.tsx` (QueryClientProvider, per-request client on server / singleton on browser), `src/core/hooks/queries/*.ts` (query keys + options for requests/offers/notifications/chat), `src/tests/query-keys.test.ts` (key contract).
- **Modified:** `src/app/layout.tsx` (wrap providers), the ~10 heaviest client pages (client dashboard, specialist dashboard, chat, notifications, favorites, offers, payments) — convert `useEffect+fetch` to `useQuery`, mutations to `useMutation` with `invalidates`.
- **Removed:** nothing.

## 6. Database impact
- **None.**

## 7. Security impact
- None: queries hit the same authenticated routes; no new endpoints; no data stored server-side by the client cache beyond what the API returns. Ensure no query data is persisted to `localStorage` (defaults: memory only).

## 8. Financial safety
- Mutations (payment actions) still go through `apiService`/route handlers unchanged; TanStack only manages UI state and refetching. Optimistic updates must be **UI-only** (e.g., favorites, read flags) — never optimistic for payment/escrow/ledger mutations.

## 9. Failure modes
- Cache wrong/stale: `staleTime` bounded + invalidation on mutation + manual `refetch` affordances; server remains truth.
- Duplicate requests: deduped by TanStack (improvement).
- Provider missing on a page: falls back to direct fetch (no crash) — keep `apiService` usable standalone.

## 10. Rollback
- Remove provider + revert page changes — pure additive; zero-downtime.

## 11. Test plan
- Component tests (Vitest, when added in P7) or integration: query hook returns normalized `ApiResponse`; mutation invalidation triggers refetch; optimistic favorite toggles correctly and rolls back on failure.
- E2E: existing P4 specs must still pass (they exercise the same pages).

## 12. Observability
- TanStack devtools in dev only; network tab parity with `fetch`; no new prod telemetry.

## 13. Performance
- Latency: perceived (cached) latency → near-instant on revisit; network: dedup + refetch-window reduces requests; bundle +13–15 KB gzip; memory: cache grows bounded by `gcTime` (5 min default); server cost: fewer requests = fewer cold starts.

## 14. Migration strategy
- Additive, page-by-page (start with notifications + favorites, then dashboards, then chat after P1). Feature flag not needed; ship progressively behind the provider (provider is harmless if unused).

## 15. Risk
- Technical: **Low** · Security: **Low** · Data-integrity: **Low** (UI-only cache) · Regression: **Medium** (page refactors — covered by E2E) · Operational complexity: **Low**.

## 16. Acceptance criteria
- Dashboard pages reuse cached data without refetch on tab-switch (verified in devtools network tab).
- Optimistic favorite/read-state rolls back correctly on failure (test).
- P4 E2E suite green after migration of the affected pages.

---

# P7 — Accessibility-critical UI primitives (benchmark F6 — HIGH)

## 1. Current state
- Hand-rolled `src/components/ui/Modal.tsx`, `Drawer.tsx`, `Select.tsx`, `Tabs.tsx`, `DropdownPanel.tsx`, `Toast.tsx`, `ConfirmDialog.tsx` etc. Good intentions exist (focus-visible styles, 44px targets, aria-label codemods) but the **behavioral** patterns — focus trap/restore, roving tabindex, `aria-modal`, combobox/listbox ARIA, escape handling, scroll lock — are implemented ad hoc and untested against screen readers/keyboard.
- Existing usage: Modals/Selects/Tabs used across auth, checkout, admin, chat.

## 2. Proposed state
- Swap the **behavior layer** of the a11y-critical primitives to **Radix UI** primitives while **keeping the Karixo Tailwind styling and API surface** (shadcn pattern): `Dialog` (Modal, ConfirmDialog, Drawer via Dialog), `Select`, `Tabs`, `DropdownMenu`, `Toast` (with aria-live), `Label`.
- Keep the component filenames and props (`variant`, `size`, etc.) so callers don't change; restyle with the existing tokens.
- Add `eslint-plugin-jsx-a11y`, axe-core checks in CI (a11y smoke on key pages), and a keyboard-only test pass (P4 Playwright `test.a11y` or axe-core in E2E).
- RTL: Radix respects the document `dir="rtl"` (we already set it); verify select/dialog positioning in RTL in E2E.

### Approach comparison
| | **A: Radix primitives (recommended)** | B: Headless UI | C: Keep hand-rolled + fix |
|---|---|---|---|
| A11y completeness | WAI-ARIA compliant, screen-reader tested, focus trap/restore built in | Good but smaller component set, less maintained per 2026 ecosystem reports | Re-audit + re-test everything ourselves forever |
| Effort | Copy-paste wrappers per component | Similar effort | Largest long-term effort, weakest guarantee |
| Why | Standard shadcn path; ~15–20 KB for the used primitives | — | — |

## 3. External reference
- **shadcn/ui + Radix**: borrow the **copy-paste wrapper pattern** (behavior from Radix, styling ours) and the Radix accessibility contract; do **not** borrow shadcn's visual design or its full component set (our design language is preserved).

## 4. Dependencies
- `@radix-ui/react-dialog`, `react-select`, `react-tabs`, `react-dropdown-menu`, `react-toast`, `react-label` (+ `react-slot`). **Necessary?** The five hard behaviors (focus trap, combobox, roving tabindex, toast live regions) are exactly what these primitives exist for; hand-rolling them correctly is a documented source of a11y failures. ~15–20 KB total gzip for used primitives.

## 5. File-level impact
- **Modified:** `src/components/ui/Modal.tsx`, `Drawer.tsx`, `ConfirmDialog.tsx`, `Select.tsx`, `Tabs.tsx`, `DropdownPanel.tsx`, `Toast.tsx` (internals → Radix; public API unchanged), `eslint.config.mjs` (jsx-a11y plugin), `src/tests/ui-a11y.test.ts` (new: axe-core + keyboard assertions).
- **New:** `src/components/ui/radix-wrappers.tsx` (shared `asChild`/portal helpers) or per-file.
- **Removed:** internal hand-rolled focus/scroll code within those files.

## 6. Database impact
- **None.**

## 7. Security impact
- None (UI-layer only). Confirm dialogs retain their original confirm/cancel semantics.

## 8. Financial safety
- Checkout/payment modals (e.g., payment confirm, refund request) keep identical handlers; only presentation changes. Verify no button order/disabled-state regressions in payment flows (E2E covers).

## 9. Failure modes
- Radix portal SSR mismatch: Radix handles hydration; verify with existing SSR pages (build-time check).
- RTL positioning issues: covered by E2E visual assertions.
- If a wrapper has a bug: revert that single component file.

## 10. Rollback
- Per-file git revert (each wrapper is isolated); zero-downtime.

## 11. Test plan
- a11y: axe-core scan on login/checkout/admin pages (0 critical violations); keyboard-only pass: Tab through Modal open/close, Select with arrow keys, Tabs with arrow keys; focus returns to trigger on close (asserted).
- RTL: dialog/select renders correctly in RTL (Playwright screenshot/geometry assertion).
- Regression: existing P4 E2E flows through affected modals.

## 12. Observability
- None needed (UI); axe results as CI artifact.

## 13. Performance
- Bundle +15–20 KB gzip (radix primitives only); no runtime perf change; slight memory for portals.

## 14. Migration strategy
- Per-component additive swaps (Modal first — highest use), each with its own PR + a11y test; feature flag not needed.

## 15. Risk
- Technical: **Low** · Security: **None** · Data-integrity: **None** · Regression: **Medium** (visual churn risk — mitigated by keeping styling tokens and E2E) · Operational complexity: **Low**.

## 16. Acceptance criteria
- axe-core scan: 0 critical/serious violations on core pages.
- Keyboard-only full-flow test passes (login → dashboard → modal → checkout confirm).
- Payment confirm modal behaves identically (E2E asserts same flow, buttons, focus).
- All 23 suites + P4 E2E green.

---

# P8 — Booking concurrency & timezone (benchmark F10 — HIGH)

## 1. Current state
- `src/core/booking/availabilityEngine.ts` generates slots purely from `booking_settings` + rules + exceptions + existing bookings; **no reservation/lease** — two clients can view the same free slot and both submit; the DB unique index `idx_bookings_no_double_booking` (23505 handled in `src/app/api/bookings/route.ts`) is the backstop (good — prevents actual double booking).
- Timezone: `bookingSettings` has **no timezone column**; `getDayOfWeek` uses `new Date(dateStr + "T12:00:00")` (server-local), `addDays` uses `toISOString()` (UTC) — date arithmetic can shift a day across DST boundaries (Iran DST: ~March 21 / Sept 21) and the server's tz may differ from the specialist's.
- `minAdvanceHours` compares against server `now` — same skew.

## 2. Proposed state
- **Slot reservation lease** (Cal.diy pattern): new table `slot_reservations` (specialist_id, booking_date, start_time, reserved_by_user_id, expires_at, status). When a client selects a slot (new endpoint `POST /api/bookings/slots/reserve`), insert a lease with `expires_at = now() + 10 min` (renewable); slot generation treats active leases as unavailable; booking creation consumes/clears the lease; P2 job purges expired leases.
- **Authoritative backstop unchanged**: the unique index still rejects true double-booking; the lease only reduces the collision window from "race at submit" to "rare race", improving UX (better error message) and success rate.
- **Timezone model**: add `timezone` column to `booking_settings` (IANA name, default `Asia/Tehran`); rewrite slot math to compute in the specialist's zone using `date-fns-tz` (`zonedTimeToUtc` / `utcToZonedTime`); store `booking_date` as calendar date in the specialist's zone; compare `minAdvanceHours`/`maxAdvanceDays` in zoned time; persist nothing else — display remains Jalali.
- **Cache (optional, after P1/P6):** computed slot lists cached in Redis (Upstash) keyed `slots:{specialistId}:{from}:{to}` with TTL 60 s + invalidation on booking/reservation change. Deferred — not required for correctness.

### Approach comparison
| | **A: DB lease table + unique index (recommended)** | B: Redis lease | C: Rely on unique index only |
|---|---|---|---|
| Durability | Lease survives restarts, transactional with booking | Faster, but Redis is optional infra; availability-dependent | No UX improvement; frequent 23505 errors |
| Consistency | Single DB of truth, joins with bookings | Extra consistency domain | — |
| Why | Matches existing architecture (DB-first, idempotent, P2 cleanup) | — | Rejected: keeps the friction |

## 3. External reference
- **Cal.com/Cal.diy**: borrow the **temporary slot reservation with expiry** (their `selectedSlot` reservation + release-on-expiry) and **timezone-aware availability**; do **not** borrow their calendar federation, recurrence, or Redis-first slot service.

## 4. Dependencies
- `date-fns-tz` (tiny; `date-fns` already present). **Necessary?** Timezone math is genuinely hard (DST + zoned day boundaries); hand-rolling via `Intl` is error-prone. Alternatively implement with native `Intl.DateTimeFormat` parts — possible but verbose; `date-fns-tz` is justified.
- No other deps. Redis/Upstash optional (deferred).

## 5. File-level impact
- **New:** `src/core/booking/slotReservation.ts` (lease create/renew/release/purge, advisory availability), `src/app/api/bookings/slots/reserve/route.ts`, `src/app/api/bookings/slots/release/route.ts`, `src/tests/slot-reservation.test.ts`, `src/tests/booking-timezone.test.ts`.
- **Modified:** `src/core/booking/availabilityEngine.ts` (accept leases + timezone), `src/app/api/bookings/route.ts` (consume lease, timezone-aware conflict message), `src/db/schema.ts` + migration (below), specialist booking-settings UI (`src/app/specialist/booking/*`), `src/app/api/specialists/me/booking-settings/route.ts` (timezone field), `src/services/maintenance/cleanup-service.ts` (expired lease purge) + P2 schedule.

## 6. Database impact
- **Migration `0026_booking_timezone_reservations.sql` (additive):**
  - `ALTER TABLE booking_settings ADD COLUMN timezone varchar(64) NOT NULL DEFAULT 'Asia/Tehran';` (backfill default).
  - New table `slot_reservations`: `id uuid pk`, `specialist_id text not null`, `booking_date date not null`, `start_time varchar(5) not null`, `reserved_by text not null`, `expires_at timestamptz not null`, `status varchar(16) not null default 'active'`, `created_at timestamptz default now()`; index `(specialist_id, booking_date, start_time)` partial `WHERE status='active'`; FK to `specialistProfiles.id` and `users.id`.
  - No backfill beyond the timezone default; no data migration for existing bookings (their `booking_date`/`start_time` are calendar values already in specialist-local time by convention — document it).
- Integrity: lease insert uses the same conflict path (unique partial index) so two clients can't lease the same slot; booking creation must, inside the transaction, delete the active lease **and** rely on the booking unique index (both in one tx).

## 7. Security impact
- Auth: reserve/release endpoints use `requireCallerUser` (client only, or the specialist for own slots); lease rows scoped by `reserved_by` — a user can only release their own lease (ownership check). Rate limit reserve endpoint (e.g. 60/min/user) to prevent lease spam. RBAC unchanged.

## 8. Financial safety
- **No money path changes.** Lease expiry can **never** cancel/alter an existing booking or payment — leases are pre-booking state only; purge is safe. Deposit system (`depositSystem.ts`) is untouched. Booking status/state machine unchanged.
- The only interaction: after a paid/confirmed booking exists, that slot is covered by the unique booking index; leases are advisory.

## 9. Failure modes
- DB down: reserve endpoint 500s; booking creation still works (falls back to unique-index path — lease is advisory).
- Lease never purged (job down): slots remain marked busy until P2 job runs or TTL check at slot-generation time (generateAvailableSlots filters `expires_at > now()` — purge is a cleanup, not correctness).
- Duplicate reserve request: unique partial index → 23505 → return existing lease (idempotent).
- Job runs twice: purge is idempotent (`DELETE WHERE expires_at < now()`).
- Timezone migration half-applied: default `Asia/Tehran` keeps old behavior for un-updated rows.

## 10. Rollback
- Revert code per file; migration is additive (drop `slot_reservations` + timezone column is safe — no dependent prod data beyond a default column); zero-downtime.

## 11. Test plan
- Unit: slot generation excludes active leases; expired leases excluded; DST boundary tests (`Asia/Tehran` March/September transitions — a booking at 00:30 after spring-forward doesn't shift day); `minAdvanceHours` computed in specialist zone.
- Integration: reserve → second reserve same slot fails; booking consumes lease; lease purge idempotent; unique-index double-booking still rejected (existing test preserved).
- Concurrency: two parallel reserves → exactly one wins (asserted).

## 12. Observability
- Log lease collisions (rare), timezone misconfig warnings; count of purged leases in `scheduled_runs`.

## 13. Performance
- Slot generation adds a small lease query (indexed); negligible. Cache later removes repeated computation.

## 14. Migration strategy
- Additive: migration first (timezone default), then engine changes behind a code flag `BOOKING_TZ_ENABLED` (default on after tests), then reserve endpoints + UI. Backward compatible: existing settings default to Tehran.

## 15. Risk
- Technical: **Medium** (timezone math) · Security: **Low** · Data-integrity: **Low-Medium** (lease/booking interplay — mitigated by unique-index backstop + tests) · Regression: **Medium** (booking is core) · Operational complexity: **Low**.

## 16. Acceptance criteria
- Two clients cannot lease the same slot simultaneously (test).
- Booking created after lease ⇒ lease cleared; booking never cancelled by lease expiry (test).
- DST test matrix green for `Asia/Tehran`.
- Existing booking E2E + financial suites green.

---

# P9 — RBAC reconciliation + defense-in-depth (benchmark F8 — HIGH)

## 1. Current state
- Enforcement: static matrix `src/core/auth/rbac.ts` (`rolePermissions`), used by `hasPermission/requirePermission` in `src/core/auth/rbac.ts` and route guards (`src/app/api/_lib/authorization.ts`, `slice.ts`, `session.ts` resolves role from DB).
- Administration: DB tables `roles`, `permissions`, `rolePermissions`, `systemUsers` with admin CRUD (`src/app/api/admin/roles*`, `system-users*`) — **these two sources can drift**: editing a role in the admin UI has no effect on the matrix the guards actually use, or vice versa.
- The route-scan test (`api-authorization.test.ts`) ensures every mutating route has *a* guard — excellent, but doesn't check the matrix is coherent with the DB.

## 2. Proposed state
**Single source of truth, additive, no enforcement rewrite:**
- Declare the **static TS matrix as the source of truth for runtime enforcement** (typed, tested, zero-query — appropriate at this scale) and make the **DB roles/permissions layer a generated mirror**: a new "sync" step (seed/script + admin-triggered) writes matrix → DB tables (`roles`/`permissions`/`rolePermissions`) so admin UI reads and audit show the real enforcement model.
- Change admin role/permission **write** endpoints to be **append-only proposal → approval → apply-as-matrix-change** (or simpler: make role-edit endpoints read-only + clearly labeled "managed in code", and only `systemUsers` (which users hold which role) remains editable in DB — that's genuinely dynamic data).
- Add an invariant test: **matrix and DB mirror are equal** (diff on every CI run) — drift becomes a failed build.
- **Optional defense-in-depth (phase 3, low priority within this item):** Postgres RLS on the 3 most sensitive tables (messages, payment/escrow, KYC documents) using a session variable + a non-owner app role; documented as a guardrail, not a replacement. Requires a separate app DB role and careful `FORCE ROW LEVEL SECURITY` handling — worth a dedicated RFC before doing; **not** required to close the drift bug.

### Approach comparison
| | **A: Matrix = source of truth + DB mirror (recommended)** | B: DB = source of truth (guards query DB) | C: RLS replaces app checks |
|---|---|---|---|
| Risk | Zero enforcement change; fixes drift + audit | Rewrite of every guard + per-request DB load/cache invalidation; high regression risk for no functional gain | Would not fix drift and adds a new failure domain; contradicts "preserve existing guards" |
| Why | Smallest correct step | Rejected — replacement not justified | Rejected — not a replacement |

## 3. External reference
- **Casbin / ZenStack**: borrow the *idea* of a single declarative policy model + policy tests; do **not** borrow the libraries (they bring their own DSL/runtime and, in ZenStack's case, require Prisma).
- **Postgres RLS docs**: borrow the fail-closed row-filter *concept* for later; not now.

## 4. Dependencies
- **None.**

## 5. File-level impact
- **New:** `scripts/sync-rbac.mjs` (matrix → DB upsert; idempotent; used by CI + deploy), `src/tests/rbac-drift.test.ts` (matrix vs DB diff), optional `src/app/api/admin/roles/sync/route.ts` (admin-triggered sync).
- **Modified:** `src/app/api/admin/roles/route.ts` + `[id]/route.ts` (write → read-only with explanatory error, or wrap writes behind the sync flow), `src/db/rbacSeed.ts` (generate from matrix instead of hardcoded duplicates), `ci/github-actions-ci.yml` (run sync + drift test), docs (`docs/api-contracts.md` note).
- **Removed:** nothing.

## 6. Database impact
- No schema change. `rbacSeed` may be regenerated; backfill = run `scripts/sync-rbac.mjs` (idempotent upsert). Drift test protects forward.

## 7. Security impact
- Authorization: enforcement unchanged (matrix still guards); admin role-edit no longer silently does nothing — either it works via sync or it's read-only; audit logs record sync events. The route-scan invariant test remains the net.
- Rate limiting: none new. Secrets: none.

## 8. Financial safety
- RBAC governs `admin.finance.manage`, `settlement.manage` etc. The change **tightens** coherence between the declared model and the enforcement model — strictly safer. No money math touched.

## 9. Failure modes
- Sync fails (DB down): guards unaffected (matrix is code); admin UI shows stale mirror — acceptable; drift test catches.
- Half-deployed migration: none.
- Duplicate sync: upsert idempotent.

## 10. Rollback
- Revert admin endpoint changes; sync script is safe to re-run/stop. Zero-downtime.

## 11. Test plan
- Unit: matrix→DB upsert matches; drift test fails when a role is changed in only one place.
- Security: after sync, admin-UI role listing equals matrix; route-scan invariant still passes.
- E2E: admin user edits `systemUsers` role assignment → effective immediately (DB-backed path preserved).

## 12. Observability
- Log sync runs (`scheduled_runs` or `adminActivityLogs`); drift test results in CI.

## 13. Performance
- Negligible (sync is batch; enforcement unchanged — no per-request DB hit added).

## 14. Migration strategy
- Additive; run sync in CI for N days before locking admin writes; flag `RBAC_SYNC_ONLY` to flip admin role-edit behavior.

## 15. Risk
- Technical: **Low** · Security: **Low (improvement)** · Data-integrity: **Low** · Regression: **Low** · Operational complexity: **Low**.

## 16. Acceptance criteria
- Drift test green in CI; matrix and DB mirror equal after sync.
- Admin role-edit endpoints either apply (via sync) or clearly refuse with guidance — no silent no-ops.
- Route-scan invariant + all 23 suites green.

---

# P10 — Account recovery & staff MFA (benchmark F9 — HIGH)

## 1. Current state
- OTP-only phone auth; `otp_challenges` (HMAC digests), per-phone+IP rate limits, enumeration-safe generic responses, session rows with `ipAddress/userAgent/lastUsedAt/revokedAt`, multi-device sessions.
- No backup codes: a user who loses the SIM (or cannot receive SMS — travel/network) is locked out permanently; no staff MFA (staff OTP-only, same as customers).
- Session management UX: no UI/endpoints to list or revoke devices.

## 2. Proposed state
- **Recovery codes (additive):** on first login after this ships, offer "generate recovery codes" — 8 random 10-char codes stored as HMAC digests (same pattern as OTP), shown once, rate-limited verify endpoint (`POST /api/auth/recovery/verify`) that behaves exactly like OTP verify (creates a session), single-use, per-user cap, revocable. **Preserves** the OTP architecture (same challenge table shape or a sibling table), enumeration-safe (generic errors), fail-closed (codes never stored plaintext).
- **Staff TOTP (additive):** for `admin`/`super_admin`/`financial_manager`/`support_agent`/`moderator`/`system_users`: optional TOTP enrollment (QR secret), required on login when enrolled; implemented with `node:crypto` HMAC-SHA1 per RFC 6238 (zero dep, ~80 lines + tests) or `otplib` (battle-tested, tiny) — **recommend `otplib` for auditability, manual implementation as acceptable alternative**. Secret stored encrypted/HSM-free but access-restricted; recovery codes also work for staff.
- **Session management:** `GET /api/auth/sessions` (list own devices), `POST /api/auth/sessions/[id]/revoke` (revoke other sessions; ownership enforced; current session cannot self-revoke without re-auth). UI in profile settings.

## 3. External reference
- **Better Auth / Auth.js / Clerk** passwordless+MFA flows and **GitHub recovery codes**: borrow the *patterns* (single-use hashed recovery codes, TOTP enrollment, session registry); do **not** borrow the libraries (would orphan the hardened Iranian OTP flow — replacement not justified; the integration seam is ours).

## 4. Dependencies
- `otplib` (recommended; ~10 KB) for TOTP — **necessary?** No; RFC 6238 is implementable with `node:crypto` (HMAC-SHA1, base32) in ~80 lines, and we should test it; `otplib` just removes foot-guns (time-step skew handling, base32). Either is acceptable; pick `otplib` for auditability.
- No other deps.

## 5. File-level impact
- **New:** `src/services/otp/recovery-codes.ts` (generate/hash/verify), `src/services/otp/totp.ts` (or `totp-service.ts`), `src/app/api/auth/recovery/generate/route.ts`, `src/app/api/auth/recovery/verify/route.ts`, `src/app/api/auth/totp/enroll/route.ts`, `src/app/api/auth/totp/verify/route.ts`, `src/app/api/auth/sessions/route.ts`, `src/app/api/auth/sessions/[id]/revoke/route.ts`, `src/app/profile/security/page.tsx` (recovery codes + TOTP + sessions UI), `src/tests/recovery-codes.test.ts`, `src/tests/totp.test.ts`, `src/tests/session-management.test.ts`.
- **Modified:** `src/app/api/auth/otp/verify/route.ts` (staff TOTP check hook), `src/core/services/authService.ts` (client API for new endpoints), `src/db/schema.ts` + migration, `.env.example` (none new), `src/app/api/_lib/authorization.ts` (staff TOTP required flag).

## 6. Database impact
- **Migration `0026_auth_recovery.sql` (additive):** new table `recovery_codes` (`user_id`, `code_hash` unique, `created_at`, `used_at`, `revoked_at`, index on user_id) and `totp_secrets` (`user_id` pk, `secret_encrypted` (or `secret` with restricted access — recommend encrypting with `OTP_HMAC_SECRET`-derived key), `enabled_at`, `last_verified_at`). Sessions table needs **no change** (already has device data).
- Backfill: none. Integrity: single-use via `UPDATE … SET used_at = now() WHERE code_hash = ? AND used_at IS NULL RETURNING` (atomic claim); TOTP enrollment one-per-user.

## 7. Security impact
- Auth: recovery verify endpoint rate-limited like OTP verify (5/2 min); generic responses (no "valid code" oracle); codes single-use; TOTP secrets encrypted at rest; staff TOTP enforced at login for enrolled users — **fail-closed**: if TOTP verification fails, no session (never falls back to OTP-only for an enrolled staff member).
- Secrets: TOTP secret encryption key derived from existing `OTP_HMAC_SECRET` (or new `TOTP_ENCRYPTION_KEY`); recovery code hashes HMAC — never stored raw.
- RBAC: TOTP requirement applies by role via existing `hasPermission`/role check.

## 8. Financial safety
- Recovery codes and TOTP only gate **authentication**; they never touch money math. Staff financial actions (`settlement.manage`) become *more* protected. Ledger/escrow/payment code untouched.

## 9. Failure modes
- SMS provider down: recovery codes are the escape hatch (that's the point).
- User loses codes + SIM: admin-assisted reset flow (existing `system-users` admin can reset — keep, audit-logged).
- TOTP clock skew: `otplib` window 1 (allow ±1 step) to avoid lockouts.
- Duplicated verify request: atomic single-use claim → second attempt fails.
- Half-deployed migration: new tables only; old code ignores them.

## 10. Rollback
- Remove endpoints + UI + tables (drop `recovery_codes`, `totp_secrets`); TOTP enforcement flag `STAFF_TOTP_REQUIRED=false` reverts behavior; zero-downtime.

## 11. Test plan
- Unit: code generation entropy; hash≠plaintext; single-use claim; TOTP RFC 6238 vectors (test against published test vectors); time-window logic.
- Integration: recovery login creates session; generic error for invalid code; staff with TOTP cannot log in without it (fail-closed); session revoke kills other sessions (token invalidated server-side).
- Security: brute-force attempts on recovery endpoint rate-limited; TOTP secret never returned after enrollment.

## 12. Observability
- Log (audit) code generation, staff TOTP enrollment, session revocations (`userActivityLogs`/`auditLogs`); alert on repeated failed staff TOTP attempts.

## 13. Performance
- Negligible (crypto ops are µs; two new indexed tables).

## 14. Migration strategy
- Additive + feature flags: `RECOVERY_CODES_ENABLED=true`, `STAFF_TOTP_REQUIRED=false` first (enrollment available), flip to required after a rollout period + support docs.

## 15. Risk
- Technical: **Low-Medium** (crypto correctness — mitigated by test vectors) · Security: **Low (improvement)** · Data-integrity: **Low** · Regression: **Low** (additive) · Operational complexity: **Low-Medium** (support implications for lockouts).

## 16. Acceptance criteria
- User generates 8 codes, logs in with one (test), reuse of the same code fails (single-use).
- Staff user enrolls TOTP; login without TOTP fails; with TOTP succeeds (fail-closed).
- Session list shows devices; revoking another device invalidates it server-side immediately (test).
- Existing OTP suites + route-scan invariant green.

---

# A. FINAL RECOMMENDED ARCHITECTURE (post-P1–P10)

```
Browser (RTL Persian UI, existing design system)
 ├─ Public/SEO pages ......... Next.js Server Components (unchanged)
 ├─ Interactive dashboards ... TanStack Query over apiService (P6)
 ├─ Chat/notifications ....... Centrifugo client via wsService interface (P1)
 │                             REST remains the system of record
 └─ a11y-critical primitives . Radix behavior + Karixo styling (P7)

Netlify (serverless)
 ├─ Next.js App (routes, guards, state machines — unchanged)
 ├─ Scheduled functions ...... auto-release / expiry / cleanup (P2)
 ├─ /api/realtime/token ...... mints short-lived Centrifugo JWT (P1)
 ├─ /api/search, sitemap ..... Postgres-first (P3)
 └─ instrumentation ......... Sentry errors+perf (P5)

PostgreSQL (Supabase)
 ├─ Domain schema (60+ tables — unchanged)
 ├─ Append-only ledger, wallets cache, escrow (UNCHANGED)
 ├─ + outbox_events (P1), slot_reservations + booking_settings.timezone (P8),
 │   recovery_codes + totp_secrets (P10), scheduled_runs (P2)
 └─ RBAC mirror tables synced from the static matrix (P9)

Centrifugo (self-hosted small node) — transport only, non-authoritative (P1)

CI (GitHub Actions)
 ├─ typecheck/lint/build + 23 suites + drift/RBAC + a11y (existing + P9)
 ├─ Playwright E2E (P4)
 └─ sourcemaps → Sentry (P5)
```

**Invariants preserved:** financial architecture, OTP architecture, server-authoritative money math, append-only ledger, RBAC guards (unchanged enforcement), migration discipline, Persian-first RTL, design language, custom admin, Drizzle, transition tables, frame-sequence animation, fail-closed production behavior.

---

# B. PHASED IMPLEMENTATION PLAN

| Phase | Items | Dependencies | Est. |
|---|---|---|---|
| **P0 (housekeeping)** | Rename package; fix README realtime claim; add jsx-a11y + CodeQL/Dependabot/gitleaks to CI | none | 1–2 d |
| **P1** | Scheduled jobs (Netlify) + `scheduled_runs`; auto-release idempotency hardening | none | 3–5 d |
| **P2** | Observability (Sentry errors-only) + PII scrub + dead `/api/logs` removal | none | 2–3 d |
| **P3** | Search/sitemap DB-first + trgm index + seed parity test | migration 0027 | 3–5 d |
| **P4** | Playwright E2E (auth → payment → dispute → RBAC) | none | 5–8 d |
| **P5** | Realtime: outbox + token endpoint + Centrifugo + wsService real client + client pages | migration 0026, P1 outbox drain | 2–3 w |
| **P6** | TanStack Query on dashboards/notifications | P4 (regression net) | 1–2 w |
| **P7** | Radix swaps (Modal → Select → Tabs → Toast/Drawer) + axe in CI | P4 (a11y E2E) | 1–2 w |
| **P8** | Booking lease + timezone engine | migration 0026, P1 purge job | 1–2 w |
| **P9** | RBAC sync + drift test + admin write lock | none | 3–5 d |
| **P10** | Recovery codes + staff TOTP + session mgmt | migration 0026 | 1 w |

Order rationale: jobs + observability first (cheap, de-risk everything), then search/E2E (test net), then realtime (biggest user-visible win), then UX layers, then booking/auth hardening.

---

# C. DEPENDENCY ADDITION LIST

| Package/Service | Plan | Size | Necessary? | Alternative |
|---|---|---|---|---|
| `centrifugo` (server) | P1 | ~10 MB binary | Yes (persistent transport) | Supabase Realtime (auth mismatch), SSE (unreliable on serverless) |
| `centrifuge` (npm client) | P1 | ~5–10 KB gz | No (raw WS ok) | raw WebSocket |
| `jose` | P1 | ~15 KB gz | No (manual HS256 ok) | node:crypto HMAC |
| `@sentry/nextjs` | P5 | ~35–60 KB gz client | Yes (grouped alerting) | GlitchTip (same SDK), SigNoz (heavier) |
| `@tanstack/react-query` | P6 | ~13 KB gz | Yes (mature cache) | hand-rolled SWR hook |
| `@radix-ui/*` (dialog, select, tabs, dropdown-menu, toast, label) | P7 | ~15–20 KB gz | Yes (a11y behavior) | Headless UI |
| `eslint-plugin-jsx-a11y` | P7 | dev | Yes (static a11y) | — |
| `@playwright/test` | P4 | dev | Yes (browser E2E) | Cypress |
| `date-fns-tz` | P8 | ~3 KB gz | No (native Intl ok) | manual zoned math |
| `otplib` | P10 | ~10 KB gz | No (RFC 6238 manual ok) | node:crypto implementation |
| `inngest` | P2 later | ~50 KB | No (Netlify scheduled functions first) | BullMQ (needs Redis+worker) |
| **Rejected:** bullmq, xstate, prisma, next-intl (now), three.js/R3F, medusa, saleor, tigerbeetle, better-auth, refine, meilisearch (now), posthog (now), redis (deferred) | — | — | — | — |

---

# D. DATABASE / MIGRATION PLAN

All additive; each migration independent and reverse-safe:

1. **0026_auth_booking_realtime.sql** (or split into three): `slot_reservations`, `recovery_codes`, `totp_secrets`, `booking_settings.timezone` (default `Asia/Tehran`), `outbox_events` (+ `dedupe_key` unique, `(delivered_at, created_at)` index), `scheduled_runs`.
2. **0027_search_normalized.sql**: `pg_trgm` GIN index on specialist name/bio; optional generated normalized column.
3. No backfills except timezone default + seed parity check (P3).
4. Integrity notes: outbox rows inside originating tx; lease + booking in one tx; single-use code claim via atomic `UPDATE … RETURNING`; all new tables indexed for the P2/P5 consumers.

---

# E. SECURITY CHECKLIST

- [ ] Realtime token endpoint: session-authenticated, rate-limited, 5-min expiry, no privileged claims
- [ ] Centrifugo: channel-permission namespaces; membership enforced at issue + subscribe
- [ ] Scheduled function: secret-header auth; no user input; per-job failure isolation
- [ ] Sentry: PII scrub (phone/IP) verified by test; `sendDefaultPii:false`; server secret in CI only
- [ ] Search: same verified/active filters; parameterized queries; rate limits intact
- [ ] Playwright: dev-gated OTP/mock only; no prod credentials; test DB isolated
- [ ] Radix swaps: no handler/security changes; confirm dialogs keep semantics
- [ ] Booking lease: ownership checks; reserve rate limit; lease never touches money
- [ ] RBAC: enforcement unchanged; admin writes locked or synced; drift test fails CI
- [ ] Recovery/TOTP: HMAC storage; single-use atomic claim; staff TOTP fail-closed; encrypted secrets
- [ ] All: fail-closed behavior re-verified (new endpoints must never weaken an existing guard)

---

# F. FINANCIAL SAFETY CHECKLIST

- [ ] No ledger/wallet/escrow/payment code modified by P1–P10 (verified by diff review per PR)
- [ ] Auto-release: status-predicate idempotency + `bookingEvents` audit row; skips disputes; never moves money
- [ ] Realtime events are notifications of committed state only; no money decision on the push path
- [ ] Optimistic UI (P6) never applied to payment/escrow/ledger mutations
- [ ] Slot leases never cancel/alter bookings or payments; unique booking index remains the backstop
- [ ] Settlement eligibility (staff approve) unchanged; disputes still block settlement
- [ ] Server-authoritative amounts: unchanged (payments lib untouched)
- [ ] Idempotency: payments (`pay:{requestId}:full`, `gateway_ref` unique) untouched; new idempotent consumers (outbox, leases, codes) use atomic claims
- [ ] Immutable financial history: ledger untouched; no UPDATE/DELETE on posted rows (existing invariant, re-asserted in tests)

---

# G. TESTING CHECKLIST

- [ ] Existing 23 suites: green after every phase (hard gate)
- [ ] P1: realtime unit (JWT, channels, outbox), integration (tx rollback ⇒ no event), E2E (two-browser chat), security (forged token), concurrency (parallel drain), failure (Centrifugo down ⇒ REST fallback)
- [ ] P2: idempotency double-run, dispute skip, secret-gated trigger, orchestrator partial-failure
- [ ] P3: DB search integration incl. Persian normalization, seed parity, sitemap bounds
- [ ] P4: Playwright journeys (auth, payment, dispute, RBAC, chat) + tracing artifacts
- [ ] P5: scrub unit tests, forced-error capture (no PII), alert fires
- [ ] P6: query-key contract, optimistic rollback, cache reuse assertions
- [ ] P7: axe 0 critical/serious, keyboard-only pass, RTL geometry, payment-modal regression
- [ ] P8: lease exclusion/expiry, DST matrix (`Asia/Tehran`), double-lease concurrency, backstop still rejects
- [ ] P9: drift test, sync idempotency, admin write behavior
- [ ] P10: RFC 6238 vectors, single-use codes, staff TOTP fail-closed, session revoke immediate

---

# H. ROLLBACK PLAN (summary)

Every item is additive and independently reversible:
- **Realtime:** `REALTIME_ENABLED=false` → REST fallback; drop outbox table; zero-downtime.
- **Jobs:** remove schedule entries / unset `CRON_SECRET`; manual endpoints remain.
- **Search:** git-revert 2 files; drop trgm index.
- **E2E/observability/query/a11y:** remove CI job/DSN/provider/wrappers; per-file revert.
- **Booking:** drop `slot_reservations` + timezone column; engine flag off.
- **RBAC:** revert admin endpoints; sync script safe to stop.
- **Recovery/TOTP:** flags off; drop tables.
All rollbacks are zero-downtime because none replace an existing system; they are additive layers with flags or trivially revertible file changes.

---

# I. EXPECTED BENEFITS

- **Trust UX:** chat messages, escrow/settlement/dispute events delivered <1 s (was: on reload / 30 s polls)
- **Reliability:** auto-settlement windows, request expiry, retention cleanup run on schedule (were: manual)
- **Correctness:** search/sitemap reflect real verified specialists (was: seeded fake data)
- **Safety net:** browser E2E on the money flows; a11y scans; RBAC drift fails CI
- **Operability:** errors alert within minutes (was: silent); scheduled runs audited
- **Performance:** cached client state, dedup, fewer polls; DB-first search
- **Security hardening:** staff MFA, account recovery, session management, RBAC coherence, defense-in-depth options
- **Bundle cost:** ~80–120 KB gzip total for all new client deps (Sentry + TanStack + Radix + Centrifuge) — acceptable for the product value

---

# J. RISKS AND TRADE-OFFS

| Risk | Level | Mitigation |
|---|---|---|
| Realtime adds an external process + secret (P1) | Med | Single Go binary; REST fallback; feature flag; staged rollout |
| Booking timezone math bugs (P8) | Med | DST test matrix; default `Asia/Tehran`; unique-index backstop unchanged |
| E2E flakiness (P4) | Low-Med | Sharding, retries, traces, nightly + PR gates |
| Bundle growth (~100 KB gz) | Low | Tree-shaken packages; code-split dashboards |
| RBAC admin UX change (P9) | Low | Read-only with clear messaging; sync endpoint; drift test |
| Staff lockouts from TOTP (P10) | Low-Med | Recovery codes + admin reset + clock-skew window + staged enforcement flag |
| Client-cache staleness (P6) | Low | Bounded staleTime + invalidation + server truth |
| Netlify scheduled-function limits | Low | Functions are idempotent; manual override endpoints retained; Inngest upgrade path |
| RLS (deferred) complexity | Med (if pursued) | Dedicated RFC; guardrail-only framing; never replaces app checks |

**Overall:** highest-value, lowest-risk sequence is P1 (jobs) → P2 (observability) → P3 (search) → P4 (E2E) before any user-visible layer changes; realtime (P5) is the largest single investment and the largest single user-visible payoff; P6–P10 layer on top with the E2E + 23-suite net already in place.

---

*End of implementation plan. Per instruction: nothing was modified, installed, deleted, migrated, committed, or pushed. Awaiting explicit approval of the plan (in whole or per-phase) before any implementation begins.*
