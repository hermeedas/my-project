# KARIXO Production Security & Auth Upgrade — Evidence-Based Plan

> **Status:** IMPLEMENTED (items 1–8). Full implementation and verification result: `SECURITY_UPGRADE_FINAL_REPORT.md`. 52/52 test suites green.
> **Scope:** Phase-1 forensic audit + Phase-2 implementation (auth redirect, server RBAC, WebAuthn/passkey, first super-admin bootstrap, sensitive-action step-up, durable rate limiting).
> **Method:** Every claim is grounded in files read/executed in this repository. Where behavior could not be executed (real browser authenticator UI, Playwright browser binary, real SMS), it is marked **NOT RUN** or **BLOCKED**, never PASS.

---

## 0. TL;DR

| Item | Verdict | Evidence |
|---|---|---|
| OTP verify → session → cookie | ✅ PASS | `/api/auth/otp/verify` creates a session, sets HttpOnly `karixo_session` cookie. |
| OTP redirect bug root cause | ❌ CONFIRMED | Server returns only `user` + `expiresAt`; the login/register page infers the destination client-side. |
| Server-side authoritative redirect | ❌ MISSING | Destination is decided in `src/app/login/page.tsx` / `register/page.tsx` via `router.push(role)` + `localStorage karixo_user` + `broadcastAuthChange()`. |
| Manual URL entry blocked server-side | ❌ MISSING | All role layouts are client-only `RouteGuard.tsx` wrappers; `src/proxy.ts` is cookie-*presence* only (edge, no DB). No server-side page/route RBAC. |
| API RBAC coverage | ✅ mostly PASS | All `admin / finance / feature-flags / system` route files use `requireStaffAccess`; **one exception** → `admin/verification/review`. |
| TOTP | ✅ PASS | otplib, AES-256-GCM at rest, pending-until-verified, fail-closed staff gate. |
| Recovery codes | ✅ PASS | 8× HMAC digests, atomic single-use claim, rotation revokes old set. |
| OTP challenge | ✅ PASS | HMAC digest, 2-min TTL, attempts/backoff, atomic consume. |
| Auth rate limits | ⚠️ PARTIAL | Auth routes use **in-memory** `checkRateLimit`, not the durable `consumeRateLimit`. In multi-instance production a per-instance counter is bypassable. |
| Passkeys / WebAuthn | ❌ NOT PRESENT | No `@simplewebauthn/*`, no navigator.credentials usage, no credentials table. |
| Super Admin bootstrap | ❌ NOT PRESENT | Only a dev seed row exists (`usr_superadmin_dev` / `scripts/seed`); no env-secret, one-time, auditable server bootstrap. |
| Sensitive-action step-up | ❌ NOT PRESENT | No server freshness/assurance concept anywhere. |
| Admin session cookie | ✅ PASS | HttpOnly, SameSite=Lax, Secure in prod, 7-day expiry, hashed token, revoke/logout. |
| Admin tokens in localStorage | ⚠️ PARTIAL | Cookie is authoritative, but `apiService.ts` and `authHeaders()` still carry a legacy `karixo_token` Bearer fallback, and `getSessionToken()` still accepts `Authorization: Bearer`. |
| E2E verification | NOT RUN / BLOCKED | No `node_modules`, no `DATABASE_URL`, no running app/Postgres in this environment. |

---

## 1. Audit Evidence (what the code actually does)

### 1.1 Session model (confirmed PASS)

- Cookie name: `karixo_session` (constant in `src/app/api/_lib/session-cookie.ts`, deliberately **dependency-free** so `src/proxy.ts` can import it without pulling in `pg`).
- `src/app/api/_lib/session-manager.ts`:
  - `createSession()` → 32-byte `crypto.randomBytes` token; **only** SHA-256 hash stored in `sessions.token_hash`.
  - `sessionCookieOptions()` → `httpOnly:true`, `sameSite:"lax"`, `secure: NODE_ENV==="production"`, `path:"/"`, `maxAge: 7d`.
  - `validateSession()` → hash lookup, rejects revoked/expired/inactive/suspended/deleted accounts, refreshes `last_used_at`.
  - `revokeSession`, `revokeAllUserSessions`, `rotateSession`, `cleanupExpiredSessions` all present.
