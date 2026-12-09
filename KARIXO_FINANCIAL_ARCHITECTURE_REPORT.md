# KARIXO — Financial Architecture, Transaction Safety & Non-Custodial Marketplace

**Date:** 2026-08-20  
**Branch:** `arena/01a01ed6-karixo-platform`  
**Status:** Architecture implemented on top of existing marketplace flows. Real payment-provider credentials remain environment-driven (mock default).

---

## 1. Current Architecture Before

KARIXO already had a marketplace payment slice:

- Request → Offer → Accept → Payment create/verify → Escrow row → Wallet creditLocked → Completion → Settlement → Withdrawal
- Tables: `payments`, `transactions`, `escrows`, `wallets`, `refunds`, `settlements`, `disputes`
- Amounts on payment create were server-derived from the accepted offer (good)
- Commission default **10%** specialist fee (preserved)
- `WalletService` mutated `available_balance` / `locked_balance` with SQL `balance + amount`
- Contact unlock was universal after `payment_confirmed`
- UI and Terms described a custodial wallet and legal Escrow
- `/finance` and staff KPIs contained mock money figures
- Payment create did not call the gateway service; verify did not check provider amount/currency
- No immutable ledger, no fee-policy versions, no contract snapshot, no payment modes

## 2. Problems Found

1. Custodial wallet semantics (`creditLocked` as “KARIXO holds specialist money”)
2. `balance += amount` style mutations (forbidden)
3. Hardcoded `COMMISSION_RATE = 0.1` in payment persistence (bypassed fee engine)
4. Client checkout computed 10% locally from query-string `amount`
5. No explicit currency (Toman assumed)
6. JS `Math.round(amount * rate / 100)` float math
7. No fee snapshot — a future rate change could rewrite old deals
8. Payment universally gated contact unlock
9. Terms claimed Escrow, wallet, bank-like holding
10. Duplicate settlement possible (`settlements.transaction_id` not unique)
11. No webhook authenticity/amount path
12. Open dispute did not block settlement
13. Fake finance dashboard numbers
14. Admin had no adjustment workflow (but also no balance editor — good)

## 3. Security Risks Found

- Client amount on checkout URL was displayed as truth (not stored, but UX spoof)
- Verify trusted caller + local row without provider amount/currency match
- No webhook signature rejection path
- Phone leaked on request detail even when policy should hide it
- Settlement could proceed while a dispute was open
- Wallet debit/credit without ledger made balances unauditable
- Staff finance panel could toast a fake “payout sent to bank”

## 4. New Financial Architecture

KARIXO is a **marketplace intermediary**, not a bank and not a custodial wallet.

```
Request → Offer → Contract (fee snapshot) → Payment Policy
    → Transaction + Provider → Verification → Immutable Ledger
    → Platform fee (revenue) + Specialist payable (pending → settled)
    → Refund / Dispute (blocks settlement) → Payout to IBAN
```

- Unit of account: **TOMAN** (explicit; never inferred as Rial)
- Integer minor units (1 unit = 1 Toman); no IEEE-754 fee math
- Default fee policy v1: **10% specialist, 0% customer** (existing rates)
- Default payment policy: **full** + contact unlock **on_payment** (preserves current marketplace)
- Milestone and post-completion policies exist as first-class objects
- `wallets` table kept as a **payable cache** refreshed from `SUM(ledger)`, never `balance += n`
- `setBalance` throws `MANUAL_BALANCE_EDIT_FORBIDDEN`

## 5. Database Changes

Migration `0020_financial_architecture.sql`:

- Enum extensions: payment failed/refund_*, dispute resolved_*, refund processing/failed
- New types: `payment_mode`, `contact_unlock_rule`, `ledger_direction`, `financial_adjustment_status`
- Columns on `payments`, `refunds`, `settlements`, `wallets` (currency, amount_minor, snapshots)
- Unique `settlements.transaction_id`
- Tables: `fee_policies`, `payment_policies`, `service_contracts`, `payment_plans`, `payment_milestones`, `ledger_entries`, `payment_attempts`, `financial_adjustments`, `reconciliation_records`, `risk_events`, `financial_audit_logs`
- Opening ledger entries backfilled from existing wallet rows (data preserved)
- Seed: `fee_policy_default_v1` (10%) and `pay_policy_default_v1` (full / on_payment)

## 6. API Changes

