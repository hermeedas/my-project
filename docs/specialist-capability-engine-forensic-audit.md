# Karixo Specialist Platform — Forensic Architecture Audit
### Universal Onboarding · Service-Aware Verification · Central Dashboard Engine · Capability Registry

**Date:** 2026-09-05
**Branch:** `arena/01a070c3-karixo-platform` (base `f215238`, `main`)
**Status:** 🔒 **AUDIT ONLY — zero source files modified.** Ends with STOP for approval.
**Supersedes/extends:** `docs/specialist-architecture-forensic-audit.md` (prior branch). Every claim below was re-verified against the code at this commit; where the prior audit was optimistic or imprecise, this one corrects it with file:line evidence.

---

## 0. Bottom line up front

The repository is **much closer to the target architecture than a typical codebase** — and much further than the prior audit claimed in three specific places.

**What already exists and must be reused (do not rebuild):**

| Target layer | Existing implementation | Verdict |
|---|---|---|
| Single service taxonomy (SSOT) | `src/db/taxonomy.ts` — 25 categories / 100 subcategories / 18 4th-level groups / **901 specialties** | ✅ Canonical, genuinely single-source |
| Service → risk/verification requirements | `src/db/service-risk.ts` (`getServiceRiskProfile`) derived from taxonomy | ✅ Central, deterministic, per-service |
| Verification decision engine | `src/core/trust/qualification.ts` (pure) + `qualification-db.ts` (DB glue) | ✅ The single eligibility authority |
| Per-service "what may I do" record | `specialist_service_qualifications` (migration `0031`) | ✅ Correct atomic unit |
| Per-service workflow config | `service_booking_configs` (delivery modes, area, scheduling, urgent, booking type/mode, deposit) | ✅ Right table, **half-wired** |
| RBAC SSOT + DB mirror + drift test | `src/core/auth/rbac.ts`, `scripts/sync-rbac.mjs`, `src/tests/rbac-drift.test.ts` | ✅ Reusable |
| Session/auth | HttpOnly cookie → `sessions` (SHA-256) → `users`; `requireCallerUser` | ✅ Strong |
| Test harness | 40 tsx suites via `src/tests/run-all.ts` | ✅ Extend, don't replace |

**What does not exist at all:**

1. **No capability model.** There is no enumerated capability, no `resolveCapabilities()`, no `enabled | locked | hidden` state, no locked-capability UI primitive. "Capabilities" today are *14 independent route pages* + a hard-coded 4-item `BottomNav` + scattered `isVerified` conditionals.
2. **No central dashboard engine.** `src/app/specialist/dashboard/page.tsx` is one hard-coded composition (6 KPI tiles + 2 hand-written link cards + an opportunities feed). It does not render modules from state. 4 of the 14 pages don't even use the shared shell (`AppPage`), each carrying a bespoke `bg-[#050507]` full-screen header.
3. **No onboarding state.** `?onboarding=1` is pushed by `register/page.tsx:129` and **read by nothing** (`grep -rn "onboarding" src` → exactly 1 hit, the writer). Onboarding is a redirect, not a tracked flow.

**The three corrections to the prior audit (verified, material):**

- ❌ Prior audit: *"requirements are central and configurable, not hard-coded in dashboards."*
  ✅ Reality: **risk-tier requirements** are central, but **identity/KYC document requirements are hard-coded in 5 places** with two different vocabularies, and the two admin review endpoints disagree on what they persist (§C.4, §F-3).
- ❌ Prior audit: *"server-side authorization spine is centralized; enforcement is strong for offers/qualification, uneven elsewhere."*
  ✅ Reality: enforcement is **bifurcated, not uneven**. Exactly **2 of ~20** specialist action endpoints call the eligibility engine. The rest are role-only. Worse, there are **three independent, mutually contradictory "level ladders"** and **two different trust-score formulas**, so the same specialist is simultaneously "approved" and "unverified" depending on which module asks (§C.5, §F-1, §F-2).
