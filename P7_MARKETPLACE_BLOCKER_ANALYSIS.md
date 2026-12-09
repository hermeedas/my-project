# P7 — Marketplace-Payment Blocker: Root-Cause & Options Analysis

**Date:** 2026-08-31 · **Branch:** `arena/01a056e2-karixo-platform` · **No code changed** (analysis only)

---

## 1. Precise root-cause chain (verified by network capture + DB)

| # | Step | Evidence |
|---|---|---|
| 1 | Product builds the checkout URL with the **gatewayRef** as `txn` | `src/services/payment/payment-provider.ts:181` — mock `redirectUrl: /payment-gateway?txn=${gatewayRef}`; `src/app/api/_lib/payments.ts:189-190, 260, 271` — `txn=${payment.gatewayRef ?? payment.id}` |
| 2 | The gateway page sends that `txn` as the **transaction id** plus a **fresh** ref | `src/app/payment-gateway/page.tsx:69-72` — `fetch("/api/payments/verify", { body: JSON.stringify({ transactionId: txn, gatewayRef: \`GW_${Date.now()}\` }) })` |
| 3 | `confirmPaymentForRequest` resolves **only by `payments.id`** | `src/app/api/_lib/payments.ts:298` — `where(eq(payments.id, paymentId))` → `"GW_…"` matches no row → **404 `NOT_FOUND` "پرداخت یافت نشد"** |
| 4 | Even if the lookup were fixed, a **second barrier** fires | `src/app/api/_lib/payments.ts:403` — `if (payment.gatewayRef && payment.gatewayRef !== gatewayRef)` → the UI's fresh `GW_<now>` ≠ stored `GW_<created>` → **409 `PAYMENT_CONFLICT`** |
| 5 | The canonical path that DOES work | `src/app/api/payments/webhook/route.ts:88-90, 104` — resolves **by gatewayRef first, then calls `confirmPaymentForRequest(payment.id, parsed.gatewayRef)`** |

Conclusion: the **webhook** establishes the architecture's contract — *"caller resolves ref → confirm by payment id with the stored ref"*. The **gateway page** violates it in two ways (sends a ref as the id; fabricates a fresh ref). The verify endpoint itself is fine for the contract; the page is the offender. All affected code is the **mock/dev-only** path (real providers confirm via webhook).

---

## 2. The three options — exact change surface

### Option A — make the confirm layer resolve gatewayRefs (server-side)

- **A1 (surgical):**
  1. `src/app/api/_lib/payments.ts` (~`:298`): on id-miss, fallback lookup `where(eq(payments.gatewayRef, paymentId))` (safe: **unique index** `idx_payments_gateway_ref_unique`, `src/db/schema.ts:707` → unambiguous). **Must then re-assign `paymentId = payment.id`** before audit (`:349`, `:416`), response, and notification.
  2. `src/app/api/payments/verify/route.ts` (`:42-47`): `notifyPaymentConfirmed` currently uses the route-local raw `paymentId` — must use `result.payment.id` (otherwise the notification row is keyed by a `GW_…` string). Response `transactionId` should echo the resolved id too.
  3. `src/app/payment-gateway/page.tsx:72`: send `gatewayRef: txn` (the ref the URL carried) instead of `GW_${Date.now()}` — required to pass the `:403` conflict guard (stored === incoming).
- **A2 (broader):** A1 **plus** relaxing/conditionalizing the `:403` conflict guard for the mock provider. ❌ **Not recommended** — it encodes provider-specific behavior into the money-confirmation core and weakens a real invariant (one payment, one ref) to fix a dev-only page.

### Option B — the page resolves like the webhook does (client-side) ⭐

- `src/app/payment-gateway/page.tsx` **only**: in `handlePay`, before `POST /api/payments/verify`, call the existing **read-only** `GET /api/payments?requestId=<request>` (`src/app/api/payments/route.ts` — ownership-filtered for non-staff, already returns `id` + `gatewayRef`), pick the payment where `gatewayRef === txn` (fallback `id === txn` for the no-ref URL variant), then verify with `{ transactionId: payment.id, gatewayRef: payment.gatewayRef }`.
- Zero changes to `_lib/payments.ts`, `verify/route.ts`, webhook, schema, or any money-mutation code.

### Option C — accept the deviation

- No code change. Document that mock-gateway **UI** verification is exercised only up to the verify call (a11y checkout scan covers the page; chat/dispute/marketplace API-seeded flows cover the state machine). Mark `marketplace-payment.flow` known-failing.

---

## 3. Security comparison

