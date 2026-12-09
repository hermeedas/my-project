> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# PHASE COMPLETION REPORT — P3: SEARCH CONSISTENCY (DB-First)

**Status: COMPLETE & FULLY VERIFIED GREEN**
**Checkpoint:** `pre-p3-implementation` (created before any P3 change)
**Branch:** `arena/01a056e2-karixo-platform` — all work uncommitted (per standing rule: no commit/push without explicit request)

---

## 1. Scope Delivered (exactly the approved P3 GO — code-only, no migration)

| Action | File | What changed |
|---|---|---|
| **Modified** | `src/app/api/search/route.ts` | Specialist branch switched from static registry (`querySpecialists`) to DB-first `searchSpecialistsDb`. Taxonomy/geography branches intentionally unchanged (static catalogs are the single source of truth; people come from the DB). Same `SearchResult` shape, same rate-limit + `parseLimit` caps, same `relevanceScore` cross-source sort. |
| **Modified** | `src/app/sitemap.ts` | Now `async`; specialist URLs built from `getSitemapSpecialists()` (verified+active only, bounded 50k, `lastModified` from DB `updatedAt`). DB failure at build ⇒ empty specialist section (sitemap still valid). |
| **Modified** | `src/app/specialists/[id]/layout.tsx` | **Third importer discovered pre-implementation** — converted to DB-backed: `generateMetadata` uses `getSpecialistByIdDb`; JSON-LD breadcrumb/Person/ProfessionalService read from DB; `generateStaticParams` pre-renders the 20 most recent verified+active profiles (`getSitemapSpecialists({limit:20})`), failing safely to `[]`. |
| **Modified** | `src/core/utils/persianSearch.ts` | Added `buildPersianLikePattern` — query-side Persian normalization to ILIKE pattern (`%…%`), half-space/ZWJ/ZWJ+tatweel → `%`, Arabic letterforms → Persian canonical, all digit forms → ASCII, ILIKE metachars escaped. Kept `آ` literal (see §6 finding). |
| **Modified** | `src/db/seed-db.ts` | **Seed parity backfill** (gap found): inserts the curated specialists' users + profiles (`buildSpecialistSeedRows`) into PostgreSQL — approved records → `verificationStatus='approved'` + `isAvailable=true` (public), the intentionally-unverified record → `pending` (hidden). Additive; existing seed rows untouched; inside the existing `!isProd || allowTestSeed` gate. |
| **Deleted** | `src/db/specialists.ts` | Static registry (606 lines) retired — no runtime importer remains (grep-verified). |
| **New** | `src/db/specialist-seed-data.ts` | Seed-only module: the 16 curated records (moved verbatim from the registry, idents preserved), typed `SpecialistSeedRecord`, `buildSpecialistSeedRows()` mapping to `users`/`specialistProfiles` inserts. Module-load slug warning in dev. |
| **New** | `src/services/search/specialistSearch.ts` | Single DB-backed query layer: `searchSpecialistsDb` (search, `PUBLIC_SPECIALIST_CONDITIONS` = `users.isActive ∧ verificationStatus='approved' ∧ isAvailable`, Persian ILIKE, bounded), `getSitemapSpecialists` (verified+active, bounded 50k, newest-first), `getSpecialistByIdDb` (any row by id, DB-failure → `null`). Inner join users + left join provinces/cities — same shape as `/api/specialists`. |
| **New** | `src/tests/search-consistency.test.ts` | Suite 25: 44 assertions (see §4). |
| **Modified** | `src/tests/run-all.ts` | Registered suite 25 (and fixed the stale “9 suites” header comment left over from earlier phases). |

