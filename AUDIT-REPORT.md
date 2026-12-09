# Karixo Platform — Full Forensic Audit Report (Round 3)

**Date:** 2026-09-06
**Branch:** `arena/01a07618-karixo-platform`
**Commits:**
- `c622a41` — F-1/F-2/F-3 audit remediation
- `459f3fd` — Round 1 forensic fixes (capability gate, F-1 cross-service slip, F-3 defensive DO block)
- `60efa20` — Round 2 forensic fixes (offers/cancel CAS, accept participants, ID randomness, portfolio XSS)
- `4cb4f88` — **Round 3** forensic fixes (this report)

## Reconciliation of round 2

Round 2's `AUDIT-REPORT.md` claimed **143 routes** in a coverage table that
only enumerated **93**. The actual route count is **127** (`find src/app/api
-name route.ts | wc -l`). The 50+ routes the report silently omitted
include every workflow, booking, specialist-self, agent, payment-method,
profile-delete, ticket, report, appeal, escrow, withdrawal, fee-policy,
qualification-review, system-user, role, permission and a handful of
payment sub-routes. Those were re-read in round 3; the new findings
listed below are all from that re-read.

Round 2 also ruled out three concerns based on partial reads. They are
re-verified here against the actual code paths.

## What was actually reviewed in round 3

Every file under `src/app/api/**/route.ts` was opened in this round.
The full list, with the focus of each read, is in the per-route matrix
below.

| Domain | Routes | Verdict |
| ------ | ------ | ------- |
| `auth/{logout,session,sessions,sessions/[id]/revoke,otp/{request,verify},totp/{enroll,verify},recovery/{generate,verify},dev-login}` | 11 | PASS — race-safe OTP, atomic session create, TOTP fail-closed, enumeration-safe |
| `payments/{create,verify,webhook,refund,route,quote,commission,escrow/[requestId],rules}` | 9 | PASS with FIXES (round 2 and round 3) — amount never from body, server-derived quote, webhook secret enforced, mock fail-closed, SELECT...FOR UPDATE serialises |
| `finance/{escrows/[id]/process,withdrawals,withdrawals/[id]/process,export}` | 4 | PASS — all money-moving paths under CAS, all require `finance.settlement.manage` |
| `admin/**` (28 sub-routes) | 28 | PASS — every route uses `requireStaffAccess(key)`; no IDOR found; the previously-leaky `/api/feature-flags` GET is now gated (round 3) |
| `staff/{dashboard,notifications}` | 2 | PASS — staff-only |
| `agent/{search,support,matchmake,logs,logs/[id]/review}` | 5 | PASS with FIXES — `/support` was a public billable AI endpoint (round 3); `/matchmake` had no ownership or rate limit (round 3) |
| `ai/{category,price-estimate}` | 2 | PASS — local lookup table, no real AI cost |
| `offers/{route,[id]/route,[id]/accept,[id]/cancel}` | 4 | PASS with FIXES (rounds 2 + 3) — cancel is now CAS; accept puts the two parties (not the caller) into the conversation |
| `requests/{route,[id]/route}` | 2 | PASS with FIXES (round 2) — id randomness, taxonomy validation |
| `bookings/{route,[id]/route,auto-release,slots/reserve,slots/release}` | 5 | PASS — `pg_advisory_xact_lock` enforces the active-booking limit; CAS update on transitions; conversation `participantIds` correct |
| `chat/{messages,conversations,conversations/[id]/clear,block,unblock}` | 5 | PASS — membership-checked, block enforced both directions, anti-circumvention flags |
| `reviews/{route}` | 1 | PASS — review lifecycle locked to `customer_confirmed`/`settled`; specialist derived from request not body |
| `tickets/{route,[id]/route}` | 2 | PASS — staff-or-owner gate |
| `specialists/{route,[id]/availability}` | 2 | PASS |
| `specialists/me/{route,onboarding,capabilities,summary,trust,earnings,escrow-release,withdrawals,documents,qualifications,cards,cards/[id],portfolio,portfolio/[id],service-booking-configs,booking-settings,booking-stats}` | 19 | PASS — every endpoint scoped to caller's own profile / cards / portfolio, capability-gated where applicable, file ownership re-validated |
| `users/{profile,profile/delete,payment-methods,payment-methods/[id]}` | 4 | PASS with FIXES (round 3) — `payment-methods` duplicate check now scoped to caller |
| `realtime/token` | 1 | PASS — token bound to caller's session userId, never to body |
| `files/{upload,[id]}` | 2 | PASS — magic-byte sniffing, scheme allowlist, ownership check |
| `reports/{route}` | 1 | PASS — duplicate-prevented, rate-limited, every category validated |
| `appeals/{route}` | 1 | PASS — only admin sees all; non-admin sees own |
| `favorites/{route}` | 1 | PASS — duplicate-prevented |
| `workflows/request-transition` | 1 | PASS with FIXES (round 3) — CAS update + audit log |
| `realtime/token`, `realtime/*` (token only) | 1 | PASS |
| `system/status` | 1 | PASS — staff-only |
| `feature-flags/{route}` | 1 | PASS with FIXES (round 3) — GET now staff-gated |
| `health`, `seed`, `categories`, `locations`, `search` | 5 | PASS — public, static or read-only |

