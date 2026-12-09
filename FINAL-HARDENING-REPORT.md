# Karixo — Final Autonomous Hardening & Integration Pass (Report)

**Date:** 2026-08-31 · **Base commit:** `17b4500` (P1–P10) · **No commit/push/merge made** (per instruction)
**Environment:** embedded PostgreSQL 18.4 (127.0.0.1:5432), 31 migrations applied (incl. new `0030`), app on `http://127.0.0.1:3100` (final build), mock payment/realtime providers as in preview.

---

## 1. Problems found and fixed in this pass

| # | Severity | Problem (root cause) | Fix |
|---|---|---|---|
| 1 | 🔴 | **Dispute & arbitration dead-end.** The `disputes` table was never inserted anywhere: the client "ثبت اختلاف" page only created a *ticket* (`category=dispute`). The escrow safety valve (hold funds while disputed) never fired, `admin/disputes` stayed empty, and the admin release/refund decision route was unreachable dead code. | Wired dispute promotion in `POST /api/tickets`: `category=dispute` now creates a `disputes` row (`opened`) inside the same transaction, with authorization (request owner / selected specialist / staff only), one-open-case-per-request dedupe, and the paid transaction linked. Added DB hardening: partial unique index `uq_disputes_one_open_per_request` (migration `0030` + schema.ts). Escrow release/settlement are now genuinely held (`409 DISPUTE_HOLD`) and the admin decision (release/refund) is reachable. |
| 2 | 🟠 | **Settlement transaction recorded the GROSS amount** (850,000) while the money that actually moves is the net (782,000); withdrawal settlements recorded net — `amount` meant two different things for the same `type=settlement`. | Escrow settlement txn now records `amount = escrow.settlementAmount` (net); `commissionAmount` keeps the fee breakdown. `amount` now uniformly = money moved for every settlement-type row. |
| 3 | 🟠 | **Staff dashboard showed hard-coded placeholder KPIs** ("کاربران جدید امروز: ۲۳"…) and took `role` from the **query string** (default `admin`) — a support agent without `?role=` received the admin KPI set, and the numbers were fake. | Rewrote `/api/staff/dashboard` to derive the role **from the session** (query param ignored) and compute **live aggregates per role** (open tickets / urgent tickets / open disputes / reported reviews for support; pending settlements / held escrows / commission / refunds for finance; verification queue for moderator; users / revenue / commission / disputes / DB health for admin & super_admin). |
| 4 | 🟠 | **No verification gate on offer creation** — unverified (`pending`) specialists could bid on the marketplace, undermining client trust. | `POST /api/offers` now requires `verificationStatus ∈ {approved, verified}` → `403 VERIFICATION_REQUIRED` with a clear Persian message (UI already surfaces `data.message` in a toast). |
| 5 | 🟠 | **Withdrawal TOCTOU (race):** the specialist's available balance is derived from `SUM(ledger)`; two concurrent withdrawal requests could both pass the balance check and overspend (ledger negative). The route wasn't even in the concurrency test's money-route list. | The withdrawal route now takes a `SELECT … FOR UPDATE` row lock on the payable-cache wallet row inside the transaction before computing/debiting; the route was added to the concurrency-safety money-path guard. |
| 6 | 🟠 | **Reconciliation false positives:** Check 4 demanded a `settlements` (bank-payout) row for every settled escrow — but payouts are created only at withdrawal time, so **every legitimate escrow settlement was flagged** ("missing_ledger", 2 in the audit DB). | Check 4 now validates a settled escrow against its **settlement transaction** (`transactions type=settlement status=settled`, the actual model). Reconciliation now reports **0 discrepancies** on the live DB. |
| 7 | 🟡 | **Review `specialistId` redundancy:** API required a client-supplied `specialistId` that had to equal the server's selected specialist — a redundant field that caused avoidable 400s. | Reviews now derive the specialist **server-side** from `request.selectedSpecialistId` (legacy body field ignored). |
| 8 | 🟡 | **Privacy:** the specialist marketplace feed and request detail exposed the client's full street `address` and internal `userId`/`clientId` to every browsing specialist. | `fetchRequestsForCaller` + `fetchRequestDetail` now mask owner identity + address for non-owner non-staff viewers while a request is still on the open marketplace (city/province remain visible for bidding). |
| 9 | 🟡 | **Chat message length unbounded** (text column) — DoS/DB-bloat vector. | `POST /api/chat/messages` rejects content > 2,000 chars. |
| 10 | 🟡 | **Refund UI/API contract mismatch:** UI required 15 chars, API 20 → users between 15–19 chars got a server 400 after passing client validation. | UI aligned to the server contract (≥ 20 chars, message/placeholder updated). |
| 11 | 🟡 | **Silent escrow desync:** `complete_service` escrow-sync failure was swallowed (`catch {}`), leaving request/escrow inconsistent with no trace. | Error is now logged with the request id so ops can reconcile. |
| 12 | 🟢 | Audit items that turned out **not to be issues** (no change, documented): `Retry-After` headers are already on all 429 responses (OTP/recovery/rate-limit); `settlements.amount_minor` IS populated on the withdrawal path (not dead); `/api/seed` is dev-gated; file upload, notifications, payments/create, refunds, chat, cards, offers, appeals, feature-flags all have correct auth/RBAC; OTP challenges are single-use (atomic consume); explore endpoints already mask private data. |

