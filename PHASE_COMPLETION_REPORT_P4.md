> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# PHASE COMPLETION REPORT — P4 (Playwright E2E)

**Date:** 2026-08-31 · **Checkpoint:** `pre-p4-implementation` (pre-existing, P5 state) · **Status:** IMPLEMENTED — pending your approval to continue to **P1**

> ⚠️ **SANDBOX LIMITATION — browser execution happens in CI only.** Playwright browser binaries cannot be downloaded inside this sandbox (both `cdn.playwright.dev` and `playwright.azureedge.net` are blocked; no system Chromium/Firefox exists). Everything that can be verified without a browser has been verified here (typecheck, lint, config parse, spec collection, full API+DB journey against the built app). The actual browser runs — and the `e2e` CI job — are wired and ready for GitHub Actions. First CI run is the live validation point.

---

## 1. What was implemented (exact scope)

### A. Production-mock-payment gate fix (the P4 special requirement — done first, per plan §P4.4)
`src/services/payment/payment-provider.ts` — `allowMockPaymentProvider()` changed from `NODE_ENV !== "production"` to:

```ts
export function allowMockPaymentProvider(): boolean {
  return (
    !isProductionRuntime() &&
    (process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_USE_MOCK_API === "true")
  );
}
```

- `isProductionRuntime()` (single source of truth, `src/core/dev/devMode.ts`) is `false` when `NODE_ENV ≠ production`, when `CONTEXT ∈ {deploy-preview, branch-deploy}`, or when `VERCEL_ENV ∈ {preview, development}`; **real production is ALWAYS fail-closed even with the flag**.
- This makes the mock gateway usable for CI preview builds (where E2E runs) while keeping production blocked.

### B. E2E harness (plan §P4.5 file-level impact)
| File | Kind | Purpose |
|---|---|---|
| `playwright.config.ts` | new | 3 browser projects (chromium/firefox/webkit), CI sharding-ready, traces/screenshots/video on failure, webServer `npm run start:e2e` (port 3100) |
| `e2e/helpers/dev-login.ts` | new | Test users (dev-only allowlisted phones), OTP login (`E2E_OTP`, default 603770), dev-login fallback, cookie hand-off API→browser |
| `e2e/helpers/seed.ts` | new | Idempotent fixtures: full marketplace flow via the **real API**; pg-backed financial assertions against the **real ledger/escrow/payment/wallet model** |
| `e2e/auth.flow.spec.ts` | new | Guest redirect → OTP login UI (wrong code rejected → correct code accepted) → role landing; wrong-role admin redirect |
| `e2e/marketplace-payment.flow.spec.ts` | new | request → offer → accept → **mock gateway payment via the real UI** → escrow held → completion → customer confirmation → **staff settlement**; ledger/escrow/wallet assertions |
| `e2e/dispute.flow.spec.ts` | new | open dispute **blocks staff settlement**; admin decision refund/release paths with DB assertions |
| `e2e/staff-rbac.spec.ts` | new | client+specialist → 403 on all staff-only APIs; super_admin → 200; browser redirects |
| `e2e/chat.flow.spec.ts` | new | conversation auto-created on offer accept; message round-trip via REST; renders in `/chat` UI |
| `package.json` | mod | `build:e2e`, `start:e2e`, `test:e2e`, `test:e2e:report`, `seed` scripts |
| `.github/workflows/ci.yml` | mod | new **`e2e` job**: postgres:16 service → install browsers → migrate → seed → `build:e2e` → `test:e2e --shard=N/3` (3 shards) → report artifact on failure |
| `.env.example` | mod | E2E env block (`E2E_BASE_URL`, `E2E_OTP`, runtime-mode note) |

### C. Financial assertions (plan §P4.11)
Encoded in `seed.ts` + specs, verified against the real model:
- payment `paid`, provider `mock`, amount 850000, commission 68000, settlement 782000
- escrow `held_in_escrow` → `release_requested` → `settled` (or `refunded` via dispute)
- ledger append-only: exactly `payment_succeeded` (credit 850000) + `platform_fee` (credit 68000); unchanged after settlement
- `settlement_completed` credit 782000 for the specialist; exactly one `transactions` row (type `settlement`, status `settled`, 782000)
- dispute: `approve` refused while a dispute is `opened`; `refund` → escrow `refunded` + payment `refunded`; `release` → settlement proceeds

---

## 2. Behavior verification performed in-sandbox (no browser needed)