| Criterion | A1 | B | C |
|---|---|---|---|
| Ownership check (`:304` → 403 for someone else's payment) | Unchanged, still enforced after any lookup | Unchanged | n/a |
| Amount/currency checks | Unchanged | Unchanged | n/a |
| Rate limit on verify (10/hr/user) | Unchanged | Unchanged | n/a |
| New server surface | Lookup by `gateway_ref` (unique-indexed); ref format `GW_<Date.now()>` is timestamp-predictable → enumeration attempts bounded by ownership 403 + rate limit; **same class as the webhook's existing ref lookup** (webhook is signature-gated; verify is session+ownership-gated — no weakening) | **None** — reuses an existing ownership-filtered read endpoint | none |
| Conflict guard (`:403`, one payment ⇄ one ref) | Kept (UI must send stored ref) | Kept | n/a |
| Fail-closed in production | Untouched (`allowMockPaymentProvider()` unchanged) | Untouched | n/a |

Neither A1 nor B touches ledger / escrow / refund / commission / settlement code or DB schema; both funnel through the existing idempotent `confirmPaymentForRequest` state machine + unique `gateway_ref` constraint.

## 4. Architecture compatibility

- **Canonical pattern in this codebase:** *resolve ref → confirm by id* (webhook). **B restores exactly that** for the page: the confirm layer keeps its single contract (`transactionId` = payment id), and the page adopts the webhook's resolve step. Most architecture-consistent.
- **A1** embeds ref-resolution into the shared money core. The schema comment (`gatewayRef` is the idempotency boundary, `schema.ts:659`) lends it some support, but it widens the core's input contract for a dev-only page bug, and introduces two id-normalization landmines (audit `entityId`, notification `paymentId`) that must be handled or the fix silently mis-keys financial/notification rows.
- **C** leaves the page permanently violating the pattern.

## 5. Regression risk

| Surface | A1 | B |
|---|---|---|
| Webhook confirm path | id lookup hits first — fallback dormant; refs match → conflict guard never fires | untouched |
| `seed.ts` API verify (`transactionId = paymentId`) | unchanged behavior | untouched |
| chat / dispute flows (API verify) | unchanged | untouched |
| a11y checkout scan (page render only, no submit) | unchanged | untouched |
| `production-mock-payment.test.ts` pins (provider fail-closed, "confirm always calls verifyPayment") | unaffected (verified) | unaffected |
| `financial-architecture.test.ts` pins (client amount never trusted; webhook signature; refund bounds) | unaffected (verified) | unaffected |
| `GET /api/payments` (already used by client payment history) | untouched | reused with an existing `requestId` param |
| Tests pinning id-only lookup / 404-on-ref behavior | **none exist** (grep of all `src/tests` confirmed) | n/a |
| 29-suite gate | rerun recommended | rerun recommended (no suite touches the page) |

A1's only behavioral delta: requests that previously 404'd now resolve — and no test pins the 404. B's only delta: one extra GET before the POST, invisible to every other caller.

## 6. Verdict

- **Lowest risk:** **B** — one client file, zero money-code changes, reuses an existing ownership-filtered endpoint, restores the webhook's resolve→confirm pattern.
- **Most "correct" per product intent:** **A1** is defensible (the product's URL contract carries `txn=gatewayRef` by design), but it is strictly **larger** (3 files, incl. the money-confirmation core) and carries two id-normalization pitfalls; its benefit over B is only "server-side robustness to any ref-carrying client."
- **Recommended: Option B**, with A1 as the accepted alternative if server-side resolution is preferred; **A2 and C are not recommended** (A2 weakens a financial invariant; C leaves the acceptance gap).

## 7. Exact files/paths affected

- **B (recommended):** `src/app/payment-gateway/page.tsx` — `handlePay` (add resolve step before the existing `fetch("/api/payments/verify")`; reuse `GET /api/payments?requestId=`; unchanged elsewhere).
- **A1 (alternative):** `src/app/api/_lib/payments.ts` (`:298` fallback lookup + `paymentId` normalization at `:349/:416`), `src/app/api/payments/verify/route.ts` (`:42-47` notify/response use resolved id), `src/app/payment-gateway/page.tsx` (`:72` send stored ref).
- **A2:** A1 + `src/app/api/_lib/payments.ts` `:403` guard conditional — not recommended.
- **C:** documentation only (`PHASE_COMPLETION_REPORT_P7.md` §5 already lists it).

**Verification plan (whichever is chosen):** `e2e/marketplace-payment.flow.spec.ts` (expect green), `e2e/a11y.spec.ts` 8/8, chat + dispute flows, `npm test` 29/29, typecheck, lint, prod build, `build:e2e`.

*This document is analysis only — no code, schema, or config was changed; nothing committed/pushed.*