- `src/app/api/_lib/session.ts` → `getCaller()` (cookie → sessions table → users table). Old client-constructible `karixo_token_*` is no longer constructible because resolution is against the sessions table.

### 1.2 OTP login redirect bug — root cause (CONFIRMED)

**Symptoms:** after successful OTP verify, users sometimes stay on `/login`, or land on the wrong dashboard.

**Root causes found:**

1. `/api/auth/otp/verify` (`src/app/api/auth/otp/verify/route.ts`) returns only:
   ```json
   { success, message, data: { user, expiresAt } }
   ```
   It **does not** return the intended destination, and it **does not** redirect.
2. The destination is decided **client-side** in `src/app/login/page.tsx`:
   ```ts
   localStorage.setItem("karixo_user", JSON.stringify(data.data.user));
   broadcastAuthChange();
   if (nextUrl) router.push(nextUrl);
   else if (role === "admin" || role === "super_admin") router.push("/admin/dashboard");
   else if (role === "specialist") router.push("/specialist/dashboard");
   else router.push("/client/dashboard");
   ```
   - This is a **role-based blind push** (not authoritative; a wrong/forged role in the response or a stale `karixo_user` drives it).
   - `support_agent`, `financial_manager`, `moderator` fall into the final `else` → `/client/dashboard`, which is **wrong** for those roles.
3. `src/app/register/page.tsx` does the same with a **`setTimeout(..., 800)`** and a client-role push.
4. The `RouteGuard` that decides arrivals on the target page reads the client `sessionStore` (localStorage `karixo_user`), not the server session. Because `getSessionServerSnapshot()` is `{ resolved:false }`, a page can briefly see "not authenticated" and bounce back to `/login?next=…` — the "sometimes stays on login" race.
5. The `next` URL is accepted as-is after `sanitizeRedirectUrl` but is **not** validated against the user's role, so a client who requested `/admin/...` may be sent there and then shown the in-place `دسترسی غیرمجاز` panel instead of their own dashboard.

**Why this is the root cause, not a UI delay:** the server never makes the decision; the client must synthesize it from `localStorage` + role. Any re-render / tree-shake / stale broadcast / SSR snapshot mismatch makes that synthesis flaky. The fix is not a `setTimeout`; it is to stop synthesizing and let the server decide.

### 1.3 Server-side RBAC on pages — MISSING (confirmed)

- `src/app/admin/layout.tsx`, `super-admin/layout.tsx`, `finance/layout.tsx`, `moderator/layout.tsx`, `client/layout.tsx`, `specialist/layout.tsx` all render a **client** `<XGuard>` from `src/components/auth/RouteGuard.tsx`. `support/desk/layout.tsx` uses `<SupportDeskGuard>`; `support/layout.tsx` renders children (public `/support` page must stay public).
- `RouteGuard.tsx` is `"use client"`, reads `useCurrentUser()` (localStorage `karixo_user`), and shows an in-place "دسترسی غیرمجاز" panel for the wrong role. It never runs on the server.
- `src/proxy.ts` is edge middleware that checks **only cookie presence** (deliberately cannot import DB). It redirects guests to `/login?next=…` but does **not** authorize roles, and its prefix list does not include `/support` (so `/support/desk` is only guarded client-side).
- Conclusion: **manual URL entry is not blocked server-side.** A client can request `/admin/...` with a forged/other-role cookie and at minimum download/parse the protected layout before the browser-side guard decides. This violates the "server-side enforcement on every protected route/page" requirement.

### 1.4 API authorization coverage (PASS with one gap)

- `src/app/api/_lib/authorization.ts`:
  - `requireStaffAccess(req, permissionKey)` → resolves session → DB `user_roles` roles → `role_permissions`; falls back to `ROLE_BUILTIN_PERMISSIONS` for built-in enum staff roles.
  - Wildcard `"*"` is granted only to `super_admin` and `admin` in `ROLE_BUILTIN_PERMISSIONS` (see 4.2 — this is broader than the RBAC matrix and should be tightened).
  - `requireAdmin`, `guardAdminDashboard`, `guardStaffDashboard`, `guardSystemStatus` wrappers.
