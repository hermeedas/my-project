> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# Karixo — Three-Issue Forensic Report

Repository branch: `arena/01a07ba1-karixo-platform`
Date: 2026-09-07
Scope: the three reported production issues after the 52/52 security release.

Important: no browser binary is installed in this sandbox, so **Playwright browser E2E is BLOCKED**. Every conclusion below is based on source analysis, real HTTP calls against the running dev server, direct API-route invocation, and the repository's own test suites. Nothing is presented as a browser E2E result.

---

## 1. Service / category catalog mismatch — «در کاتالوگ یافت نشد»

### Symptom
Some catalog-selected services fail when sent to `POST /api/specialists/me/service-booking-configs` with:

```
{"error":"NOT_FOUND","message":"خدمت در کاتالوگ یافت نشد"}
```

The same class of failure used to be possible in `POST /api/requests` (`«خدمت در کاتالوگ فعال نیست»`).

### Reproduction (real runtime)
Using the running dev server on `:3101` and the seeded verified specialist:

- `serviceId: "svc_ac-repair"` → **404 «خدمت در کاتالوگ یافت نشد»**
- `serviceId: "svc_ac_repair"` → **200** and the config is persisted

`svc_ac-repair` is exactly the id that `/api/search` used to emit. Before the fix, `/api/search?q=تعمیر کولر گازی` returned:

```json
{"id":"svc_ac-repair","type":"service",...}
```

### Root cause
There were **two different `svc_*` conventions** in the codebase:

| Convention | Example | Used by |
|---|---|---|
| Canonical DB id | `svc_ac_repair` | `services.id`, `specialist_services.service_id`, `service_booking_configs.service_id`, `serviceIdFromSlug()`, all service endpoints |
| Non-canonical public id | `svc_ac-repair` | `/api/search` |

`serviceSlugFromId()` only accepts `^svc_([a-z0-9_]+)$`, so:

```
serviceSlugFromId("svc_ac-repair") === null   // hyphen never maps back
```

The POST handler then falls back to treating the raw string as a slug:

```
slug = serviceSlugFromId(requestedServiceId) ?? requestedServiceId
     = "svc-ac-repair"
```

`SPECIALTY_BY_SLUG` has no `"svc-ac-repair"` entry, so the route returns 404. The DB mirror is correct (901 rows, no duplicates, all active), so the mismatch is entirely in **the public id format**, not in the taxonomy or seed.

`/api/categories?flat=specialties` had a second inconsistency: `id` was the raw slug (`"ac-repair"`), which is a valid slug but is not the canonical service id that service endpoints consume.

### Affected data
- `/api/search` service results (all 901 specialties).
- `/api/categories` full-tree service entries and `flat=specialties` entries.
- Any caller that copies a catalog `id` into `serviceId`/`specialtyId` and posts to `/api/requests`, `/api/specialists/me/service-booking-configs`, or any endpoint that resolves through `serviceSlugFromId`.
- `/api/requests` also accepted service rows without checking `services.isActive`, so its «فعال نیست» error could never actually be produced.

### Exact fix
1. `src/app/api/search/route.ts` now emits `id: serviceIdFromSlug(specialty.slug)` — the canonical `svc_<slug_with_underscores>` id for every service result.
2. `src/app/api/categories/route.ts` now includes the canonical `id` alongside the preserved `slug` on:
   - flat specialties,
   - nested group specialties,
   - flattened subcategory specialties.
3. `src/app/api/requests/route.ts` now selects and enforces `services.isActive`, so its «خدمت در کاتالوگ فعال نیست» branch actually validates the catalog contract instead of only checking row existence.
4. No validation was removed. The server still rejects unknown ids, unknown slugs, out-of-category services, missing subcategory membership, and inactive services.

### Regression coverage
- `src/tests/taxonomy-integrity.test.ts`
  - search service ids are canonical and round-trip,
  - `svc_ac-repair` (hyphenated) is not a canonical service id,
  - `categories?flat=specialties` returns 901 canonical ids,
  - `/api/requests` rejects an inactive service mirror row.
- Result: **Taxonomy Integrity: 35 passed / 0 failed**.

### Runtime status
API reproduction after fix:
- `/api/search?q=تعمیر کولر گازی` → `id:"svc_ac_repair"` ✅
- `/api/categories?flat=specialties` → 901 entries, first `id:"svc_ac_repair"`, `slug:"ac-repair"` ✅
- `service-booking-configs` with canonical id → 200 ✅

---

## 2. Dev/test phone and OTP security audit

### Full inventory found in the repository

#### Test accounts / fixed OTP
Source: `src/core/dev/testAccounts.ts`, `e2e/helpers/dev-login.ts`, `src/services/otp/otp-provider.ts`, `src/services/otp/melipayamak-provider.ts`.

| Phone | Role | Fixed OTP |
|---|---|---|
| `09137347258` | super_admin | `603770` |
| `09012346778` | specialist (verified) | `603770` |
| `09137343504` | specialist (unverified) | `603770` |
| `09135901481` | client | `603770` |
| `09939538941` | support_agent | `603770` |

