# Specialist Architecture — Forensic Audit

**Status:** Audit-only. No code changed. This report ends with a STOP for your approval before any implementation.
**Scope:** registration / login / onboarding / service selection / verification-KYC / RBAC / specialist dashboard / capabilities / service taxonomy.
**Goal being evaluated against:** evolve the *existing* architecture toward a Central Dashboard → Capability Registry → Service Config → Verification State → Enabled/Locked/Hidden capabilities + service-specific workflows, reusing the current taxonomy, auth, RBAC, verification, DB models and tests. No second taxonomy, no duplicated dashboards.

Reading was done directly against the repository at `arena/01a066d8-karixo-platform`. Every claim below cites a concrete file. The bottom line up front: **the platform already has ~80% of the target architecture's *server-side* substrate** (a single verification/eligibility engine, a per-service risk SSOT, a per-service delivery/booking config table, RBAC SSOT with drift tests). What is missing is a **named capability layer** and a **client-side "one dashboard, dynamically gated" composition** — today capabilities are implicit, scattered across 14 route pages and a hard-coded bottom-nav, and the "locked" experience is mostly redirect-or-absent rather than a guided conversion surface.

---

## A. Current Architecture (as-built)

### A.1 Route tree
- **`src/app/specialist/layout.tsx`** — wraps the whole area in `<SpecialistGuard>` (client component). Sets `robots: noindex` metadata. This is the only shared shell; there is **no shared in-area navigation/sidebar** rendered here.
- **14 dashboard route pages** under `src/app/specialist/`: `dashboard`, `profile`, `services`, `verification`, `qualifications`, `offers`, `opportunities/[id]`, `bookings`, `booking`, `projects`, `earnings`, `bank-cards`, `trust`. Each is an independent `"use client"` page that fetches its own data.
- **~18 self-service API endpoints** under `src/app/api/specialists/me/*` (booking-settings, booking-stats, cards, documents, earnings, escrow-release, portfolio, qualifications, service-booking-configs, summary, trust, withdrawals).
- **Auth API** `src/app/api/auth/*`: otp/request+verify, dev-login, session, sessions/[id]/revoke, totp/enroll+verify, recovery, logout.
- **Admin review** `src/app/api/admin/specialists/*`, `src/app/api/admin/verification/review`.

### A.2 Server-side substrate (the strong part)
- **Single verification/eligibility engine:** `src/core/trust/qualification.ts`
  - Identity: `deriveIdentityState`, `isIdentityApproved`, `deriveIdentityLevel` → `basic | verified | professional` (progress 33/66/100).
  - Per-service qualification: `computeInitialQualification`, `evaluateQualificationReview`, `getServiceEligibility(...)` → one of `EligibilityCode = OK | VERIFICATION_REQUIRED | QUALIFICATION_REQUIRED | LICENSE_REQUIRED | QUALIFICATION_SUSPENDED`.
  - Public projections: `buildPublicQualificationSummary`.