- `src/app/api/_lib/slice.ts` → `requireCallerUser(req)` (401 on no/inactive account), plus per-slice ownership scoping for requests/offers.
- Grep audit: all `src/app/api/admin/**/route.ts`, `src/app/api/finance/**/route.ts`, `src/app/api/feature-flags/route.ts`, `src/app/api/system/status/route.ts` use `requireStaffAccess`/guards **except**:

  | File | Issue |
  |---|---|
  | `src/app/api/admin/verification/review/route.ts` | Uses `requireCallerUser` **plus an inline role check** `["admin","super_admin","moderator"]`. It does **not** use `requireStaffAccess("admin.specialists.verify")`, so it bypasses the permission matrix / custom-role layer. Recommendation: switch to `requireStaffAccess(req, "admin.specialists.verify")`. |

- No `requireCallerUser`-only route was found under a non-staff area that exposes financial/settings/secrets/super-admin data. The finance/export routes use `requireStaffAccess`. This is the narrow exception.

### 1.5 TOTP / recovery / OTP challenges (already hardened — PASS)

- TOTP (`src/services/otp/totp.ts`): `otplib`, RFC 6238, HMAC-SHA1, base32; secret encrypted AES-256-GCM with HMAC-derived key (context `karixo:totp:encrypt:v1`); pending enrollment until first valid code; `requireStaffTotp` fail-closed; `STAFF_TOTP_REQUIRED` env (default OFF) additionally denies un-enrolled staff.
- Recovery codes (`recovery-codes.ts`): 8 codes × 10 chars, alphabet without `0/1/I/O`; only HMAC-SHA256 digests stored; atomic `UPDATE … WHERE used_at IS NULL` single-use; regen revokes prior set; max 10 active; cleanup 90-day.
- OTP challenge (`otp-challenge-service.ts`): HMAC digest (context `otp:v1:{phone}:{purpose}:{code}`), 2-min TTL, 5 attempts, lockout/backoff, atomic consume, tie to user.
- `otp-crypto.resolveOtpHmacSecret()` never throws (prod derives stable key from existing env; dev random) — OTP path cannot 503 on a missing secret.

### 1.6 Rate limiting on auth endpoints — PARTIAL

- OTP `request`, `verify`, recovery `generate`, recovery `verify`, and TOTP `verify` routes all call **`checkRateLimit`** from `src/core/security/rateLimiter.ts`.
- `checkRateLimit` is the **in-memory** sliding window. In production, durable protection is only applied when a route calls **`consumeRateLimit`** (Postgres/Redis fixed window, fail-closed). Auth routes do **not** use `consumeRateLimit`.
- Recommendation: route auth endpoints through `consumeRateLimit` (or the `enforceRateLimit` wrapper in `src/app/api/_lib/rate-limit.ts`), so limits are shared across instances and cannot be bypassed by hitting a different server instance.

### 1.7 Legacy localStorage / Bearer fallback — PARTIAL

- `src/core/services/apiService.ts` still stores/reads `karixo_token` in localStorage and sends `Authorization: Bearer`.
- `src/components/auth/session.ts` `authHeaders()` reads `karixo_token` and returns a Bearer header when present.
- `src/app/api/_lib/session-manager.ts` `getSessionToken()` still accepts the `Authorization: Bearer` fallback after the cookie.
- While the server re-validates against the sessions table (a forged token is rejected), the presence of this client-side token channel violates "no admin tokens in localStorage".
- Recommendation: stop reading/writing `karixo_token` in client code and **remove the Bearer fallback** from `getSessionToken()` (cookie-only), with a compatibility note that any legacy token is ignored.

### 1.8 Passkeys / WebAuthn — NOT PRESENT

- No `@simplewebauthn` in `package.json`, no `navigator.credentials` usage, no credential/authenticator/challenge table in `src/db/schema.ts` or `src/db/otp-schema.ts`.
- This is a **net-new feature** that must be added with a maintained library (required: "no custom crypto/biometrics").

### 1.9 Super Admin bootstrap — NOT PRESENT

- No first-boot endpoint. Dev seed writes `usr_superadmin_dev` only when dev/preview + `ALLOW_TEST_SEED`. No environment-secret, one-time, rate-limited, auditable production bootstrap; no DB-derived "only when no super_admin exists" guard.

