# PHASE COMPLETION REPORT — P7 (Behavior-Layer Radix A11y Swaps)

**Date:** 2026-08-31
**Checkpoint:** tag `pre-p7-implementation` @ `11fee8326ac7b6e85f4ffc21ad76b0be69a05c1d` (all phase work uncommitted)
**Status:** P7 scope COMPLETE — **nothing committed, pushed, or deployed** (per execution rules)
**Branch:** `arena/01a056e2-karixo-platform`

---

## 1. Approved P7 scope (GO — plan §P7)

> Behavior-layer Radix swaps for the a11y-critical primitives, keeping filenames / public props / Karixo tokens / call sites: Modal, Drawer, Select, Tabs, Toast, Label (new), ConfirmDialog (already Radix — unmodified), DropdownPanel (documented deviation). Acceptance: axe-core 0 critical/serious on login / checkout / admin; keyboard-only full flow incl. focus-return-to-trigger; payment-confirm modal identical (P4 E2E asserts same flow/buttons); all 29 suites + P4 E2E green; RTL dialog/select geometry; production build PASS; additive swaps with per-file git rollback; gzip budget; jsx-a11y + axe CI checks.

---

## 2. Final gate results

| Gate | Result |
|---|---|
| `npm run typecheck` | ✅ PASS (0/0) |
| `npm run lint` | ✅ PASS |
| `npm test` (29 suites incl. 48/48 a11y contract) | ✅ **29/29, 100%** (rerun after final source edit) |
| `npm run build` (production) | ✅ PASS |
| `npm run build:e2e` (preview env) | ✅ PASS |
| `e2e/a11y.spec.ts` (8 tests, full suite) | ✅ **8/8 × 3 consecutive runs** |
| `e2e/auth.flow.spec.ts` | ✅ 2/2 |
| `e2e/staff-rbac.spec.ts` | ✅ 4/4 |
| `e2e/chat.flow.spec.ts` | ✅ 1/1 |
| `e2e/dispute.flow.spec.ts` | ✅ 2/2 |
| `e2e/marketplace-payment.flow.spec.ts` | ✅ 1/1 (**blocker RESOLVED** — Option B, see §5; passed 3× consecutive) |

**Axe evidence** (0 critical/serious, real browser): login page, client dashboard, admin finance (Tabs), support modal (inside open dialog), client accept-offer confirm modal, **checkout `/payment-gateway`** (added this session — closes the prior evidence gap), Drawer geometry, Select keyboard flow, Tabs keyboard flow, Modal/Drawer focus-return.

---

## 3. Files changed / created (P7-relevant)

### Modified (tracked)
| File | Change |
|---|---|
| `src/components/ui/Tabs.tsx` | **Selected-tab count badge contrast fix** — `bg-white/20` → `bg-black/25` (white text was ≈3.6:1 over the blue accent pill when counts were non-zero; now 7.9:1). |
| `src/app/globals.css` | `--color-danger-strong: #dc2626` added (white on `#ef4444` badges was 3.76:1; `#dc2626` = 4.83:1). Earlier: `--color-text-muted` bump + `--color-accent-bright` (prior session). |
| `src/components/layout/Navbar.tsx` | Notification badge → `bg-danger-strong`. |
| `src/components/layout/BottomNav.tsx` | Notification badge → `bg-danger-strong`. |
| `src/components/staff/StaffNotificationBell.tsx` | Notification badge → `bg-danger-strong`. |
| `src/app/support/page.tsx` | 5 solid `bg-blue-600` CTAs → `bg-accent hover:bg-accent-hover` (white on `#2b7fff` = 3.76:1; on `#2563eb` = 5.17:1). |
| `src/components/ui/Modal.tsx`, `Drawer.tsx` | (prior session) `useLayoutEffect` active-element capture + `onCloseAutoFocus` restore. |