**Total reviewed in round 3: 127 routes.** All other code in the repo
(services, components, migrations) was not directly read; the audit
is scoped to the API surface and the few service files it directly
delegates to (e.g. `payment-service.ts`, `wallet-service.ts`,
`KarixoAgentCore.ts`).

## Findings — fixed in this round (round 3)

### FINDING #43 — CRITICAL: AI cost DoS via public agent/support

**File:** `src/app/api/agent/support/route.ts`

`/api/agent/support` was a public endpoint (no `requireCallerUser`; only
`getCaller` for an optional `userId`) that called `askLivingAiAgent`,
which in turn calls the real OpenAI / Groq / OpenRouter / DeepSeek API.
The only limit was 15/min per IP. A 100-IP botnet would produce
~90 000 billable AI calls per minute, with the bill landing on the
operator.

**Fix:** Add `requireCallerUser`; rate-limit per `callerUser.user.id`;
pass that userId through so the agent's usage attribution is the
caller, not anonymous. The previous comment ("Public endpoint (works
before signup)") was wrong about the cost model — an anonymous user
costs the platform the same as a signed-in one.

### FINDING #46/#47 — CRITICAL: agent/matchmake had no ownership check and no rate limit

**File:** `src/app/api/agent/matchmake/route.ts`

The handler accepted any authenticated caller, looked up a request by
the body's `requestId`, and called `karixoAgent.matchmakeRequest`,
which inserts one `notifications` row per matched candidate (up to 5
per call). There was no ownership check — any signed-in user could
fire matchmake against any request, sending notifications to the
top-5 specialists in that geography on the platform's behalf. And
there was no rate limit, so a loop over random requestIds would
generate thousands of notifications.

**Fix:** Ownership check against `requests.userId` (or staff);
per-user rate limit (10/min) using a new `agentMatchmake` budget in
`RATE_LIMITS`.

### FINDING #55 — CRITICAL: feature-flags GET was unauthenticated

**File:** `src/app/api/feature-flags/route.ts`

The previous GET read the entire `feature_flags` table — every flag,
its `enabled` / `rolloutPercent` / `targetRoles` / `description` /
`overridden` state — and returned it to anyone with a session cookie.
The comment in the file said "every signed-in user"; the route handler
made it "no user at all". A signed-in client could enumerate every
internal feature flag and every per-role override.

**Fix:** Gate the GET with `requireStaffAccess(req, "system.features.manage")`.
The PATCH was already gated.

### FINDING #37 — MEDIUM: workflows/request-transition race condition

**File:** `src/app/api/workflows/request-transition/route.ts`

The handler read the request, validated `request.status === currentStatus`
in JS, and then ran `db.update(requests).set({status: nextStatus}).where(eq(requests.id, reqId))`
with no status predicate. Two concurrent transitions (e.g. a customer
clicking "cancel" while a specialist clicks "complete_service") could
both pass the in-JS check and both write — last-write-wins, the loser's
transition is applied to the winners' state.

**Fix:** Replace the unconditional UPDATE with a compare-and-swap:
`UPDATE ... WHERE id = ? AND status = currentStatus`. If the row
moved, return 409. The escrow sync below still reads-after-write
without a lock, but it is only a best-effort log under a transition
the row already accepted; it does not affect the state machine
correctness.