### 1.10 Sensitive-action step-up — NOT PRESENT

- No session field records assurance/freshness/step-up. No guard requires a fresh TOTP/passkey challenge before a sensitive admin/super-admin action. "Step-up" today is only the login-time `requireStaffTotp` gate.

---

## 2. Fix Plan (root cause + required architecture)

### 2.1 Core principle
Keep the existing OTP/token/session/RBAC architecture. Do **not** create a second auth system. Make the server authoritative for **destination** and **page access**, and leave the existing session cookie + DB session model untouched.

### 2.2 New server-side destination model

Create `src/app/api/_lib/auth-redirect.ts` (server-only, no React/server import issues):

```
resolvePostAuthDestination(user, { requestPath?, isRegistration?, specialistProfile? }): string
```

Rules (single source of truth):
1. If a safe, **role-appropriate** `requestPath` is present (validated with `sanitizeRedirectUrl` **and** `canAccessPath(role, path)`), return it.
2. Otherwise return the role home:
   - `super_admin → /super-admin`
   - `admin → /admin/dashboard`
   - `moderator → /moderator`
   - `support_agent → /support/desk`
   - `financial_manager → /finance`
   - `specialist →` onboarding-aware:
     - registration → `/specialist/services?onboarding=1`
     - existing + profile complete → `/specialist/dashboard`
     - existing + onboarding incomplete → `/specialist/services?onboarding=1`
   - `client → /client/dashboard`

Add a buddy module `src/lib/server/path-access.ts` (or reuse from `_lib`) that maps path prefixes → allowed roles, used by **both** the redirect resolver and the server page guard, so a client can never be sent to a path their role may not enter.

### 2.3 OTP verify / register return `redirectPath`

- `/api/auth/otp/verify` computes `redirectPath` after the session is created (so the session cookie + DB row already exist before redirect).
- Add `redirectPath` to the response `data`.
- Register already has register data; use the registration branch (`specialist → /specialist/services?onboarding=1`).
- `recovery/verify` and `dev-login` should also return `redirectPath` for consistency.
- Client change (minimal): in `login/page.tsx` and `register/page.tsx`, stop inferring from role/localStorage; **first** write the user for UI, then **navigate to `data.data.redirectPath`** (the server value). Keep `broadcastAuthChange()` for UI sync only. Remove the `setTimeout` in `register`. This is a client **consumer** of a server decision, not a client decision.

### 2.4 Server-side page/route RBAC

Because the App Router pages are protected by **layouts**, and `proxy.ts` cannot use the DB:

- Add `src/app/api/_lib/page-guard.ts` (server-only):
  ```
  requirePageRole(allowRoles, { redirectToLogin: true }): Promise<{ user }>
  ```
  It reads the cookie (via `cookies()` from `next/headers` or by parsing from the request), calls `validateSession`, and:
  - unauthenticated → `redirect(/login?next=…)`
  - wrong role → `redirect(roleHome)` (server-side `NextResponse.redirect` or `next/navigation` `redirect`).
- Apply it in each protected layout:
  - `admin/layout.tsx` (staff roles)
  - `super-admin/layout.tsx` (`super_admin` only)
  - `moderator/layout.tsx` (`moderator`, `admin`, `super_admin`)
  - `finance/layout.tsx` (`financial_manager`, `admin`, `super_admin`)
  - `support/desk/layout.tsx` (`support_agent`, `admin`, `super_admin`)
  - `client/layout.tsx` (`client`, `admin`, `super_admin`)
  - `specialist/layout.tsx` (`specialist`, `admin`, `super_admin`)
  - `profile/layout.tsx`, `chat/layout.tsx`, `notifications/layout.tsx`, `requests/layout.tsx` (any authenticated user)
- Keep `RouteGuard.tsx` as a **second** client check (defense-in-depth), but it is no longer the authority.
- Note on `support/layout.tsx`: keep `support` public; guard only `support/desk/layout.tsx`.
- **Future-proofing:** the page guard should reuse the same permission resolution as the API so a custom role cannot slip through a layout whose `role` enum isn't in the allow-list.

### 2.5 Fix the verification-review authorization gap

`src/app/api/admin/verification/review/route.ts`:
- Replace `requireCallerUser` + inline role array with `requireStaffAccess(req, "admin.specialists.verify")`.