## 2. Tests added / updated for these fixes

**New suite — `src/tests/dispute-workflow.test.ts` (14 checks, registered as suite 36 in `run-all.ts`):**
- Static contracts: ticket→dispute promotion present; filer authorization; offer verification gate; staff-dashboard auth-derived role + live aggregates; settlement txn = net; review specialist server-derived; feed masking; reconciliation Check 4 matches settlement transactions.
- Live DB integration (route handlers + real rows): filing creates an `opened` case → escrow release returns **409 DISPUTE_HOLD** and escrow stays `service_completed`; second filing doesn't duplicate; unrelated user gets 403; cleanup verified.

**Updated — `src/tests/concurrency-safety.test.ts`:** `specialists/me/withdrawals/route.ts` added to the money-path "transaction + FOR UPDATE" guard.

**Full gates re-run after all changes:**
- `npx tsc --noEmit` → 0 errors
- `npm run lint` → 0 issues
- `npm test` → **36/36 suites, 100% green** (all pre-existing suites + new dispute suite)
- `npm run build` → OK
- `npm run build:e2e` → OK

**Live E2E re-verified on the final build** (HTTP driver + DB row checks): full money journey (request→offer→accept→pay→escrow→start→complete→confirm), dispute filing → **DISPUTE_HOLD** → admin release → finance approve → settlement txn = **782,000 net**; unverified specialist → **403 VERIFICATION_REQUIRED**; review without `specialistId` → 200; specialist feed/detail masked (owner unmasked); support dashboard → `role: support_agent` with real KPIs and `?role=admin` ignored; `/api/admin/reconciliation` → **مغایرتی یافت نشد**.

## 3. Not verifiable here (environment / config only — no code changed)

- **Playwright browser E2E** — browsers can't be downloaded in this sandbox (CDN blocked); the E2E specs remain CI-only (`npm run build:e2e` compiles them green).
- **Payment gateway + webhook (`503 WEBHOOK_UNCONFIGURED`) and realtime (`503 REALTIME_NOT_CONFIGURED`)** — provider stubs by design; wiring Zarinpal/etc + Supabase realtime + secrets is production-environment config, not code.
- **Real SMS delivery** (Melipayamak) — dev mock active; requires provider credentials in prod.
- **`financial_manager` / `moderator` dev test accounts** — RBAC surfaces exist and are permission-locked, but there's no dev login to exercise them hands-on (test-coverage gap only).
- **UI click-through (visual)** — page-level checks done via HTTP (200/307 guards, server render) + code review of loading/error/empty states; full visual QA needs a browser.

## 4. Final project status

- 🔴 **Blocker** — none remaining. Both release-critical findings from the audit (dispute dead-end; production provider stubs) are resolved in code / correctly classified as environment config.
- 🟠 **Important** — none remaining in code. The four important issues (settlement semantics, dashboard truthfulness, offer gate, withdrawal race) are fixed and regression-guarded.
- 🟡 **Improvement (backlog, not blocking)** — realtime/gateway provider wiring (env); `financial_manager`/`moderator` dev accounts; ledger is a documented single-entry-style model (reconciliation covers consistency — a full GL double-entry expansion is a deliberate future step); Playwright browser E2E runs only in CI.
- 🟢 **Verified** — Auth (OTP/TOTP/recovery/sessions, fail-closed, single-use codes, no enumeration/token-hash leak), RBAC + data scoping, marketplace request/offer (with verification gate), booking/timezone/slots, payment→escrow→ledger→settlement→wallet→withdrawal (net amounts, double-checked reconciliation), **dispute/arbitration (now fully wired)**, reviews/trust, chat (bounded), notifications, search, dashboards (live, auth-derived), admin/staff ops, rate limits (with Retry-After), migrations (30→31 applied, schema↔DB in agreement), production config/CI (fail-closed dev mode, migrations-before-build, mock only in e2e jobs).

## 5. Verdict

### ✅ **READY WITH CONDITIONS**

The Karixo platform is **functionally complete and hardened for production**: every core flow — auth → marketplace → protected payment → escrow → settlement → withdrawal → review → chat → **dispute arbitration (now live)** — was executed end-to-end and is financially consistent (reconciliation = 0 discrepancies), RBAC/authorization boundaries hold, and all gates are green (36/36 suites, typecheck, lint, build, build:e2e).

**Conditions before flipping the switch to real production (environment/config, not code):**
1. Wire a real payment gateway + webhook secret, and a realtime provider (currently fail-closed 503 stubs in preview).
2. Configure Melipayamak SMS credentials (dev mock only today).
3. Confirm the product decision on unverified bidders (now blocked by default — re-enable only with an explicit policy + badge).
4. (Optional) Add `financial_manager` / `moderator` dev accounts to exercise those panels in preview.