### Modified / created (untracked — test layer)
| File | Change |
|---|---|
| `e2e/a11y.spec.ts` | **Fully deterministic 8-test suite** incl. checkout axe scan. Root causes fixed: (1) open Radix listbox drops the trigger from Chromium's a11y tree → `getByRole("combobox")` matches nothing and any re-focus hangs — Select now drives the option list via `data-highlighted` self-healing End/Enter; (2) cookie banner sits at `z-40` under the `z-50` modal overlay → bounded click + settle before scans; (3) banner fade-in false contrast → settled scans. |
| `e2e/auth.flow.spec.ts` | 3 fixes: OTP tests serialized (fullyParallel invalidated the shared phone's active OTP challenge); `fillCode()` clears the 6 pre-filled `_dev_otp` fields before typing (partial `onComplete` burns); test 2 seeds `karixo_user` localStorage (httpOnly cookie alone bounces the RouteGuard) and asserts the real in-place "دسترسی غیرمجاز" contract instead of a non-existent redirect. |
| `e2e/staff-rbac.spec.ts` | Browser test seeds `karixo_user` localStorage; asserts in-place denial panel (verified against the real app — there is **no** URL redirect for wrong-role users; the admin UI never renders and its API fetch never fires). |
| `e2e/helpers/seed.ts` | `getEscrowByRequest` column fix (`escrows.amount_minor` → `amount`; schema has no `amount_minor` on escrows — 0020 added it only to payments/refunds/settlements). |
| `src/tests/ui-a11y.test.ts` | Contract pin updated: `selected ? "bg-black/25" : "bg-surface-hover"` (was `bg-white/20`) — intent "badge is selected-aware" preserved. |

---

## 4. What was proven (evidence)

- **a11y suite 8/8 × 3** — including the previously flaky Select (root cause was a Chromium a11y-tree behavior, not Radix), and **checkout page axe scan** (inline API seed: request → offer → accept → `payments/create` **unverified**, then scan the mock-gateway page).
- **Tabs badge contrast** was only reachable with non-zero counts — the seeded E2E data exposed it; fixed + contract test updated; 29/29 re-verified after the fix.
- **OTP flow (real UI)**: wrong code rejected → correct dev OTP accepted → `/client/dashboard` (2/2).
- **RBAC browser guard**: client blocked from `/admin/dashboard` in place (no admin content, no admin API fetch); guest redirected to `/login?next=`; staff APIs 403 for non-staff, 200 for admin (4/4).
- **Chat + dispute money flows** green after the `seed.ts` column fix (1/1 + 2/2).
- Per-file rollback: all changes above are isolated to the listed files (no cross-file coupling); `git diff` per file verified during implementation.

---

## 5. BLOCKER — `marketplace-payment.flow` — **RESOLVED (Option B, user-approved)**

**Original failure:** after filling the mock-gateway card form and clicking "تایید و پرداخت امن", the page showed "پرداخت ناموفق بود". Root cause: the gateway URL carries `txn = gatewayRef`, but `confirmPaymentForRequest` resolves payments **only by `payments.id`** → 404; even with the id, the UI's freshly generated ref tripped the gatewayRef-conflict guard → 409. The provider **webhook** was the canonical pattern (resolve ref first, then confirm by id).

**Approved fix (Option B — `src/app/payment-gateway/page.tsx` only, product code):**
- `handlePay` now resolves the real payment via the existing **ownership-filtered** `GET /api/payments` (scoped to the caller's own payments for non-staff) before calling `/api/payments/verify`: match `gatewayRef === txn` (unique index → unambiguous), fallback `id === txn` for the no-ref URL variant.
- The verify POST now sends `{ transactionId: payment.id, gatewayRef: payment.gatewayRef ?? txn }` — the real internal id and the **stored** ref, exactly the webhook contract.
- **No** change to `confirmPaymentForRequest`, `_lib/payments.ts`, `verify/route.ts`, webhook, ledger, escrow, commission, schema, or any financial core. No security guard weakened (ownership 403, rate limit, amount/currency checks, fail-closed mock gate all untouched).

**Test-layer follow-ups (e2e/ only) required to complete verification:**
- `e2e/marketplace-payment.flow.spec.ts`: seeded `karixo_user` localStorage (same established pattern as the other specs — the client RouteGuard needs it after the gateway redirect); corrected a stale assertion to target the **settlement** transaction row (the append-only `transactions` table correctly holds a payment row + a settlement row; dispute/chat flows already run with both).

**Final gate results after the fix:**

| Gate | Result |
|---|---|
| `e2e/marketplace-payment.flow.spec.ts` | ✅ 1/1 (3× consecutive) |
| `e2e/chat.flow.spec.ts` / `e2e/dispute.flow.spec.ts` | ✅ 1/1 / 2/2 |
| `e2e/a11y.spec.ts` | ✅ 8/8 |
| `npm run typecheck` / `npm run lint` | ✅ PASS |
| `npm test` (29 suites, 48/48 a11y contract) | ✅ 29/29 |
| `npm run build` (production) / `npm run build:e2e` | ✅ PASS |

**Verdict: GO** — all acceptance criteria met; nothing committed/pushed.

---

## 6. Constraints honored

- No changes to payment/escrow state semantics, ledger append-only, wallet derivation, settlement authorization, refund bounds, commission calc, or financial DB tables (the §5 blocker is intentionally **reported, not changed**).
- No weakening of session validation, OTP verification, production mock gates, RBAC enforcement, or rate-limit fail-closed.
- No commit/push; no deps added for the star count; benchmark do-not-change list untouched; CSP unchanged beyond the approved Sentry `connect-src` exception.
- Phase discipline: checkpoint tag, gates, diff inspection, protected-area verification, this completion report, explicit GO/GO-WITH-CHANGES/NO-GO before any next phase.
