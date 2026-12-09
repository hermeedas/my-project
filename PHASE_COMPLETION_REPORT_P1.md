> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# PHASE COMPLETION REPORT — P1 (Realtime Delivery via Supabase Realtime + RLS)

**Date:** 2026-08-31
**Checkpoint:** tag `pre-p1-implementation` @ `11fee8326ac7b6e85f4ffc21ad76b0be69a05c1d` (created before P1 implementation)
**Status:** P1 COMPLETE — **nothing committed, pushed, or deployed** (per execution rules)
**Branch:** `arena/01a056e2-karixo-platform`

---

## 1. Approved P1 scope (GO-WITH-CHANGES — verdict of the P1 GO/NO-GO report)

> Supabase Realtime **Postgres Changes** on `messages` + `notifications`; `POST /api/realtime/token` (existing session auth, rate-limited 30/min, HS256 JWT via `jose` + `SUPABASE_JWT_SECRET`, `role:"authenticated"`, `sub:<userId>`, 5-min TTL); `wsService.ts` keeps the same `on(type, handler)` API; RLS SELECT policies (migration 0029) govern delivery; REST remains the system of record; no outbox; `NEXT_PUBLIC_REALTIME_ENABLED !== "true"` (or token failure) → silent REST-polling fallback; reconnect re-fetches the REST snapshot.

**Spike (fulfilled before implementation):** custom-JWT minting shape verified (HS256, no `typ`, role/sub/iat/exp, 300 s, tamper rejected) and real RLS delivery verified 5/5 on local PostgreSQL (bypass / participant / non-participant / specialist-profile / notifications owner-filtered). See spike notes in §6.

---

## 2. Files changed / created (P1 footprint vs `pre-p1-implementation`)

### Created (new, untracked)
| File | Purpose |
|---|---|
| `drizzle/0029_realtime_rls.sql` | Additive RLS migration: ENABLE RLS on `messages` + `notifications`; `messages_select_participant` (customer_id = sub OR specialist via `specialist_profiles.user_id` = sub) and `notifications_select_owner` (user_id = sub) FOR SELECT TO `authenticated`; **no FORCE** (pool role keeps bypass); no write policies; idempotent DO-blocks; DO-block creates the `authenticated` role when missing (portable to local/dev Postgres). |
| `src/core/realtime/supabaseJwt.ts` | `mintRealtimeToken(userId)` / `verifyRealtimeToken(token)` — jose HS256, `role:"authenticated"`, `sub`, 300 s TTL; returns `null` (fail-closed) when `SUPABASE_JWT_SECRET` is missing/too short. |
| `src/core/realtime/channelTypes.ts` | Pure `mapPostgresChange(change)` (INSERT only → `message:new` / `notification:new`; anything else → null) + `REALTIME_CHANNELS`, `REALTIME_TABLE_EVENT` taxonomy. |
| `src/app/api/realtime/token/route.ts` | `POST /api/realtime/token`: existing `requireCallerUser()` session guard → `enforceRateLimit("realtimeToken", 30/min, userId)` → mint → `{success, data:{token, expiresAt}}`; 503 `REALTIME_NOT_CONFIGURED` (fail-closed) when unconfigured. |
| `src/tests/realtime.test.ts` | New suite (30 checks) — registered as suite **27** in `run-all.ts`. |