#### Auth bypass / helper surfaces
| Surface | Location | Gate before fix |
|---|---|---|
| OTP-less login | `POST /api/auth/dev-login` | server `DEV_TOOLS_ENABLED` |
| Fixed OTP `603770` verify | `MockOtpProvider`, `MelipayamakProvider` | `isDevToolsEnabled()` + allowlist |
| OTP echoed to client | `_dev_otp` in `POST /api/auth/otp/request` | `!isProductionRuntime()` |
| Test-user seed | `src/db/seed-db.ts` | `ALLOW_TEST_SEED` or `NEXT_PUBLIC_USE_MOCK_API` |
| Dev UI | `DevQuickLoginPanel` | `DEV_TOOLS_ENABLED` |

### Production reachability analysis

Before the fix:

1. `isProductionRuntime()` could be fooled by a **stale preview marker** on a production deploy:
   - `NODE_ENV=production`, `VERCEL_ENV=production`, `CONTEXT=deploy-preview` → the old function returned `false` (i.e. *not* production) because the `CONTEXT` preview check ran before/independently of the explicit `VERCEL_ENV=production` check.
2. `isDevToolsEnabled()` used `NEXT_PUBLIC_USE_MOCK_API === "true"` to enable auth-tooling in a production-mode preview. `NEXT_PUBLIC_*` values are compiled into the browser bundle and are by definition **client-visible**; they must never be the switch that turns on an authentication bypass.
3. `/api/auth/otp/request` returned `_dev_otp` based only on `!isProductionRuntime()`, i.e. it would echo a code in any non-production-runtime build even without a server-side dev-tool decision.
4. `seed-db.ts` could seed the five known fixed-OTP users in a production runtime when `NEXT_PUBLIC_USE_MOCK_API=true`.

### Exact fix (fail closed)

`src/core/dev/devMode.ts`

- Explicit production host markers now win:
  - `VERCEL_ENV === "production"` → production.
  - `CONTEXT === "production"` → production.
  - `NODE_ENV=production` **without** a recognized preview marker → production.
- `isDevToolsEnabled()`:
  - returns `false` for any production runtime,
  - returns `true` for plain non-production/local runtime,
  - for a production-mode preview/branch build requires **server-only** `ALLOW_TEST_AUTH=true` or `E2E_ALLOW_TEST_AUTH=true`.
  - `NEXT_PUBLIC_USE_MOCK_API` is no longer consulted for auth-tooling.

`src/app/api/auth/otp/request/route.ts`

- `_dev_otp` is now emitted only when `DEV_TOOLS_ENABLED` is true on the server.

`src/db/seed-db.ts`

- Test accounts are never seeded in a production runtime unless server-only `ALLOW_TEST_SEED=true`.
- `NEXT_PUBLIC_USE_MOCK_API` no longer creates fixed-OTP auth accounts in production.

`package.json` / `.env.example`

- `build:e2e` and `start:e2e` set `E2E_ALLOW_TEST_AUTH=true` explicitly (server-only).
- `.env.example` documents that `E2E_ALLOW_TEST_AUTH` is server-only and must never be set on the production site.

`src/tests/api-authorization.test.ts`

- Updated the no-OTP-leak source guard to accept the server runtime gates (`!isProductionRuntime`, `isDevToolsEnabled`, `DEV_TOOLS_ENABLED`, `NODE_ENV !== "production"`) and never a `NEXT_PUBLIC_*` gate.