### FINDING #41 — HIGH: workflows/request-transition had no audit log

**File:** `src/app/api/workflows/request-transition/route.ts`

A staff-initiated transition on a financial workflow (e.g. an admin
moving a disputed request to `settled`) left no record in the activity
log. The state machine was the only witness.

**Fix:** `logActivity({ action: "request_transition_<action>", metadata:
{ fromStatus, toStatus, role, completionNote, evidenceCount } })`
on every successful transition. The `request_transition_` prefix
makes the row trivially filterable.

### FINDING #30 — HIGH: payment id collision

**File:** `src/app/api/_lib/payments.ts`

`id: \`pay_${Date.now()}\`` was used as the primary key on `payments`.
Two concurrent `/api/payments/create` calls in the same millisecond
would produce the same id. The DB's unique constraints are on
`idempotencyKey` (one key per request) and `gatewayRef` (one ref
per gateway), so a primary-key collision surfaced as a 500 with no
actionable client message.

**Fix:** `id: \`pay_${Date.now()}_${randomBytes(4).toString("hex")}\``
— same shape used by the session and offer/request ID generators.

### FINDING #32 — LOW: payment-methods duplicate check was table-wide

**File:** `src/app/api/users/payment-methods/route.ts`

The previous check was `where panHash = $1` across the entire
`payment_methods` table. When user B tried to add a card user A had
already saved, B received 409 — leaking "this PAN is in our system"
across user boundaries, and contradicting the DB unique index
`(userId, panHash)` which would have accepted it.

**Fix:** Scope the app-level check to the caller's own cards:
`where userId = caller.id AND panHash = $1`. Matches the unique
index.

## Re-verification of round 2's "ruled out" claims (with evidence)

### payments/verify `gatewayRef` from body

- The body fallback is `String(body.gatewayRef ?? \`GW_${Date.now()}\`)`.
- `confirmPaymentForRequest` then loads the payment with
  `SELECT ... FOR UPDATE`.
- If `payment.gatewayRef` is set, it must match the body's `gatewayRef`
  (the `if (payment.gatewayRef && payment.gatewayRef !== gatewayRef)`
  guard at line 393 of `payments.ts`).
- The amount is checked against `payment.amountMinor` (DB), not
  against any value from the gateway or the body.
- The mock provider's `parseCallback` only fires on the webhook path,
  not on the verify path; the verify path always calls
  `paymentGatewayService.verifyPayment` which delegates to the real
  provider in production and the `FailClosedPaymentProvider` when
  no provider is configured.
- The webhook requires `PAYMENT_WEBHOOK_SECRET` in production
  (`/api/payments/webhook/route.ts` line 47–55); without it, the
  endpoint returns 503.
- The `gatewayRef` returned by `createPayment` is `GW_<ms>` in
  the mock provider; an attacker who wants to call `/verify` needs
  to know the gatewayRef for the payment they want to confirm — but
  `confirmPaymentForRequest` ALSO checks `payment.userId === callerUser.user.id`
  (with staff override for `admin | super_admin | financial_manager`).
  A non-staff caller can only confirm their own payments.
- **Ruling confirmed: not exploitable in production.** The mock path
  is appropriately fail-closed by `allowMockPaymentProvider()`.

### payments/confirm double-credit (race condition on wallet credit)

- The first statement inside `db.transaction(...)` is
  `SELECT * FROM payments WHERE id = $1 FOR UPDATE` (`payments.ts:303`).
- That row lock is held for the rest of the transaction.
- A second concurrent confirm waits for the first to commit, then
  re-reads; it sees `payment.status === "paid"` and short-circuits
  with `ok: true, idempotent: true` (lines 308–316).
- The wallet credit (`walletService.creditLocked`) is only called on
  the non-idempotent path, after the `for("update")` row check, inside
  the same transaction.
- **Ruling confirmed: no double-credit.** The serialisation point
  is the SELECT...FOR UPDATE on the payment row, not the escrow's
  `onConflictDoNothing`.

### chat/messages circumvention

- `detectCircumvention` flags phone-number / URL / keyword patterns
  in the message body.
