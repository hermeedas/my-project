# KARIXO Production Security & Auth Upgrade — Final Report

> Scope: items 1–8 of the approved security plan.
> Environment: local sandbox with PostgreSQL 18.4 on `127.0.0.1:5433`, `node_modules` installed, `.env.local` = `DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/postgres` + `RATE_LIMIT_BACKEND=postgres`.

---

## 1. PASS / FAIL / NOT RUN / BLOCKED

| Item | Verdict | Summary |
|---|---|---|
| OTP login redirect root-cause fix (server `redirectPath`) | ✅ PASS | OTP/recovery/dev-login verify now return the server-resolved `redirectPath` after the HttpOnly session is created. |
| Authoritative redirect model | ✅ PASS | Single pure resolver in `src/core/auth/destination.ts`; correct role home for all 8 roles; role-safe `?next=`; specialist onboarding respected. |
| Server-side page/route RBAC | ✅ PASS | All private layouts + permission-scoped admin sub-layouts call `requireServerPageRole`/`requireServerPagePermission`. Runtime HTTP confirmed wrong-role users are server-redirected. |
| Verification-review RBAC fix | ✅ PASS | `requireStaffAccess("admin.specialists.verify")` + `isUuid()`; malformed UUID no longer produces Postgres `22P02` 500. |
| Legacy Bearer/localStorage token channel | ✅ PASS | `getSessionToken()` is cookie-only; `apiService` no-op token shim; `authHeaders()` empty; no `karixo_token` auth channel remains. |
| Passkeys / WebAuthn (admin/super_admin) | ✅ PASS (protocol config), ⚠️ PARTIAL (real authenticator) | Maintained `@simplewebauthn/*` v14; challenge hashing/single-use/TTL, origin+rpID validation, credential ownership/revocation, counter regression policy all implemented and tested. A real device biometric ceremony is NOT RUN in this sandbox. |
| First Super Admin bootstrap | ✅ PASS | Env-secret, `timingSafeEqual`, durable rate limit, DB advisory lock, one-time, audit-logged, creates the authoritative session. |
| Sensitive-action step-up | ✅ PASS | Server-side `auth_step_ups` freshness table; TOTP/passkey verify endpoints; guard applied to staff/security/financial/report write and export routes. |
| Durable rate limiting | ✅ PASS | All auth endpoints now use `consumeRateLimit`; durable Postgres backend verified; no auth route still calls in-memory `checkRateLimit`. |
| Admin session cookie | ✅ PASS | HttpOnly, Secure(prod), SameSite=Lax, 7-day expiry, hashed token, server-side validate/revoke/rotation. |
| RBAC drift | ✅ PASS | DB mirror resynced with `src/core/auth/rbac.ts`; drift suite green. |
| Unit/integration/HTTP tests | ✅ PASS | `npm test` → **52/52 suites green**; `typecheck` and `lint` pass; runtime HTTP curl checks of WebAuthn + bootstrap + step-up return expected status codes. |
| Playwright browser E2E | ❌ BLOCKED | No Playwright browser binary (CDN `ECONNRESET`) and no system Chromium. Not claimed as passed. |
| Real SMS provider | ❌ NOT RUN | Only dev/melipayamak mock path is observable in this sandbox. |
| Real WebAuthn authenticator ceremony | ❌ NOT RUN | Requires HTTPS + a real trusted origin/device; sandbox has no browser credential UI. |
| Cross-browser/mobile passkey UX | ❌ NOT RUN | Same browser tooling limitation as above. |

---

## 2. Root causes and fixes

### 2.1 OTP redirect bug
- **Root cause:** the server returned only `user`/`expiresAt`; the login/register pages synthesized the destination from `localStorage` role + `router.push`, including a `setTimeout(800)` on register. Any SSR snapshot/re-render race caused “sometimes stays on login.” Wrong-role `next` was trusted client-side.
- **Fix:** the session + cookie are created server-side first, then `resolveAuthRedirectPath` computes the authoritative relative destination. Client consumes `data.data.redirectPath` only, role-guessing and the delay removed.

### 2.2 Server-side page guard
- **Root cause:** role layouts used client `RouteGuard` (localStorage, in-place panel), so manual URL entry could download protected UI.
- **Fix:** `requireServerPageRole` / `requireServerPagePermission` run in the server layout: cookie → session table → DB user role → role-home redirect on mismatch.

### 2.3 Verification-review UUID 500
- **Root cause:** route passed an arbitrary string into a PostgreSQL UUID query; `22P02` → 500.
- **Fix:** permission guard plus `isUuid()`; clean 404.