### Regression coverage
`src/tests/dev-mode-security.test.ts` (new suite #53):

- explicit production marker overrides stale preview marker,
- production runtime cannot enable dev tools via `NEXT_PUBLIC_USE_MOCK_API`,
- `CONTEXT=production` wins over `VERCEL_ENV=preview`,
- production preview does not enable dev tools from `NEXT_PUBLIC` alone,
- production preview requires `E2E_ALLOW_TEST_AUTH` or `ALLOW_TEST_AUTH`,
- local development still works,
- real `POST /api/auth/otp/request` under a production runtime does **not** return `_dev_otp`.

Result: **Dev-Mode / Test-Auth Production Gate: 12 passed / 0 failed**.

### Status
Fix complete. Production runtime is fail-closed. Preview/branch builds keep working through a server-only opt-in.

---

## 3. OTP success → welcome → redirect bug

### Forensic trace performed

1. **Server side** (`src/app/api/auth/otp/verify/route.ts`)
   - `createSession()` runs before the redirect decision.
   - `resolveAuthRedirectPath()` uses only the DB user row / role / onboarding facts.
   - `response.cookies.set(SESSION_COOKIE, token, ...)` runs before the response is returned.
   - Live API call confirmed: for a real registration the response contains `data.redirectPath` and a `Set-Cookie: karixo_session=...`.

2. **Destination resolver** (`src/app/api/_lib/auth-redirect.ts`, `src/core/auth/destination.ts`)
   - Role home table is total.
   - `?next=` is only honored when the role may enter the path.
   - New specialist registration without a role-appropriate `next` gets `/specialist/services?onboarding=1`.
   - Existing incomplete specialist gets `/specialist/services?onboarding=1`.
   - Complete specialist gets `/specialist/dashboard`.

3. **Server page guard** (`src/app/api/_lib/page-guard.ts`, `src/proxy.ts`)
   - `/client/dashboard` and `/specialist/services?onboarding=1` both return `200` when the session cookie is present.
   - Wrong-role pages redirect to the user's real role home.

4. **Client pages** (`src/app/login/page.tsx`, `src/app/register/page.tsx`)
   - Both already use the server `data.data.redirectPath`.
   - Both already write only a UI mirror to `localStorage` and never use localStorage for role/destination.
   - Neither uses `setTimeout` or `window.location` for navigation.

### Remaining root cause found in this segment

The server side and the basic client navigation were already correct. The remaining real gap was **deep-link registration**:

- `/register` was not reading/forwarding a sanitized `?next=` value.
- If a guest was redirected from a protected page to `/login?next=...` and then chose «ثبتنام کنید», or if login answered a non-existent number with `REGISTRATION_REQUIRED`, the original destination was dropped.
- After verification the server therefore returned the generic role home (or onboarding) instead of the path the user had actually tried to open — which users observe as “I signed in/registered but I wasn’t taken where I expected.”

### Exact fix

- `src/app/register/page.tsx`
  - reads `next` from the query string,
  - sanitizes it with `sanitizeRedirectUrl`,
  - forwards it as `next` in the OTP verify body.
- `src/app/login/page.tsx`
  - preserves the sanitized `next` when `REGISTRATION_REQUIRED` sends the user to `/register?...&next=...`,
  - preserves `next` on the “ثبتنام کنید” link,
  - navigation remains `router.push(serverRedirectPath)` only.
- The server still re-sanitizes and still enforces role access before honoring `next`.

### Proof of the server flow (real HTTP, not browser)

- Fresh specialist registration + `next: "/specialist/services?onboarding=1"`:
  - response `redirectPath = "/specialist/services?onboarding=1"`,
  - response `Set-Cookie` present,
  - `GET /specialist/services?onboarding=1` with that cookie → `200`.
- Fresh client registration:
  - response `redirectPath = "/client/dashboard"`,
  - `GET /client/dashboard` with cookie → `200`.

### Regression coverage
`src/tests/auth-redirect.test.ts` now verifies:

- fresh specialist registration honors a role-safe `next` deep link,
- fresh registration returns a session cookie,
- the registered row is a real specialist,
- `/register` sanitizes and forwards `next`,
- `/register` consumes the server `redirectPath` and contains no `setTimeout` / `window.location`,
- login's `REGISTRATION_REQUIRED` carries `next` to `/register`,
- login page consumes the server `redirectPath` and contains no `setTimeout` / `window.location`.

Result: **Authoritative redirect & server guard: 57 passed / 0 failed**.

### Blocked / not run
- Browser-level OTP click path (`e2e/auth.flow.spec.ts`) is **NOT RUN** because no browser binary is available in this sandbox. The API/server page-guard half is verified; the browser click path must be run in CI.

---

## Verification summary

| Check | Result |
|---|---|
| `npm run typecheck` | ✅ |
| `npm run lint` | ✅ |
| `npm test` | ✅ 53/53 suites passed |
| Taxonomy Integrity | ✅ 35/35 |
| Authoritative Redirect & Server Guard | ✅ 57/57 |
| API Authorization | ✅ 17/17 |
| Dev-Mode / Test-Auth Production Gate | ✅ 12/12 |
| Real HTTP OTP verify + cookie + protected page | ✅ |
| Playwright browser E2E | ⚠️ **BLOCKED** (no browser binary) |

## Changed files in this turn

- `src/app/api/search/route.ts`
- `src/app/api/categories/route.ts`
- `src/app/api/requests/route.ts`
- `src/app/api/auth/otp/request/route.ts`
- `src/core/dev/devMode.ts`
- `src/db/seed-db.ts`
- `src/app/login/page.tsx`
- `src/app/register/page.tsx`
- `package.json`
- `.env.example`
- `src/tests/taxonomy-integrity.test.ts`
- `src/tests/auth-redirect.test.ts`
- `src/tests/api-authorization.test.ts`
- `src/tests/dev-mode-security.test.ts` (new)
- `src/tests/run-all.ts`

## Environment / migration / deployment requirements

- No new or changed DB migration was required for any of the three fixes.
- `ALLOW_TEST_SEED` is server-only and controls seeding fixed-Otp test accounts in a production runtime.
- `ALLOW_TEST_AUTH` / `E2E_ALLOW_TEST_AUTH` are server-only and control dev OTP / dev-login / `_dev_otp` in production-mode preview/branch builds.
- `NEXT_PUBLIC_USE_MOCK_API` remains only for **non-auth** mock features (API/mock storage/payment preview), and can no longer enable an authentication bypass.
- Deployment must not set `ALLOW_TEST_AUTH`, `E2E_ALLOW_TEST_AUTH`, or `ALLOW_TEST_SEED` on the production site.
- After deploy, no action is needed for the taxonomy fix; a re-seed is not required because the DB mirror was already canonical. A future deploy must simply use the corrected search/categories id format.
