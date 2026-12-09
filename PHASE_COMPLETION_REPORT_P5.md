> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# PHASE COMPLETION REPORT — P5: OBSERVABILITY (Sentry, ERRORS-ONLY)

**Status: COMPLETE & FULLY VERIFIED GREEN**
**Checkpoint:** `pre-p5-implementation` (created before any P5 change)
**Branch:** `arena/01a056e2-karixo-platform` — all work uncommitted (per standing rule: no commit/push without explicit request)

---

## 1. Scope Delivered (exactly the approved GO-WITH-CHANGES scope)

| Action | File | What changed |
|---|---|---|
| **New** | `sentry.server.config.ts` | Node/route-handler runtime init. DSN-gated (`SENTRY_DSN`); `environment` from `SENTRY_ENVIRONMENT` or NODE_ENV; **`tracesSampleRate: 0`** (errors only); `sendDefaultPii: false`; `beforeSend: scrubEvent`. No DSN ⇒ SDK not initialized ⇒ `captureException` no-ops (out-of-band). |
| **New** | `sentry.client.config.ts` | Browser init. DSN from `NEXT_PUBLIC_SENTRY_DSN` or `SENTRY_DSN`; same errors-only + scrub; `replaysSessionSampleRate/OnError` = 0 (no session replay). |
| **New** | `src/instrumentation.ts` | Next `register()` — nodejs runtime imports `../sentry.server.config` (SDK auto-instrumentation of route handlers then applies). Edge runtime intentionally not instrumented (P5 scope). |
| **New** | `src/core/observability/scrub.ts` | Pure PII scrubber: `maskPhone` (delegates to existing `maskMobile` → `0912***67`), `scrubString` (Iranian mobiles incl. `+98`/`0098`, bare 11-digit landlines, emails, IPv4), `scrubValue` (deep, shape-preserving), `scrubEvent` (Sentry `beforeSend` — scrubs message/extra/exception frames/user/contexts/request headers/url + final whole-event sweep; generic so it satisfies `ErrorEvent` typing without coupling to the SDK). |
| **New** | `src/tests/observability.test.ts` | Suite 26 — 22 assertions (see §4). |
| **Modified** | `src/core/services/loggerService.ts` | **Dead `POST /api/logs` sink removed** (there was never a route — server errors were silently dropped). Production `error` level now forwards to Sentry via **lazy dynamic import** (keeps the SDK out of client bundles that reach this service through `paymentService`); no DSN ⇒ no-op; PII scrubbed **at ingest** (defense in depth). |
| **Modified** | `src/core/utils/errorHandler.ts` | PII scrub at the normalization boundary (`message` + `details`); documented single-capture discipline: `handle()` → `loggerService.error` is the one server capture point (no double-capture; Sentry auto-captures route-handler exceptions separately). |
| **Modified** | `src/app/error.tsx` + `src/app/global-error.tsx` | Client error boundaries now call `Sentry.captureException(error)` (errors only; scrubbed via `beforeSend`; no-op without DSN). |
| **Modified** | `next.config.ts` | Wrapped with `withSentryConfig` (`org`/`project` from env, `silent: true`, `telemetry: false` — source-map upload only when `SENTRY_AUTH_TOKEN` is present). **CSP `connect-src` extended with `https://*.ingest.sentry.io`** (user-approved narrow allowlist, same pattern as the Cloudflare Insights entry; nothing else broadened). |
| **Modified** | `package.json` | `@sentry/nextjs@^10.72.0` (runtime dep). |
| **Modified** | `.env.example` | Sentry block: `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN` (same value, client), `SENTRY_ENVIRONMENT`, `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN` (CI secret, never client-exposed). |
| **Modified** | `.github/workflows/ci.yml` | Build job env passes `SENTRY_ORG/PROJECT/AUTH_TOKEN` from repo secrets — empty secrets make the SDK skip upload silently; build never fails for missing observability secrets. |

**Not touched (verified):** no financial code/tables, no auth/OTP/RBAC/rate-limit code, no Drizzle/migrations (zero DB impact), no P2/P3 artifacts, audit-log tables (`*AuditLogs`) untouched — they remain the domain records.

## 2. Dependencies

- **Added:** `@sentry/nextjs@^10.72.0` (peer `next ^13.2 || ^14 || ^15 || ^16` — verified compatible with Next 16.3.2 before installing). No other deps. npm audit: pre-existing 4 moderate dev-only (drizzle-kit chain) unchanged.

## 3. Behavior Changes

1. **Server errors become visible:** production `loggerService.error` → Sentry (with stack + context tag + scrubbed `data`), and route-handler exceptions are auto-captured by the SDK instrumentation. Before P5, server errors went nowhere (`/api/logs` had no route).
2. **Client errors captured:** `error.tsx` / `global-error.tsx` report to Sentry (scrubbed, errors only).
3. **PII gate:** every event leaves the app scrubbed (phones `0912***67`, emails `***@***`, IPv4 `***.***.***.***`, request headers/URLs) via `beforeSend` + ingest scrub; `sendDefaultPii: false`.
4. **Out-of-band:** no DSN ⇒ SDK never initializes ⇒ zero impact; `captureException` is fire-and-forget; a Sentry outage can never block business logic (fail-closed properties preserved).
5. **Dead code removed:** the broken client-relative `POST /api/logs` sink is gone.