### Modified (tracked)
| File | Change |
|---|---|
| `src/core/services/wsService.ts` | **Rewritten** from mock → real Supabase Realtime client (`@supabase/supabase-js`): same public API (`connect/on/off/onError/send/close`); `connect()` idempotent, client-side only; disabled/missing env → silent no-op (REST fallback); mints JWT via `/api/realtime/token` and re-applies `realtime.setAuth()` every 240 s; subscribes Postgres Changes INSERT on `messages`/`notifications`; `send` intentionally no-op (receive-only); emits errors via `onError`. |
| `src/app/chat/page.tsx` | `message:new` → always `loadConversations()`, refetch active conversation only when `evt.conversationId === activeIdRef.current` (no stale-closure resubscription); `activeIdRef` synced in `useEffect` (lint gate); `wsService.connect(session.user.id)` once. |
| `src/components/layout/Navbar.tsx` | `notification:new` → `notificationService.fetchNotifications()`; `wsService.connect(...)` on session; 60 s REST polling retained as fallback. |
| `src/core/security/rateLimiter.ts` | `RATE_LIMITS.realtimeToken = { max: 30, windowMs: 60_000 }` (additive). |
| `.env.example` | Realtime block: `NEXT_PUBLIC_REALTIME_ENABLED`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_JWT_SECRET` (server-only) + ops instructions (publication, FORCE). |
| `drizzle/meta/_journal.json` | idx 27 → `0029_realtime_rls` (idx 26 = 0028 from P2). |
| `scripts/migrate.mjs` | Bootstrap marker `0029_realtime_rls` (probe: `messages_select_participant` policy). |
| `src/tests/run-all.ts` | Suite 27 registered. |

**Not touched by P1 (confirmed):** no financial/auth/RBAC/migration-before-0028 files; no design/RTL/landing/admin files.

---

## 3. Dependencies added

| Package | Type | Note |
|---|---|---|
| `@supabase/supabase-js@^2.112.4` | dependency | Realtime client (working tree, from P1 install). |
| `jose@^6.2.10` | dependency | JWT mint/verify (working tree). |
| `embedded-postgres` | local-dev only, `--no-save` | Reinstalled for the RLS spike; re-pruned by any plain `npm install` (known caveat, not in manifests). |

---

## 4. Exact behavior changes

1. **Chat messages** now arrive without a page reload: a new `messages` row committed by anyone in the conversation is pushed via Supabase Realtime → `message:new` → conversation list + active-thread refetch. REST stays the system of record; realtime only triggers refetches.
2. **Notifications** badge/list refresh on new `notifications` rows; the existing 60 s polling remains as the REST fallback (no behavior change when realtime is off).
3. **Token endpoint** added: authenticated users trade their HttpOnly session cookie for a 5-min realtime JWT. New rate-limit scope `realtimeToken` (30/min per user). Fail-closed: 401 unauthenticated, 429 over budget, 503 unconfigured.
4. **Delivery authorization is server-side:** RLS (migration 0029) filters every pushed row — a non-participant receives nothing, even though the WAL sees the change. The app pool role bypasses RLS (no FORCE), so REST routes and all existing guards are unchanged.
5. **Fallback:** `NEXT_PUBLIC_REALTIME_ENABLED !== "true"`, missing Supabase env, token 503, or socket error → wsService stays silent / emits `onError`; chat + notifications continue exactly as before (REST). Nothing privileged depends on realtime.

---

## 5. Tests executed & results

| Gate | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | ✅ PASS (0 errors) |
| Lint (incl. jsx-a11y-as-errors) | `npm run lint` | ✅ PASS (0 errors) — one finding fixed during validation: `activeIdRef.current` written during render → moved into `useEffect` (react-hooks/refs) |
| Full test suite | `npm test` (27 suites, real PostgreSQL 18.4, 28/28 migrations) | ✅ **27/27 SUITES PASSED, 100% GREEN** |
| — new Realtime suite | `src/tests/realtime.test.ts` | ✅ 30/30 (JWT shape/tamper/expiry/foreign-secret, fail-closed without secret, channel mapping, **RLS delivery 6 assertions on real DB incl. no-claims → 0 rows**, token-route source contract, rate-limit budget, wsService API) |
| — financial suites (regression gate) | financial-architecture, business-rules, production-mock-payment, external-integrations | ✅ all green — no financial test-suite regression |
| Production build | `npm run build` | ✅ PASS (full route map, no errors) |
| Secret scan | manual pattern grep for real `SUPABASE_JWT_SECRET` values | ✅ clean (only `.env.example` placeholders; `.env.local` has no SUPABASE/REALTIME keys → REST fallback active locally) |
| Migration | `node --env-file=.env.local scripts/migrate.mjs` + `_karixo_migrations` | ✅ 28/28 applied locally (0000–0025, 0028, 0029) |

---

## 6. Unexpected issues / findings

1. **Spike assertion 6 (no-claims → 0 rows) could not be asserted with an empty claims string** (`set_config('request.jwt.claims','',false)` → invalid JSON syntax error from Postgres). In the shipped suite this is now asserted with `"null"` as the claims value → **0 rows returned, PASS** — the fail-closed property is now explicitly covered, not just implied by construction.
2. **RLS spike role simulation** requires `SET ROLE authenticated` + ad-hoc `GRANT SELECT` (test-session only, **not** part of migration 0029; Supabase grants by default). The suite does the same and revokes/cleans up in `finally`.
3. **`react-hooks/refs` lint gate** flagged the initial `activeIdRef.current = activeId` render-time write; fixed by syncing in a `useEffect` (behavior identical for the realtime handler).
4. **`embedded-postgres` pruned again** by an earlier `npm install` — reinstalled `--no-save` before the spike (known, recurring caveat).
5. **Owner-side ops items (not code):** on the real Supabase project — enable Realtime and add `messages` + `notifications` to the `supabase_realtime` publication; set `SUPABASE_JWT_SECRET` (and `NEXT_PUBLIC_SUPABASE_URL`/`NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_REALTIME_ENABLED=true`) in Netlify env; confirm the app's `DATABASE_URL` role bypasses RLS (owner/service role — no FORCE in 0029). Until then the app runs the REST fallback with zero degradation.

---

## 7. Protected-area verification

Command: `git diff --name-only | grep -iE "payment|escrow|ledger|wallet|settle|fee|contract|refund|commission|otp|auth|rbac|middleware|drizzle/00(0[0-9]|1[0-9]|2[0-5])_|security/header|csp|vazir|landing|admin"`

**Matches (2)** — both **pre-existing prior-phase changes, NOT P1**: `src/services/otp/otp-challenge-service.ts` (P2 OTP cleanup) and `src/services/payment/payment-provider.ts` (P4 mock gate). **P1 itself touched zero protected files.** No financial tables/migrations touched by P1; no auth/RBAC/payment/ledger/escrow/OTP code modified; no CSP/security-header changes (Sentry `connect-src` exception untouched); RLS policies are additive SELECT-only.

---

## 8. Git diff/stat summary (P1 files vs `pre-p1-implementation`)

```
 .env.example                     |  50 ++++   (P1 realtime block; rest is P2/P4/P5 env blocks)
 drizzle/meta/_journal.json       |  14 ++    (idx 26 0028 [P2], idx 27 0029 [P1])
 scripts/migrate.mjs              |   2 +     (0028 + 0029 markers)
 src/app/chat/page.tsx            |  31 ++++
 src/components/layout/Navbar.tsx |   9 ++
 src/core/security/rateLimiter.ts |   1 +
 src/core/services/wsService.ts   | 195 ++++++++++++++--------   (mock → real Realtime client)
 src/tests/run-all.ts             |   6 +-
 8 tracked files changed, 237 insertions(+), 71 deletions(-)   [+ 5 new untracked P1 files]