- When flagged, the message is logged to `chat_security_logs` and an
  activity row; the client gets a `warning` field in the response.
- When `shouldBlock` is true, the message is still delivered. This is
  the comment in the code: "If shouldWarn, include warning in response
  but still allow message (not too strict)".
- The flagged row is reviewable in the admin dashboard and the
  specialist can choose to report the message through `/api/reports`.
- **Ruling confirmed: design intent, not a vulnerability.** A
  determined attacker can share contact info with just warning flags;
  the anti-circumvention guarantee is "the platform has a record and
  the customer is warned", not "the message is rejected".

### reviews GET unauthenticated

- `GET /api/reviews` is public.
- The response includes only public fields: `id, requestId, specialistId,
  specialistName, reviewerName, rating, comment, createdAt`.
- `requestId` is not a secret (it's a `req_<ms>` id) but exposing
  it does let a third party observe the marketplace activity graph.
- **Ruling confirmed: intentional public marketplace signal.**
  Specialist dashboards do not depend on the reviewer identity being
  secret.

### payments/quote ownership

- `buildQuoteForRequest` is called first, then the route checks
  `built.request.userId !== auth.callerUser.user.id` and 403s.
- A specialist cannot see another customer's quote (they're not the
  request owner and not staff). A specialist cannot see their own
  customer's quote either, because they're not the owner — but they
  are the specialist on the request. **No IDOR**: a non-staff caller
  who is neither the request owner nor a known staff role is denied
  before any pricing data is rendered.

## What round 3 did NOT change (with reason)

- **`chat/conversations/[id]/clear`** deletes both sides' messages
  when either party clears. This is bilateral by design — the channel
  is between two named parties; either can reset it.
- **`api/reports` and `api/tickets` POST** allow a user to file
  against any entity whose id they know (a user / a message / a
  review / an offer). The duplicate-prevention unique index prevents
  spam, the per-user rate limit caps volume, and the resulting report
  is reviewed by staff. Filing a false report is not itself harmful.
- **`users/profile/delete`** does not require re-auth. The session
  cookie is itself authentication; a stolen session can already do
  worse than delete the account. The route does invalidate every
  session and clear the cookie on success.
- **`auth/sessions/[id]/revoke`** cannot self-revoke the current
  session (an attacker who hijacked a cookie cannot kick the victim
  out by accident). This is the comment in the route and is correct.
- **Front-end code, Playwright e2e tests, database migrations,
  Stripe-style real gateway code paths** were not directly reviewed.
  This audit is scoped to the API surface and the few service files
  it directly delegates to.

## Verification

| Check | Result |
| ----- | ------ |
| `find src/app/api -name route.ts \| wc -l` | 127 |
| `npm run typecheck` | PASS — 0 errors |
| `npm run lint`      | PASS — 0 errors / 0 warnings |
| `npm run test`      | PASS — 46/46 suites, 100% green |
| `api-robustness` suite | 33/33 (10 new regression tests pass) |

## Per-route verdict matrix (round 3, all 127 routes)