**Untouched (verified):** `src/app/api/explore/specialists/route.ts` (already DB-first, imports no registry — plan's assumption confirmed stale, no change needed), `src/core/agent/KarixoAgentCore.ts` (already DB-backed; regression-tested only), `/api/specialists` route, all P2 artifacts (`scheduler-run.ts`, Netlify functions, `netlify.toml`, migration 0028, `scheduledRuns` schema), `.env.example`, Drizzle runner, all financial/auth/RBAC files.

## 2. Dependencies

**Zero new dependencies** (code-only phase, per GO/NO-GO).

## 3. Behavior Changes

1. **Global search** (`/api/search`) specialist hits now come from PostgreSQL (verified + active + available only). A newly registered + approved specialist appears **without any code change**; unverified/inactive/unavailable profiles never surface. Taxonomy/geography results unchanged.
2. **Sitemap** now lists up to 50,000 verified+active specialist pages with real `updatedAt` freshness (previously 50 static seed pages); unverified/inactive never indexed.
3. **Specialist profile pages** (`/specialists/[id]`) metadata/JSON-LD and SSG pre-render come from the DB; unknown id still returns noindex metadata; DB failure degrades gracefully.
4. **Persian-robust matching (parity+):** half-spaced queries (`کولر گازی` with نیمفاصله) match half-spaced storage; Arabic letterforms and all digit forms in the query are normalized; `آ` preserved so `نوآزمون` finds stored `نوآزمون`.
5. **Seed parity:** the 16 previously-static specialists are now loaded into PostgreSQL by `seed-db.ts` (15 approved + 1 hidden), so dev/staging search shows the same specialists as before the cutover. Production is DB-driven by real registrations (the old registry was read in prod too — see §7).

## 4. Verification Matrix (all green)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | ✅ 0 errors |
| `npx eslint` on all 9 changed files | ✅ 0 errors |
| **New suite** `search-consistency.test.ts` | ✅ **44/44** |
| **Full suite** `npm test` (run-all, 25 suites) | ✅ **25/25 suites, 100% green** |
| **Production build** `npm run build` | ✅ 0 errors — `/specialists/[id]` now **SSG** (●) via `generateStaticParams` hitting the DB; sitemap built against live DB |
| Protected-area scan (payments/escrow/wallet/ledger/settlement/fee/contracts/plans/milestones/adjustments/reconciliation/disputes/refunds/auth/OTP/RBAC/rate-limit) | ✅ no P3 file touches any |
| Registry retirement check | ✅ `src/db/specialists.ts` deleted; 0 importers remain (only 2 comment mentions in the new files) |
| Test-DB cleanliness after run | ✅ 0 leftover P3/curated/debug rows |

### What suite 25 proves (44 checks)
- Registry retired; no runtime importer in search/sitemap/layout.
- Seed parity: 16 curated profiles, 15 approved + 1 pending, unique ids/phones, skills resolve from taxonomy, verified→`approved` mapping, `spc_001`↔`spc_016` mapping.
- Persian pattern builder semantics (half-space→`%`, Arabic letterforms, digits, metachar escaping, `آ` preserved).
- Curated specialists visible in DB search + sitemap; the unverified one never visible.
- **Acceptance:** new approved specialist found by DB search, by the live `/api/search` route (exact name + half-spaced query), appears in sitemap query + generated sitemap, resolves in metadata, and is in `generateStaticParams`; unknown id → noindex.
- Hidden specialists (pending / inactive / unavailable) never appear in DB search, sitemap, or the search API; profile-by-id still resolves (URL parity).
- Bounds: `limit` honored by service and API; sitemap bounded.
- Agent matchmaker regression: `KarixoAgentCore.parseAndSearch` still returns DB specialists.

## 5. Findings That Shaped the Implementation

1. **`/api/explore/specialists` never imported the registry** — the plan's “uses it only as a filter helper” assumption was stale; no change needed there. (Documented during discovery; no action.)
2. **`specialists/[id]/layout.tsx` was a THIRD importer** the plan didn't list — converted (otherwise the registry could not be deleted). Covered in scope above.
3. **Seed parity gap was real:** `seed-db.ts` seeded only the two dev-test specialist profiles, not the 16 curated records → backfill added (§1).
4. **Local test DB is SQL_ASCII + C collation** (`datcollate=C, enc=SQL_ASCII`; `char_length('آ')=2`): the regex (`~*` with char classes / `.`) approach cannot span multi-byte UTF-8 there and was **rejected**. The approved plan's normalize-query + ILIKE approach is byte-safe on both SQL_ASCII (local) and UTF-8 (Supabase production) and keeps trgm-GIN eligibility for the plain-substring part — this is what shipped.
5. **`آ` must stay literal in DB-side patterns:** `normalizePersian` folds `آ→ا` for in-memory both-sides comparison, but with ILIKE only the query is normalized — folding would make `نوآزمون` miss stored `نوآزمون`. `buildPersianLikePattern` uses a dedicated canonical map that keeps `آ`.
6. **Known parity limitation (pre-existing, documented in code):** a query typed without a half-space (`کولرگازی`) does not match storage with one (`کولر گازی`), because ILIKE cannot express an optional joiner. Users searching with نیمفاصله (as the UI/storage use) are fully covered; the old in-memory `matchesQuery` had the identical gap.

## 6. Security / Invariant Review

- No auth/OTP/RBAC/rate-limit code touched. Search route keeps its rate limit (60/min) and `parseLimit` cap; the new service is read-only, parameterized (Drizzle), and adds no auth surface.
- No financial code or tables touched. `getSpecialistByIdDb` returns `null` on DB error so metadata pages never 500 and never leak.
- Sitemap/metadata only expose **approved + available + active** specialists; hidden records cannot be indexed via the public surfaces.
- `seed-db.ts` change is inside the existing `!isProd || allowTestSeed` gate (no prod seeding unless explicitly allowed).

## 7. Deviations & Notes

- **No migration** (per GO/NO-GO; pg_trgm indexes already exist from migration 0022). No `.env` changes.
- **Sitemap cap raised 50 → 50,000** per plan §13 ("bounded sitemap query, e.g. 50k"); behavior is identical for current data sizes.
- **Production data note:** the old registry was read in production, so the 16 demo specialists previously appeared in prod search/sitemap. After P3, prod search/sitemap are DB-driven; those rows appear in prod only if the seed is run there (`ALLOW_TEST_SEED=true`, an ops decision) or real registrations exist. This is the intended DB-first behavior and the plan's acceptance criterion (new specialists appear without code changes).
- **Local test-DB encoding** (SQL_ASCII) is a latent infra mismatch with Supabase UTF-8; the shipped ILIKE approach is encoding-safe, so no infra change was needed for P3. (Worth a future infra ticket, not a P3 item.)

## 8. Rollback

```
git restore --source=pre-p3-implementation --staged --worktree \
  src/app/api/search/route.ts src/app/sitemap.ts 'src/app/specialists/[id]/layout.tsx' \
  src/core/utils/persianSearch.ts src/db/seed-db.ts src/tests/run-all.ts
git restore --source=pre-p3-implementation src/db/specialists.ts   # restores deleted registry
rm -f src/db/specialist-seed-data.ts src/services/search/specialistSearch.ts \
      src/tests/search-consistency.test.ts
```
Then re-run typecheck/tests/build. (Nothing was committed; `pre-p3-implementation` == `HEAD` == `11fee832`.)

## 9. Git Summary (P3-only, vs `pre-p3-implementation`)

```
7 files changed, 131 insertions(+), 631 deletions(-)   [modified + deleted]
+ 3 new files: specialist-seed-data.ts (440), specialistSearch.ts (213), search-consistency.test.ts (375)
```

## 10. Verdict for Next Phase

**✅ GO — P5 (Sentry error monitoring, errors-only).** P3 is complete, minimal, and 100% verified. No blockers. Recommend the usual staging-first deploy review, then proceed to P5 per the approved order (P2 → P3 → P5 → P4 → P1 → P6/P7 → P8/P9/P10).