- **DB bridge:** `src/core/trust/qualification-db.ts` — `checkServiceEligibility(db, {specialistId, identityApproved, serviceId})` resolves risk + persisted qualification row and calls the pure engine. `slugFromServiceId` maps `svc_` ids ↔ taxonomy slugs.
- **Per-service risk SSOT:** `src/db/service-risk.ts` — `getServiceRiskProfile(slug)` → `{risk: LOW|MEDIUM|HIGH|CRITICAL, requiresLicense, allowExperiential, evidenceHints, reasonFa, categorySlug, subcategorySlug}`. Computed from 25 category base-risk values + audited name rules + explicit slug overrides across the 901-specialty taxonomy. `SERVICE_RISK_PROFILES` / `RISK_BY_SLUG` are precomputed.
- **Taxonomy SSOT:** `src/db/taxonomy.ts` — `CATEGORIES`, `ALL_SUBCATEGORIES`, `ALL_SPECIALTIES`, `SPECIALTY_BY_SLUG`, drill-down helpers. This is the one taxonomy; service-risk and delivery config both key off it.
- **Per-service delivery model:** `src/core/specialist/deliveryCapabilities.ts` (delivery modes online/in_person/on_site, service area, scheduling, urgent, milestone; payment mode is server-controlled, not client-dictated).
- **RBAC SSOT:** `src/core/auth/rbac.ts` — `Role`, `Permission`, `rolePermissions`, `hasPermission`, `requirePermission`, `canAccessAdmin`. Mirrored to DB by `scripts/sync-rbac.mjs`, drift-guarded by `src/tests/rbac-drift.test.ts`.
- **Booking permission ladder:** `src/core/booking/permissionSystem.ts` — `getSpecialistPermissionLevel(spec)` → `new | verified | trusted` with `canEnableBooking / canDirectBooking / canApprovalBooking` derived from `verificationStatus + trustScore + completedJobs + rating + noShow + cancelled`.

### A.3 Data model (Drizzle, `src/db/schema.ts`)
- **`specialist_profiles`** — identity + `verification_status` (enum: pending/approved/rejected/under_review/verified/expired), `verification_level` (BASIC/VERIFIED/PROFESSIONALLY_VERIFIED/TRUSTED), `trust_score`, `trust_level` (NEW/NORMAL/RELIABLE/TRUSTED/LIMITED/SUSPENDED), `profile_completion_score`, pricing, work hours/history.
- **`specialist_services`** — which services a specialist offers (specialistId × serviceId, price, isActive). Unique per pair.
- **`specialist_service_qualifications`** — **the atomic "what a specialist may do" unit.** status (pending/approved/rejected/suspended/review_required), `path` (documented/experiential/legacy/auto), `evidence_summary` (no PII), review fields, `expires_at` (license validity). Unique per (specialist, service).
- **`verification_documents`** — documentType (national_card, license, certificate, selfie, business, portfolio…), status, review fields, `expires_at`.
- **`service_booking_configs`** — **per (specialist, service) execution config.** `booking_type` (direct/approval_required/no_booking/day_of_week), `service_category` (appointment/consultation/inspection/project_meeting/no_booking), `booking_mode` (direct_booking/approval_required/consultation_only/disabled), deposit config, duration, delivery modes, service area (city ids, radius, allow-outside), urgent, milestone. **This table is the seed of the "service-specific workflow" layer the target wants.**

### A.4 Verdict on A
The **server-side authorization spine already exists and is centralized**. The missing pieces are (1) a *named, enumerated capability model* the whole app agrees on, and (2) a *client composition* that reads verification/qualification state and renders one dashboard with enabled/locked/hidden modules instead of 14 disconnected pages behind a hard-coded nav.

---

## B. Registration & Onboarding

### B.1 Flow as-built (`src/app/register/page.tsx`)
1. Role chooser (`client | specialist`), basic info (first/last/phone), terms.
2. `POST /api/auth/otp/request` → OTP step.
3. `POST /api/auth/otp/verify` with `{ ...info, role }` creates the account/session; user cached in localStorage.
4. **Specialist branch:** `router.push("/specialist/services?onboarding=1")` — i.e. onboarding's very first step is **service selection**, then the system derives verification/KYC needs. Comment in code explicitly states verification is *per service*, not a generic one-size form.

### B.2 Alignment with the target
- ✅ Matches target item 1 (universal onboarding: register/login + basic profile, then pick a service, then derive requirements). The redirect-to-service-selection already encodes "select service → derive verification/dashboard."
- ⚠️ **Gap:** onboarding is a single redirect, not a resumable, state-tracked wizard. There is no persisted "onboarding step / completion" beyond what can be inferred from `specialist_services` count + `verification_status` + qualification rows. The dashboard's `QualificationCenterCard` (below) partially compensates by always showing "what's next," but there's no first-class onboarding progress model.
- ⚠️ No explicit "basic dashboard usable immediately" contract — a brand-new specialist with zero services lands on `/specialist/services`; the dashboard is reachable but many modules are effectively empty rather than *explicitly locked with guidance*.