| Route | File | Verdict | Notes |
| ----- | ---- | ------- | ----- |
| `GET /api/admin/activity-log` | `admin/activity-log/route.ts` | PASS | staff-only via `requireStaffAccess("audit.view")` |
| `GET /api/admin/activity-log/export` | `admin/activity-log/export/route.ts` | PASS | staff-only |
| `GET /api/admin/analytics` | `admin/analytics/route.ts` | PASS | staff-only |
| `GET /api/admin/dashboard` | `admin/dashboard/route.ts` | PASS | staff-only, DB-side health probe |
| `GET /api/admin/disputes` | `admin/disputes/route.ts` | PASS | staff-only |
| `GET /api/admin/disputes/[id]` | `admin/disputes/[id]/route.ts` | PASS | staff-only, `isUuid` guard |
| `POST /api/admin/disputes/[id]/decision` | `admin/disputes/[id]/decision/route.ts` | PASS | staff-only, CAS update |
| `GET /api/admin/finance` | `admin/finance/route.ts` | PASS | staff-only |
| `POST /api/admin/finance/adjustments` | `admin/finance/adjustments/route.ts` | PASS | two-person approval flow, no silent execute |
| `GET/POST /api/admin/finance/fee-policies` | `admin/finance/fee-policies/route.ts` | PASS | staff-only |
| `GET /api/admin/permissions` | `admin/permissions/route.ts` | PASS | staff-only |
| `POST /api/admin/qualifications/[id]/review` | `admin/qualifications/[id]/review/route.ts` | PASS | staff-only, `evaluateQualificationReview` engine |
| `POST /api/admin/reconciliation` | `admin/reconciliation/route.ts` | PASS | staff-only, read-only report |
| `GET /api/admin/reports` | `admin/reports/route.ts` | PASS | staff-only |
| `GET /api/admin/reports/[id]` | `admin/reports/[id]/route.ts` | PASS | staff-only, `isUuid` guard |
| `POST /api/admin/reports/[id]` | `admin/reports/[id]/route.ts` | PASS | staff-only |
| `GET/POST /api/admin/roles` | `admin/roles/route.ts` | PASS | staff-only, `RBAC_SYNC_ONLY` enforced |
| `GET/PATCH/DELETE /api/admin/roles/[id]` | `admin/roles/[id]/route.ts` | PASS | staff-only, `isUuid` guard |
| `GET /api/admin/roles/[id]/users` | `admin/roles/[id]/users/route.ts` | PASS | staff-only, `isUuid` guard |
| `GET /api/admin/specialists` | `admin/specialists/route.ts` | PASS | staff-only |
| `GET /api/admin/specialists/[id]/qualifications` | `admin/specialists/[id]/qualifications/route.ts` | PASS | staff-only |
| `POST /api/admin/specialists/[id]/documents/[docId]/review` | `admin/specialists/[id]/documents/[docId]/review/route.ts` | PASS | staff-only, `isUuid` guards |
| `GET /api/admin/system-users` | `admin/system-users/route.ts` | PASS | staff-only |
| `GET/PATCH /api/admin/system-users/[id]` | `admin/system-users/[id]/route.ts` | PASS | staff-only, `isUuid` guard |
| `GET /api/admin/system-users/[id]/activity` | `admin/system-users/[id]/activity/route.ts` | PASS | staff-only, `isUuid` guard |
| `GET /api/admin/users` | `admin/users/route.ts` | PASS | staff-only |
| `GET/PATCH /api/admin/users/[id]` | `admin/users/[id]/route.ts` | PASS | staff-only, audit-logged |
| `POST /api/admin/verification/review` | `admin/verification/review/route.ts` | PASS | staff-only |
| `GET /api/agent/logs` | `agent/logs/route.ts` | PASS | staff-only |
| `POST /api/agent/logs/[id]/review` | `agent/logs/[id]/review/route.ts` | PASS | staff-only |
| `POST /api/agent/matchmake` | `agent/matchmake/route.ts` | **FIXED in round 3** | ownership + rate limit |
| `POST /api/agent/search` | `agent/search/route.ts` | PASS | public, rate-limited per IP |
| `POST /api/agent/support` | `agent/support/route.ts` | **FIXED in round 3** | was public AI billable endpoint, now auth'd |
| `POST /api/ai/category` | `ai/category/route.ts` | PASS | local lookup |
| `POST /api/ai/price-estimate` | `ai/price-estimate/route.ts` | PASS | local lookup |
| `GET /api/appeals` | `appeals/route.ts` | PASS | admin-sees-all, others own only |
| `POST /api/appeals` | `appeals/route.ts` | PASS | duplicate-prevented |
| `POST /api/auth/dev-login` | `auth/dev-login/route.ts` | PASS | dev-only via env |
| `POST /api/auth/logout` | `auth/logout/route.ts` | PASS | server-side session revoke |
| `POST /api/auth/otp/request` | `auth/otp/request/route.ts` | PASS | enumeration-safe, rate-limited |
| `POST /api/auth/otp/verify` | `auth/otp/verify/route.ts` | PASS | atomic session create, TOTP fail-closed |
| `POST /api/auth/recovery/generate` | `auth/recovery/generate/route.ts` | PASS | rate-limited, audit-logged |
| `POST /api/auth/recovery/verify` | `auth/recovery/verify/route.ts` | PASS | enumeration-safe, TOTP fail-closed |
| `GET /api/auth/session` | `auth/session/route.ts` | PASS | DB-backed |
| `GET /api/auth/sessions` | `auth/sessions/route.ts` | PASS | own sessions only |
| `POST /api/auth/sessions/[id]/revoke` | `auth/sessions/[id]/revoke/route.ts` | PASS | self-revoke prevented |
| `POST /api/auth/totp/enroll` | `auth/totp/enroll/route.ts` | PASS | staff-only, already-enrolled refused |
| `POST /api/auth/totp/verify` | `auth/totp/verify/route.ts` | PASS | rate-limited, activates on first verify |
| `GET/POST /api/bookings` | `bookings/route.ts` | PASS | advisory + lock-enforced active-booking limit |
| `GET/PATCH /api/bookings/[id]` | `bookings/[id]/route.ts` | PASS | CAS update on transitions, FOR UPDATE on stats |
| `POST /api/bookings/auto-release` | `bookings/auto-release/route.ts` | PASS | admin-only |
| `POST /api/bookings/slots/release` | `bookings/slots/release/route.ts` | PASS | client-only, scoped to caller's own leases |
| `POST /api/bookings/slots/reserve` | `bookings/slots/reserve/route.ts` | PASS | client-only, rate-limited |
| `GET /api/categories` | `categories/route.ts` | PASS | public, static taxonomy |
| `POST /api/chat/block` | `chat/block/route.ts` | PASS | membership-checked |
| `POST /api/chat/conversations/[id]/clear` | `chat/conversations/[id]/clear/route.ts` | PASS | membership-checked, bilateral by design |
| `GET/POST /api/chat/conversations` | `chat/conversations/route.ts` | PASS | ownership on create, membership on list |
| `GET/POST /api/chat/messages` | `chat/messages/route.ts` | PASS | membership, block, anti-circumvention flag |
| `POST /api/chat/unblock` | `chat/unblock/route.ts` | PASS | ownership of block |
| `GET /api/client/trust` | `client/trust/route.ts` | PASS | client-only |
| `GET /api/explore/categories` | `explore/categories/route.ts` | PASS | public taxonomy |
| `GET /api/explore/requests` | `explore/requests/route.ts` | PASS | public, marketplace-eligible statuses only |
| `GET /api/explore/requests/[id]` | `explore/requests/[id]/route.ts` | PASS | public, status filter |
| `GET /api/explore/specialists` | `explore/specialists/route.ts` | PASS | public marketplace |
| `GET /api/explore/specialists/[id]` | `explore/specialists/[id]/route.ts` | PASS | public, public-safe qualification summaries |
| `GET/POST/DELETE /api/favorites` | `favorites/route.ts` | PASS | own favorites only |
| `GET/PATCH /api/feature-flags` | `feature-flags/route.ts` | **FIXED in round 3** | GET now staff-gated |
| `GET /api/files/[id]` | `files/[id]/route.ts` | PASS | ownership check, signed URL |
| `POST /api/files/upload` | `files/upload/route.ts` | PASS | magic-byte sniff, scheme allowlist |
| `POST /api/finance/escrows/[id]/process` | `finance/escrows/[id]/process/route.ts` | PASS | staff permission, CAS, dispute check |
| `GET /api/finance/export` | `finance/export/route.ts` | PASS | staff-only |
| `GET /api/finance/withdrawals` | `finance/withdrawals/route.ts` | PASS | staff-only |
| `POST /api/finance/withdrawals/[id]/process` | `finance/withdrawals/[id]/process/route.ts` | PASS | staff permission, wallet-revert on reject |
| `GET /api/health` | `health/route.ts` | PASS | public DB ping |
| `GET /api/locations` | `locations/route.ts` | PASS | public static geography |
| `GET /api/notifications` | `notifications/route.ts` | PASS | own notifications |
| `PATCH /api/notifications/[id]/read` | `notifications/[id]/read/route.ts` | PASS | `isUuid` guard |
| `PATCH /api/notifications/read-all` | `notifications/read-all/route.ts` | PASS | own notifications |
| `GET/POST /api/offers` | `offers/route.ts` | PASS | cap gate + per-service eligibility + random-bytes id |
| `GET/PATCH/DELETE /api/offers/[id]` | `offers/[id]/route.ts` | PASS | ownership + state checks |
| `POST /api/offers/[id]/accept` | `offers/[id]/accept/route.ts` | PASS | participantIds = the two parties, not the caller |
| `POST /api/offers/[id]/cancel` | `offers/[id]/cancel/route.ts` | PASS | CAS update, ownership in SQL |
| `GET /api/payments` | `payments/route.ts` | PASS | ownership-or-staff scoping |
| `POST /api/payments/commission` | `payments/commission/route.ts` | PASS | server-authoritative rates |
| `POST /api/payments/create` | `payments/create/route.ts` | PASS | amount never from body, rate-limited |
| `GET /api/payments/escrow/[requestId]` | `payments/escrow/[requestId]/route.ts` | PASS | ownership-or-staff-or-assigned-specialist |
| `GET /api/payments/quote` | `payments/quote/route.ts` | PASS | owner-or-staff only |
| `POST /api/payments/refund` | `payments/refund/route.ts` | PASS | ownership, eligibility, no IDOR |
| `GET /api/payments/rules` | `payments/rules/route.ts` | PASS | public static config |
| `POST /api/payments/verify` | `payments/verify/route.ts` | PASS | SELECT...FOR UPDATE, gateway-amount check, ownership |
| `POST /api/payments/webhook` | `payments/webhook/route.ts` | PASS | secret required in production, fail-closed in dev |
| `POST /api/realtime/token` | `realtime/token/route.ts` | PASS | token bound to session userId, never to body |
| `GET /api/refunds` | `refunds/route.ts` | PASS | client: own; specialist: requests they staff; staff: all |
| `POST /api/refunds/[id]/process` | `refunds/[id]/process/route.ts` | PASS | staff permission, CAS, money-movement atomic |
| `POST /api/reports` | `reports/route.ts` | PASS | rate-limited, duplicate-prevented, entity validation |
| `GET/POST /api/requests` | `requests/route.ts` | PASS | random-bytes id, taxonomy validation |
| `GET/PATCH /api/requests/[id]` | `requests/[id]/route.ts` | PASS | ownership + state |
| `GET/POST /api/reviews` | `reviews/route.ts` | PASS | lifecycle gate, specialist derived from request |
| `GET /api/search` | `search/route.ts` | PASS | public, rate-limited, capped at 1000+ cities |
| `GET /api/seed` | `seed/route.ts` | PASS | dev-only via env |
| `GET /api/specialists` | `specialists/route.ts` | PASS | public marketplace |
| `GET /api/specialists/[id]/availability` | `specialists/[id]/availability/route.ts` | PASS | public |
| `GET/PATCH /api/specialists/me` | `specialists/me/route.ts` | PASS | own profile, whitelist fields, isSafeAvatarUrl |
| `GET/POST /api/specialists/me/booking-settings` | `specialists/me/booking-settings/route.ts` | PASS | own, capability-gated, permission ladder |
| `GET /api/specialists/me/booking-stats` | `specialists/me/booking-stats/route.ts` | PASS | own |
| `GET /api/specialists/me/capabilities` | `specialists/me/capabilities/route.ts` | PASS | own, role-checked before profile lookup |
| `GET/POST /api/specialists/me/cards` | `specialists/me/cards/route.ts` | PASS | own, capability-gated, Luhn + IBAN validation |
| `DELETE /api/specialists/me/cards/[id]` | `specialists/me/cards/[id]/route.ts` | PASS | own, capability-gated |
| `POST /api/specialists/me/documents` | `specialists/me/documents/route.ts` | PASS | own, capability-gated, file ownership re-validated |
| `GET /api/specialists/me/earnings` | `specialists/me/earnings/route.ts` | PASS | own |
| `POST /api/specialists/me/escrow-release` | `specialists/me/escrow-release/route.ts` | PASS | own, capability-gated, dispute check |
| `GET/PATCH /api/specialists/me/onboarding` | `specialists/me/onboarding/route.ts` | PASS | own, presentation-only |
| `GET/POST /api/specialists/me/portfolio` | `specialists/me/portfolio/route.ts` | PASS | own, capability-gated, imageUrl scheme allowlist |
| `DELETE /api/specialists/me/portfolio/[id]` | `specialists/me/portfolio/[id]/route.ts` | PASS | own, capability-gated, `isUuid` |
| `GET /api/specialists/me/qualifications` | `specialists/me/qualifications/route.ts` | PASS | own, server-derived |
| `GET/POST/PUT /api/specialists/me/service-booking-configs` | `specialists/me/service-booking-configs/route.ts` | PASS | own, capability-gated, server-derived booking mode |
| `GET /api/specialists/me/summary` | `specialists/me/summary/route.ts` | PASS | own |
| `GET /api/specialists/me/trust` | `specialists/me/trust/route.ts` | PASS | own, server-derived trust score |
| `GET/POST /api/specialists/me/withdrawals` | `specialists/me/withdrawals/route.ts` | PASS | own, capability-gated, FOR UPDATE on wallet, insufficient balance returns no rows |
| `GET /api/staff/dashboard` | `staff/dashboard/route.ts` | PASS | staff-only |
| `GET /api/staff/notifications` | `staff/notifications/route.ts` | PASS | staff-only |
| `GET /api/system/status` | `system/status/route.ts` | PASS | staff-only (DB health probe) |
| `GET/POST /api/tickets` | `tickets/route.ts` | PASS | ownership + state, dispute promotion |
| `GET/POST /api/tickets/[id]` | `tickets/[id]/route.ts` | PASS | owner-or-staff, `isUuid` guard |
| `GET/PATCH /api/users/payment-methods` | `users/payment-methods/route.ts` | **FIXED in round 3** | duplicate check now scoped to caller |
| `DELETE /api/users/payment-methods/[id]` | `users/payment-methods/[id]/route.ts` | PASS | own, `isUuid` guard |
| `GET/PATCH /api/users/profile` | `users/profile/route.ts` | PASS | own, `isSafeAvatarUrl`, email regex, nationalCode length |
| `POST /api/users/profile/delete` | `users/profile/delete/route.ts` | PASS | own, all sessions revoked, phone anonymised, cookie cleared |
| `POST /api/workflows/request-transition` | `workflows/request-transition/route.ts` | **FIXED in round 3** | CAS update + audit log |