1. **Full live journey against the BUILT app** (`next start -p 3100` with `CONTEXT=deploy-preview NEXT_PUBLIC_USE_MOCK_API=true`):
   - OTP request → `_dev_otp` 603770; OTP verify → session cookie; session endpoint OK
   - client create request → specialist offer → client accept → payment create → **mock verify** → payment `paid`
   - DB: escrow `held_in_escrow`; ledger rows `payment_succeeded`+`platform_fee`; request `payment_confirmed`
   - `start_service` → `complete_service` → `confirm_completion` → `request_settlement` → escrow `release_requested`
   - client → `/api/admin/finance` **403**; super_admin → 200; **staff settle approve → escrow `settled` + ledger + transaction**
2. **Gate matrix regression:** `src/tests/production-mock-payment.test.ts` — **19/19 PASSED** (incl. production-blocked even with flag; deploy-preview+branch-deploy+flag allowed; fail-closed provider).
3. **Typecheck:** `npx tsc --noEmit` → **0 errors** (playwright.config + e2e/** are in tsconfig include, so the specs are fully type-checked).
4. **ESLint** on all new/modified files → **0 issues**.
5. **Playwright collection:** `npx playwright test --list` → **30 tests across 5 files × 3 projects**, config parses.
6. **Full regression:** fresh DB (dropped `/tmp/pgtest`), 27 migrations applied, `npm run seed`, `npm test` → **ALL 26/26 SUITES GREEN** (~204s).
7. **Production build** (CI quality-job env): `npm run build` → **exit 0**.
8. **Protected-area scan:** P4 diff touches no financial tables/schema, no auth/RBAC code, no DDL in e2e; `payment-provider.ts` diff changes only the gate predicate (fail-closed preserved).

---

## 3. Files changed / created / deleted (P4 scope)

**Modified (6):** `src/services/payment/payment-provider.ts` · `src/tests/production-mock-payment.test.ts` · `src/tests/financial-architecture.test.ts` · `package.json` · `.github/workflows/ci.yml` · `.env.example`
**Created (8):** `playwright.config.ts` · `e2e/{auth.flow,marketplace-payment.flow,dispute.flow,staff-rbac,chat.flow}.spec.ts` · `e2e/helpers/{dev-login,seed}.ts`
**Deleted:** none.

Cumulative working-tree diff vs HEAD for those 6 files: +253/−11 (includes prior uncommitted P2/P5 edits to `.env.example`, `ci.yml`, `package.json`); plus the 8 new files. Full-tree diff remains uncommitted (per standing rule).

**Dependency added:** `@playwright/test@^1.62.1` (devDependency — installed during P4; browser binaries are CI-only).

---

## 4. Deviations / notes

1. **Plan says `ci/github-actions-ci.yml` — the real CI file is `.github/workflows/ci.yml`** (moved in P0). The E2E job was added to the actual file, per "follow the actual codebase".
2. **Dispute creation:** the app's client-facing dispute entry is ticket-based (`POST /api/tickets`); the authoritative `disputes` row read by the settlement gate has no insert route. The E2E fixture seeds the `disputes` row directly (pg) to exercise the **real** settlement-block + admin-decision financial paths (this is exactly the plan's "idempotent test fixtures" intent).
3. **Auth spec runs on chromium only** (OTP endpoints are rate-limited: 3 requests / 2 min per phone; the flow is browser-agnostic).
4. **`next start` must run with `CONTEXT=deploy-preview`** at runtime (not just at build) — `isProductionRuntime()` is evaluated server-side per module; both `build:e2e` and `start:e2e` set it.
5. No feature flags, no MSW, no prod config changes, `netlify.toml` untouched.

---

## 5. Rollback
- Remove the `e2e` job from `.github/workflows/ci.yml`, the `e2e/` dir + `playwright.config.ts`, the 4 package scripts + `@playwright/test` devDep, and the `.env.example` E2E block. Zero runtime impact, zero downtime.
- Gate fix rollback: revert `payment-provider.ts` + the two test files to `pre-p4-implementation`.

---

## 6. Verdict for next phase

**GO — P1 (Realtime spike first).** P4 is complete and regression-clean. The E2E browser execution will be proven on the first GitHub Actions run (sandbox cannot install browsers); if the e2e job surfaces spec-level issues there, fix them in a follow-up commit — the harness, helpers, and specs are self-contained and CI-only, so nothing in production is affected either way. P1 begins with the documented Supabase Realtime spike (custom-JWT minting + RLS delivery) and stops/reports if any spike assumption fails.