```
Note: the working tree also carries the uncommitted P0–P5 phase changes (all phases are uncommitted by rule); the table above is the P1-only footprint.

---

## 9. Deviation from approved plan

**None material.** Implementation matches the GO-WITH-CHANGES scope. Notes for the record:
- `send()` remains a no-op (receive-only transport) exactly as planned; components never call it.
- The 5-min JWT is re-minted and re-applied at 240 s (documented `setAuth` re-apply requirement).
- The RLS "no claims" property is now explicitly tested (§6.1) — a strict improvement over the plan's construction-level guarantee.

---

## 10. Rollback instructions

Nothing is committed, so rollback is a working-tree reset of the P1 files:

```bash
git restore --source=pre-p1-implementation --staged --worktree \
  src/core/services/wsService.ts src/app/chat/page.tsx src/components/layout/Navbar.tsx \
  src/core/security/rateLimiter.ts src/tests/run-all.ts scripts/migrate.mjs drizzle/meta/_journal.json
# (keep .env.example edits if desired, or restore it too)
rm -f drizzle/0029_realtime_rls.sql src/core/realtime/supabaseJwt.ts src/core/realtime/channelTypes.ts \
      src/app/api/realtime/token/route.ts src/tests/realtime.test.ts
# DB: drop migration 0029 from the local DB (and, on the real project, disable the publication +
# drop the two SELECT policies / DISABLE RLS if Supabase Realtime is turned off)
```

No runtime/deploy impact: with `NEXT_PUBLIC_REALTIME_ENABLED` unset, the app runs the REST fallback (identical to pre-P1 behavior).

---

## 11. Recommendation for P6: **GO**

P1 is complete and fully verified: spike passed (5/5 + fail-closed), typecheck ✅, lint ✅, **27/27 suites ✅ (30/30 realtime incl. real-DB RLS assertions)**, production build ✅, protected areas untouched ✅, migration 0029 applied locally (28/28) ✅, no financial regression ✅.

**Owner-side gate before realtime is live in production (not a code blocker):** enable the `supabase_realtime` publication for `messages` + `notifications`, set `SUPABASE_JWT_SECRET` (+ public Supabase env + `NEXT_PUBLIC_REALTIME_ENABLED=true`) in Netlify, and confirm the `DATABASE_URL` role bypasses RLS. Until then, REST fallback is fully functional by design.