## 4. Verification Matrix (all green)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | ✅ 0 errors |
| `npx eslint` on all 11 changed files | ✅ 0 errors (only pre-existing CI-file ignore warning) |
| **New suite** `observability.test.ts` | ✅ **22/22** |
| **Full suite** `npm test` (26 suites) | ✅ **26/26 suites, 100% green** |
| **Production build** `npm run build` | ✅ 0 errors — Sentry server chunk + client SDK verified in `.next`; `instrumentation.js` generated |
| **Runtime smoke** (`next start`, built app) | ✅ `/` 200, `/api/search` 200 (DB-backed), `/specialists/spc_001` 200 — instrumentation boots without DSN |
| Protected-area scan | ✅ no payment/escrow/wallet/ledger/settlement/fee/contracts/plans/milestones/reconciliation/disputes/refunds/auth/OTP/RBAC/rate-limit paths touched |

### What suite 26 proves (22 checks)
- Scrub: phones (`0912***67`, `+98`, `0098`, bare landline), emails, IPv4; short IDs untouched; deep nested objects/arrays.
- `scrubEvent`: message/extra, exception values + stack frames, user + request contexts (URL, headers), event never dropped.
- loggerService: data scrubbed at ingest; **dead `/api/logs`/`sendToServer` gone** (no functional reference); in-memory ring intact; **safe no-op without `SENTRY_DSN`** even under `NODE_ENV=production`.
- ErrorHandler: normalize contract (Error/string/AppError/unknown); phone scrubbed from handled message at the boundary.

## 5. Findings / Decisions

1. **CSP:** the browser SDK POSTs to `https://*.ingest.sentry.io`, which the existing CSP `connect-src` blocked. **User-approved** the narrow allowlist addition (explicit choice among allowlist / server-only / dead-code options). Documented in `next.config.ts` next to the existing Insights allowlist.
2. **CI path:** GO/NO-GO listed `ci/github-actions-ci.yml`, but P0 **moved** CI to `.github/workflows/ci.yml` — modified the actual file (source of truth), noted as a deviation.
3. **Lazy dynamic import** of `@sentry/nextjs` in loggerService: `paymentService` is reachable from a client page (`src/app/client/payment/page.tsx`), so a static import would pull the SDK into that bundle. Client capture is still delivered via `error.tsx`/`global-error.tsx` (approved).
4. **`beforeSend` typing:** `scrubEvent` is generic (`<T extends object>(event: T): T`) so it satisfies Sentry's `ErrorEvent` signature without importing SDK types into the scrub module.
5. **Env naming:** client-side env must be `NEXT_PUBLIC_` (Next inlines only those at build); `.env.example` documents both names with the same DSN value.
6. **Edge runtime** intentionally not instrumented (out of scope; middleware errors would still reach Sentry via the server runtime for route handlers).

## 6. Security / Invariant Review

- **PII is the gate:** phones/emails/IPs scrubbed at ingest AND at `beforeSend` (defense in depth); `sendDefaultPii: false`; no session replay; DSN is public-by-design (harmless); `SENTRY_AUTH_TOKEN` is CI-secret-only and never referenced client-side.
- **Out-of-band:** observability never reads/writes business or financial state; failure is silent. All fail-closed guarantees (auth/OTP/RBAC/rate-limit) unchanged — zero touching files.
- **CSP:** only `connect-src` gained the single Sentry ingest host; no `unsafe-*`, no other directive changed (user-approved).

## 7. Deviations & Notes

- `.github/workflows/ci.yml` modified instead of the stale `ci/github-actions-ci.yml` path in the GO/NO-GO (P0 moved the workflow).
- CSP `connect-src` extended (user-approved; see §5.1).
- **Owner-side ops items (not blockers):** (1) create the Sentry account/project and set `SENTRY_DSN`/`NEXT_PUBLIC_SENTRY_DSN`/`SENTRY_ENVIRONMENT` in Netlify + `.env.local`; (2) add `SENTRY_ORG`/`SENTRY_PROJECT`/`SENTRY_AUTH_TOKEN` GitHub secrets for source-map upload; (3) configure alert rules (webhook 5xx spike, OTP-provider failures, pool errors) in the Sentry dashboard — provider-side, not code; (4) staging acceptance: force a 500 and confirm it appears ≤1 min with no PII.
- The plan's optional GlitchTip alternative is identical SDK-wise; if data-residency demands it, only the DSN/backend changes (deferred to infra owner, as planned).

## 8. Rollback

```
git restore --source=pre-p5-implementation --staged --worktree \
  next.config.ts .env.example package.json package-lock.json .github/workflows/ci.yml \
  src/core/services/loggerService.ts src/core/utils/errorHandler.ts \
  src/app/error.tsx src/app/global-error.tsx
rm -f sentry.server.config.ts sentry.client.config.ts src/instrumentation.ts \
      src/core/observability/scrub.ts src/tests/observability.test.ts
npm install   # drops @sentry/nextjs
```
Then re-run typecheck/tests/build. Zero-downtime; nothing committed.

## 9. Git Summary (P5-only, vs `pre-p5-implementation`)

```
Modified: next.config.ts, .env.example, package.json (+@sentry/nextjs), package-lock.json,
          .github/workflows/ci.yml (build env), src/core/services/loggerService.ts,
          src/core/utils/errorHandler.ts, src/app/error.tsx, src/app/global-error.tsx,
          src/tests/run-all.ts (suite 26)
New:      sentry.server.config.ts (23), sentry.client.config.ts (24), src/instrumentation.ts (17),
          src/core/observability/scrub.ts (112), src/tests/observability.test.ts (160)
```

## 10. Verdict for Next Phase

**✅ GO — P4 (Playwright E2E), per the approved order P0 → P2 → P3 → P5 → P4 → P1 → P6/P7 → P8/P9/P10.** P5 is complete, minimal, and 100% verified (26/26 suites, build, runtime smoke). Reminder for P4's special requirement: fix the production-mock-payment gate alignment (`NEXT_PUBLIC_USE_MOCK_API` + `CONTEXT=deploy-preview`) with a production-blocked test first, then the E2E harness.