### B.3 Login (`src/app/login/`, `src/app/api/auth/*`)
- OTP + optional TOTP + recovery + session/sessions endpoints exist. `useCurrentUser` / session hooks feed the client guards. No changes needed for the target; this is reusable as-is.

---

## C. Verification & KYC

### C.1 Two-tier model (identity gate ≠ per-service qualification)
- **Tier 1 — identity:** `specialist_profiles.verification_status`. `getServiceEligibility` returns `VERIFICATION_REQUIRED` until identity is approved. Identity level (basic/verified/professional) derived from approved documents via `deriveIdentityLevel`.
- **Tier 2 — per-service qualification:** one `specialist_service_qualifications` row per claimed service. Risk tier (from `service-risk.ts`) decides the path:
  - LOW → auto-qualifies on identity approval.
  - MEDIUM/HIGH → evidence/documents review.
  - CRITICAL (`requiresLicense`) → license-only, `LICENSE_REQUIRED` until an approved, unexpired license row exists.

### C.2 Central SSOT for "service → verification requirements"
- ✅ **Already central and configurable, not hard-coded in dashboards:** requirements flow from `service-risk.ts` (risk + requiresLicense + evidenceHints) into the pure `getServiceEligibility` engine. Dashboards *display* requirements (`/api/specialists/me/qualifications` computes `nextActionFa` from the eligibility code) but do **not** own the rules.
- ✅ Server-authoritative: the qualifications endpoint comment states "the client can never self-qualify; document URLs/PII never returned."

### C.3 Gaps
- Requirements are risk-tier-driven, which is good, but the *evidence taxonomy* (`evidenceHints`) is a flat Persian string list, not a structured, per-requirement checklist with machine-checkable satisfaction. A capability layer that wants to render "3 of 4 prerequisites complete" needs a structured requirement model derived from this SSOT.
- License expiry (`expires_at`) is modeled but there is no visible surface auditing "expiring soon" as a capability-affecting state on the dashboard.

---

## D. Dashboard & Capability Architecture (the core gap)

### D.1 As-built
- **No capability abstraction exists.** "Capabilities" are implicit: they are the 14 route pages + the bottom-nav entries + per-page conditionals (`isVerified`, `summary.verificationStatus === "approved"`).
- **Navigation is hard-coded** in `src/components/layout/BottomNav.tsx` (4 fixed specialist links: dashboard, opportunities, offers, profile) and in `Navbar.tsx` (dashboard + qualifications). It is **static** — it does not reflect verification/qualification state, and it does not expose the other 8 pages (bookings, projects, earnings, portfolio, trust, verification, services, bank-cards) in a coherent module list.
- **The dashboard page** (`src/app/specialist/dashboard/page.tsx`, 297 lines) is the closest thing to a hub: it renders KPIs, an opportunities feed, and a persistent `QualificationCenterCard` that always links to `/specialist/qualifications` and states the next action. This card is a good conversion-surface prototype but it is bespoke, not a generic locked-capability component.
- **Access control at the page level** is `SpecialistGuard` (role only). There is **no per-capability gate** at the route level — e.g. a "new" specialist can navigate to `/specialist/bookings` even though `getSpecialistPermissionLevel` says `canEnableBooking:false`; the gating happens later, inconsistently, inside the page or at the API.

### D.2 Distance from the target
| Target | Present today | Gap |
|---|---|---|
| ONE dashboard, all modules | 14 separate pages + static nav | Needs a capability registry + dynamic module composition |
| Modules enabled/locked/hidden by service + verification state | ad-hoc `isVerified` conditionals; nav ignores state | No single function `resolveCapabilities(specialist, services) → CapabilityState[]` |
| Locked = guided conversion, never dead-end | mostly redirect (RouteGuard) or empty page; `QualificationCenterCard` is the one good example | Need a generic LockedCapability surface + prerequisite model |
| Server enforcement for every protected action | strong for offers/qualification; uneven for booking/earnings pages | Need capability-level server checks, not just role + ad-hoc |

