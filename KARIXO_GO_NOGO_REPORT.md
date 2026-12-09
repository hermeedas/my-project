> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# KARIXO — FINAL PRE-IMPLEMENTATION GO/NO-GO REPORT

**Date:** 2026-08-31
**Status:** FINAL VALIDATION — planning only. **Nothing was modified, installed, migrated, committed, pushed, or deployed.**
**Basis:** Repo re-audited from source (read-only); deployment environment facts verified against 2026 Netlify/Supabase/Centrifugo/Sentry documentation; implementation plan `KARIXO_IMPLEMENTATION_PLAN.md` reviewed line-by-line.

---

## 0. Validation summary (what changed vs. the approved plan)

| # | Finding | Impact on plan |
|---|---|---|
| V1 | **Netlify cannot host persistent WebSockets** (functions are Lambda-backed, request-scoped; no always-on process; no Docker). Confirmed by 2026 sources. | P1 must run the realtime transport **outside Netlify** OR use a transport that fits serverless. |
| V2 | **Supabase Realtime officially supports custom JWTs** (`realtime.setAuth(customJwt)`, RLS governs delivery). Supabase is already Karixo's production DB. | P1 primary recommendation **changes from Centrifugo → Supabase Realtime** (zero new runtime). Centrifugo demoted to an alternative requiring an external host. |
| V3 | Netlify **Scheduled Functions exist**: `netlify.toml [functions."name"] schedule = "@hourly"`, 30 s execution limit, run only on **published** deploys, **cannot be invoked by URL** (platform-internal trigger). | P2 **GO**: scheduled functions viable. The earlier "CRON_SECRET header" idea is unnecessary (triggers are not URL-invocable). Heavy jobs must stay under 30 s (bounded batches) or delegate to background functions. |
| V4 | **pg_trgm GIN indexes already exist** on `users(first_name)`, `users(last_name)`, `specialist_profiles(bio)` (migration 0022). | P3 **simplified**: pure code change; **migration 0027 (search index) deleted from the plan**. |
| V5 | `allowMockPaymentProvider()` = `NODE_ENV !== "production"` while `isProductionRuntime()` treats deploy-preview as non-production — **inconsistent gates**. | P4 **blocker found**: Playwright against `next start` (NODE_ENV=production) would get the fail-closed mock payment provider. Requires a small, tested alignment of the mock gate (or E2E on `next dev`). |
| V6 | `loggerService` production error sink posts to `POST /api/logs` — **no such route exists** (404, silent). | P5 justified: error visibility is currently zero. Dead sink removal included. |
| V7 | Latest migration = **0025**; no collisions with proposed names (`slot_reservations`, `recovery_codes`, `totp_secrets`, `scheduled_runs`, `booking_settings.timezone` all free). | Migration numbering 0026+ confirmed free; all additive. |
| V8 | Financial invariants re-verified in source: payments idempotency key (`pay:{requestId}:full`) + unique `gateway_ref` + `FOR UPDATE`; escrow = staff-only + dispute-block + unique settlement; ledger append-only (only `wallets` cache refreshed); commission = integer BigInt math; refund = cumulative-bounds check. | All proposed phases have **zero write-path** into financial tables. |
| V9 | Bookings already have unique index `idx_bookings_no_double_booking` (migration 0014, partial) — the double-booking backstop exists. | P8 lease is advisory UX only; correctness backstop unchanged. |
| V10 | `sessions` table already stores `ipAddress`, `userAgent`, `lastUsedAt`, `revokedAt`; dev-login is server-side gated; test accounts production-safe; rate limiter auto-uses Postgres backend in production (fail-closed). | P9/P10 auth work is additive; no auth-bypass path introduced by any new service. |

---

## P1 — REALTIME (was Centrifugo; **GO WITH CHANGES** → Supabase Realtime primary)

### Verified assumptions
- Chat page fetches messages once per mount/switch (`src/app/chat/page.tsx` lines ~100–120); `wsService.ts` is a mock; notifications poll 30 s. (Re-verified from source.)
- Netlify cannot run persistent WebSocket servers (V1). Supabase Realtime supports custom JWTs + RLS-filtered Postgres Changes (V2, official docs + community-verified patterns).
- Production DB is Supabase (per `.env.example`, MASTER_AUDIT_REPORT, `STORAGE_PROVIDER=supabase` production path).
- Chat persistence (`messages` table), membership checks, and block enforcement are all in REST routes and remain authoritative.

### Proposed state (revised)
- **Transport:** Supabase Realtime **Postgres Changes** on `messages` and `notifications` (WAL-driven; no new server).
- **Auth:** new `POST /api/realtime/token` → verifies `getCaller()` (existing HttpOnly-cookie session) → returns a **custom JWT** signed with `SUPABASE_JWT_SECRET` (HS256, `role: "authenticated"`, `sub: <userId>`, 5 min TTL) via `jose`. Client sets `supabase.realtime.setAuth(jwt)` on connect and on refresh (documented requirement).
- **Authorization:** RLS **SELECT policies** on `messages` (participant check) and `notifications` (`user_id = auth.uid()`), added by a dedicated additive migration, **without `FORCE ROW LEVEL SECURITY`** and only for the `authenticated` role — the app's pool/service role (owner / BYPASSRLS) is unaffected, so the REST write path and all existing guards are untouched.
- **Client:** `wsService.ts` keeps its `on(type, handler)` API; implementation becomes a Supabase Realtime subscription that maps channel events to the existing handler types; on reconnect, re-fetch REST snapshot.
- **Domain events (escrow/settlement/booking):** delivered as rows in `notifications` (already created by every business route via `createNotification`) → Postgres Changes on `notifications` covers them with zero new publish code and zero new authorization surface. **Outbox table dropped from the plan** (unnecessary for this path).
- **REST remains the system of record.** Realtime never mutates state.

