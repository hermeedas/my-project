# Karixo Unified Specialist Qualification — Final Report

## 1. Chosen architecture
- **Identity ≠ qualification.** `specialist_profiles.verification_status` stays the
  identity entry gate ("who you are"); a NEW per-service table
  `specialist_service_qualifications` (one row per `(specialistId, serviceId)`) is the
  atomic unit of "what you may do". Statuses: `pending / approved / rejected /
  suspended / review_required`; paths: `documented / experiential / legacy / auto`.
- **One shared engine** `src/core/trust/qualification.ts` is the ONLY place that
  derives identity state, computes initial qualifications, evaluates review evidence,
  decides offer/booking eligibility and builds public-safe summaries. All consumers
  import it — the three prior parallel implementations
  (`verificationSystem.ts`, `_lib/specialist.ts:computeVerificationLevel`,
  keyword-risk guessing) were unified/retired. No duplicate verification logic remains.
- **Risk metadata** lives in `src/db/service-risk.ts`, a deterministic classifier
  DERIVED from the canonical `taxonomy.ts` (901 services) — no parallel service list.
  `taxonomy.ts` was not modified.

## 2. Risk / verification logic
- `CATEGORY_BASE_RISK` (25 categories) → audited name-pattern rules (upward-only) →
  explicit per-slug overrides. Result: **LOW 287 / MEDIUM 455 / HIGH 130 /
  CRITICAL 29**, all 29 CRITICAL marked `requiresLicense`; `allowExperiential` is
  always false for licensed services (invariant tested).
- Fixed real classifier bugs found by auditing every rule against all 901 names:
  «سرم» matched سرمایه, «ویزیت» matched کارت ویزیت, «سم» matched مراسم/تسمه/پانسمان/
  رسمی/مجسمه/میکروسمنت, «داربست» matched مداربسته, «بارداری» matched یوگا بارداری,
  «آزمایشگاه» matched آزمایشگاه شیمی (education), dead rules (دندان/سردفتر/دارو/سلاح/
  بیمه) removed; added precise skin (تتو/میکروبلیدینگ/میکرونیدلینگ/مزوتراپی) and
  financial (فارکس/ترید) rules.
- **Rules:** LOW → identity-verified auto-approves (path `auto`, revocable). MEDIUM →
  identity + evidence + admin review. HIGH → identity + stronger evidence (references,
  work-history/portfolio/orders scale, trust ≥ 60, clean history) + admin review.
  CRITICAL → only an approved license; **experiential never bypasses a license**;
  license-scope metadata (when present) prevents a license for one service qualifying
  an unrelated service; unscoped legacy licenses stay backward-compatible.
- Enforcement: `POST /api/offers` and `POST /api/bookings` call
  `getServiceEligibility` (server-side, from DB rows — client can never self-verify);
  service-scoped marketplace filters (category/subcategory/specialty) match only
  approved qualifications; unfiltered browse/search stays identity-gated by design.

## 3. Experiential treatment
- Real evidence model (`EvidenceSnapshot`): work history, portfolio, references,
  successful-order history, trust score, completion rate, dispute/cancellation
  history, test score, approved documents. Weak evidence is rejected with the exact
  missing list (`EVIDENCE_INSUFFICIENT` + `missing[]`). No auto-approval of
  experience-only claims; MEDIUM/HIGH need admin review; CRITICAL requires a license
  regardless of experience.

## 4. Taxonomy changes
- None to `taxonomy.ts` (single source of truth preserved). New derived module
  `src/db/service-risk.ts` exports `SERVICE_RISK_PROFILES`, `RISK_BY_SLUG`,
  `TAXONOMY_RISK_STATS`, `classifyServiceRisk`, `riskLabelFa`.

## 5. UX changes
- Public profile (`/specialists/[id]` + `/api/explore/specialists/[id]`) now shows
  **server-derived badges** per claimed service: identity-verified vs
  qualified (documented / experiential / auto) vs needs-review / license-required.
  Never exposes document URLs, document numbers or PII.
- Admin specialists page: new per-specialist **qualification panel** (services,
  status, path, risk, evidence hints, review note) with approve-documented /
  approve-experiential / reject / suspend / request-review actions.
- Specialist profile update & booking-config creation auto-create qualification rows
  for new claims (LOW+identity → auto-approved; otherwise pending/review).

## 6. Integrations done
Offers (per-service gate), bookings (per-service gate), marketplace filters
(category/subcategory/specialty), public profile badges, admin list + new
`GET /api/admin/specialists/[id]/qualifications` +
`POST /api/admin/qualifications/[id]/review` (RBAC `admin.specialists.view`/`verify`,
audit via `verification_events` with `serviceId` metadata), seed refinement
(legacy + identity-approved + LOW → approved/auto, never random), `_lib/specialist.ts`
identity level delegated to the engine, `src/db/schema.ts` + migration 0031.

## 7. Migration / backward compatibility
- `drizzle/0031_service_qualifications.sql`: new table (enums, unique
  `(specialist_id, service_id)`, FKs, indexes incl. `reviewed_by`) + **safe backfill**:
  every existing `specialist_services` claim → `review_required`/`legacy` (honest
  "insufficient data"; never random). Registered in `meta/_journal.json` and the
  migrate.mjs bootstrap marker. Verified on a fresh DB (58/58 rows) and on an existing
  DB (delete-row → backfill recreates as review_required/legacy; idempotent,
  never clobbers an approved row).

## 8. Tests run (final version)
- **typecheck**: clean · **lint**: clean · **full suite: 38/38 suites green**
  (new suite 38 "Verification & Service Qualification": 93 checks — risk invariants,
  engine units, the 10 mandated scenarios incl. licensed+unrelated, expired license,
  forgery resistance (source-level + engine), service-changed-after-verification,
  migration backfill, marketplace/search/profile integration) · **build**: passed ·
  **build:e2e**: passed · **migration/seed**: idempotent, refinement deterministic ·
  **live smoke** (production + e2e builds): unqualified HIGH bid → 403
  QUALIFICATION_REQUIRED; weak admin approve → 409 EVIDENCE_INSUFFICIENT with missing
  list; strong experiential approve → success + audit row
  (`from under_review → approved`); retry → offer created; marketplace filters
  (qualified LOW only, CRITICAL injection → 0); public badges; 401 on admin/offers/
  bookings without auth.

## 9. Remaining risks / limitations
- **Browser E2E not run here** (sandbox blocks the Playwright CDN and apt mirrors;
  chromium binary can't fetch system libs). Specs exist under `e2e/` and run in CI;
  API-level integration is covered by the DB-backed suites + live smoke.
- Unscoped legacy license documents qualify any CRITICAL service (backward compat)
  until licenses carry `metadata.scope`; the engine already enforces scope when present.
- Unfiltered marketplace browse/search stays identity-gated (specialists with zero
  approved qualifications appear in "all specialists" but cannot bid/be booked and do
  not match any service filter). Deliberate, documented design choice.
- Environment note: the sandbox's embedded PostgreSQL needs `@embedded-postgres`
  (installed `--no-save`); any later `npm i` prunes it and breaks pg_trgm-backed
  updates — reinstall `npm i --no-save embedded-postgres` if that recurs.
- No commit/push/merge performed (standing rule).

## Product decisions needed
None — every open point above was decided (and is documented) within the mandate.