### D.3 What to reuse (do NOT rebuild)
- The `getServiceEligibility` / `checkServiceEligibility` engine → the authority for service-execution capabilities.
- `getSpecialistPermissionLevel` → the authority for booking-tier capabilities.
- `deriveIdentityLevel` → identity/profile capabilities.
- `service_booking_configs` → the per-service workflow config the capability layer reads.
- `QualificationCenterCard` → the interaction pattern for a generic locked-capability card.

---

## E. Taxonomy Mapping

- **One taxonomy, reused everywhere:** `src/db/taxonomy.ts` (25 categories, subcategories, 901 specialties). `service-risk.ts` maps *every* specialty → risk profile at module load. `deliveryCapabilities.ts` and `service_booking_configs` key off `serviceId` (⇄ slug via `slugFromServiceId`/`serviceIdFromSlug`). The service-selection UI (`src/app/specialist/services/page.tsx`) drills Category → Subcategory → Group → Service against the same source and shows `getServiceRiskProfile(slug)` + `riskLabelFa` live.
- ✅ **No competing taxonomy anywhere.** The capability layer must continue to key off `serviceId`/slug and must not introduce its own service list. Capability definitions should be *service-agnostic* (a fixed enum) and be *parameterized* by the taxonomy+risk of the selected services.

---

## F. Gaps & Risks Summary

1. **No enumerated capability model** shared by client + server (implicit in pages/nav/conditionals).
2. **Static navigation** that ignores verification/qualification/booking state and hides 8 of 14 pages.
3. **Onboarding is a redirect, not a tracked resumable flow;** no first-class progress/completion state.
4. **Locked experience is inconsistent:** RouteGuard redirects on role only; per-capability locking is ad-hoc; only `QualificationCenterCard` implements the desired "guided next action" pattern.
5. **Uneven server enforcement across capabilities:** offers + service qualification are strongly gated server-side; booking enablement/earnings/portfolio rely more on page-level conditionals — must be audited action-by-action before UI locking is added, so we never *only* hide in the client.
6. **Evidence requirements are unstructured** (Persian hint strings), limiting a machine-checkable "prerequisites remaining" UI.
7. **`verification_level` (BASIC/VERIFIED/PROFESSIONALLY_VERIFIED/TRUSTED) vs booking `permissionLevel` (new/verified/trusted) vs identity level (basic/verified/professional)** are three overlapping ladders. They are individually coherent but not unified; a capability layer must pick one authoritative mapping per capability rather than inventing a fourth.

---

## G. Recommended Central Architecture (design, not yet built)

A four-layer evolution that **adds a thin capability layer on top of existing SSOTs** — nothing below is replaced.

```
                    ┌───────────────────────────────────────────────┐
  Central Dashboard │  one page renders modules from CapabilityState │
     (client)       └───────────────▲───────────────────────────────┘
                                     │ reads
        ┌────────────────────────────┴─────────────────────────────┐
        │  Capability Registry  (NEW, thin)                          │
        │  resolveCapabilities(specialist, services, configs)        │
        │   → CapabilityState[] { key, status: enabled|locked|hidden,│
        │       prerequisites[], nextActionHref, reasonFa }          │
        └───▲──────────▲───────────▲──────────────▲─────────────────┘
            │          │           │              │  (reuse, unchanged)
   deriveIdentityLevel │  getServiceEligibility    getSpecialistPermissionLevel
   (identity/profile)  │  + checkServiceEligibility (booking tiers)
                       │  (per-service execution)
              service-risk.ts (requirements SSOT) + service_booking_configs (workflow)
                             keyed off  taxonomy.ts (single taxonomy)
```