### Alternative (Centrifugo) — rejected for now, not because it is weaker
Centrifugo is technically excellent (single Go binary, memory engine fine at low scale, JWT+namespace authz, no Redis needed single-node) but **requires an always-on host + ws subdomain + TLS** that is **not currently identified anywhere in the production environment**. Per instruction ("if current infrastructure makes another approach safer/simpler, recommend that instead"), Supabase Realtime wins on infra fit. Centrifugo remains the documented fallback if RLS policy work is unacceptable or if Karixo moves off Supabase.

### Unverified assumptions (must be checked in a spike before coding)
1. Supabase project has Realtime enabled and the plan permits adding `messages`/`notifications` to the `supabase_realtime` publication.
2. `SUPABASE_JWT_SECRET` is retrievable (Dashboard → Settings → API keys) and can be stored in Netlify env; not currently in `.env.example`.
3. The app's DB role bypasses RLS for writes (owner or service role) — verify with `\du` / policy test before enabling RLS.
4. Supabase free/Pro tier includes the needed Realtime concurrency for initial traffic.

### Blockers
- **None for design; one for implementation:** env secret `SUPABASE_JWT_SECRET` must exist before the token endpoint can ship.

### Required infrastructure
- None new (Supabase Realtime is part of the existing Supabase project). If Centrifugo path is chosen later: one always-on host + `ws.*` subdomain via existing Cloudflare.

### Dependencies
- `@supabase/supabase-js` (client; or `@supabase/realtime-js` alone) — necessary (official SDK).
- `jose` (server JWT mint) — avoidable via `node:crypto` HMAC; recommended for auditability.
- No Redis, no outbox table, no broker.

### Exact files
- **New:** `src/app/api/realtime/token/route.ts`, `src/core/realtime/supabaseJwt.ts`, `src/core/realtime/channelTypes.ts`, `src/tests/realtime.test.ts`.
- **Modified:** `src/core/services/wsService.ts` (real client behind same interface), `src/app/chat/page.tsx` (subscribe + refetch-on-event), nav unread badge components (`src/components/layout/*`), `.env.example`, `drizzle/0029_realtime_rls.sql` (below).
- **Removed from plan:** `outbox_events` table, Centrifugo publisher/drain files.