### 2.6 Tighten admin/super_admin permission separation

`src/app/api/_lib/authorization.ts` `ROLE_BUILTIN_PERMISSIONS`:
- Currently `admin: ["*"]`, which gives `admin` every permission, including `system.settings.manage`, `staff.manage`, `system.features.manage`, `audit.view` — effectively implicit Super Admin.
- Change admin to the **explicit** `RBAC_DEFAULT_PERMISSIONS` admin list (as in `src/db/rbacSeed.ts`):
  `admin.users.view`, `admin.users.edit`, `admin.users.block`, `admin.specialists.view`, `admin.specialists.verify`, `requests.view`, `disputes.manage`, `support.tickets.manage`, `reviews.moderate`, `system.status.view`, `audit.view`, `staff.view`.
- Keep `super_admin: ["*"]` as the only wildcard.
- Also reconcile the **two permission vocabularies** currently in the codebase: `rbacSeed.ts` / `authorization.ts` use keys like `admin.users.view`, `admin.specialists.verify`, `finance.*`, `system.*`; `src/core/auth/rbac.ts` uses a different family (`admin.users.manage`, `admin.settings.manage`, …). The DB mirror (`scripts/sync-rbac.mjs`) is driven by `rbac.ts`, so **either** route guards / seeds and the matrix must converge to one vocabulary, **or** the page/route guard must consult the DB `role_permissions` directly (already does). Recommendation: make `authorization.ts` and `rbacSeed.ts` the runtime source and keep `rbac.ts` in sync for the UI/permission matrix, adding a **drift test** that fails when a route key used by `requireStaffAccess` isn't present in `rbacSeed` / the DB permissions table.

### 2.7 Durable auth rate limiting

- Add `RATE_LIMITS` entries if not present (e.g. `otpRequest`, `otpVerify`, `recoveryGenerate`, `recoveryVerify`, `totpVerify`, `passkeyBegin`, `passkeyFinish`, `superAdminBootstrap`).
- Change the five auth routes to use `await consumeRateLimit(...)` (or `enforceRateLimit`) instead of `checkRateLimit(...)`.
- Keep `checkRateLimit` for unit tests only; never for production auth paths.

### 2.8 Remove legacy localStorage token channel

- `src/app/api/_lib/session-manager.ts` `getSessionToken()`: remove the `Authorization: Bearer` fallback (cookie-only).
- `src/core/services/apiService.ts`: stop setting/reading `karixo_token` (or make `setToken` a no-op) and stop attaching `Authorization` for auth; keep it for non-auth legacy services only if required, otherwise drop it.
- `src/components/auth/session.ts` `authHeaders()`: return `{}` (cookie is sent automatically) and remove `karixo_token`.
- `src/core/hooks/useCurrentUser.ts` `logout`: keep removing `karixo_token` (harmless) but the removal of the server accept path is the real fix.
- Audit any remaining `karixo_token` writes and remove them. Confirm no admin/staff token is ever stored in localStorage (the current code only stores the *user object* `karixo_user`, which is UI-only and re-validated server-side; keep that but it must not drive auth decisions).

### 2.9 Passkeys / WebAuthn (super admin + admin primarily)

Use **`@simplewebauthn/server`** and **`@simplewebauthn/browser`** (maintained libraries, no custom crypto).

New schema (migration `0034_webauthn.sql`):
- `webauthn_credentials`: `id` (credential id base64url PK), `userId` (FK users), `publicKey`, `counter`, `transports`, `createdAt`, `lastUsedAt`, `revokedAt`, `name`.
- `webauthn_challenges`: `challengeHash` (or `id`), `userId?`, `purpose` (`register|login|stepup`), `expiresAt`, `consumedAt`, `createdAt`.

New API routes (server-authoritative):
- `POST /api/auth/passkey/register/options` (staff only, requires authenticated session + `requireStaffTotp` or exists already as a permission check)
- `POST /api/auth/passkey/register/verify`
- `POST /api/auth/passkey/login/options` (public, given phone/user identifier)
- `POST /api/auth/passkey/login/verify` → creates session + cookie + `redirectPath`
- `POST /api/auth/passkey/credentials/[id]/revoke`
- `POST /api/auth/stepup/passkey/options` + `verify` (fresh step-up for sensitive actions)