| Route | Change |
|---|---|
| `POST /api/payments/create` | Fee snapshot, currency, idempotency per request, gateway create |
| `POST /api/payments/verify` | Provider verify + amount match + ledger + payable |
| `GET /api/payments/quote` | **New** — server quote for checkout (client amount ignored) |
| `POST /api/payments/webhook` | **New** — signature_invalid, amount match, idempotent confirm |
| `POST /api/offers/:id/accept` | Creates `service_contracts` snapshot |
| `POST /api/workflows/request-transition` | Policy gates start_service / unlock_contact |
| `POST /api/specialists/me/escrow-release` | Dispute hold |
| `POST /api/finance/escrows/:id/process` | Dispute hold |
| `GET/POST /api/admin/finance/fee-policies` | **New** — new versions only, never rewrite old |
| `GET/POST /api/admin/finance/adjustments` | **New** — request only, two-person architecture, no balance edit |
| `GET /api/payments/rules` | Currency + customer fee 0 + mode |

## 7. State Machine Changes

- Payment lifecycle: CREATED → PENDING → PROCESSING → PAID / FAILED / CANCELLED → refund states
- Illegal `PAID → succeed` rejected
- Settlement: pending → processing → completed | failed; completed cannot complete again
- Request: `start_service` / `unlock_contact` from `specialist_selected` only if policy allows
- Confirm payment also allowed after post-completion statuses

## 8. Fee Engine

- `quoteFees` uses basis-point integer math
- `resolveFeePolicy` wraps existing commission rules (8% facilities, 12% digital, 10% default)
- Contract stores `fee_policy_version`; later admin versions do not rewrite it
- Customer fee architecture present, default **0** (not invented)

## 9. Payment Policies

- `full` (default)
- `milestone` (`MILESTONE_POLICY`)
- `post_completion` (`POST_COMPLETION_POLICY`)
- Contact unlock rules: `on_payment` | `on_contract` | `on_first_milestone` | `never`

## 10. Contact Unlock Changes

- Professional public profile was already contact-free (unchanged)
- Direct phone gated by `isContactUnlocked(status, contract.rule)`
- Request detail strips `specialistPhone` unless unlocked
- Chat counterpart phone uses the same policy
- Default still unlocks after payment (anti-circumvention preserved)

## 11. Refund System

- Existing refund object + one-active-per-request kept
- Extra statuses: `processing`, `failed`; partial flag + fee_adjustment columns
- Amount still server-derived from paid payment
- Payable cache reduced via ledger `refund_completed` (not `balance +=`)

## 12. Dispute System

- Extra statuses on enum for evidence / resolved_customer / resolved_specialist / partial
- Open dispute **blocks** settlement release and staff approve
- Risk engine never mutates money

## 13. Settlement System

- Separate from payment success
- Unique per transaction
- Specialist “available” = settled payable, not a KARIXO bank balance
- Payout still goes to verified IBAN via existing withdrawal flow, ledger-backed debit

## 14. Audit System

- `financial_audit_logs`: actor, action, entity, before/after, amount, currency, reason
- Written on payment create/success, fee policy version, adjustment request
- Existing `audit_logs` / `admin_activity_logs` / `user_activity_logs` unchanged

## 15. Anti-Circumvention

- Added WhatsApp, 16-digit cards, IR IBAN/Sheba
- Still warn+flag, not instant ban
- Risk progression NORMAL → WARNING → RESTRICTED → REVIEW → ACTION

## 16. Customer UI Changes

- Checkout loads `/api/payments/quote` (service / fee / payable / currency / policy summaries)
- No hidden 10% computed in the browser as source of truth
- Terminology: پرداخت محافظت‌شده, مبلغ قابل پرداخت, کارمزد KARIXO
- Payments history: تراکنش‌ها, در انتظار تسویه

## 17. Specialist UI Changes

- “کیف پول” → تراکنش‌ها / مبالغ تسویه‌شده / در انتظار تسویه
- Dashboard KPI hint: قابل واریز به شبا
- Projects: no “100% Escrow” claim

## 18. Admin UI Changes

- Finance console: مشاهده/بررسی, not treasury custody
- Fake “payout sent to bank” toast removed from `/finance`
- Staff finance KPIs no longer show invented GMV numbers
- Fee policy versions + adjustment requests (no balance editor)

## 19. Tests