### 2.4 WebAuthn
- **Root cause:** none pre-existing (not present).
- **Fix:** added tables, SimpleWebAuthn-served registration/authentication, credential management, and step-up assertion endpoints. Raw challenge is never stored. Registration is admin/super-admin only; login is passwordless and enumeration-safe. Origin/rpID are resolved from the real request (with `x-forwarded-*`/`host` support so proxies/previews work) and validated by SimpleWebAuthn.

### 2.5 Super-admin bootstrap
- **Fix:** `/api/auth/super-admin/bootstrap` is disabled unless `SUPER_ADMIN_BOOTSTRAP_SECRET` is set; one-time via an in-transaction advisory lock + DB eligibility query; rate-limited; audit-logged; creates the cookie session and returns `/super-admin`.

### 2.6 Step-up
- **Fix:** `auth_step_ups` stores server-side assurance with a 5-minute expiry (configurable via `STEP_UP_WINDOW_SECONDS`). `requireRecentStepUp` is checked by sensitive routes after the normal permission guard. The UI status endpoint is only a hint; every sensitive write re-checks the DB.

### 2.7 Durable rate limiting
- **Fix:** migrated OTP request/verify, recovery generate/verify, TOTP verify from in-memory `checkRateLimit` to `consumeRateLimit`; WebAuthn/step-up/bootstrap already used it. This is a multi-instance-safe, Postgres/Redis-backed window with fail-closed behaviour in production.

---

## 3. Files changed / added (items 5–8)

### Schema & migrations
- `src/db/webauthn-schema.ts` (new)
- `src/db/stepup-schema.ts` (new)
- `src/db/ensure-auth-schema.ts` (self-heal for both)
- `drizzle/0034_webauthn_auth.sql` (new)
- `drizzle/0035_auth_step_ups.sql` (new)
- `drizzle/meta/_journal.json` (migration 0034 + 0035 appended)

### Backend services / guards
- `src/services/webauthn/webauthn-service.ts` (new)
- `src/services/auth/step-up-service.ts` (new)
- `src/app/api/_lib/webauthn-rp.ts` (new)
- `src/app/api/_lib/step-up.ts` (new)

### WebAuthn / step-up / bootstrap API
- `src/app/api/auth/webauthn/register/options/route.ts`
- `src/app/api/auth/webauthn/register/verify/route.ts`
- `src/app/api/auth/webauthn/login/options/route.ts`
- `src/app/api/auth/webauthn/login/verify/route.ts`
- `src/app/api/auth/webauthn/credentials/route.ts`
- `src/app/api/auth/stepup/status/route.ts`
- `src/app/api/auth/stepup/webauthn/options/route.ts`
- `src/app/api/auth/stepup/webauthn/verify/route.ts`
- `src/app/api/auth/stepup/totp/verify/route.ts`
- `src/app/api/auth/super-admin/bootstrap/route.ts`

### Sensitive route step-up guards
- `src/app/api/admin/system-users/route.ts` + `[id]/route.ts`
- `src/app/api/admin/roles/route.ts` + `[id]/route.ts`
- `src/app/api/admin/finance/adjustments/route.ts`, `admin/finance/fee-policies/route.ts`
- `src/app/api/admin/reconciliation/route.ts`
- `src/app/api/admin/disputes/[id]/decision/route.ts`
- `src/app/api/finance/escrows/[id]/process/route.ts`, `finance/withdrawals/[id]/process/route.ts`
- `src/app/api/refunds/[id]/process/route.ts`
- `src/app/api/feature-flags/route.ts`
- `src/app/api/admin/activity-log/export/route.ts`, `src/app/api/finance/export/route.ts`

### Durable rate limiting
- `src/app/api/auth/otp/request/route.ts`, `otp/verify/route.ts`
- `src/app/api/auth/recovery/generate/route.ts`, `recovery/verify/route.ts`
- `src/app/api/auth/totp/verify/route.ts`
- `src/core/security/rateLimiter.ts` (webauthn, step-up, bootstrap budgets)

### UI / client service
- `src/core/services/authService.ts`
- `src/app/login/page.tsx` (passwordless passkey entry)
- `src/app/profile/security/page.tsx` (passkey management + step-up card)

### Phase 1 files (already in checkpoint)
- `src/core/auth/destination.ts`, `src/app/api/_lib/auth-redirect.ts`, `src/app/api/_lib/page-guard.ts`, guarded layouts, `src/app/api/admin/verification/review/route.ts`, OTP/recovery/dev-login verify pages, legacy-token removal.

---

## 4. Tests

### New suites (added this phase)