Hardening:
- Server generates one-time 5-min challenges; stored hashed; consumed once; replay prevented (challenge single-use + counter check via `@simplewebauthn`).
- Validate `origin`, `rpID`, `expectedChallenge`, user presence/verification (`userVerification: "preferred"`/`"required"` depending on role).
- Store only the public key + counter; never the private key / biometric data.
- Multiple credentials per user; ownership immutable (credential tied to `users.id`).
- Revocation invalidates the credential; audit `passkey_registered` / `passkey_revoked` / `passkey_signin`.

### 2.10 First Super Admin bootstrap

New route `POST /api/auth/super-admin/bootstrap`:
- Server-controlled: requires `SUPER_ADMIN_BOOTSTRAP_SECRET` in env (≥32 chars), sent as `x-bootstrap-secret` or JSON field, compared with `timingSafeEqual`.
- **One-time**: only allowed when **no** `super_admin` exists in `users` (eligibility derived from DB inside a transaction with `SELECT … FOR UPDATE` or a uniqueness guard).
- Rate-limited (e.g. 3/15 min per IP) with durable `consumeRateLimit`.
- Audits `super_admin_bootstrap_succeeded` / `_failed` to `adminActivityLogs`.
- Creates the user using provided `phone`, sets `role=super_admin`, `isVerified=true`, `acceptedTerms`, `termsVersion`, provisions a `user_roles` grant to the seeded `super_admin` role.
- Never returns secrets; never uses dev test accounts.
- Disabled (403) when a super_admin already exists, even with a valid secret.

### 2.11 Sensitive-action step-up

- Add server-side session-freshness state **without duplicating the session architecture**:
  - either add columns to `sessions` (`step_up_at`, `step_up_expires_at`, `step_up_method`), or
  - a separate `session_stepups` table keyed by session id (append-only, newest row wins).
- Add `requireSuperAdminStepUp(req, { ttlMs = 15*60*1000, action })` guard used by sensitive API routes: `system-users`, `roles`, `permissions`, `settings`, `feature-flags`, `activity-log/export`, finance adjustments/commission/refund/settlement, reconciliation, and the future passkey registration/revocation.
- Guard behavior: if no fresh step-up on the current session → `403 STEPUP_REQUIRED` with a `challenge` payload; the client displays a TOTP/passkey challenge; on success the server records a fresh step-up. **No client timestamp is ever trusted.**
- For non-super-admin staff who call sensitive actions, keep the existing `requireStaffAccess` + `requireStaffTotp`; only the extra fresh step-up is reserved for truly sensitive/super-admin actions.

### 2.12 UI (design-system aware)

- Keep the existing Vazirmatn / RTL / Persian / dark palette / `Button`, `Input`, `OtpInput`, `Card`, `Badge`, `Modal`, `Toast`, `ConfirmDialog`.
- Add passkey UI on `/profile/security` for staff and a super-admin bootstrap flow (only visible when the server says no super_admin exists; it must never be a dev-only affordance).
- The login form should offer "ورود با کلید امنیتی/Passkey" for staff only when the server advertises it; the phone→OTP path stays for client/specialist. **Server still decides what is valid**; a hidden button must never be the only gate.

---

## 3. DB Changes (planned)

New migration `0034_auth_security_upgrade.sql`:
- `webauthn_credentials` table.
- `webauthn_challenges` table (or hash column).
- `session_stepups` table (alternative to adding columns to `sessions`).
- Add optional `auth_method` / `auth_assurance` bookkeeping to `sessions` (keeps existing rows valid; columns nullable).
- Indexes on `webauthn_credentials.user_id`, `webauthn_challenges.expires_at`, `session_stepups.session_id`.
- Add it to `src/db/schema.ts` (Drizzle) and keep `ensure-auth-schema.ts` self-heal for the same tables (belt-and-suspenders, matching the existing pattern).

## 4. Env Vars (new / changed)