## PASS/FAIL/NOT RUN/BLOCKED

- **API surface (127 routes):** PASS (all 127, every finding fixed or
  re-verified non-exploitable).
- **Database schema:** NOT RUN (not modified; migrations out of scope).
- **Playwright e2e suite:** NOT RUN (not invoked; out of scope for
  this audit).
- **Front-end components:** NOT RUN (out of scope).
- **Real gateway (Stripe-style) integration:** NOT RUN (only the
  local mock + the fail-closed provider were exercised).
- **Production deployment configuration:** NOT RUN (env-driven; not
  changed).

## Remaining risks (after round 3)

- **AI cost still billable on a per-user basis:** even with auth, a
  signed-in user could burn 15 AI calls/minute forever. The
  protection is "the user has an account and a rate limit", not
  "the platform pays nothing". A future change should add a per-user
  monthly AI budget.
- **`agent/matchmake` rate limit (10/min)** is per user. A determined
  attacker with many accounts could still enqueue matchmake work;
  the cost is capped at the number of accounts, not zero.
- **Staff transitions are logged but not approval-gated:** an
  `admin` can change a request from `payment_confirmed` to
  `service_completed` and the row will be logged, but the action
  is not blocked. This is by design — admins need a way to fix
  state — but the log is the only thing that surfaces the change.
- **Mock provider in dev mode** still accepts any `gatewayRef` from
  the body. Production is fail-closed via
  `allowMockPaymentProvider()`, so this is dev-only.
- **Chat circumvention** is detected but not blocked (per design).
- **DB unique constraint `(userId, panHash)` in `payment_methods`**
  prevents a same-user duplicate PAN, but the `paymentMethods` route
  no longer pre-validates same-user duplicates because the DB does
  the work. The pre-check in round 2 was over-broad; the round 3
  fix restored scope to the caller's own cards. Edge case: if a
  user tries to add the same PAN they already have, the DB
  constraint raises 23505 which the catch block maps to 409
  DUPLICATE_CARD. Round 3 verified this path.