- **Capability keys (fixed enum, service-agnostic):** `profile`, `messages`, `requests_jobs`, `notifications`, `wallet`, `portfolio`, `pricing`, `calendar`, `availability`, `booking`, `contracts`, `documents`, `reviews`, `analytics`, plus **service-specific workflow** capabilities parameterized by `service_booking_configs.service_category` (appointment / consultation / inspection / project_meeting).
- **`resolveCapabilities` is pure** (like `getServiceEligibility`), so it is unit-testable and shared by both the client (to render) and the server (to enforce). Client render is *never* the source of truth.
- **Capability status = `enabled | locked | hidden`:**
  - `enabled`: prerequisites met (per the underlying engine).
  - `locked`: relevant to this specialist's selected services but prerequisites unmet → render a **LockedCapability card** (generalized `QualificationCenterCard`) listing structured prerequisites + a single next-action link. Never a dead-end redirect.
  - `hidden`: not applicable to any selected service (e.g. a project-only specialist never sees appointment-calendar).
- **Progressive unlocking:** basic capabilities (`profile`, `messages`, `notifications`, `requests_jobs` read) are `enabled` from account creation; advanced ones (`booking`, `wallet` withdrawals, service execution) are `locked` with explicit prerequisites until identity/qualification/booking-tier conditions from the existing engines are satisfied.

---

## H. DB & Config Changes (proposed, minimal)

No new taxonomy, no new dashboards. Proposed additions are additive/back-compatible:

1. **(Optional, additive) `onboarding_state` on `specialist_profiles`** — small JSONB `{ step, completedSteps[] , dismissedAt }` to make onboarding resumable and to drive the "basic dashboard immediately + guided next step" contract. Purely a UX/progress record; **never an authorization source**.
2. **Structured requirement descriptors derived from `service-risk.ts`** — a code-level (not necessarily DB) `getServiceRequirements(slug) → Requirement[]` built from `risk`, `requiresLicense`, `evidenceHints`, so the LockedCapability card can render machine-checkable "X of Y complete." No schema change required if kept in code.
3. **No changes** to `specialist_service_qualifications`, `verification_documents`, `service_booking_configs`, or the enums — they already carry every state the capability layer needs.
4. **Capability registry lives in code** (`src/core/specialist/capabilities.ts`, new) — a pure module, no DB table, so it stays in sync with the engines and is drift-testable like RBAC.

---

## I. Capability State Machine

Per capability, resolved by `resolveCapabilities`:

```
                account created
                      │
                      ▼
                 [ enabled ]  ── basic caps: profile, messages, notifications, requests(read)
                      
 advanced cap (e.g. service execution / booking / withdrawals):

     no selected service using it ─────────────► [ hidden ]
                      │ (service selected)
                      ▼
     identity not approved ───────────────────► [ locked: VERIFICATION_REQUIRED ]
                      │ (identity approved)
                      ▼
     per-service qualification unmet ──────────► [ locked: QUALIFICATION_REQUIRED
                      │                                     / LICENSE_REQUIRED ]
                      │ (qualification approved & not expired)
                      ▼
     booking-tier unmet (permissionSystem) ────► [ locked: TIER_REQUIRED
                      │                                     (e.g. Trust<60, jobs<10) ]
                      │ (tier met)
                      ▼
                 [ enabled ]

     qualification suspended / license expired ─► [ locked: SUSPENDED / EXPIRED ]
```

- Locked states map 1:1 to the existing `EligibilityCode`s plus a booking `TIER_REQUIRED` derived from `getSpecialistPermissionLevel`. Each carries `reasonFa` + `nextActionHref` — the conversion surface, never a dead end.

---

## J. Migration & Back-Compat