- ❌ Prior audit: *"no competing taxonomy anywhere."*
  ✅ Reality: **two competing pseudo-taxonomies** exist in live code paths — `depositSystem.ts:20` (category slugs that don't exist in the taxonomy) and `specialists/[id]/page.tsx:343` (booking services fabricated from free-text `skills` as `skill_0`, `skill_1`, …). The second one makes public direct booking **structurally impossible** (§E.4).

**Plus one silent financial defect found during the audit:** direct bookings are priced from `service_booking_configs.price_override` → `services.min_price` → `0`. **Neither column is ever written by any route, seed, or admin UI.** Every direct booking that reaches pricing is created with `price = "0.00"` (`src/app/api/bookings/route.ts:347-348`, `425`). See §F-9.

---

## A. Current Architecture (as-built)

### A.1 Layer map

```
┌─ Edge ────────────────────────────────────────────────────────────────────┐
│ src/proxy.ts — cookie-PRESENCE bounce for /specialist, /client, /admin…   │
│   (explicitly not an authorization decision; matcher excludes /api)       │
└───────────────────────────────────┬───────────────────────────────────────┘
┌─ Client shell ────────────────────▼───────────────────────────────────────┐
│ src/app/specialist/layout.tsx → <SpecialistGuard> (role only)             │
│ src/components/auth/RouteGuard.tsx — reads role from localStorage         │
│ src/core/session/sessionStore.ts — karixo_user (client-writable)          │
│ Navbar (2 specialist links) · BottomNav (4 hard-coded specialist links)   │
└───────────────────────────────────┬───────────────────────────────────────┘
┌─ Pages: 14 independent "use client" routes ───────────────────────────────┐
│ dashboard profile services verification qualifications offers            │
│ opportunities opportunities/[id] bookings booking projects earnings       │
│ bank-cards trust                                                          │
└───────────────────────────────────┬───────────────────────────────────────┘
┌─ API: 125 route.ts total; 15 under /api/specialists/me ───────────────────┐
│ _lib/slice.ts requireCallerUser · _lib/session-manager.ts validateSession │
│ _lib/authorization.ts requireStaffAccess (DB roles→permissions)           │
│ _lib/specialist.ts profile/earnings/summary serialization                 │
└───────────────────────────────────┬───────────────────────────────────────┘
┌─ Decision engines (pure, server-authoritative) ───────────────────────────┐
│ core/trust/qualification.ts        identity + per-service eligibility     │
│ core/trust/trustEngine.ts          calculateTrustScore (11 weighted)      │
│ core/booking/permissionSystem.ts   getSpecialistPermissionLevel (3 tier)  │
│ core/specialist/deliveryCapabilities.ts  parse/validate delivery input    │
│ core/booking/{riskEngine,depositSystem,availabilityEngine,slotReservation}│
│ core/workflows/{requestStateMachine,escrowStateMachine}                   │
└───────────────────────────────────┬───────────────────────────────────────┘
┌─ Data (Drizzle/PG, 32 migrations 0000–0031) ──────────────────────────────┐
│ users · specialist_profiles · services · categories                       │
│ specialist_services · specialist_service_qualifications                   │
│ service_booking_configs · booking_settings · availability_rules/exceptions│
│ verification_documents · verification_events · specialist_trust_badges    │
│ offers · requests · bookings · escrows · service_contracts · wallets …    │
└───────────────────────────────────────────────────────────────────────────┘
```

### A.2 Route inventory (specialist surface)

- **14 pages** under `src/app/specialist/`. Shell usage is inconsistent:
  - `AppPage` + `PageHeader`: `bookings`, `dashboard`, `earnings`, `offers`, `opportunities`, `profile`, `projects`, `qualifications`, `verification` (9)
  - **Bespoke full-screen shell** (`min-h-screen bg-[#050507]` + own `<header>`): `bank-cards`, `booking`, `services`, `trust` (4)
  - `opportunities/[id]` uses `AppPage`.
- **15 self-service endpoints** under `src/app/api/specialists/me/`: `route.ts` (GET/PATCH), `summary`, `qualifications`, `service-booking-configs`, `booking-settings`, `booking-stats`, `documents`, `portfolio`, `portfolio/[id]`, `cards`, `cards/[id]`, `earnings`, `escrow-release`, `withdrawals`, `trust`.
- **Admin review surface:** `admin/specialists`, `admin/specialists/[id]/documents/[docId]/review`, `admin/specialists/[id]/qualifications`, `admin/qualifications/[id]/review`, and the **legacy duplicate** `admin/verification/review`.

### A.3 What is genuinely reusable

`taxonomy.ts` · `service-risk.ts` · `qualification.ts` · `qualification-db.ts` · `deliveryCapabilities.ts` · `rbac.ts` · `authorization.ts` · `session-manager.ts` · `_lib/slice.ts` · `_lib/specialist.ts` · `permissionSystem.ts` · `availabilityEngine.ts` · `slotReservation.ts` · both state machines · `AppPage`/`PageHeader`/`Badge`/`Alert`/`EmptyState`/`SearchPicker`/`Skeleton` · `QualificationCenterCard` (as an interaction pattern) · the whole `src/tests` harness.

---

## B. Current Registration / Onboarding Flow

### B.1 Registration (`src/app/register/page.tsx`, 451 lines)

1. Role chooser `client | specialist` (`?role=` prefill), first/last name, Iranian mobile `^09\d{9}$`, terms checkbox bound to `CURRENT_TERMS_VERSION`.
2. `POST /api/auth/otp/request` `{phone, register:true}` → OTP step, 120 s resend timer.
3. `POST /api/auth/otp/verify` `{phone, code, register:true, firstName, lastName, role, acceptedTerms, termsVersion}`.
4. Server (`src/app/api/auth/otp/verify/route.ts`): rate limit → `verifyOtpChallenge` → `users` upsert (`isVerified:true`, `phoneVerifiedAt`) → **`if (user.role === "specialist") await createSpecialistProfileForUser(user.id)`** (line 267) → staff-TOTP gate → `createSession` → HttpOnly cookie.
5. Client caches `karixo_user` in `localStorage`, `broadcastAuthChange()`, then:
   ```ts
   // register/page.tsx:129
   if (role === "specialist") router.push("/specialist/services?onboarding=1");
   else router.push("/client/dashboard");
   ```

**Verdict on target item 1 (universal onboarding):** ✅ *Structurally already correct.* Basic registration is role-uniform, `specialist_profiles` is auto-provisioned at verify time (`_lib/slice.ts:75-92`), and a self-healing fallback (`getSpecialistProfileForUser`, `slice.ts:100-120`) creates the profile on first API touch for pre-provisioning accounts. The first specialist step **is** service selection, and the service page **is** reachable with zero verification. No specialist is locked out of their own workspace.

### B.2 Service selection (`src/app/specialist/services/page.tsx`, 693 lines)

- Canonical 4-level drill-down: `Category → Subcategory → Group(4th) → Service`, all from `@/db/taxonomy` (`CATEGORIES`, `getSubcategoriesByCategory`, `serviceIdFromSlug`, `serviceSlugFromId`, `SPECIALTY_BY_SLUG`). ✅ No parallel list here.
- **Live requirement preview** on selection: `getServiceRiskProfile(slug)` → risk label, license warning, `evidenceHints`, link to `/specialist/verification`. ✅ This is the seed of "service-aware verification" UX.
- Delivery configuration: modes (`online | in_person | on_site`), `requiresVisit`, `requiresScheduling`, `acceptsUrgent`, `isActive`, service area (cities/radius/allowsOutsideArea), `durationMinutes`, `customerPrerequisites`, `acceptsMilestoneWork`.
- `POST /api/specialists/me/service-booking-configs` → `parseDeliveryInput` (server re-validation, incl. `assertNoClientPaymentAuthority` which **rejects** any client attempt to send `paymentMode`/`contactUnlockRule`/`feePolicyId`) → upserts `specialist_services` → **`ensureQualificationRows()`** (engine-derived initial qualification, never client-supplied) → upserts `service_booking_configs`.

### B.3 Login (`src/app/login/page.tsx` + `/api/auth/*`)

OTP request/verify, staff TOTP (`requireStaffTotp`, fail-closed), recovery codes, session list/revoke/rotate, logout. Post-login redirect (`login/page.tsx:130-138`): `?next=` (sanitized by `sanitizeRedirectUrl`) → else role-based home (`/admin/dashboard`, `/specialist/dashboard`, `/client/dashboard`).

### B.4 Onboarding-state gaps (verified)

| Gap | Evidence |
|---|---|
| `?onboarding=1` is written and never read | `grep -rn "onboarding" src` → **1 hit**, `register/page.tsx:129` |
| No persisted onboarding step/progress | no `onboarding*` column in `schema.ts`; nothing inferred server-side |
| No "basic dashboard is immediately usable" contract | `/specialist/services` renders its own full-screen shell with **no** dashboard chrome, no nav, no "skip for now"; the only escape is a hand-written `بازگشت به میز کار` link |
| No resumability | closing the tab loses all context; recovery depends entirely on the dashboard's `QualificationCenterCard` |
| Service selection is not required to reach the dashboard | `login` → `/specialist/dashboard` directly; a specialist with 0 services sees 6 KPI tiles reading `۰` and an "empty" qualification card |

---

## C. Current Verification / KYC Flow

### C.1 The good part: two-tier model, correctly conceived

- **Tier 1 — Identity** ("who you are"): `specialist_profiles.verification_status` (enum `pending|approved|rejected|under_review|verified|expired|suspended|not_started`).
- **Tier 2 — Per-service qualification** ("what you may do"): one `specialist_service_qualifications` row per `(specialist_id, service_id)`, `status ∈ pending|approved|rejected|suspended|review_required`, `path ∈ documented|experiential|legacy|auto`, `evidence_summary` (jsonb, no PII), `reviewed_by/at`, `expires_at`.

`getServiceEligibility()` (`qualification.ts:452`) is the single decision function → `EligibilityCode = OK | VERIFICATION_REQUIRED | QUALIFICATION_REQUIRED | LICENSE_REQUIRED | QUALIFICATION_SUSPENDED`. `checkServiceEligibility()` (`qualification-db.ts:193`) resolves risk + row from DB and calls it. Rule set: LOW + identity → auto-approve; MEDIUM/HIGH → evidence + admin review; CRITICAL (`requiresLicense`) → license only, **experiential can never bypass**, license scope checked when present.

`reconcileQualificationsOnIdentityApproval()` (`qualification-db.ts:88`) promotes pending LOW claims when identity is approved, and is **safe by construction** (touches only `pending` rows, only upgrades to `approved`).

### C.2 Verification document flow

- Upload: `/specialist/verification` → `/api/files/upload` (magic-byte MIME sniff, 10 MB / 5 MB image caps, rate-limited, `stored_files` ownership row) → `POST /api/specialists/me/documents` → `resolveOwnedPrivateDocumentUrl()` **requires** a `/api/files/{uuid}` private object owned by the caller (blocks public `https://` KYC URLs) → row inserted with `status:'pending'`. ✅ Strong.
- Review: two endpoints (§C.4).

### C.3 ❌ Identity document requirements are hard-coded in 5 places

There is **no** central "service → required documents" registry. The requirement list is duplicated as literals:

| Location | Constant | Content |
|---|---|---|
| `src/app/specialist/verification/page.tsx:33-38` | `DOC_DEFS` | 4 entries with `required:true/false`, Persian labels, descriptions, icons |
| `src/app/api/specialists/me/documents/route.ts:14-19` | `ALLOWED_TYPES` | `national_card, selfie, license, certificate` |
| `src/app/api/admin/specialists/[id]/documents/[docId]/review/route.ts:17` | `REQUIRED_DOCS` | `["national_card","selfie"]` |
| `src/app/api/admin/verification/review/route.ts:57` | `REQUIRED_DOCS` | `["national_card","selfie"]` (**duplicate**) |
| `src/db/seed.ts:87` | system setting | `value: ["national_card","selfie"]` (**third copy, in DB seed**) |
| `src/app/admin/specialists/page.tsx:67`, `src/app/specialist/profile/page.tsx:117` | label maps | `national_card: "کارت ملی"` (**two more copies**) |

Meanwhile `verification_documents.document_type` is a free `varchar(50)` (`schema.ts:1485`) whose comment advertises types (`business`, `portfolio`) that **no route accepts**. And requirements are **global**, not per-service: a `CRITICAL` licensed service and a `LOW` cleaning service present the identical 4-slot form. `evidenceHints` from `service-risk.ts` is the only per-service signal, and it is a flat Persian **string array** — not machine-checkable, so no "3 of 4 prerequisites complete" surface is possible today.

### C.4 ❌ Two review endpoints that persist different state

| | `admin/specialists/[id]/documents/[docId]/review` (canonical) | `admin/verification/review` (legacy) |
|---|---|---|
| Guard | `requireStaffAccess(req,"admin.specialists.verify")` | inline `["admin","super_admin","moderator"].includes(role)` |
| Doc lookup | by `(specialistId, documentType)` — `docId` is a **type string**, not a uuid | by `documentId` (uuid) |
| Writes `verification_documents` | ✅ | ✅ (+ `rejectionReason`) |
| Writes `verification_events` | ❌ **no audit row** | ✅ |
| Recomputes `verification_status` from `REQUIRED_DOCS` | ✅ (line 88-92) | ✅ (line 68-77) |
| Writes `verification_level` / `verification_level_updated_at` / `last_verification_at` | ❌ **NEVER** | ✅ |
| Calls `reconcileQualificationsOnIdentityApproval` | ✅ | ✅ |

**Consequence (state drift, verified by grep):** `specialist_profiles.verification_level` is written by **exactly one** code path — the legacy endpoint (`grep -rn "verificationLevel" src` shows no other writer outside seeds). But `verification_level` is *read* by `trustEngine.calculateTrustScore` (weight 15/100, `BASIC→40 … TRUSTED→100`) via `/api/specialists/me/trust/route.ts:42`. So a specialist approved through the **canonical** admin UI keeps `verification_level = 'BASIC'` forever, suppressing their trust score, which in turn suppresses the booking ladder (§C.5). The two endpoints are not interchangeable, and the admin UI uses both.

### C.5 ❌ Three contradictory "level ladders" + one split identity vocabulary

**(a) The identity vocabulary is split.** `deriveIdentityState()`/`isIdentityApproved()` (`qualification.ts:38,60`) accept **both** `approved` and `verified`. At least **12 other call sites compare the raw string `=== "approved"` only**:

`_lib/specialist.ts:338,635` (profile completion `isVerified`) · `admin/analytics:71` · `admin/dashboard:40` · `explore/specialists:26` · `specialists/route.ts:85,296` (public marketplace filter) · `staff/dashboard:116,164` · `services/[slug]/page.tsx:142` (SEO supply) · `permissionSystem.ts:38` · `specialist/dashboard/page.tsx:114` · `specialist/profile/page.tsx:449` · `specialist/verification/page.tsx:129`.

And the seeds **write both values**: `seed-db.ts:129` → `"verified"` for `spc_verified_dev`; `specialist-seed-data.ts:415` → `"approved"`.

**Live contradiction for one specialist with `verification_status='verified'`:**

| Consumer | Result |
|---|---|
| `POST /api/offers` (`offers/route.ts:63`, accepts both) | ✅ may bid |
| `checkServiceEligibility` (`isIdentityApproved`) | ✅ identity gate passes |
| `GET /api/specialists` public list (`eq(...,'approved')`) | ❌ **invisible in marketplace** |
| `GET /api/explore/specialists` | ❌ invisible |
| `/services/[slug]` supply count | ❌ invisible |
| `getSpecialistPermissionLevel` | ❌ `"new"` → booking blocked |
| `computeProfileCompletion.isVerified` | ❌ item incomplete |
| Dashboard badge | ❌ «در انتظار تایید مدارک» |

This is precisely the class of bug a capability layer must eliminate by having **one** authority per capability.

**(b) Three ladders, no mapping between them:**

| Ladder | Source | Values | Consumers |
|---|---|---|---|
| Identity level | `deriveIdentityLevel()` (`qualification.ts:80`) | `basic / verified / professional` (33/66/100) | profile UI, verification UI |
| DB verification level | `specialist_profiles.verification_level` | `BASIC / VERIFIED / PROFESSIONALLY_VERIFIED / TRUSTED` | `trustEngine` (weight 15) — **written only by the legacy admin route** |
| Booking permission level | `getSpecialistPermissionLevel()` (`permissionSystem.ts:31`) | `new / verified / trusted` + `canEnableBooking / canDirectBooking / canApprovalBooking` | `booking-settings` POST, `bookings` POST |

**(c) Two trust-score formulas, both live:**

- `computeTrustScore(rating, jobs, reviews)` = `min(100, rating*15 + min(jobs,200)/2 + min(reviews,100)/2)` — `_lib/specialist.ts:37`. **Persisted** to `specialist_profiles.trust_score` on profile PATCH (`specialists/me/route.ts:242`) and re-implemented **inline three more times**: `reviews/route.ts:205`, `explore/specialists/[id]/route.ts:108`, `explore/specialists/route.ts:82`.
- `calculateTrustScore(TrustFactors)` — `core/trust/trustEngine.ts:66`, 11 weighted factors. **Never persisted**; computed on the fly in `/api/specialists/me/trust`.

`getSpecialistPermissionLevel` reads the **persisted** (simple) score. For a new specialist `rating=0 → trust_score=0`, and `verified` tier needs `trustScore ≥ 60` — i.e. ≈ `rating 4.0`. **Calendar/booking therefore cannot be unlocked until the specialist has completed jobs and earned a rating**, which requires offers, which requires qualification. The chain is traversable but the UI never explains it (§D.4).

**(d) Three profile-completion formulas:**

- `computeProfileCompletion()` — 8 items (`_lib/specialist.ts:63`), returned in API payloads.
- Inline 5-factor version — `/api/specialists/me/trust/route.ts:25-32` (includes the tautological `!!profile.userId`).
- **Hard-coded `70`** with a `// TODO` — `booking-settings/route.ts:70` and `bookings/route.ts:207`, i.e. the two places that actually gate booking.
- The DB column `specialist_profiles.profile_completion_score` (`schema.ts:379`) is **never written by application code** — only by seeds (`seed-db.ts:141,164`).

### C.6 Verification-flow summary

| Aspect | State |
|---|---|
| Per-service risk → requirement derivation | ✅ central (`service-risk.ts`) |
| Per-service eligibility decision | ✅ central (`qualification.ts`) |
| Server-authoritative, forgery-resistant | ✅ (no route lets a client write a qualification status; only `qualification-db.ts`, the admin review route, and the seed do) |
| Identity **document** requirements | ❌ hard-coded ×5, global not per-service, unstructured |
| Identity state normalization | ❌ split vocabulary, 12+ raw comparisons |
| Level ladders | ❌ 3 ladders + 2 trust formulas + 3 completion formulas, no mapping |
| Review endpoints | ❌ 2, persisting different state, one without audit trail |
| License expiry surfacing | ⚠️ `expires_at` modeled and enforced in eligibility, but no "expiring soon" surface anywhere |

---

## D. Current Dashboard / Capability Architecture

### D.1 There is no capability abstraction

No enum, no registry, no resolver, no state type. Verified: `grep -rni "capabilit|entitlement"` across `src` returns only `deliveryCapabilities.ts` (per-service *delivery* config — a different concept) and prose comments. The de-facto capability list is:

| Capability (target vocabulary) | Where it lives today | Guard today |
|---|---|---|
| `profile` | `/specialist/profile` (884 lines: bio, skills, portfolio, pricing, work hours, avatar) | role only |
| `messages` | `/chat` (shared, not under `/specialist`) | role + conversation membership |
| `requests` / `jobs` | `/specialist/opportunities`, `/specialist/offers`, `/specialist/projects` | role only |
| `notifications` | `/notifications` (shared) | ownership |
| `wallet` | `/specialist/earnings` (348) + `/specialist/bank-cards` (359) | role only; withdrawal needs an `approved` card |
| `portfolio` | inside `/specialist/profile` (§768) | role only |
| `pricing` | global `hourlyRate`/`minProjectPrice` inside `/specialist/profile`; per-service columns exist but **no UI** | role only |
| `calendar` / `availability` | `/specialist/booking` (248) | `getSpecialistPermissionLevel` on **save only** |
| `booking` | `/specialist/bookings` (155) + public `BookingWidget` | engine + ladder at POST |
| `contracts` | **no page, no endpoint** — `service_contracts`, `payment_plans`, `payment_milestones` exist in DB and are written by the payment flow only | n/a |
| `documents` | `/specialist/verification` (253) | role only |
| `reviews` | **no specialist surface** — public `/specialists/[id]` only | n/a |
| `analytics` | `/specialist/trust` (209) + `booking-stats` | role only |
| `qualification` | `/specialist/qualifications` (307) + dashboard card | role only |
| `service-config` | `/specialist/services` (693) | role only |

### D.2 Navigation is static and lossy

- `BottomNav.tsx:46-51` — 4 hard-coded specialist links: `dashboard`, `opportunities`, `offers`, `profile`. Ignores verification/qualification state entirely.
- `Navbar.tsx:262-278` — 2 links: `dashboard`, `qualifications`.
- **9 of 14 pages appear in no navigation at all** (measured below): `services`, `verification`, `booking`, `bookings`, `projects`, `earnings`, `bank-cards`, `trust`, `opportunities/[id]`.
- `CommandPalette.tsx:40-42` adds 3 more entries, also static.

**Measured reachability** (inbound `href`/`router.push` references to each route, excluding the route's own file):

| Route | Inbound links | Reachable from nav? |
|---|---|---|
| `dashboard` | 22 | ✅ BottomNav + Navbar |
| `opportunities` | 12 | ✅ BottomNav |
| `earnings` | 7 | ❌ dashboard KPI tiles only |
| `services` | 5 | ❌ dashboard card + qualifications page |
| `offers` | 4 | ✅ BottomNav |
| `qualifications` | 4 | ✅ Navbar + dashboard card |
| `verification` | 3 | ❌ services + qualifications pages |
| `profile` | 2 | ✅ BottomNav |
| `booking` | **1** | ❌ one link on the services page |
| `projects` | **1** | ❌ one dashboard KPI tile |
| `bank-cards` | **1** | ❌ one link on the earnings page |
| `bookings` | **0** | ❌ **orphaned — no inbound link anywhere in `src`** |
| `trust` | **0** | ❌ **orphaned — no inbound link anywhere in `src`** |

So **9 of 14 pages are in no navigation**, three survive on a single in-page link, and **two (`/specialist/bookings`, `/specialist/trust`) are unreachable except by typing the URL** — despite `bookings` being the management surface for the entire calendar-booking vertical and `trust` being the analytics module.

### D.3 The dashboard is a hard-coded composition

`src/app/specialist/dashboard/page.tsx` (297 lines) renders: `PageHeader` with 2 status badges → 6 KPI tiles (hard-coded array, lines 118-172) → `QualificationCenterCard` (lines 36-92) → a hand-written "نحوه ارائه خدمات" link card → an opportunities feed (`slice(0,4)`). No module registry, no service-awareness, no locked states. The only state it reads is `summary.verificationStatus === "approved"` (line 114) for a badge.

`QualificationCenterCard` is the **single good locked-capability prototype** in the repo: it derives 4 distinct messages from `(identityApproved, totalServices, actionRequired)` and always links forward. It is bespoke, not generalized.

Integrity nit: line 195 renders `summary?.trustScore ?? 95` — a **fabricated trust score of 95** whenever the summary is absent/loading.

### D.4 The "locked" experience is a dead end everywhere else

| Surface | Behaviour when prerequisites unmet |
|---|---|
| `/specialist/opportunities/[id]` | Full offer form is rendered and fully editable. Specialist fills price/days/description, submits, and gets `showToast("error", data.message)` (line 131). **No pre-check, no locked state, no CTA.** The precise server codes (`LICENSE_REQUIRED`, `QUALIFICATION_REQUIRED`, `VERIFICATION_REQUIRED`) are discarded. |
| `/specialist/booking` | The "enable direct booking" checkbox and the entire calendar form render unconditionally. Only `handleSave` gets a `403 PERMISSION_DENIED` → toast. `permission.reason` and the structured `permission` object returned by the API are **thrown away**. |
| `/specialist/earnings` | Withdrawal button live; failure only on submit if no `approved` card. |
| `/specialist/bookings`, `/projects`, `/bank-cards`, `/trust` | No prerequisite awareness at all. |
| Any page, wrong role | `RouteGuard` renders a full-screen «دسترسی غیرمجاز» block — a dead end, not a conversion surface. |

### D.5 Server-side capability enforcement — the actual matrix

Full scan of all 125 API routes (`auth` / `role` / `verification-or-qualification` markers). Specialist-relevant subset:

| Endpoint | Methods | Session | Role | Identity / qualification / ladder gate |
|---|---|---|---|---|
| `offers` | POST | ✅ | ✅ | ✅ **identity (line 63) + `checkServiceEligibility` (136)** |
| `bookings` | POST | ✅ | ✅ | ✅ **`checkServiceEligibility` (177) + ladder (207) + settings + risk** |
| `specialists/me/booking-settings` | POST | ✅ | ✅ | ⚠️ ladder **only when `isBookingEnabled===true`**; `profileCompletionScore:70` hard-coded |
| `specialists/me/withdrawals` | POST | ✅ | ✅ | ⚠️ `card.verificationStatus !== "approved"` (126) — card-level, not identity |
| `specialists/me/cards` | POST | ✅ | ✅ | ⚠️ bank-provider verification only |
| `specialists/me/service-booking-configs` | POST | ✅ | ✅ | ❌ **none** — any specialist may claim any service incl. CRITICAL; a qualification row is created (`review_required`) but the claim itself is ungated |
| `specialists/me` | PATCH | ✅ | ✅ | ❌ none (whitelist + field validation only) |
| `specialists/me/documents` | POST | ✅ | ✅ | ❌ none (correct — writes `pending`) |
| `specialists/me/portfolio` | POST/DELETE | ✅ | ✅ | ❌ none |
| `specialists/me/earnings` | GET | ✅ | ✅ | ❌ none |
| `specialists/me/escrow-release` | POST | ✅ | ✅ | ❌ ownership + escrow state machine only |
| `specialists/me/summary` / `trust` / `booking-stats` / `qualifications` | GET | ✅ | ✅ | ❌ read-only |
| `bookings/[id]` | GET/PATCH | ✅ | ✅ ownership | ❌ **no re-check** — a specialist suspended mid-project can still `start_service` / `complete_service` |
| `workflows/request-transition` | POST | ✅ | ✅ ownership + `transitionRequest(status, action, role)` | ❌ no verification/qualification re-check |
| `specialists/[id]/availability` | GET | ❌ **public** | — | ❌ none — any specialist's full working-hours + booked-slot calendar is enumerable by id, with no rate limit |
| `chat/*`, `notifications/*`, `reviews`, `tickets`, `files/upload` | — | ✅ | mixed | ❌ none (by design for basic capabilities) |

**Conclusion:** server enforcement is **strong exactly where the qualification engine was wired (2 endpoints)** and **role-only everywhere else**. Every capability the target wants to lock (`calendar`, `availability`, `booking`, `wallet`, `pricing`, `portfolio`, `documents`, `service publishing`) currently has **no server-side capability check** corresponding to a lockable UI state. This is the single most important security consequence of the design (§L).

---

## E. Service Taxonomy Mapping

### E.1 The canonical taxonomy (reuse this — nothing else)

`src/db/taxonomy.ts` (2293 lines, 143 KB). Verified counts: **25 categories · 100 subcategories · 18 fourth-level service groups · 901 specialties**.

Exports: `CATEGORIES`, `ALL_SUBCATEGORIES`, `ALL_SERVICE_GROUPS`, `ALL_SPECIALTIES` (`FlatSpecialty` with `categorySlug/Name/Icon`, `subcategorySlug/Name`, optional `serviceSlug/Name`), `CATEGORY_BY_SLUG`, `SPECIALTY_BY_SLUG`, `getSubcategorySpecialties`, `findSpecialtyGroup`, `getSpecialtiesByCategory`, `getSubcategoriesByCategory`, `getCategorySearchTerms`, `getSpecialtySearchTerms`, `serviceIdFromSlug` / `serviceSlugFromId` (injective, `svc_<slug with - → _>`), `TAXONOMY_STATS`.

**DB mirror:** `src/db/taxonomy-seed.ts` is the *only* derivation point → `categories` (25 top + 100 sub, `parent_id` hierarchy) and `services` (901 rows, `id = svc_*`, `category_id = subcategory slug`). Consumed by `src/db/seed-db.ts` and `GET /api/seed`. Guarded by `src/tests/taxonomy-integrity.test.ts`.

**Risk mirror:** `src/db/service-risk.ts` derives a `ServiceRiskProfile` for all 901 specialties at module load: `CATEGORY_BASE_RISK` (25 entries) → audited `RISK_NAME_RULES` (upward-only, first match wins, with documented negative-lookahead fixes for «سم»/«سرم»/«ویزیت»/«داربست»/«بارداری») → `SERVICE_RISK_OVERRIDES` (14 explicit slugs). Exposes `risk`, `requiresLicense`, `allowExperiential`, `evidenceHints[]`, `reasonFa`, `categorySlug`, `subcategorySlug`; `RISK_BY_SLUG` map; `TAXONOMY_RISK_STATS`.

**Consumers of the canonical taxonomy (all correct):** `admin/services`, `api/categories`, `api/search`, `api/specialists`, `api/requests`, `api/specialists/me`, `api/specialists/me/service-booking-configs`, `client/create-request`, `services/[slug]`, `services/layout`, `app/layout`, `app/page`, `specialist/services`, `services/seo/*`.

### E.2 Workflow/execution vocabulary already in the schema

`service_booking_configs` is the natural home for per-service workflow configuration and already carries:

- `booking_type` enum: `direct | approval_required | no_booking`
- `service_category` enum: `appointment | consultation | inspection | project_meeting | no_booking`
- `booking_mode` enum: `direct_booking | approval_required | consultation_only | disabled`
- deposit: `is_deposit_required`, `deposit_percentage`, `deposit_amount`
- delivery: `delivery_modes[]`, `requires_visit`, `requires_scheduling`, `accepts_urgent`, `service_area_city_ids[]`, `service_radius_km`, `allows_outside_area`, `customer_prerequisites`, `duration_minutes`, `accepts_milestone_work`
- pricing: `price_override`

`bookings` mirrors `service_category`, `booking_mode`, deposit fields, plus proof-of-service (`check_in_at`, `check_in_location`, `qr_code`), risk (`risk_level/score/reasons`) and escrow/confirmation deadlines.

**⚠️ Critical finding:** `service_category` and `booking_mode` are **never written by any UI or route**. `POST /api/specialists/me/service-booking-configs` writes only `bookingType`, `durationMinutes`, `isActive`, and the delivery fields — so `service_category` stays at its default `'appointment'` and `booking_mode` at `'direct_booking'` for **every** service of **every** specialist. `bookings/route.ts:283-284` then reads them (`serviceConfig?.serviceCategory || body.serviceCategory || "appointment"`), meaning the client can *supply* the workflow category in the request body. The "different services operate differently" requirement (§5 of the brief) has a table but **no configuration path and no derivation from taxonomy**.

### E.3 Dead columns in the per-service config

| Column | Read by | Written by |
|---|---|---|
| `price_override` | `bookings/route.ts:348` | **nothing** |
| `is_deposit_required` / `deposit_percentage` / `deposit_amount` | `bookings/route.ts:350-352` | **nothing** |
| `service_category` / `booking_mode` | `bookings/route.ts:283-284` | **nothing** (client body fallback) |
| `specialist_services.price` | nothing | **nothing** |
| `services.min_price` / `max_price` | `bookings/route.ts:348` | **nothing** (not in `taxonomy-seed.ts`; `admin/services` page is read-only — no `fetch`/POST at all) |

### E.4 ❌ Two competing pseudo-taxonomies in live code

**(1) `src/core/booking/depositSystem.ts:20-21`**
```ts
const DEPOSIT_REQUIRED_CATEGORIES = ["wedding","photography","bridal","consultation","catering","events"];
const DEPOSIT_KEYWORDS = ["عروس","عکاسی","مراسم","مشاوره","کترینگ","تالار"];
```
`wedding`, `bridal`, `consultation`, `catering` are **not** category slugs in `taxonomy.ts` (canonical set is `facilities, building-repair, home-electronics, cleaning, transport, auto, digital, beauty, education, health-care, professional-services, events, photography, carpentry, gardening, security, design-art, fitness, pet-care, tailoring, industrial, real-estate, tourism, food, entertainment`). It is called with `serviceCat` — the **`booking_service_category` enum value** (`appointment|consultation|inspection|project_meeting`), not a taxonomy slug (`bookings/route.ts:356`). So the matcher compares two unrelated vocabularies: `"consultation"` accidentally matches, `"wedding"/"bridal"/"catering"` never can. Deposit policy is therefore decided by a Persian keyword scan of the service name plus one accidental enum collision.

**(2) `src/app/specialists/[id]/page.tsx:343`**
```tsx
<BookingWidget specialistId={specialist.id}
  services={specialist.skills.map((s,i)=>({ id: `skill_${i}`, name: s }))} />
```
The public booking widget's service list is fabricated from free-text `skills`, producing ids `skill_0`, `skill_1`, … `BookingWidget` posts `serviceId: "skill_0"` to `/api/bookings`. `checkServiceEligibility` → `slugFromServiceId("skill_0")` → `getServiceRiskProfile` → `null` → `{allowed:false, code:"QUALIFICATION_REQUIRED", messageFa:"خدمت موردنظر در سامانه تعریف نشده است"}` → **403**. Fail-closed (good), but it means **direct booking from a public specialist profile can never succeed** — the entire `booking` capability's customer-facing entry point is structurally broken, and it is the only consumer of `/api/specialists/[id]/availability`.

### E.5 Taxonomy verdict

✅ **One canonical taxonomy, correctly mirrored to DB, correctly consumed by 15+ modules.** The capability layer must key off `serviceId` (`svc_*`) ⇄ slug and must **not** add a service list. Capability *keys* must be a fixed, service-agnostic enum; only their *parameters* come from taxonomy + risk + `service_booking_configs`.
❌ Two rogue vocabularies (§E.4) must be folded into the canonical derivation, not extended.

---

## F. Exact Gaps

Numbered, each with evidence and the target-architecture item it blocks.

**F-1 · No capability model at all.** No enum, registry, resolver, or state type anywhere. Blocks target items 3, 4, 5, 6. *Evidence:* §D.1 grep.

**F-2 · Identity state is not normalized at read sites.** `deriveIdentityState` exists but 12+ sites compare `=== "approved"`; seeds write both `approved` and `verified`. One specialist is simultaneously eligible to bid and invisible in the marketplace. Blocks item 2 and 4 (a capability layer cannot resolve state from contradictory inputs). *Evidence:* §C.5(a).

**F-3 · Identity/KYC document requirements are hard-coded ×5 and are global, not per-service.** Blocks item 2 ("verification requirements must be configurable per service/specialty/category"; "do NOT hardcode verification logic separately inside individual dashboards"). *Evidence:* §C.3.

**F-4 · Requirements are unstructured.** `evidenceHints: string[]` is Persian prose. No `{key, label, kind, satisfiesWhen, done}` descriptor → no machine-checkable prerequisite list → no "X of Y complete" locked-capability card. Blocks item 4 ("explain exactly what the specialist must complete"). *Evidence:* `service-risk.ts:buildEvidenceHints`, `qualification.ts:EvidenceSnapshot`.

**F-5 · Two admin review endpoints persisting different state; canonical one writes no `verification_events` and never updates `verification_level`.** Blocks item 2 (single source of truth) and creates trust-score drift. *Evidence:* §C.4.

**F-6 · Three level ladders + two trust formulas + three completion formulas, no mapping.** `profileCompletionScore` is hard-coded `70` exactly where it gates booking; the DB column is never written by app code. Blocks items 3–5. *Evidence:* §C.5(b)(c)(d).

**F-7 · No central dashboard engine; navigation static and lossy.** 14 independent pages, 4 with bespoke shells, 9 of 14 in no navigation, and **2 completely orphaned** (`/specialist/bookings`, `/specialist/trust` — zero inbound links in `src`). `BottomNav` = 4 hard-coded links. Blocks item 3. *Evidence:* §D.2 (measured reachability table), §D.3.

**F-8 · Locked UX is a dead end.** Offer form and booking form render fully enabled and fail only on submit with a toast that discards the structured error code and the `permission` object. `RouteGuard` renders a full-screen block. Only `QualificationCenterCard` implements the desired pattern. Blocks item 4 ("conversion mechanism rather than a dead-end redirect"). *Evidence:* §D.4.

**F-9 · Direct-booking price is always 0.** `basePrice = priceOverride ?? services.minPrice ?? 0`; **none** of `price_override`, `services.min_price`, `specialist_services.price` is ever written by any route, seed, or admin UI. Bookings are created with `price:"0.00"`, and deposits are computed as a percentage of 0. Blocks the `pricing` and `booking` capabilities. *Evidence:* `bookings/route.ts:347-348, 372-375, 425-429`; §E.3.

**F-10 · Per-service workflow configuration has no path.** `service_category` / `booking_mode` are never written; `/api/bookings` accepts them **from the client body**. Blocks item 5 ("hourly booking, project-based, appointment-based, multi-day, shifts"). *Evidence:* §E.2.

**F-11 · Two competing pseudo-taxonomies.** `depositSystem.DEPOSIT_REQUIRED_CATEGORIES` (non-existent slugs, compared against the wrong vocabulary) and `BookingWidget` `skill_N` service ids (makes public direct booking impossible). Blocks item 6. *Evidence:* §E.4.

**F-12 · No onboarding state.** `?onboarding=1` written, never read; no persisted step; no resumability; no "basic dashboard immediately" contract. Blocks items 1 and 4. *Evidence:* §B.4.

**F-13 · Server-side capability enforcement covers 2 of ~20 specialist action endpoints.** Ungated writes: `service-booking-configs` (claim any service, incl. CRITICAL), `me` PATCH, `portfolio`, `cards`, `escrow-release`; ungated transitions: `bookings/[id]` PATCH, `workflows/request-transition` (no re-check after suspension). **Every UI lock added without a matching server check becomes a false sense of security.** Blocks the security requirement. *Evidence:* §D.5.

**F-14 · Public unauthenticated calendar enumeration.** `GET /api/specialists/[id]/availability` — no session, no rate limit, returns working days/hours, capacity, booked dates/times and slot leases for any specialist id. *Evidence:* `specialists/[id]/availability/route.ts:10`, `_lib/rate-limit.ts` absent from the file.

**F-15 · Missing capability modules with existing data.** `contracts` — `service_contracts` + `payment_plans` + `payment_milestones` are fully modeled and written by the payment flow, with **zero** specialist surface. `reviews` — no specialist-facing received-reviews view or response flow. *Evidence:* §D.1, `grep -rn serviceContracts src/app` → only `chat/conversations` and `_lib/payments`.

**F-16 · Feature flags cannot carry a rollout.** `feature_flags` table exists (`schema.ts:1734`) with `target_roles` and `rollout_percent`, but `GET/PATCH /api/feature-flags` operates on a **module-level in-memory array** built from `SEED_FEATURE_FLAGS` (`feature-flags/route.ts:13,39`) — mutations are lost on cold start and never reach the DB. Only 6 keys exist, none capability-related. Blocks a safe phased rollout (§J). *Evidence:* §A, `feature-flags/route.ts`.

**F-17 · Client-writable identity in `localStorage`.** `karixo_user` (including `role`) is read by `sessionStore.parseUser` and trusted by `RouteGuard`. A user can set `role:"admin"` and render the admin bundle; APIs still 403, but this is the exact pattern the brief warns about ("never rely on frontend … as authorization", "avoid privilege escalation by modifying client state"). No client-side re-sync against `/api/auth/session` occurs on boot. *Evidence:* `sessionStore.ts:57-73`, `RouteGuard.tsx:44-90`.

**F-18 · Fabricated trust display.** `dashboard/page.tsx:195` → `summary?.trustScore ?? 95`. *Evidence:* §D.3.

---

## G. Recommended Central Architecture

**Principle: add one thin layer on top of the existing SSOTs. Replace nothing that works; unify the four contradictions (F-2, F-5, F-6, F-11) by *delegating* them to the existing engines, not by adding a fifth opinion.**

### G.1 Target composition

```
        ┌──────────────────────────────────────────────────────────────────┐
        │  CENTRAL SPECIALIST DASHBOARD  (one composition, no per-service  │
        │  duplicates)  src/app/specialist/dashboard/page.tsx              │
        │  renders <CapabilityModule state=…> for each resolved capability │
        └───────────────────────────▲──────────────────────────────────────┘
                                    │ CapabilityState[]
        ┌───────────────────────────┴──────────────────────────────────────┐
        │  CAPABILITY REGISTRY  (NEW, pure)                                │
        │  src/core/specialist/capabilities/registry.ts                    │
        │    CAPABILITIES: CapabilityDef[]   ← fixed, service-agnostic enum│
        │  src/core/specialist/capabilities/resolveCapabilities.ts         │
        │    resolveCapabilities(ctx) → CapabilityState[]                  │
        │      { key, status: enabled|locked|hidden, code, reasonFa,       │
        │        prerequisites: Prerequisite[], nextActionHref, order }    │
        │  src/core/specialist/capabilities/requireCapability.ts           │
        │    SERVER guard: same resolver → 403 {code, missing[], href}     │
        └──▲──────────▲──────────▲───────────▲───────────▲─────────────────┘
           │          │          │           │           │   ALL REUSED, UNCHANGED SEMANTICS
  deriveIdentityState │  getServiceEligibility │  getSpecialistPermissionLevel
  deriveIdentityLevel │  checkServiceEligibility │  calculateTrustScore
           │          │          │           │           │
   ┌───────┴──────────┴──────────┴───────────┴───────────┴──────────────┐
   │ SERVICE CONFIGURATION (NEW derivation over the EXISTING taxonomy)  │
   │  src/db/service-risk.ts        (risk, requiresLicense, hints)  ✅  │
   │  src/db/service-requirements.ts (NEW: risk+docs → structured       │
   │      Requirement[]; the ONLY identity-doc requirement list)        │
   │  service_booking_configs       (workflow: category/mode/deposit/   │
   │      delivery/price — derive defaults from taxonomy, allow         │
   │      specialist override, never client-dictated)                   │
   │  src/db/taxonomy.ts            (25/100/18/901 — SSOT)          ✅  │
   └────────────────────────────────────────────────────────────────────┘
```

### G.2 Capability keys (fixed enum — proposal for approval)

Grouped, service-agnostic, each mapped to **exactly one** authoritative resolver (this is the fix for F-6):

| # | Key | Route/module | Authority (single) | Baseline |
|---|---|---|---|---|
| 1 | `profile` | `/specialist/profile` | none (role) | **enabled at registration** |
| 2 | `messages` | `/chat` | conversation membership | **enabled at registration** |
| 3 | `notifications` | `/notifications` | ownership | **enabled at registration** |
| 4 | `opportunities` (read) | `/specialist/opportunities` | none (role) | **enabled at registration** |
| 5 | `services` (claim/config) | `/specialist/services` | taxonomy validity only | **enabled at registration** |
| 6 | `qualifications` (read own) | `/specialist/qualifications` | none (role) | **enabled at registration** |
| 7 | `documents` (upload) | `/specialist/verification` | none (writes `pending`) | **enabled at registration** |
| 8 | `portfolio` | profile §portfolio | none | **enabled at registration** |
| 9 | `analytics` | `/specialist/trust` | none | **enabled at registration** |
| 10 | `support` (tickets) | `/support` | none | **enabled at registration** |
| 11 | `offers` (bid) | `opportunities/[id]` | `getServiceEligibility` per request's `serviceId` | locked → `VERIFICATION_REQUIRED` / `QUALIFICATION_REQUIRED` / `LICENSE_REQUIRED` |
| 12 | `jobs` (execute/transition) | `/specialist/projects` | eligibility **re-checked at transition** + ownership | locked until 11 |
| 13 | `pricing` | profile + per-service | identity approved | locked |
| 14 | `calendar` / `availability` | `/specialist/booking` | `getSpecialistPermissionLevel` (**one** ladder) | locked → `TIER_REQUIRED` |
| 15 | `booking` (accept/direct) | `/specialist/bookings` | ladder + eligibility + `service_booking_configs` | locked |
| 16 | `wallet` (read) | `/specialist/earnings` | none (read-only) | enabled |
| 17 | `payout` (withdraw) | earnings/bank-cards | identity approved **and** an `approved` bank card | locked |
| 18 | `contracts` | **NEW module** over existing `service_contracts` | ownership | enabled when a contract exists |
| 19 | `reviews` (received) | **NEW module** over existing `reviews` | ownership | enabled |
| 20 | `service_workflow:*` | parameterized by `service_booking_configs.service_category` (`appointment` / `consultation` / `inspection` / `project_meeting` / **`project`** / **`shift`** — enum extension, §H) | derived from taxonomy + config | hidden when no selected service uses it |

`resolveCapabilities` is **pure** (like `getServiceEligibility`) so one implementation serves both the client (render) and the server (authorize) — with the server call being the only gate.

### G.3 The one required unification (do this *first*, it is small)

Before any capability ships, collapse the contradictions by **delegation**, not by new logic:

1. **Identity:** every read site replaces `verificationStatus === "approved"` with `isIdentityApproved(...)`; every SQL filter replaces `eq(verification_status,'approved')` with `inArray(verification_status, ['approved','verified'])`. One helper, ~14 call sites, no schema change, no data migration.
2. **Review endpoints:** make `admin/specialists/[id]/documents/[docId]/review` the only writer — extract a shared `applyIdentityReviewOutcome(db, specialistId, actor)` that writes `verification_status` **and** `verification_level` **and** `verification_events` **and** calls `reconcileQualificationsOnIdentityApproval`. The legacy `admin/verification/review` becomes a thin alias (or is retired behind a flag).
3. **Ladders:** the registry maps each capability to **one** ladder. `verification_level` (DB) becomes a *derived cache* written by (2); `deriveIdentityLevel` and `getSpecialistPermissionLevel` stay as-is but are consumed **only** through the registry. Document the mapping in the registry file so it cannot drift, and add a drift test (§K).
4. **Trust & completion:** keep `computeTrustScore` as the persisted marketplace score, but replace its 3 inline copies with the import; replace `profileCompletionScore: 70` with the real `computeProfileCompletion(...)` value and persist it to the existing column.
5. **Taxonomy:** delete `DEPOSIT_REQUIRED_CATEGORIES` and derive deposit defaults from `getServiceRiskProfile` + taxonomy category slug; fix `BookingWidget` to receive real `specialist_services` rows.

### G.4 Locked-capability surface (generalize the existing good pattern)

One `<LockedCapability>` component, generalized from `QualificationCenterCard`, rendering: capability name → status badge → **structured prerequisite checklist with per-item done/undone** → the single next action → deep link. Three render modes driven by `CapabilityState.status`:

- `enabled` → normal module.
- `locked` → module header + blurred/summary body + `LockedCapability` panel. **Never a redirect.**
- `hidden` → not rendered, not linked, and **still 403 server-side** if hit directly.

---

## H. Proposed Database / Config Changes

**All additive. No destructive migration. No new taxonomy. No enum removal.**

| # | Change | Type | Rationale / back-compat |
|---|---|---|---|
| H-1 | `src/db/service-requirements.ts` (**code, not DB**) — `getIdentityRequirements(slug?) → Requirement[]`, `getServiceRequirements(slug) → Requirement[]`, derived from `service-risk.ts` + a single `DOCUMENT_TYPES` constant | new module | Replaces the 5 hard-coded copies (F-3, F-4). `Requirement = {key, labelFa, kind: 'identity_doc'|'professional_doc'|'license'|'evidence'|'profile_field'|'history', required, satisfiesWhen, evidenceHintFa}`. No schema change. |
| H-2 | `verification_documents.document_type` → keep `varchar(50)`, add a **code-level** union + CHECK constraint in a new migration | migration | Column stays; constraint rejects junk types. Existing rows unaffected (all 4 current types are in the union). |
| H-3 | `specialist_profiles.onboarding_state jsonb NOT NULL DEFAULT '{}'` | migration | `{step, completedSteps[], serviceSelectedAt, dismissedAt}`. **UX/progress only — explicitly never an authorization source.** Default `{}` = infer from existing data (services count, identity state) so legacy specialists are unaffected. (F-12) |
| H-4 | Persist `profile_completion_score` from `computeProfileCompletion` on profile PATCH + on document review | code | Column already exists (`schema.ts:379`); only the writer is missing. Removes the hard-coded `70`. (F-6d) |
| H-5 | Extend `booking_service_category` enum: add `'project'`, `'shift'`, `'multi_day'` | migration (`ALTER TYPE … ADD VALUE`) | Additive; existing rows keep their value. Needed for item 5 (multi-day projects, shifts). Must be paired with H-6. |
| H-6 | `src/db/service-workflow.ts` (**code**) — `deriveWorkflowProfile(slug) → {defaultServiceCategory, defaultBookingMode, defaultBookingType, supportsDeposit, supportsMilestones, requiresScheduling}` from taxonomy + risk | new module | Gives `service_category`/`booking_mode` a **server-derived default** so they stop being client-supplied (F-10). Specialist may override within the derived allow-list; client may never dictate it (same contract as `assertNoClientPaymentAuthority`). |
| H-7 | Populate `service_booking_configs.service_category` / `booking_mode` from H-6 on write + one backfill pass in the migration | migration + code | Backfill is deterministic (derived from the service's taxonomy/risk), idempotent, `ON CONFLICT DO NOTHING`-style. Fixes F-10. |
| H-8 | Populate `services.min_price` / `max_price` from a new derived `service-price-bands.ts` (taxonomy-category-based bands) **and** expose `price_override` in the services UI | migration + code + UI | Fixes F-9 (price 0). Bands are a *floor/ceiling guardrail*, not a platform-dictated price — the specialist's own `price_override` remains authoritative within the band. |
| H-9 | Retire `DEPOSIT_REQUIRED_CATEGORIES`; derive deposit defaults from `service-risk` + H-6 | code | Fixes F-11(1). No schema change (`is_deposit_required` etc. already exist). |
| H-10 | Wire `feature_flags` to the DB (`/api/feature-flags` reads/writes the table; add `feature.capability_engine`, `feature.central_dashboard`) | code | Table already exists with `target_roles` + `rollout_percent`. Required for the phased rollout in §J. Fixes F-16. |
| H-11 | **No changes** to `specialist_service_qualifications`, `specialist_services`, `service_booking_configs` columns, `verification_documents` columns, `sessions`, `roles/permissions/role_permissions/user_roles`, or `taxonomy.ts` | — | They already carry every state the capability layer needs. |
| H-12 | Capability registry lives **in code** (`src/core/specialist/capabilities/`), not in a DB table | — | Keeps it type-safe, drift-testable like RBAC, and impossible to desync from the engines. Admin-tunable knobs (thresholds) stay in `system_settings`. |

**Migration mechanics:** new file `drizzle/0032_*.sql` + entry in `drizzle/meta/_journal.json` + a bootstrap **marker** line in `scripts/migrate.mjs:markers` (the runner probes marker objects to reconcile manually-migrated production DBs — missing this silently re-runs or skips migrations). Every statement must be `IF NOT EXISTS` / `ADD VALUE IF NOT EXISTS` / `DO $$ … EXCEPTION WHEN duplicate_object` guarded, matching the style of `0031`.

---

## I. Proposed Capability State Machine

### I.1 Per-capability resolution order (deterministic, first match wins)

```
resolveCapability(key, ctx) where ctx = {
  role, identityState, identityLevel, permissionLevel, trustScore,
  claimedServices[], qualificationsByService, bookingConfigsByService,
  profileCompletion, bankCards, contracts, flags
}

 1. role !== 'specialist'                        → hidden  (ROLE_MISMATCH)
 2. feature flag off for this capability         → hidden  (FEATURE_DISABLED)
 3. capability not applicable to ANY claimed
    service's workflow profile                   → hidden  (NOT_APPLICABLE)
 4. baseline capability (§G.2 rows 1-10, 16)     → enabled
 5. account suspended / deleted / unusable       → locked  (ACCOUNT_BLOCKED)
 6. identityState !== 'approved'                 → locked  (VERIFICATION_REQUIRED)
 7. service-scoped capability:
      no claimed service qualifies               → locked  (QUALIFICATION_REQUIRED)
      all relevant qualifications suspended      → locked  (QUALIFICATION_SUSPENDED)
      license expired (expires_at <= now)        → locked  (LICENSE_EXPIRED)
      requiresLicense && no approved license     → locked  (LICENSE_REQUIRED)
 8. tier-scoped capability (calendar/booking):
      permissionLevel === 'new'                  → locked  (TIER_REQUIRED)
      booking disabled by no-show policy         → locked  (BOOKING_DISABLED_BY_SYSTEM)
 9. resource-scoped capability (payout):
      no approved bank card                      → locked  (BANK_CARD_REQUIRED)
10. otherwise                                    → enabled
```

### I.2 State diagram

```
                        account created (users + specialist_profiles auto-provisioned)
                                      │
        ┌─────────────────────────────┼──────────────────────────────┐
        ▼                             ▼                              ▼
  baseline capabilities        service-scoped                  tier-scoped
  profile messages             offers jobs pricing             calendar availability
  notifications opportunities  wallet(read) contracts reviews  booking
  services qualifications                                      payout
  documents portfolio analytics
        │                             │                              │
   [ ENABLED ]                        ▼                              ▼
                          no claimed service needs it ───────► [ HIDDEN: NOT_APPLICABLE ]
                                      │ (service claimed via /specialist/services)
                                      ▼
                          identityState ≠ approved ─────────► [ LOCKED: VERIFICATION_REQUIRED ]
                                      │                        prereqs: national_card ✓/✗, selfie ✓/✗
                                      │                        next: /specialist/verification
                                      ▼
                          qualification row missing/pending ─► [ LOCKED: QUALIFICATION_REQUIRED ]
                                      │                        prereqs: risk-tier evidence (structured)
                                      │                        next: /specialist/qualifications
                                      ▼
                          requiresLicense && no license ─────► [ LOCKED: LICENSE_REQUIRED ]
                                      │                        experiential NEVER bypasses
                                      ▼
                          tier gate (booking only) ──────────► [ LOCKED: TIER_REQUIRED ]
                                      │                        prereqs: identity ✓, trust ≥ 60,
                                      │                        completion ≥ 60, no-show = 0
                                      ▼
                                 [ ENABLED ]
                                      │
              ┌───────────────────────┼───────────────────────────┐
              ▼                       ▼                           ▼
   qualification suspended    license expires            no-show policy triggers
   [ LOCKED: SUSPENDED ]      [ LOCKED: EXPIRED ]        [ LOCKED: BOOKING_DISABLED ]
              │                       │                           │
              └────── admin review / re-upload / appeal ──────────┘
                                      ▼
                                 [ ENABLED ]
```

### I.3 Invariants the state machine must guarantee

1. `hidden` in the UI **never** implies permitted — a hidden capability's endpoints must still 403.
2. `enabled` is derived **only** from server-resolved DB state. No client input, no URL param, no `serviceId` supplied by the caller can raise a state.
3. Every `locked` state carries `{code, reasonFa, prerequisites[], nextActionHref}` — the four fields the conversion surface needs. A locked state without a next action is a bug.
4. State transitions are **re-checked at action time**, not cached: `bookings/[id]` PATCH and `workflows/request-transition` must re-resolve eligibility (fixes F-13's mid-project suspension hole).
5. The resolver is pure and total: for any `(key, ctx)` it returns exactly one state. No `undefined`.

---

## J. Migration & Backward-Compatibility Strategy

**Rule: additive, flag-gated, reversible, and never a big-bang rewrite of the 14 pages.**

**Phase 0 — Unification (no UI change, no schema change).**
Land §G.3 items 1–5: identity normalization, shared `applyIdentityReviewOutcome`, single trust/completion imports, real `profileCompletionScore`, delete `DEPOSIT_REQUIRED_CATEGORIES`, fix `BookingWidget` service ids.
*Back-compat:* `approved`/`verified` both keep working; no data migration; existing tests' static gate assertions (`verification-qualification.test.ts:330-337`) stay satisfied because the same identifiers remain in the same files.
*Independently shippable and independently valuable* — it fixes F-2, F-5, F-6, F-9(partially), F-11 before any capability work starts.

**Phase 1 — Schema & derivation (additive migrations).**
`0032`: `onboarding_state` (H-3), enum additions (H-5), `document_type` CHECK (H-2), backfills (H-7, H-8). New code modules: `service-requirements.ts`, `service-workflow.ts`, `service-price-bands.ts`. Wire `feature_flags` to the DB (H-10).
*Back-compat:* every backfill is derived deterministically from taxonomy/risk; `ON CONFLICT DO NOTHING`; re-runnable; legacy `path='legacy'` qualifications untouched; `deliveryModes=[]` still means "not configured → stays listed".

**Phase 2 — Capability registry (server first).**
Add `src/core/specialist/capabilities/` with `registry.ts`, `resolveCapabilities.ts`, `requireCapability.ts`. Wire `requireCapability` into the **ungated** endpoints from §D.5 *before* any UI change, so enforcement precedes presentation. Add `GET /api/specialists/me/capabilities` returning `CapabilityState[]` (statuses, codes, prerequisites, next-action hrefs — **no PII, no document URLs**, same discipline as `/me/qualifications`).
*Back-compat:* the new endpoint is additive; existing endpoints keep their current error codes, with `requireCapability` returning the **same** codes (`VERIFICATION_REQUIRED`, `QUALIFICATION_REQUIRED`, `LICENSE_REQUIRED`, `PERMISSION_DENIED`) so no client breaks.

**Phase 3 — Central dashboard + locked surfaces (behind `feature.central_dashboard`).**
Refactor `dashboard/page.tsx` into a module composition driven by `/me/capabilities`. Add `<LockedCapability>` + `<CapabilityModule>`. Migrate the 4 bespoke-shell pages onto `AppPage`. Extend `BottomNav`/`Navbar` to render from the resolved capability list (locked items **visible with a lock affordance**, not removed).
*Back-compat:* all 14 routes remain as deep links; the flag lets the static nav and the dynamic hub coexist; rollback = flip the flag.

**Phase 4 — Onboarding & service-specific workflows.**
Resumable onboarding driven by `onboarding_state` + capabilities; per-service workflow modules keyed by `service_booking_configs.service_category` (appointment / consultation / inspection / project_meeting / project / shift / multi_day); per-service pricing UI writing `price_override`.
*Back-compat:* `onboarding_state = '{}'` → inferred; specialists mid-flow are never reset.

**Rollback:** Phases 1–2 are additive and can stay; Phase 3 is flag-gated; Phase 4 is additive. No phase requires a down-migration.

**Explicitly out of scope (protect the working system):** no rewrite of `qualification.ts` / `service-risk.ts` / `taxonomy.ts`; no new taxonomy; no per-service dashboards; no change to the OTP/session/TOTP/recovery stack; no change to the escrow/payment/ledger engines; no change to admin RBAC seeding.

---

## K. Test Strategy

Reuse the existing harness: tsx suites registered in `src/tests/run-all.ts` (40 today), the `check(name, ok, extra)` convention, pure-tests-anywhere + DB-tests-when-`DATABASE_URL` split, and source-level drift assertions (`readFileSync` + `includes`) as used by `verification-qualification.test.ts` and `rbac-drift.test.ts`.

**K-1 · New suite 41 — `capability-registry.test.ts` (pure).**
Resolution matrix: `identityState × qualification status × risk tier × permissionLevel × claimed-service workflow × flag` → expected `{status, code}` for every capability key. Must include: baseline capabilities enabled at registration with zero services; `hidden` for a project-only specialist's appointment calendar; `LICENSE_REQUIRED` never satisfied by experiential evidence; expired license; suspended qualification; `payout` locked without an approved card.

**K-2 · New suite 42 — `capability-enforcement-parity.test.ts` (drift, CI-blocking).**
For every capability key that can be `locked`, assert the corresponding protected route **source** contains the matching server guard (`requireCapability` / `checkServiceEligibility` / `getSpecialistPermissionLevel`). This is the `rbac-drift` pattern applied to capabilities and is the test that makes "locked in UI but open in API" impossible to merge. Seed it with the §D.5 matrix so today's gaps are recorded as *known* and then closed.

**K-3 · DB-backed progression test.**
Fresh specialist → baseline enabled / advanced locked → upload + admin-approve `national_card` + `selfie` → identity approved → LOW-risk claim auto-qualifies → `offers` flips to enabled → `POST /api/offers` returns 200. Then suspend the qualification → `offers` flips to locked **and** `POST /api/offers` returns 403 `QUALIFICATION_SUSPENDED`. Extends the existing `reconcileQualificationsOnIdentityApproval` coverage.

**K-4 · Forgery / privilege-escalation tests (extend suite 38).**
Client sends `capabilityStates`, `enabled:true`, `verificationStatus:'approved'`, `risk:'LOW'`, `permissionLevel:'trusted'`, `identityApproved:true` in bodies/headers → all ignored. `serviceId` swapped from a LOW to a CRITICAL service → server re-resolves risk and rejects. `?serviceId=` / `?capability=` URL params → no effect. `localStorage.karixo_user.role='admin'` → admin APIs still 403. `skill_0`-style non-canonical service ids → 403 fail-closed.

**K-5 · Identity-vocabulary consistency test.**
Assert no source file outside `core/trust/qualification.ts` compares `verificationStatus` to a raw string (`grep`-style drift test), and that a specialist with `'verified'` and one with `'approved'` produce **identical** capability states and identical marketplace visibility.

**K-6 · Taxonomy-SSOT test (extend suite 37).**
Assert `service-requirements.ts`, `service-workflow.ts`, `service-price-bands.ts` derive from `ALL_SPECIALTIES` and cover all 901 slugs; assert no module outside `taxonomy.ts`/`taxonomy-seed.ts` declares a category-slug list (this is the test that would have caught `DEPOSIT_REQUIRED_CATEGORIES`).

**K-7 · Booking price/deposit regression.**
Assert a direct booking for a service with no `price_override` never persists `price = 0`; assert deposit defaults come from the derived profile, not from name keywords.

**K-8 · Back-compat suite.**
Legacy specialist (`path='legacy'`, `deliveryModes=[]`, `onboarding_state` absent) → unchanged marketplace listing, unchanged eligibility, no forced re-onboarding. Migration `0032` idempotent on re-run; `scripts/migrate.mjs` marker present.

**K-9 · E2E (Playwright, `e2e/`).**
New `specialist-onboarding.flow.spec.ts`: register → service select → locked dashboard → upload docs → admin approve → unlocked. Reuse `e2e/helpers/dev-login.ts` + `seed.ts`. Note the environment caveat recorded in `QUALIFICATION-REPORT.md` (sandbox cannot fetch the Chromium binary) — these run in CI.

**K-10 · Full regression gate.** `npm run typecheck && npm run lint && npm test && npm run build && npm run build:e2e` before any commit. The SEO suites (`seo-indexability`, `search-consistency`, `seo-local-and-opportunity`) and `ui-a11y` / `ui-regressions` / `mobile-landing-geometry` must stay green — the capability work touches the specialist area and the shared nav, both of which those suites assert on.

*Environment note for this audit:* the workspace has **no `node_modules` and no `.env.local`**, so nothing was executed here. All findings are from static reading and are cited to file:line.

---

## L. Risks

### L.1 Security (the non-negotiables)

| # | Risk | Severity | Evidence / mitigation |
|---|---|---|---|
| S-1 | **UI locking without server enforcement.** Today only 2 of ~20 specialist action endpoints call the eligibility engine. Shipping locked UI first would create the exact anti-pattern the brief forbids. | 🔴 High | Phase 2 wires `requireCapability` **before** Phase 3 renders locks; K-2 makes parity CI-blocking. |
| S-2 | **Ungated service claiming.** `POST /api/specialists/me/service-booking-configs` lets any specialist claim any of the 901 services including all 29 CRITICAL licensed ones. A `review_required` row blocks bidding, but the claim still writes `specialist_services`, which feeds unfiltered marketplace browse and public profiles. | 🟠 Medium | Gate claim on identity for MEDIUM/HIGH/CRITICAL; keep LOW open (zero-friction onboarding). |
| S-3 | **No re-check at transition time.** `bookings/[id]` PATCH and `workflows/request-transition` verify ownership and state-machine legality but never re-resolve qualification. A specialist suspended mid-project can still `start_service` / `complete_service` / request escrow release. | 🟠 Medium | Invariant I.3.4 — re-resolve at action time. |
| S-4 | **Unauthenticated calendar enumeration.** `GET /api/specialists/[id]/availability` has no session, no rate limit, and returns working hours, capacity, booked dates/times and active slot leases for any id. | 🟠 Medium | Rate-limit + require the specialist to be publicly listed (`verification_status` approved, `is_available`); return coarse availability, not booked-slot detail, to anonymous callers. |
| S-5 | **Client-writable role in `localStorage`.** `karixo_user.role` drives `RouteGuard` and `BottomNav`. Editing it renders the admin bundle client-side. APIs 403, so it is not privilege escalation — but it is exactly "relying on frontend state for authorization" and it leaks privileged page chunks. | 🟡 Low-Med | Re-sync from `GET /api/auth/session` on boot and treat the server role as authoritative in the store; `proxy.ts` already blocks cookie-less requests. |
| S-6 | **Client-dictated workflow parameters.** `/api/bookings` reads `serviceCategory` and `bookingMode` from the request body as a fallback. A caller can attempt to downgrade `approval_required` → `direct_booking`. | 🟠 Medium | H-6/H-7: server-derived, specialist-overridable within an allow-list, never client-supplied — the same contract `assertNoClientPaymentAuthority` already enforces for payment mode. |
| S-7 | **Zero-price bookings.** `price = 0` bookings flow into escrow/commission/deposit math. Even if the payment layer rejects them, it is a financial-integrity defect and a potential free-service path. | 🔴 High | H-8 + K-7; add a server-side floor check at booking creation. |
| S-8 | **In-memory feature flags.** `/api/feature-flags` PATCH mutates a module-level array — admin "changes" silently vanish and never reach the DB, so an operator can believe a feature is off when it is on. | 🟡 Low-Med | H-10. |
| S-9 | **PII discipline must survive the new layer.** `/me/qualifications` correctly returns counts/statuses/hints and never document URLs. The capability payload must do the same: prerequisite descriptors carry **labels**, never evidence contents or file URLs. | 🟡 Low | Enforced in K-1/K-4 and in the endpoint contract. |

### L.2 Architectural / delivery risks

| # | Risk | Mitigation |
|---|---|---|
| A-1 | **Adding a fourth ladder.** The temptation is to invent `capabilityLevel`. That would worsen F-6. | The registry **maps** capabilities to exactly one existing authority; it never computes a new score. K-5 + a documented mapping table in the registry file. |
| A-2 | **Big-bang dashboard rewrite.** 14 pages, 4 with bespoke shells, ~4,800 lines. | Phase 3 composes existing pages as modules behind a flag; routes stay as deep links; rollback = flag flip. |
| A-3 | **Breaking the 40 existing suites.** Several assert on source text (`includes("checkServiceEligibility")`, `includes("QUALIFICATION_REQUIRED")`) and on SEO/nav/geometry. | Keep the existing identifiers in place (delegate, don't rename); run the full gate per phase; K-10. |
| A-4 | **Migration bootstrap drift.** `scripts/migrate.mjs` reconciles manually-migrated production DBs via per-migration marker probes. A new migration without a marker can be silently skipped or re-run. | H "Migration mechanics": add the marker + `IF NOT EXISTS` guards; verify on a fresh DB and an existing DB, as was done for `0031`. |
| A-5 | **Locked capabilities suppressing conversion.** If `calendar` requires `trustScore ≥ 60` and trust requires completed jobs, a new specialist sees a permanently locked module. | Surface the **full ordered prerequisite chain** with progress, and provide the reachable next step (bid on LOW-risk work). This is the "conversion mechanism" the brief asks for — and it needs a product decision on whether the trust threshold should be lowered for a first booking (§ Open decisions). |
| A-6 | **Taxonomy growth invalidates derived defaults.** All 901 slugs are covered at module load; a new specialty added to `taxonomy.ts` without a risk override silently gets `MEDIUM` base risk. | K-6 coverage assertion (already the pattern in `taxonomy-integrity.test.ts`). |
| A-7 | **No DB in this environment.** Nothing here was executed; `node_modules` and `.env.local` are absent. | Re-run `typecheck` / `lint` / `test` / `build` in an environment with `DATABASE_URL` before and after each phase. |

### L.3 Product decisions required before implementation

1. **Capability key set** — approve/adjust the 20 keys in §G.2 (notably: is `wallet` read separate from `payout`? should `contracts` and `reviews` be new modules now or deferred?).
2. **`onboarding_state` (H-3)** — adopt a persisted progress record, or infer onboarding purely from existing data?
3. **Per-service documents (F-3)** — should `verification_documents` gain an optional `service_id`/`scope` tag so a license is provably scoped to a service? The engine already honours `licenseScopes` when present; today unscoped legacy licenses qualify **any** CRITICAL service.
4. **Trust threshold for first booking (A-5)** — keep `trustScore ≥ 60`, or introduce a supervised "first booking" tier?
5. **Price bands (H-8)** — is a taxonomy-derived floor/ceiling acceptable, or must pricing be entirely specialist-set with only a `> 0` guard?
6. **Legacy `admin/verification/review`** — retire it in Phase 0, or keep it as an alias for one release?
7. **Workflow enum extension (H-5)** — approve `project` / `shift` / `multi_day` values, and which of the 901 services map to each (the derivation in H-6 needs a product-validated rule set, not just heuristics).

---

## STOP — Awaiting Approval

**No source files were modified during this audit.** The only file written is this report.

The verdict: the target architecture is **reachable by evolution, not rewrite**. The taxonomy SSOT, the risk classifier, the pure qualification/eligibility engine, the per-service qualification table, the per-service config table, RBAC, sessions and the test harness are all sound and should be reused verbatim. The work is:

1. **Unify four contradictions** (identity vocabulary, dual review endpoints, three ladders, three completion/two trust formulas) by delegating to the existing engines — Phase 0, no schema change.
2. **Add one thin capability layer** (`registry` + `resolveCapabilities` + `requireCapability`) that maps each capability to exactly one existing authority — Phase 2, server-first.
3. **Compose one dashboard** from resolved capability state, with a generalized `LockedCapability` conversion surface — Phase 3, flag-gated.
4. **Close the derived-config holes** (workflow category, price, deposit) so per-service behaviour is server-derived from the canonical taxonomy — Phases 1 & 4.
5. **Make UI-lock ↔ server-enforcement parity CI-blocking** — suite 42.

Please review §G (capability keys), §H (schema changes), §I (state machine) and §L.3 (the 7 product decisions). On your approval I will begin with **Phase 0**, which is independently shippable and fixes F-2, F-5, F-6, F-11 and part of F-9 before any capability work starts.
