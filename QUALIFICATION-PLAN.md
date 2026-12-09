# Karixo Service Qualification System — Architecture Plan

## Audit summary (what exists today)
- `specialist_profiles.verificationStatus` (profile-level) is used as the ONLY gate for
  offers, bookings, marketplace visibility, search — i.e. **identity == qualification**.
- **Three parallel verification-level implementations** exist:
  1. `core/trust/verificationSystem.ts` (BASIC/VERIFIED/PROFESSIONALLY_VERIFIED/TRUSTED, keyword risk)
  2. `app/api/_lib/specialist.ts` (basic/verified/professional, derived from docs)
  3. `core/booking/permissionSystem.ts` (new/verified/trusted, booking gating)
- Admin review route sets the level by *counting approved documents* (>=3 → VERIFIED,
  >=5 → PROFESSIONALLY_VERIFIED) — completely disconnected from taxonomy/risk.
- `specialist_services` rows are auto-synced from skills (add-only) and have **no
  per-service status**; the offers route never checks the request's service against the
  specialist's declared/qualified services (a cleaning specialist can bid on legal work).
- Risk is keyword-guessing in one place only; nothing service-scoped; no evidence model;
  no expiry/review; no per-service admin review.

## Chosen architecture
- **Identity verification** (profile-level, existing `verificationStatus` + documents) =
  the entry gate: "who you are". Unchanged semantics; kept for backward compat.
- **Service qualification** (NEW `specialist_service_qualifications` table, one row per
  `(specialistId, serviceId)`) = the atomic unit: "what you may do".
  Status: `pending | approved | rejected | suspended | review_required`.
  Path: `documented | experiential | legacy | auto`. Carries `evidenceSummary`,
  `reviewNote`, `reviewedBy`, `expiresAt` (license validity).
- **Risk profile per service** (derived in `src/db/service-risk.ts` from `taxonomy.ts` —
  the taxonomy stays the single canonical list; the classifier is a derived mirror
  like `taxonomy-seed.ts`):
  `risk: LOW | MEDIUM | HIGH | CRITICAL`, `requiresLicense`, `allowExperiential`,
  `evidenceHints`, computed deterministically (category base risk + audited name
  patterns + explicit per-slug overrides). No parallel taxonomy.
- **Shared engine** `core/trust/qualification.ts` — the ONLY place that:
  - derives identity state,
  - computes initial qualification for a (specialist, service) pair,
  - decides bid/booking eligibility,
  - builds public-safe qualification summaries.
  All consumers (offers, bookings, specialists filter, search, profiles, admin, seed)
  import from here → duplicate logic eliminated.

## Rules
- LOW: identity-verified → `approved` (path `auto`). Zero-friction, server-computed, revocable.
- MEDIUM: identity + evidence (portfolio/work-history/reference/approved certificate) →
  admin review → `approved` (`documented`/`experiential`). Until then `pending`.
- HIGH: identity + stronger evidence + admin review. Experiential allowed with
  references/orders evidence; never automatic.
- CRITICAL (`requiresLicense`): only approved license document → `approved`; experiential
  can NEVER bypass the license. Otherwise `review_required` with reason «نیاز به مجوز».
- Any status other than `approved` blocks offers/booking for that service
  (server-side, with a specific error code).
- Legacy migration: existing `specialist_services` rows → `review_required` (path
  `legacy`) in SQL migration (safe, honest); `seed-db.ts` refines via the classifier
  (legacy identity-approved + LOW → `approved`). No random approvals/rejections.

## Enforcement points
- `POST /api/offers` — keep identity gate; add per-service qualification gate
  (resolves `request.serviceId` → qualification; 403 QUALIFICATION_REQUIRED / LICENSE_REQUIRED).
- `POST /api/bookings` + booking-settings — same per-service gate.
- `/api/specialists` category/subcategory/specialty filters — only match
  `specialist_services` rows whose qualification is `approved`.
- Public surfaces (`explore/specialists/[id]`, search, sitemap) — server-derived
  badges/statuses only; never document URLs / PII.

## Admin
- New `GET /api/admin/specialists/[id]/qualifications` and
  `POST /api/admin/qualifications/[id]/review` (RBAC: admin/super_admin/moderator,
  audit trail via `verification_events` with serviceId metadata).
- Admin specialists page gains a per-specialist qualification panel
  (services, status, path, evidence summary, reason, review actions).

## Trust engine
- Kept; `verificationLevel` derivation unified through the shared engine
  (documented path → PROFESSIONALLY_VERIFIED; identity+auto → VERIFIED). No trust-score
  formula changes.

## Backward compatibility
- `verificationStatus`/`verificationLevel` columns and all existing API contracts
  remain; new fields are additive. Existing tests' static gate checks stay satisfied.

## Tests (new suite 38, `verification-qualification.test.ts`)
Risk invariants; computation unit cases; the 10 user scenarios; forged-verification
attempts; service-change-after-verification; expired license; RBAC; migration on fresh
DB; marketplace/search/profile integration.