| # | Suite | Result |
|---|---|---|
| 49 | WebAuthn / Passkey | 35 passed / 0 failed |
| 50 | First Super Admin Bootstrap | 13 passed / 0 failed |
| 51 | Sensitive-Action Step-Up | 14 passed / 0 failed |
| 52 | Durable Rate Limiting | 14 passed / 0 failed |

### Full suite
- `npm test` → `🎉 ALL 52/52 TEST SUITES PASSED WITH 100% GREEN!`
- `npm run typecheck` → PASS
- `npm run lint` → PASS
- `service-workflow.test.ts` updated for migration 0034/0035 journal expectation (not weakened; the migration list genuinely advanced).

### Runtime HTTP (real server, dev on `:3101`)
- `POST /api/auth/webauthn/login/options` → 200 (challenge + rpID `localhost` when requested via `Host: localhost:3101`)
- `POST /api/auth/webauthn/register/options` with super-admin cookie → 200
- `GET /api/auth/webauthn/credentials` with super-admin cookie → 200 metadata list
- `GET /api/auth/stepup/status` → 200, `fresh:false` before step-up
- `POST /api/admin/system-users` without fresh step-up → 403 `STEP_UP_REQUIRED`
- `POST /api/auth/super-admin/bootstrap` without env secret → 403 `BOOTSTRAP_DISABLED`

---

## 5. DB changes

New tables:
- `user_webauthn_credentials` — public-key-only passkey material, credential id PK, counter, transports, device type, revocation, last-used.
- `webauthn_challenges` — SHA-256 challenge digest, purpose (`register|login|stepup`), optional user binding, expiry, consumed-at.
- `auth_step_ups` — server-enforced step-up freshness/assurance.

Migrations applied: `0034_webauthn_auth`, `0035_auth_step_ups` (both idempotent and self-heal in `ensure-auth-schema.ts`).

---

## 6. Env vars

| Variable | Required | Purpose |
|---|---|---|
| `SUPER_ADMIN_BOOTSTRAP_SECRET` | prod, ≥32 chars | One-time first super-admin bootstrap secret. Never logged. |
| `WEB_AUTHN_RP_ID` | prod | WebAuthn RP ID (domain), defaults to request host. |
| `WEB_AUTHN_RP_NAME` | prod | RP display name ("KARIXO"). |
| `WEB_AUTHN_ORIGIN` | prod | Expected origin for WebAuthn, defaults to request origin. |
| `RATE_LIMIT_BACKEND=postgres` (or `redis`) | recommended | Durable auth rate limiting. |
| `STEP_UP_WINDOW_SECONDS` | optional | Freshness window (default 300). |
| existing `STAFF_TOTP_REQUIRED`, `RECOVERY_CODES_ENABLED`, `OTP_HMAC_SECRET` | existing | Unchanged. |

---

## 7. Setup steps

1. Set `DATABASE_URL`, `RATE_LIMIT_BACKEND=postgres`.
2. Run `node --env-file=.env.local scripts/migrate.mjs` (or the deploy-time migration runner) — applies through `0035`.
3. Set `SUPER_ADMIN_BOOTSTRAP_SECRET` on a fresh DB and call `POST /api/auth/super-admin/bootstrap` once.
4. Set `WEB_AUTHN_ORIGIN`, `WEB_AUTHN_RP_ID`, `WEB_AUTHN_RP_NAME` to the published HTTPS origin.
5. Login as super-admin → `/profile/security` → add a passkey; enroll TOTP if using it as backup.
6. Sensitive admin/financial writes now require a fresh step-up from the security page or the step-up APIs.
7. Monitor `user_activity_logs` (`webauthn_credential_registered`, `webauthn_credential_revoked`, `login_webauthn`, `super_admin_bootstrap_success`, `step_up_*`).

---

## 8. Remaining limitations (honest)

- Playwright browser E2E remains **BLOCKED** (no browser binary / no system Chromium). No E2E is claimed as passed.
- A complete WebAuthn registration/login with a real authenticator was **NOT RUN**; the server protocol configuration, challenge lifecycle, credential ownership, revocation, and counter policy were verified, but the real `navigator.credentials.create/get` ceremony needs an HTTPS trusted origin and a real device.
- Real SMS (Melipayamak) is **NOT RUN**; only the dev mock provider is observable.
- Step-up is configured for the currently identified sensitive routes. Any future route that introduces a new security/financial write must opt into `requireRecentStepUp` explicitly.
- In-memory rate limiting still exists as a dev fallback; production must set `RATE_LIMIT_BACKEND=postgres|redis`.