- `src/tests/financial-architecture.test.ts` — **37/37 passed** (no DB)
- `src/tests/business-rules.test.ts` — **9/9 passed**
- `src/tests/validation.test.ts` — **13/13 passed**
- DB suites (schema-health, concurrency, wallet debit against Postgres) were **not executed**: no `DATABASE_URL` / `.env.local` in this environment. They were not faked.

## 20. Build

`DATABASE_URL=postgresql://user:pass@127.0.0.1:5432/app_db npx next build`  
**Compiled successfully.** New routes: `/api/payments/quote`, `/api/payments/webhook`, `/api/admin/finance/fee-policies`, `/api/admin/finance/adjustments`.

## 21. Typecheck

`npx tsc --noEmit` — **pass** (target ES2020 for bigint literals).

## 22. Lint

ESLint on new/changed financial modules — **pass**.

## 23. Migration Status

- File: `drizzle/0020_financial_architecture.sql`
- Journal idx 20 registered
- `scripts/migrate.mjs` bootstrap marker: `ledger_entries` table
- **Not applied** here (no database). Safe/idempotent (`IF NOT EXISTS`, `ADD VALUE IF NOT EXISTS`, opening-ledger backfill guarded by `NOT EXISTS`)

## 24. Files Changed

Core: `money.ts`, `feeEngine.ts`, `paymentPolicy.ts`, `paymentStateMachine.ts`, `contactUnlock.ts`, `ledgerTypes.ts`, `financialRisk.ts`, `commissionEngine.ts`, `requestStateMachine.ts`, `escrowStateMachine.ts`, `antiCircumvention.ts`  
Services: `ledger-service.ts`, `contract-service.ts`, `wallet-service.ts`  
DB: `schema.ts`, `0020_financial_architecture.sql`, `_journal.json`, `migrate.mjs`  
APIs: payments, quote, webhook, offer accept, conversations, request-transition, escrow-release, escrow/withdrawal process, fee-policies, adjustments  
UI: checkout, payments, earnings, dashboard, admin finance, FAQ, terms, command palette  
Tests: `financial-architecture.test.ts`, `run-all.ts`

## 25. Commit Hash

`35dec467ad626832a2eb042e53427bcb99a5e995`

## 26. Push Status

Pushed to `origin/arena/01a01ed6-karixo-platform` (session branch only).

## 27. Remaining Risks

1. **No live Postgres** in this sandbox — migration and DB regression suites not run against a real cluster.
2. **Payment provider still mock** unless `PAYMENT_GATEWAY` + merchant env is set. HMAC for ZarinPal/Zibal is provider-specific and not newly implemented beyond the existing `parseCallback` hook.
3. **Customer fee > 0** would make gateway amount ≠ `payments.amount` (contract amount). Default customer fee is 0, matching current product.
4. **`/finance` still has sample rows** in one table; live operations go through `/admin/finance`. Discount-code table is leftover marketing UI, not a money ledger.
5. **Adjustment posting** (second-person approve → ledger) is architected (`pending_approval`) but the approve/post endpoint is not fully wired — by design no silent money create.
6. **Terms 1.1.0** forces re-accept (`shouldReacceptTerms` is strict).
7. Wallet table remains as a cache; old clients still see `availableBalance` JSON keys (relabeled in UI).

## 28. Explicitly NOT implemented (and why)

| Item | Why |
|---|---|
| Real ZarinPal/Zibal live charges | Would require secrets; forbidden to invent credentials. Abstraction already selects provider from env. |
| Turning KARIXO into a bank / lending / investment product | Explicitly forbidden (DO NOT OVERBUILD). |
| Deleting `wallets` / `escrows` tables | Data preservation + FK blast radius; reinterpreted instead. |
| Auto-payout to Iranian banks | Bank provider is still mock; payout is a settlement record + staff process. |
| Full reconciliation cron | Table + match_status exist; job not scheduled (no cron secrets). |
| Inventing new fee percentages | Existing 10% / category rules kept. |
| Legal escrow / physical-safety guarantee copy | Removed from Terms/UI; not claimed. |
| Two-person adjustment **execution** | Architecture only; executing it without a second actor would recreate “admin prints money”. |
| DB test run | No `DATABASE_URL` — not faked. |

---

**Principle held:** KARIXO records marketplace transactions, follows a payment provider, takes its contracted fee, manages refund/dispute policy, and audits. It does not own user bank balances.
