> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# KARIXO Security Upgrade — Phase 1 Checkpoint Report

> **Status:** PHASE 1 COMPLETE AND VERIFIED (items 1–4). No WebAuthn/bootstrap/step-up/rate-limit work started yet.
> **Branch:** `arena/01a07ba1-karixo-platform`
> **Date:** 2026-09-07

---

## 1. Scope of this checkpoint

1. Fix the OTP redirect bug at the root cause.
2. Add real server-side page/route authorization.
3. Fix `/api/admin/verification/review`.
4. Remove the legacy `karixo_token` / localStorage / Bearer fallback channel.

---

## 2. Exact root causes (confirmed from code)

### 2.1 OTP redirect bug
Before the fix:

- `/api/auth/otp/verify` returned only `{ user, expiresAt }`. It never returned a destination.
- `src/app/login/page.tsx` decided the destination **client-side**:
  `localStorage.setItem("karixo_user", …) → broadcastAuthChange() → router.push(role guess)`.
  - `support_agent`, `financial_manager`, `moderator` fell into the `else` and were sent to `/client/dashboard`.
  - `register/page.tsx` used a `setTimeout(…, 800)` + role guess.
  - The client `sessionStore` starts at `{ resolved:false }` on SSR, so a render race could briefly look unauthenticated and bounce back to `/login` — the "sometimes stays on login" symptom.

### 2.2 No server-side page authorization
Before the fix:

- All role layouts were **client-only** `RouteGuard` wrappers (`use client`, reads localStorage `karixo_user`).
- `src/proxy.ts` is edge middleware that checks **cookie presence only** (deliberately cannot use the DB) and never decides roles.
- Direct URL access to a wrong-role dashboard was prevented only by a client-side in-place panel, never by a server redirect.

### 2.3 Verification review parallel auth
`/api/admin/verification/review` used `requireCallerUser` + an inline `["admin","super_admin","moderator"]` array instead of the permission matrix.

### 2.4 Legacy token channel
`apiService` stored `karixo_token` in localStorage and sent `Authorization: Bearer`; `authHeaders()` read it; `getSessionToken()` accepted a Bearer header.

---

## 3. Exact fixes

### 3.1 Authoritative server-side destination
- Added `src/core/auth/destination.ts` (pure, no React/Next/DB):
  - `ROLE_HOME` (single role → dashboard table, including support `/support/desk`, finance `/finance`, moderator `/moderator`, super `/super-admin`).
  - `PATH_ALLOWED_ROLES` + `canRoleAccessPath(role, path)`.
  - `resolvePostAuthDestination(...)`; honors a role-safe `next`, then registration/onboarding, then role home.
- Added `src/app/api/_lib/auth-redirect.ts` (server-only):
  - `resolveSpecialistOnboardingComplete(userId)` — DB-derived, uses the shared onboarding state resolver.
  - `resolveAuthRedirectPath(...)` — sanitisies `next`, rejects open redirects, returns the authoritative `redirectPath`.
- OTP verify, recovery verify, and dev-login now `resolveAuthRedirectPath(...)` **after** `createSession` (so the cookie already exists) and return `redirectPath`.
- `login/page.tsx` and `register/page.tsx` now navigate to `data.data.redirectPath` only. Removed client role guessing, `localStorage`-driven routing, and the registration `setTimeout`.

### 3.2 Server-side page/route authorization
- Added `src/app/api/_lib/page-guard.ts`:
  - `requireServerPageRole(allow: Role[])` — HttpOnly cookie → `sessions` table → `users` role; redirects guest to `/login`, wrong role to role home.
  - `requireServerPagePermission(permissionKeys)` — same DB permission resolver as the API (`resolvePermissionsForUser`), for sensitive sub-paths.
- Applied server guards to every protected layout:
  - `/admin`, `/super-admin`, `/moderator`, `/finance`, `/client`, `/specialist`, `/support/desk`.
  - `/profile`, `/chat`, `/notifications`, `/requests` (any authenticated).
- Added nested server permission layouts for sensitive admin sub-paths so support/moderator/finance cannot reach them by URL:
  `admin/finance`, `admin/settings`, `admin/features`, `admin/system-users`, `admin/system`, `admin/roles`, `admin/permissions`, `admin/activity-log`, `admin/analytics`, `admin/reports/finance`.
- The existing client `RouteGuard` remains only as defense in depth.

### 3.3 Verification review RBAC
- `src/app/api/admin/verification/review/route.ts` now uses `requireStaffAccess(req, "admin.specialists.verify")`.
- Also added `isUuid(documentId)` validation so malformed UUIDs return 404 instead of a Postgres `22P02` 500.

### 3.4 Legacy token channel removed
- `getSessionToken()` is now **cookie-only**; `Authorization: Bearer` is ignored.
- `authHeaders()` returns `{}`; `getStoredToken()` returns `null`.
- `apiService` no longer reads/writes `karixo_token` and no longer attaches `Authorization`; `setToken()` is a no-op shim that scrubs a stale legacy key.
- `storageService` upload no longer sends a Bearer header (cookie is sent automatically).

---

## 4. Files changed (Phase 1)

New files:
- `src/core/auth/destination.ts`
- `src/app/api/_lib/auth-redirect.ts`
- `src/app/api/_lib/page-guard.ts`
- `src/app/admin/{finance,settings,features,system-users,system,roles,permissions,activity-log,analytics}/layout.tsx`
- `src/app/admin/reports/finance/layout.tsx`
- `src/tests/auth-redirect.test.ts`
- `SECURITY_UPGRADE_CHECKPOINT_PHASE1.md`