| Variable | Required | Purpose |
|---|---|---|
| `SUPER_ADMIN_BOOTSTRAP_SECRET` | prod only, ≥32 chars | One-time first super-admin bootstrap secret |
| `WEB_AUTHN_RP_ID` | prod | WebAuthn Relying Party ID (domain) |
| `WEB_AUTHN_RP_NAME` | prod | Display name "KARIXO" |
| `WEB_AUTHN_ORIGIN` | prod | e.g. `https://karixo.com` |
| `RATE_LIMIT_BACKEND=postgres` (or redis) | recommended | Durable auth rate limiting |
| `STAFF_TOTP_REQUIRED` | already exists | Un-enrolled staff denied (still default OFF) |
| `RECOVERY_CODES_ENABLED` | already exists | Controls recovery code generation |
| `OTP_HMAC_SECRET` | recommended | ≥32 chars; already handled |

## 5. Files Likely Changed (implementation phase)

- `src/app/api/_lib/auth-redirect.ts` (new), `src/app/api/_lib/path-access.ts` (new), `src/app/api/_lib/page-guard.ts` (new), `src/app/api/_lib/stepup.ts` (new)
- `src/app/api/auth/otp/verify/route.ts`, `recovery/verify/route.ts`, `dev-login/route.ts`
- `src/app/api/auth/passkey/**` (new)
- `src/app/api/auth/super-admin/bootstrap/route.ts` (new)
- `src/app/api/admin/verification/review/route.ts`
- `src/app/api/_lib/authorization.ts`, `src/app/api/_lib/session-manager.ts`
- `src/app/api/auth/{otp/request,otp/verify,recovery/generate,recovery/verify,totp/verify}/route.ts` (rate limiting)
- `src/app/login/page.tsx`, `src/app/register/page.tsx`
- Role layouts: `admin`, `super-admin`, `moderator`, `finance`, `support/desk`, `client`, `specialist`, `profile`, `chat`, `notifications`, `requests`
- `src/components/auth/RouteGuard.tsx` (second-layer only + remove role-home logic duplication)
- `src/core/services/apiService.ts`, `src/components/auth/session.ts`, `src/core/hooks/useCurrentUser.ts`, `src/core/session/sessionStore.ts`
- `src/core/auth/rbac.ts`, `src/db/rbacSeed.ts`, `scripts/sync-rbac.mjs` (vocabulary reconciliation + drift test)
- `src/db/schema.ts`, `src/db/ensure-auth-schema.ts`, `drizzle/0034_auth_security_upgrade.sql`
- `src/tests/*` (new security suite), `e2e/*` (redirect + per-role page + passkey + bootstrap + step-up)

## 6. Testing Plan (must be real, no false claims)

- **Unit / integration** (`src/tests`): redirect resolver matrix, page-path allow mapping, `requireStaffAccess` vocabulary drift, session step-up freshness, bootstrap one-time + secret handling, legacy token removal, durable rate limiter on auth routes, passkey verifier edge cases (invalid origin/rpID/replay).
- **API contract tests**: OTP/recovery verify returns `redirectPath`; wrong-role response; sensitive endpoints `403 STEPUP_REQUIRED`.
- **Playwright E2E** (desktop chromium + mobile viewport):
  - client OTP → `/client/dashboard`
  - specialist OTP (registered) → dashboard/onboarding
  - support → `/support/desk`
  - finance → `/finance`
  - admin → `/admin/dashboard`
  - super_admin → `/super-admin`
  - direct URL `/admin/dashboard` with wrong-role cookie → server redirect (no in-place panel as the only protection)
  - first super-admin bootstrap (with secret) then bootstrap disabled
  - passkey enrollment + login + revoke
  - step-up prompt on a sensitive action
- **Current environment:** `node_modules` and `DATABASE_URL` are absent → **NOT RUN / BLOCKED**. Real E2E must be run in CI/staging with a seeded Postgres. I will **not** claim E2E passed in this environment.

## 7. Remaining Limitations (to be acknowledged in the final report)

- WebAuthn on mobile Safari/Chrome requires HTTPS; local sandbox cannot exercise the browser credential UI without a trusted origin.
- SMS provider (Melipayamak) cannot be genuinely tested here; only the dev/mock provider path is observable.
- Super-admin bootstrap depends on a real production DB with the `roles`/`user_roles` seed applied.
- Postgres multi-instance rate limiting depends on `RATE_LIMIT_BACKEND=postgres|redis` being configured; in-memory fallback remains a dev-only default.