### Database impact
- **Migration `0029_realtime_rls.sql` (additive):** `ALTER TABLE messages ENABLE ROW LEVEL SECURITY;` + `CREATE POLICY messages_select_participant … FOR SELECT TO authenticated USING (customer_id = auth.uid() OR specialist_id IN (SELECT id FROM specialist_profiles WHERE user_id = auth.uid()));` and same for `notifications` (`user_id = auth.uid()`). **No `FORCE`.** Confirm app role bypasses (V-unverified #3). `supabase_realtime` publication updated (dashboard or SQL).
- No new tables, no backfill, no lock risk (policy DDL is fast; enabling RLS on existing tables takes a brief ACCESS EXCLUSIVE lock — schedule in low-traffic window; tables are small).

### Security impact
- Token endpoint: existing session auth + rate limit (30/min/user); JWT is short-lived, contains only `sub`/`role`/`exp` — **no bypass** (membership still enforced by REST on every read/write; realtime only mirrors committed rows that RLS permits).
- RLS is additive defense-in-depth on 2 tables; app guardrail tests (route-scan invariant) unchanged.
- **Fail-closed preserved:** if token mint fails → client falls back to REST polling; if Realtime down → REST polling; no privileged action depends on realtime.

### Financial impact
- **None.** No financial table is published, no financial code is read on the push path, no realtime event can mutate state. Escrow/settlement events surface only via the existing `notifications` row creation (which itself is non-financial).

### Operational impact
- One new env secret; Supabase Realtime dashboard toggles; client bundle +~20–30 KB gzip.

### Rollback
- `REALTIME_ENABLED=false` → client uses REST only; drop `0029` (REVOKE policies, DISABLE RLS); remove token route. Zero-downtime (additive).

### Test requirements
- Unit: JWT claims/expiry/tamper; channel event mapping.
- Integration (real Supabase or PG + Realtime test project): message insert → subscriber receives event; non-participant subscriber receives nothing (RLS enforced); token endpoint rate-limited.
- E2E: two browsers — client sends, specialist sees <1 s without reload; fallback with realtime disabled.
- Security: forged/expired JWT rejected; RLS policy negative tests.
- Concurrency/failure: reconnect mid-stream recovers via REST snapshot.

---

## P2 — BACKGROUND JOBS (**GO WITH CHANGES**)

### Verified assumptions
- Auto-release (`src/core/booking/autoRelease.ts`), request expiry, cleanup, OTP cleanup exist, are batched and idempotent, and currently have **no trigger** (admin endpoints only). (Re-verified.)
- Netlify Scheduled Functions: `netlify.toml` `[functions."name"] schedule = "@hourly"`; 30 s limit; published deploys only; **not URL-invocable** (V3).

### Proposed state (revised)
- New `netlify/functions/karixo-scheduler.mjs` (or `.ts`) with schedules in `netlify.toml`:
  - `@hourly` → auto-release + OTP challenge cleanup;
  - `@daily` → request expiry + retention cleanup (bounded batches, resumable via existing `WHERE` predicates so each tick stays < 30 s);
  - heavy cleanup runs are **delegated to a Netlify background function** (15-min limit) triggered by the scheduled function, per Netlify guidance.
- Drop the "CRON_SECRET" idea: scheduled functions are platform-internal and not URL-callable. Manual override remains via the **existing authenticated** admin endpoints (`/api/bookings/auto-release`, plus a new authenticated `POST /api/admin/maintenance/run` if desired).
- New `scheduled_runs` audit table records per-run outcomes.

### Unverified assumptions
- Netlify plan supports background functions (paid plans; verify account tier).
- Function bundling can import `src/services/**` (Netlify esbuild bundling supports local TS imports — verify in spike).

### Blockers
- None for core jobs (auto-release/expiry/cleanup fit the 30 s window at current scale with bounded batches).

### Required infrastructure / Dependencies
- None beyond the existing Netlify account. Zero new packages.

### Exact files
- **New:** `netlify/functions/karixo-scheduler.mjs`, `netlify/functions/karixo-maintenance-worker.mjs` (background), `src/services/maintenance/scheduler-run.ts` (shared orchestrator), `src/tests/scheduled-jobs.test.ts`.
- **Modified:** `netlify.toml` (`[functions."karixo-scheduler"] schedule = …`), `src/services/maintenance/cleanup-service.ts` (optional: accept a batch cap), `.env.example` (none new), optionally `src/app/api/admin/maintenance/run/route.ts` (auth: `requireStaffAccess`).
- **Removed:** nothing.

### Database impact
- **Migration `0028_scheduled_runs.sql`** (new table; additive). No other schema change.

### Security impact
- Scheduled functions are not externally invocable (platform-internal). Admin manual endpoints stay behind `requireStaffAccess`. Jobs take no user input. **Fail-closed:** a job failure logs and ends; next tick retries; no partial financial harm (see below).

### Financial impact
- Auto-release is the only money-adjacent job: it flips `waiting_confirmation → customer_confirmed` with a status-predicate `UPDATE` (idempotent), skips `disputed`, writes `bookingEvents`. It **never** creates settlement eligibility (settlement remains staff-approved in `src/app/api/finance/escrows/[id]/process` with dispute-block — re-verified). Ledger/wallet/escrow untouched.

### Operational impact
- Delayed/missed tick → next tick catches up (idempotent). Duplicated tick → second run is a no-op (status predicates). Deploy previews don't run schedules (fine — prod only).

### Rollback
- Remove schedule entries from `netlify.toml` → returns to manual mode; drop `scheduled_runs` if desired. Zero-downtime.

### Test requirements
- Double-run idempotency (each service twice ⇒ identical outcome); dispute-skip; orchestrator partial-failure isolation; batch-cap behavior; existing financial suites green.

---

## P3 — SEARCH CONSISTENCY (**GO**, simplified)

### Verified assumptions
- `/api/search` + `sitemap.ts` use the static `querySpecialists()` seed registry; AI agent matchmaker is already DB-backed; browse endpoints are DB-first. (Re-verified.)
- **pg_trgm GIN indexes already exist** on `users.first_name`, `users.last_name`, `specialist_profiles.bio` (migration 0022) — **no new index needed** (V4).

### Proposed state
- Pure code change: `/api/search` specialist branch and `sitemap.ts` query `specialistProfiles ⋈ users` with the same verified/active filters and bounds as `/api/specialists`; delete/retire the static registry data (`src/db/specialists.ts`) after a seed-parity check (DB seed must contain the previously-static specialists — verify counts before/after).
- Keep taxonomy/geography static arrays (they are the intentional catalog source).

### Unverified assumptions
- DB seed contains all seed specialists (parity check will confirm).

### Blockers
- None.

### Dependencies / Infrastructure
- None.

### Exact files
- **Modified:** `src/app/api/search/route.ts`, `src/app/sitemap.ts`, `src/db/specialists.ts` (retire), `src/db/seed-db.ts` (if parity gap found), `src/tests/search-consistency.test.ts` (new).
- **Removed from plan:** `0027_search_normalized.sql` (indexes exist).

### Database impact
- None (migration deleted). Read-only queries use existing indexes.

### Security / Financial impact
- None (read-only; public; rate-limited; filters verified/active only).

### Operational impact
- Search/sitemap become DB-bound; bounded sitemap query.

### Rollback
- Git-revert 2 files. Zero-downtime.

### Test requirements
- New specialist appears in global search + sitemap; unverified/inactive excluded; Persian normalization (ZWNJ) matches; seed parity counts; p95 < 200 ms at 10k specialists.

---

## P4 — CRITICAL E2E COVERAGE (**GO WITH CHANGES** — one blocker to fix)

### Verified assumptions
- CI already runs typecheck/lint/build + 23 suites against a real Postgres 16 service (GitHub Actions, Node 22) — a proven harness to extend.
- Dev OTP (fixed code for 5 allowlisted phones) and dev-login are server-side gated and production-safe (re-verified `devMode.ts`, `testAccounts.ts`, `dev-login/route.ts`).

### Blocker (must fix first)
- `allowMockPaymentProvider()` in `src/services/payment/payment-provider.ts` returns `NODE_ENV !== "production"`. Playwright needs a **built** app (`next build && next start`), which forces `NODE_ENV=production` ⇒ mock payments **blocked** ⇒ the money-flow E2E cannot run.
- **Fix (small, security-tested):** align the gate with `isProductionRuntime()`:
  `allowMockPaymentProvider()` → `!isProductionRuntime() && (NODE_ENV !== "production" || NEXT_PUBLIC_USE_MOCK_API === "true")`.
  Real production (`CONTEXT=production`, NODE_ENV=production) stays **fail-closed**; local dev and Netlify deploy-preview with `NEXT_PUBLIC_USE_MOCK_API=true` allow mock. Add a dedicated test: mock **blocked** when `CONTEXT=production`; **allowed** when `CONTEXT=deploy-preview` + flag.
- **Fallback if the fix is rejected:** run E2E against `next dev` (NODE_ENV=development) — works with zero code change but is not production-representative and slower.

### Proposed state
- Playwright (`@playwright/test`) in CI: new `e2e/` specs — auth → request → offer → accept → mock payment → escrow → complete → confirm → staff settlement; dispute-blocks-settlement; staff RBAC guard; chat (with P1 realtime or REST fallback).
- E2E build env: `CONTEXT=deploy-preview`, `NEXT_PUBLIC_USE_MOCK_API=true`, mock providers, dev test accounts; dedicated seeded test DB (existing migration runner + seed).
- **Financial assertions against the real ledger model:** after the payment journey, assert via admin/API: `payments.status`, escrow row state, **ledger_entries** created (append-only, balances derived from `SUM(ledger)`), refund bounds respected on a partial refund.

### Unverified assumptions
- Playwright browsers install on the ubuntu runner (standard; `npx playwright install --with-deps`).
- Seed fixtures are idempotent (unique phones per run).

### Dependencies
- `@playwright/test` (dev). No runtime deps.

### Exact files
- **New:** `playwright.config.ts`, `e2e/auth.flow.spec.ts`, `e2e/marketplace-payment.flow.spec.ts`, `e2e/dispute.flow.spec.ts`, `e2e/staff-rbac.spec.ts`, `e2e/chat.flow.spec.ts`, `e2e/helpers/seed.ts`, `e2e/helpers/session.ts`.
- **Modified:** `package.json` (`test:e2e`), `ci/github-actions-ci.yml` (E2E job, sharded), `src/services/payment/payment-provider.ts` (mock gate alignment) + `src/tests/production-mock-payment.test.ts` (extend), `.env.example` (E2E block).

### Database impact
- None (test-only DB, recreated per run).

### Security impact
- E2E uses dev-gated credentials only; mock gate change is the one security-sensitive edit — covered by explicit fail-closed tests (see blocker). No production credentials in tests.

### Financial impact
- Tests **assert** financial invariants (ledger rows, bounds, dispute-block); they cannot affect production data.

### Rollback
- Remove CI job + `e2e/` + devDependency; revert mock-gate change. Zero-downtime.

### Test requirements
- The specs themselves + existing 23 suites + the new fail-closed mock-gate test.

---

## P5 — OBSERVABILITY (**GO WITH CHANGES**)

### Verified assumptions
- `POST /api/logs` sink is dead (no route) → today server errors are invisible (V6). Audit tables (`*AuditLogs`) are domain records and stay.
- `@sentry/nextjs` is compatible with Next.js on Netlify (official integration; env-driven `SENTRY_DSN`/org/project/auth token for source maps).

### Proposed state
- Sentry (errors-only first): `src/instrumentation.ts` + client/server configs; wrap route-handler error paths via the existing `src/core/utils/errorHandler.ts`; release tracking on deploy; alert rules (webhook 5xx, OTP provider failures, pool errors, 500 spikes).
- **PII:** `sendDefaultPii:false` + `beforeSend` scrub (phones via existing `maskMobile`), `tracesSampleRate: 0` initially.
- Remove the dead `/api/logs` call from `loggerService`.
- **Observability is out-of-band**: `captureException` is fire-and-forget; Sentry outage never blocks business logic. (Verified design.)

### Unverified assumptions
- `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN` available (or free-tier account to create). If **no third-party SaaS is acceptable**: GlitchTip (Sentry-SDK-compatible, MIT, self-host) is the alternative — but needs an always-on host (currently none identified) ⇒ that variant is **blocked** until a host exists.

### Dependencies
- `@sentry/nextjs`. No runtime infra.

### Exact files
- **New:** `src/instrumentation.ts`, `sentry.client.config.ts`, `sentry.server.config.ts`, `src/core/observability/scrub.ts`, `src/tests/observability.test.ts`.
- **Modified:** `src/core/services/loggerService.ts`, `src/core/utils/errorHandler.ts` (standardize capture), `src/app/error.tsx` + `global-error.tsx`, `package.json`, `.env.example`, `ci/github-actions-ci.yml`.

### Database / Financial impact
- None. Observability never reads or writes financial state.

### Security impact
- PII scrub is the gate (tested); DSN is public-but-harmless; auth token is a CI secret. Fail-closed preserved (out-of-band).

### Rollback
- Unset DSN / remove config. Zero-downtime.

### Test requirements
- Scrub unit tests; forced-500 capture with no PII; alert fires on staging webhook failure.

---

## P6 — TANSTACK QUERY (**GO**)

### Verified assumptions
- `apiService` used by only 4 service files; ~30 pages use raw `fetch`; no cache layer exists. (Re-verified.)
- Next 16 / React 19 / TS 5.9 compatible with `@tanstack/react-query` v5.

### Proposed state
- Client-side only: `src/app/providers.tsx` (per-request client on server, singleton in browser); `useQuery`/`useMutation` over `apiService` on interactive dashboards/chat/notifications/favorites; optimistic UI **never** applied to payment/escrow/ledger mutations.

### Dependencies
- `@tanstack/react-query` (+ devtools dev). ~13 KB gzip.

### Exact files
- **New:** `src/app/providers.tsx`, `src/core/hooks/queries/*.ts`, `src/tests/query-keys.test.ts`.
- **Modified:** `src/app/layout.tsx`; ~10 client pages (dashboards, chat, notifications, favorites, offers, payments).

### Database / Security / Financial impact
- None (UI-only cache; same authenticated routes; no optimistic money UI).

### Rollback
- Remove provider + page reverted. Zero-downtime.

### Test requirements
- Query-key contract; cache reuse (devtools/network); optimistic rollback; P4 E2E green.

---

## P7 — ACCESSIBILITY PRIMITIVES (**GO**)

### Verified assumptions
- Modal/Select/Drawer/Tabs/etc. are hand-rolled; design tokens live in `globals.css`; RTL is global. (Re-verified.)
- Radix primitives are React 19-compatible and respect `dir="rtl"`.

### Proposed state
- Swap behavior internals of `Modal`, `Drawer`, `ConfirmDialog`, `Select`, `Tabs`, `DropdownPanel`, `Toast` to `@radix-ui/*` while preserving the existing component API + Tailwind styling (shadcn copy-paste pattern). Add `eslint-plugin-jsx-a11y` + axe-core CI gate + keyboard-only E2E pass.

### Dependencies
- `@radix-ui/react-dialog/select/tabs/dropdown-menu/toast/label` (+ `react-slot`). ~15–20 KB gzip total.

### Exact files
- **Modified:** `src/components/ui/Modal.tsx`, `Drawer.tsx`, `ConfirmDialog.tsx`, `Select.tsx`, `Tabs.tsx`, `DropdownPanel.tsx`, `Toast.tsx`, `eslint.config.mjs`.
- **New:** `src/components/ui/radix-wrappers.tsx`, `src/tests/ui-a11y.test.ts`.

### Database / Security / Financial impact
- None (UI behavior only; payment/refund modals keep identical handlers — E2E asserts).

### Rollback
- Per-file git revert. Zero-downtime.

### Test requirements
- axe 0 critical/serious; keyboard-only flow; RTL geometry; payment-modal regression via P4.

---

## P8 — BOOKING CONCURRENCY / TIMEZONE (**GO WITH CHANGES**)

### Verified assumptions
- `bookingSettings` has **no timezone column**; `availabilityEngine` uses `new Date(dateStr+"T12:00:00")` and `toISOString()` (UTC day-boundary risk) (re-verified).
- Unique backstop `idx_bookings_no_double_booking` exists since migration 0014 (re-verified).

### Proposed state
- **Migration `0026_booking_timezone_reservations.sql` (additive):** `booking_settings.timezone varchar(64) NOT NULL DEFAULT 'Asia/Tehran'` (PG 11+ metadata-only ADD COLUMN — no table rewrite) + `slot_reservations` table (partial unique index `(specialist_id, booking_date, start_time) WHERE status='active'`).
- `availabilityEngine` takes a timezone + active leases; `date-fns-tz` for zoned slot math; `minAdvanceHours` in specialist zone.
- Reserve/release endpoints (`POST /api/bookings/slots/reserve|release`) with ownership checks + rate limit; booking creation consumes the lease in-transaction; P2 job purges expired leases.
- Lease is **advisory** — the unique index remains the authoritative double-booking guard.

### Unverified assumptions
- Existing `booking_date`/`start_time` values are calendar values in specialist-local time by convention (no stored tz) — document; no backfill.

### Dependencies
- `date-fns-tz` (~3 KB). No Redis (cache deferred).

### Exact files
- **New:** `src/core/booking/slotReservation.ts`, `src/app/api/bookings/slots/reserve/route.ts`, `src/app/api/bookings/slots/release/route.ts`, `src/tests/slot-reservation.test.ts`, `src/tests/booking-timezone.test.ts`.
- **Modified:** `src/core/booking/availabilityEngine.ts`, `src/app/api/bookings/route.ts`, `src/db/schema.ts`, `src/app/api/specialists/me/booking-settings/route.ts`, specialist booking UI, `src/services/maintenance/cleanup-service.ts`.

### Database impact
- Migration 0026 only. `ADD COLUMN … DEFAULT` is lock-safe on PG ≥11 (metadata-only). New table + partial unique index. No backfill.

### Security / Financial impact
- Lease endpoints: `requireCallerUser` + ownership (release own lease only) + rate limit. **No money path touched**; lease expiry never cancels bookings/payments; deposits/state machine unchanged.

### Rollback
- Drop table + column (revert code). Zero-downtime.

### Test requirements
- Lease exclusion/expiry; DST matrix (`Asia/Tehran` spring/fall); double-lease concurrency (one winner); backstop still rejects; existing booking E2E + financial suites.

---

## P9 — RBAC RECONCILIATION (**GO WITH CHANGES**)

### Verified assumptions
- Enforcement = static TS matrix (`src/core/auth/rbac.ts`); DB `roles/permissions/rolePermissions/systemUsers` administered via admin APIs — two sources can drift. (Re-verified.)
- Route-scan invariant test exists (every mutating route guarded).

### Proposed state
- Matrix stays the enforcement source. New `scripts/sync-rbac.mjs` (matrix → DB upsert, idempotent) + `src/tests/rbac-drift.test.ts` (CI fails on drift) + `RBAC_SYNC_ONLY` flag that switches admin role-edit endpoints to read-only-with-guidance (default **off** first: ship sync+drift, observe, then flip). `systemUsers` (which user holds which role) stays DB-editable (genuinely dynamic).

### Unverified assumptions
- Admin role-edit endpoints are currently unused in production (verify via `adminActivityLogs` before locking writes).

### Dependencies / Infrastructure
- None.

### Exact files
- **New:** `scripts/sync-rbac.mjs`, `src/tests/rbac-drift.test.ts`, optional `src/app/api/admin/roles/sync/route.ts`.
- **Modified:** `src/app/api/admin/roles/route.ts`, `roles/[id]/route.ts`, `src/db/rbacSeed.ts`, `ci/github-actions-ci.yml`.

### Database impact
- None (data sync only; idempotent upsert; no schema change).

### Security / Financial impact
- Tightens coherence of who may touch `admin.finance.manage` / `settlement.manage`; no money math. Fail-closed preserved (guards unchanged).

### Rollback
- Revert endpoint changes; sync script safe to stop. Zero-downtime.

### Test requirements
- Drift test; sync idempotency; route-scan invariant still green.

---

## P10 — ACCOUNT RECOVERY & STAFF MFA (**GO WITH CHANGES**)

### Verified assumptions
- Sessions table already stores device metadata (V10); OTP challenge architecture (HMAC digests, rate limits, enumeration-safe) is solid and stays.

### Proposed state
- **Migration `0027_auth_recovery_totp.sql` (additive):** `recovery_codes` (HMAC-hashed, single-use via atomic `UPDATE … WHERE used_at IS NULL RETURNING`) + `totp_secrets` (encrypted at rest with `OTP_HMAC_SECRET`-derived key).
- Endpoints: `POST /api/auth/recovery/generate|verify`, `POST /api/auth/totp/enroll|verify`, `GET /api/auth/sessions`, `POST /api/auth/sessions/[id]/revoke` (ownership-enforced); profile security UI.
- Staff TOTP enforced via `STAFF_TOTP_REQUIRED` flag (default false; enrollment first, enforcement after rollout).
- TOTP via `otplib` (recommended) or `node:crypto` RFC 6238 (acceptable); test vectors required.

### Unverified assumptions
- Support workflow for staff lockouts (admin reset exists in `system-users`; audit-logged).

### Dependencies
- `otplib` (optional). No other deps.

### Exact files
- **New:** `src/services/otp/recovery-codes.ts`, `src/services/otp/totp.ts`, 5 API routes, `src/app/profile/security/page.tsx`, `src/tests/recovery-codes.test.ts`, `src/tests/totp.test.ts`, `src/tests/session-management.test.ts`.
- **Modified:** `src/app/api/auth/otp/verify/route.ts` (staff TOTP hook), `src/core/services/authService.ts`, `src/db/schema.ts`, `.env.example`.

### Database impact
- Migration 0027 only; additive; no backfill.

### Security impact
- Recovery codes: HMAC storage, single-use, rate-limited (5/2 min), generic errors; TOTP: encrypted secrets, fail-closed for enrolled staff (no OTP-only fallback); session revoke is immediate (server-side hash invalidation). **No auth bypass introduced.**

### Financial impact
- None (authentication only; staff financial actions become *more* protected).

### Rollback
- Flags off + drop tables. Zero-downtime.

### Test requirements
- RFC 6238 vectors; single-use codes; staff TOTP fail-closed; revoke kills session immediately; existing OTP suites green.

---

# A. FINAL ARCHITECTURE

```
Browser (RTL Persian UI, existing design system)
 ├─ Public/SEO ................. Server Components (unchanged)
 ├─ Dashboards/chat/notifications TanStack Query over apiService (P6)
 ├─ Realtime ................... Supabase Realtime client in wsService (P1)
 │                             REST = system of record; RLS-filtered events only
 └─ a11y primitives ............ Radix behavior + Karixo styling (P7)

Netlify (serverless — unchanged host)
 ├─ Next.js app (routes, guards, state machines, financial core — unchanged)
 ├─ Scheduled functions ........ auto-release / expiry / cleanup (P2)
 ├─ /api/realtime/token ........ mints Supabase custom JWT (P1)
 ├─ /api/search, sitemap ....... Postgres-first (P3)
 └─ Sentry instrumentation ..... errors-only, PII-scrubbed (P5)

Supabase (existing project)
 ├─ Postgres: domain schema + ledger + escrow (UNCHANGED)
 ├─ + 0026 booking (timezone, slot_reservations) · 0027 recovery/totp
 │   0028 scheduled_runs · 0029 RLS on messages/notifications
 └─ Realtime: Postgres Changes on messages + notifications (P1)

CI (GitHub Actions — unchanged host)
 ├─ 23 suites + drift test + a11y + fail-closed mock-gate test
 └─ Playwright E2E (P4) → traces → Sentry source maps (P5)
```

**Invariants preserved:** financial architecture; OTP architecture + provider abstraction; server-authoritative money math; append-only ledger; RBAC guards; migration discipline; Persian-first RTL; design language; custom admin; Drizzle; transition tables; frame-sequence animation; fail-closed production behavior.

---

# B. FINAL DEPENDENCY LIST

| Package/Service | Phase | Size | Necessary? | Alternative |
|---|---|---|---|---|
| `@supabase/supabase-js` (or `@supabase/realtime-js`) | P1 | ~20–30 KB gz | Yes (official SDK) | Centrifugo + `centrifuge` (needs external host — blocked) |
| `jose` | P1 | ~15 KB gz | No | `node:crypto` HS256 |
| `@sentry/nextjs` | P5 | ~35–60 KB gz | Yes (grouped alerting) | GlitchTip (needs host) / Netlify logs only (no alerting) |
| `@tanstack/react-query` | P6 | ~13 KB gz | Yes | hand-rolled SWR hook |
| `@radix-ui/react-*` (dialog, select, tabs, dropdown-menu, toast, label) | P7 | ~15–20 KB gz | Yes (a11y behavior) | Headless UI |
| `eslint-plugin-jsx-a11y` | P7 | dev | Yes | — |
| `@playwright/test` | P4 | dev | Yes | Cypress |
| `date-fns-tz` | P8 | ~3 KB gz | No | native `Intl` math |
| `otplib` | P10 | ~10 KB gz | No | `node:crypto` RFC 6238 |
| **Removed from plan:** `centrifugo`, `centrifuge`, `inngest`, `bullmq`, `outbox` machinery | — | — | — | — |

---

# C. FINAL INFRASTRUCTURE REQUIREMENTS

1. **Existing (no change):** Netlify (app + scheduled functions), Supabase (Postgres + Realtime + Storage), Cloudflare (DNS/CDN), GitHub Actions (CI).
2. **New env secrets (Netlify + CI):** `SUPABASE_JWT_SECRET` (P1), `SENTRY_DSN` + `SENTRY_ORG` + `SENTRY_PROJECT` + `SENTRY_AUTH_TOKEN` (P5).
3. **Supabase dashboard:** enable Realtime; add `messages` + `notifications` to the `supabase_realtime` publication (P1).
4. **Netlify dashboard:** verify plan supports background functions for long cleanup (P2); enable scheduled functions (standard).
5. **NOT required:** Redis, external VPS/PaaS host, Docker, message broker, new database.
6. **Deferred/blocked unless chosen later:** Centrifugo host + `ws.*` subdomain; GlitchTip host (if no SaaS acceptable).

---

# D. FINAL DATABASE MIGRATION ORDER (all additive, non-destructive)

| # | Migration | Contents | Lock risk |
|---|---|---|---|
| 0026 | `booking_timezone_reservations` | `booking_settings.timezone` (NOT NULL DEFAULT 'Asia/Tehran'; metadata-only on PG ≥11) + `slot_reservations` (partial unique index) | None material |
| 0027 | `auth_recovery_totp` | `recovery_codes`, `totp_secrets` | None |
| 0028 | `scheduled_runs` | audit table for P2 | None |
| 0029 | `realtime_rls` | RLS enable + SELECT policies on `messages`, `notifications` (no FORCE) | Brief ACCESS EXCLUSIVE on 2 small tables; schedule low-traffic |
| ~~0027_search~~ | **DELETED** | trgm indexes already exist (migration 0022) | — |

All: `CREATE … IF NOT EXISTS` where applicable; run via the existing deploy-time `scripts/migrate.mjs` (fails build on drift — preserved). No backfills except timezone default. No financial tables touched.

---

# E. FINAL IMPLEMENTATION ORDER

1. **P0 (1–2 d):** package rename; README realtime-claim fix; CodeQL/Dependabot/gitleaks + jsx-a11y in CI.
2. **P2 (3–5 d):** scheduled functions + `scheduled_runs` + auto-release idempotency hardening (cheap, de-risks everything).
3. **P3 (3–5 d):** search/sitemap DB-first + parity test (no migration).
4. **P5 (2–3 d):** Sentry errors-only + PII scrub + dead `/api/logs` removal.
5. **P4 (5–8 d):** mock-gate alignment + Playwright journeys (test net for everything after).
6. **P1 (2–3 w):** Supabase Realtime (spike first: JWT secret, RLS bypass verification, publication).
7. **P6 → P7 (2–4 w):** TanStack Query; Radix swaps.
8. **P8 → P9 → P10 (2–3 w):** booking tz/lease; RBAC sync+drift; recovery/TOTP.

Each phase ships independently, gated by the 23 suites + whatever E2E exists at that point.

---

# F. FINAL ROLLBACK STRATEGY

- **Every phase is additive** with a flag or trivial file revert; all rollbacks are **zero-downtime**:
  - P1: `REALTIME_ENABLED=false` → REST polling; drop 0029 policies.
  - P2: remove schedule lines in `netlify.toml`; drop 0028.
  - P3: revert 2 files.
  - P4: remove CI job + devDep; revert mock-gate change.
  - P5: unset DSN / remove config.
  - P6/P7: remove provider / per-file revert.
  - P8: drop 0026 objects; flag off.
  - P9: revert endpoints; stop sync.
  - P10: flags off; drop 0027 tables.
- Migrations revert = their reverse DDL (drop table/column/policy); the deploy-time migration runner is the same code path as today.

---

# G. RISKS

| Risk | Level | Mitigation |
|---|---|---|
| RLS misconfiguration (P1) blocks chat reads | Med | No FORCE; app role bypass verified in spike; negative tests; fallback = Centrifugo path or REST-only |
| Custom-JWT realtime edge cases (token refresh, `typ` header) | Low-Med | Follow official `setAuth` refresh pattern; spike before build-out |
| Scheduled function 30 s limit (P2) | Low-Med | Bounded batches/resumable predicates; background functions for heavy cleanup; manual overrides retained |
| Mock-gate alignment (P4) | Low | Explicit fail-closed tests (CONTEXT=production ⇒ blocked); reviewed diff |
| Sentry cost/noise (P5) | Low | tracesSampleRate 0; event budgets; PII scrub tested |
| Booking tz math (P8) | Med | DST test matrix; Tehran default; DB backstop unchanged |
| E2E flakiness (P4) | Low-Med | Sharding, retries, traces |
| Staff lockouts from TOTP (P10) | Low-Med | Recovery codes + admin reset + staged flag |
| Netlify/Supabase plan limits (schedules, realtime concurrency) | Low | Verify account tier in spike |

---

# H. ITEMS THAT MUST NOT BE TOUCHED

1. **Financial core:** `src/app/api/_lib/payments.ts`, `src/app/api/payments/*`, `src/app/api/finance/escrows/*`, `src/app/api/refunds/*`, `src/app/api/specialists/me/withdrawals*`, `src/services/finance/ledger-service.ts`, `src/services/wallet/wallet-service.ts`, `src/core/finance/*` (money, feeEngine, commissionEngine, paymentPolicy, paymentStateMachine, refundBounds, platformRates), `src/services/payment/*` provider semantics (except the P4 mock-gate line, and only with its fail-closed test).
2. **Ledger invariants:** append-only `ledger_entries`; `setBalance` remains forbidden; `wallets` stays a derived cache.
3. **OTP/auth core:** `src/services/otp/*` challenge logic (only additive endpoints in P10), `src/app/api/auth/otp/*`, `src/app/api/_lib/session-manager.ts`, `session-cookie.ts`.
4. **RBAC enforcement:** `src/core/auth/rbac.ts` matrix logic and `src/app/api/_lib/authorization.ts` guards — read-only for P9; the route-scan invariant test must keep passing.
5. **Fail-closed behavior:** production mock provider blocks; webhook secret requirement; rate-limiter fail-closed backend; dev-login/test-account production blocks.
6. **Migration discipline:** `scripts/migrate.mjs` deploy-time runner; `drizzle/` journal; `drizzle.config.ts`.
7. **Design system:** `src/app/globals.css` tokens, Vazirmatn, RTL layout, Persian-first copy, `src/components/landing/*` frame-sequence animation.
8. **Custom admin panel:** no Refine/React Admin.
9. **Drizzle + `pg`:** no Prisma.
10. **State machines:** transition-table architecture stays; no XState.
11. **Seed catalog data:** `src/db/taxonomy.ts`, `src/db/geography.ts` (single source for categories/regions; only *specialist records* move to DB reads in P3).
12. **SEO/sitemap/robots structure** and `next.config.ts` security headers/CSP (only additive changes allowed).
13. **Database:** no changes to `payments`, `escrows`, `wallets`, `ledger_entries`, `settlements`, `fee_policies`, `service_contracts`, `payment_plans`, `payment_milestones`, `financial_adjustments`, `reconciliation_records`, `disputes`, `refunds` tables — ever, in any phase.

---

*End of FINAL PRE-IMPLEMENTATION GO/NO-GO REPORT. Nothing was modified, installed, migrated, committed, pushed, or deployed. Awaiting explicit implementation authorization.*