Modified files:
- `src/app/api/auth/otp/verify/route.ts`
- `src/app/api/auth/recovery/verify/route.ts`
- `src/app/api/auth/dev-login/route.ts`
- `src/app/api/admin/verification/review/route.ts`
- `src/app/api/_lib/session-manager.ts`
- `src/app/login/page.tsx`
- `src/app/register/page.tsx`
- `src/app/admin/layout.tsx`
- `src/app/super-admin/layout.tsx`
- `src/app/moderator/layout.tsx`
- `src/app/finance/layout.tsx`
- `src/app/client/layout.tsx`
- `src/app/specialist/layout.tsx`
- `src/app/support/desk/layout.tsx`
- `src/app/profile/layout.tsx`
- `src/app/chat/layout.tsx`
- `src/app/notifications/layout.tsx`
- `src/app/requests/layout.tsx`
- `src/components/auth/session.ts`
- `src/core/services/apiService.ts`
- `src/core/services/storageService.ts`
- `src/tests/run-all.ts`
- `src/tests/verification-qualification.test.ts`
- `e2e/auth.flow.spec.ts`
- `e2e/staff-rbac.spec.ts`

---

## 5. Tests actually executed and results

### 5.1 Unit / integration
- `npm run typecheck` → **PASS**
- `npm run lint` → **PASS**
- `npm run build` (dev-preview env, real Postgres) → **PASS**
- `npm test` full 48-suite suite → **ALL 48/48 PASSED** (includes new `auth-redirect.test.ts` with 50 checks).

The new suite verifies:
- role homes for client/specialist/support/finance/moderator/admin/super_admin,
- role-safe `next` (client cannot be sent to `/admin`; admin cannot enter `/super-admin`),
- registration / incomplete specialist → `/specialist/services?onboarding=1`,
- OTP verify returns `redirectPath` + session cookie for all four dev roles,
- recovery verify and dev-login return `redirectPath`,
- `getSessionToken()` ignores Bearer and reads cookie only,
- `authHeaders()/getStoredToken()` return no token,
- `/api/admin/verification/review` denies client (403), denies support_agent (403), admits admin/super_admin (clean 404 for a missing doc), and no longer 500s on malformed UUID.

### 5.2 Runtime HTTP verification (real running app + real Postgres)
Verified against `next start -p 3100` with the seeded DB:

| Case | Result |
|---|---|
| OTP verify client (`next=/admin/dashboard`) | `redirectPath=/client/dashboard`, HttpOnly cookie set |
| Client hits `/admin/dashboard` | **server redirect** → `/client/dashboard` (no in-place panel) |
| Support OTP/dev-login | `redirectPath=/support/desk` |
| Support hits `/admin/finance` | **server redirect** → `/support/desk` |
| Support hits `/admin/settings` | **server redirect** → `/support/desk` |
| Support hits `/admin/system-users` | **server redirect** → `/support/desk` |
| Support hits `/admin/reports/finance` | **server redirect** → `/support/desk` |
| Support hits `/super-admin` | **server redirect** → `/support/desk` |
| Support hits `/admin/system` | allowed (has `system.status.view`) |
| Financial manager OTP | `redirectPath=/finance`; `/finance` and `/admin/finance` allowed; `/admin/settings` → `/finance` |
| Super_admin dev-login | `redirectPath=/super-admin`; `/super-admin`, `/admin/settings`, `/admin/system-users` allowed |
| Specialist OTP | `redirectPath=/specialist/dashboard` |
| Guest `/admin/dashboard` | 307 → `/login?next=%2Fadmin%2Fdashboard` (edge proxy still works) |

---

## 6. Not verified / BLOCKED in this environment

| Item | Status | Reason |
|---|---|---|
| Playwright **browser** E2E | **BLOCKED** | Browser binary download failed (`ECONNRESET` from the Playwright CDN); no system Chromium exists in the sandbox. The E2E specs were updated to the new server-redirect contract but were **not** executed in a browser. Do not claim browser E2E passed. |
| Cross-browser (Firefox/WebKit) | **BLOCKED** | Same browser-binary limitation. |
| Real SMS delivery | **NOT RUN** | No Melipayamak credentials; only dev mock path exercised. |
| Netlify edge/`proxy.ts` production bundle | **NOT RUN** | Ran local `next start`, not Netlify deploy. |

---

## 7. Security implications

- The redirect decision moved server-side and is made **after** the session exists, so there is no longer a client-constructed role/route race.
- Wrong-role page access is now a server redirect; protected HTML is not rendered for unauthorized roles.
- Support staff are denied finance/settings/system-users/roles/permissions/activity-log/reports surfaces at the server layout level.
- The legacy low-security bearer/localStorage token channel is removed; only the HttpOnly server-managed cookie authenticates requests.
- The verification review endpoint is now part of the permission matrix; malformed UUID input no longer leaks a 500 stack trace.

---

## 8. Required environment / deployment notes (unchanged from plan)

- `DATABASE_URL` — already required.
- `RATE_LIMIT_BACKEND=postgres|redis` — recommended in production (auth routes still use in-memory limiter in this phase; durable limiter is Phase 8).
- `NEXT_PUBLIC_USE_MOCK_API` and `CONTEXT` are only for E2E/preview; they must not be set in real production.
- `MELIPAYAMAK_USERNAME/PASSWORD/PATTERN_ID` — required for real SMS.
- `OTP_HMAC_SECRET` (≥32 chars) — recommended; the app derives a stable key if absent.

## 9. Next phase (not started)

Phase 5: WebAuthn/Passkey for Admin/ Super Admin with `@simplewebauthn/*` (see `SECURITY_UPGRADE_PLAN.md` §2.9).