- **Additive only.** Existing 14 pages keep working; the central dashboard *composes* them (routes can remain as deep-links while the hub becomes the entry). `service_booking_configs.deliveryModes = []` already means "not configured → stays listed," so legacy specialists don't regress.
- **`legacy` qualification path** already exists (`qualificationPathEnum`) so pre-existing qualifications continue to satisfy eligibility.
- Roll out capability layer behind a feature flag (`feature_flags` table exists) so the static nav and the dynamic hub can coexist during transition.
- No destructive schema changes; `onboarding_state` (if adopted) defaults to empty and is inferred from existing data for current specialists.

---

## K. Test Strategy

Reuse the existing tsx harness (`src/tests/run-all.ts`) and patterns from `verification-qualification.test.ts`, `specialist-role.test.ts`, `rbac-drift.test.ts`.

1. **`resolveCapabilities` unit tests** (pure): matrix of identity × qualification × risk tier × booking tier × selected-service-category → expected `{status, code}` for each capability key. Mirror the eligibility-engine test style.
2. **Capability ↔ server-enforcement parity test** (drift test, like `rbac-drift`): every capability marked `enabled/locked` in the registry must have a corresponding server-side check on its protected API route; fail CI if a capability can be `locked` in UI but is unguarded server-side.
3. **Onboarding progression test:** new account → basic caps enabled, advanced locked; after identity approval + qualification, advanced flips to enabled.
4. **Back-compat test:** legacy specialist (path=`legacy`, empty deliveryModes) stays enabled/listed.
5. **Regression:** keep existing SEO suites green (`seo-indexability`, `search-consistency`, `seo-local-and-opportunity`) — capability work touches specialist area only, but run full `run-all` before commit.

---

## L. Risks & Security

**Non-negotiable: the frontend is never the authority.**

1. **Every locked capability must be rejected server-side**, independent of the UI. Before any UI locking ships, audit each protected route for an equivalent server check. Confirmed strong today: offer creation (`src/app/api/offers/route.ts` — role check 403 + identity gate 403 + `checkServiceEligibility` 403). Must verify/strengthen: booking enablement, withdrawals/earnings, portfolio writes, service-booking-config writes — each must call the same capability/eligibility engine, not trust client flags.
2. **No escalation via client state / URL params / service IDs:** `serviceId` supplied by the client must always be re-resolved server-side to its risk profile (`slugFromServiceId` → `getServiceRiskProfile`) and qualification row; never trust a client-sent risk, level, badge, or "capability enabled" flag. `checkServiceEligibility` already does this — the pattern must be uniform.
3. **`resolveCapabilities` shared by client and server**, but the server call is the gate: the client uses it to *render*, the server uses it (or the underlying engines) to *authorize*. A `hidden` capability in the UI must still 403 if hit directly.
4. **PII discipline (already correct):** qualification/verification endpoints return statuses/counts/next-steps only — never document URLs or PII. The capability layer must preserve this (prerequisite descriptors carry labels, not evidence contents).
5. **Three overlapping level ladders** (identity level, `verification_level`, booking `permissionLevel`) — pick one authoritative source *per capability* in the registry to avoid contradictory gates; document the mapping so it can't drift.
6. **Feature-flag the rollout** to avoid a broken hub for live specialists; keep the static nav until the dynamic hub passes the parity test.

---

## STOP — Awaiting Approval

This is an audit only; **no source files were modified.** The server-side authorization spine (single verification/eligibility engine, per-service risk SSOT, per-service booking/delivery config, RBAC SSOT with drift tests, single taxonomy) already supports the target design. The proposed evolution is a **thin, additive capability layer** (`resolveCapabilities`, a generalized LockedCapability surface, a dynamic dashboard hub, optional `onboarding_state`) that reuses every existing engine and introduces no second taxonomy or duplicated dashboard.

Please review sections **G–L** and confirm:
- the capability-key set (Section G),
- whether to adopt the optional `onboarding_state` field (Section H.1),
- the feature-flag rollout approach (Section J),

and I will proceed to implementation.
