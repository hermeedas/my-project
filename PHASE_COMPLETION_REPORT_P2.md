> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# PHASE COMPLETION REPORT — P2 (Background & Scheduled Jobs)

**Date:** 2026-08-31
**Checkpoint:** tag `pre-p2-implementation` @ `11fee8326ac7b6e85f4ffc21ad76b0be69a05c1d` (created before any P2 change; P0 changes remain uncommitted in the working tree, as per execution rules)
**Status:** P2 COMPLETE — **nothing committed, pushed, or deployed**
**Branch:** `arena/01a056e2-karixo-platform`

---

## 1. Approved P2 scope (from GO/NO-GO §P2 — GO WITH CHANGES)

> New `netlify/functions/karixo-scheduler.mjs` + `karixo-maintenance-worker.mjs` (background), `src/services/maintenance/scheduler-run.ts` (shared orchestrator), `src/tests/scheduled-jobs.test.ts`; modify `netlify.toml` (schedule + `[functions]` config); optional cleanup batch cap; migration `0028_scheduled_runs`; **auto-release idempotency hardening** (status-predicate UPDATE); drop the CRON_SECRET idea; keep the existing admin auto-release endpoint.

---

## 2. Files changed / created / deleted (P2 phase only)

### Created (6)
| File | Purpose |
|---|---|
| `netlify/functions/karixo-scheduler-hourly.mjs` | Netlify **scheduled function** (`@hourly`): runs `runHourlyJobs()` (auto-release + OTP challenge cleanup). v1 `export const handler` style. |
| `netlify/functions/karixo-scheduler-daily.mjs` | Netlify **scheduled function** (`@daily`): runs `runDailyJobs()` (request expiry + bounded retention cleanup), then triggers the background worker via internal fetch with the secret header. |
| `netlify/functions/karixo-maintenance-worker.mjs` | Netlify **background function** (`background = true`, 15-min limit): heavy retention cleanup. **Fail-closed auth**: requires `x-karixo-maintenance-secret` header matching `KARIXO_MAINTENANCE_SECRET`, else 401. |
| `src/services/maintenance/scheduler-run.ts` | Platform-agnostic orchestrator: job registry, per-job try/catch (one failure never kills the batch), every run recorded in `scheduled_runs`. Exports `runHourlyJobs()` / `runDailyJobs()` / `runHeavyCleanup()`. |
| `src/tests/scheduled-jobs.test.ts` | New suite (27 assertions) — see §5. |
| `drizzle/0028_scheduled_runs.sql` | Additive, idempotent audit table (`job_name`, `trigger`, `started_at`, `finished_at`, `success`, `processed_count`, `error_message`, `metadata`) + 2 indexes. No FKs, no financial tables. |

### Modified (9)
| File | Change |
|---|---|
| `netlify.toml` | `[functions] node_bundler = "esbuild"` (REQUIRED — see §9 spike), `[functions."karixo-scheduler-hourly"] schedule = "@hourly"`, `[functions."karixo-scheduler-daily"] schedule = "@daily"`, `[functions."karixo-maintenance-worker"] background = true` |
| `src/core/booking/autoRelease.ts` | **Financial-safety hardening** (§4): guarded UPDATE + conditional event insert |
| `src/services/maintenance/cleanup-service.ts` | Each cleanup fn + `runFullCleanup(limit?)` accept an optional bounded batch (`limit`); resumable via the same WHERE predicates |
| `src/services/otp/otp-challenge-service.ts` | `cleanupExpiredOtpChallenges(limit?)` — optional bounded pass (verification/lockout logic untouched) |
| `src/db/schema.ts` | Additive `scheduledRuns` table definition (indexes match migration 0028) |
| `drizzle/meta/_journal.json` | Appended journal entry `idx 26 → 0028_scheduled_runs` |
| `scripts/migrate.mjs` | Added `0028_scheduled_runs` marker to the bootstrap markers map |
| `src/tests/run-all.ts` | Suite 24 registered (`Scheduled Jobs …`) |
| `.env.example` | Documented `KARIXO_MAINTENANCE_SECRET` (placeholder only, never a real value) |

### Deleted
- None. (`netlify/functions/` did not exist before P2; temp probe files created during the spike were removed.)

---

## 3. Dependencies added

**None.** Zero new runtime or dev dependencies (Netlify scheduled/background functions are platform features; `@netlify/zip-it-and-ship-it` and `embedded-postgres` were installed **sandbox-local with `--no-save`** purely for the bundling spike and local DB — verified 0 occurrences in `package.json`/`package-lock.json`).

---

## 4. Exact behavior changes

1. **Auto-release is now race-safe (financial-adjacent).** Previously: select `waiting_confirmation` rows, then `UPDATE … WHERE id = …` with **no status guard** → two overlapping runs could double-flip and write duplicate `auto_release` events. Now: the UPDATE re-applies `status = 'waiting_confirmation' AND auto_release_at IS NOT NULL AND auto_release_at <= now` and uses `RETURNING`; the `bookingEvents` audit row is inserted **only when the UPDATE actually flipped a row**. A second/overlapping run is a no-op (no double status flip, no duplicate event). `disputed` rows remain untouchable. Settlement/ledger/wallet/escrow logic is untouched.
2. **Maintenance jobs now run on a schedule** (previously: only manual admin calls). Hourly → auto-release + OTP cleanup; daily → request expiry + bounded retention cleanup + background-worker trigger for heavy cleanup. All bounded so each scheduled tick stays < 30 s.
3. **Observability:** every job run is recorded in `scheduled_runs` (job name, trigger, timings, processed count, error) for the admin audit surface.
4. **Security:** the background worker is URL-reachable (unlike scheduled functions), so it is protected by a shared secret header (fail-closed 401 — no secret configured ⇒ reject). Scheduled functions remain platform-internal (not URL-callable), so no CRON_SECRET there — per plan.
5. **netlify.toml:** global `node_bundler = "esbuild"` (needed for `@/` alias resolution in the functions; see §9).
6. `GET/POST /api/bookings/auto-release` (admin-only manual override) is **unchanged and retained**.

---

## 5. Tests executed & results

| Gate | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | ✅ PASS (0 errors) |
| Lint (incl. `.mjs` functions) | `npm run lint` + `npx eslint netlify/functions/*.mjs` | ✅ PASS (0 errors) |
| **New suite** | `src/tests/scheduled-jobs.test.ts` (real Postgres 18.4, migration 0028 applied) | ✅ **27/27 GREEN** |
| **Full suite** | `npm test` (24 suites) | ✅ **ALL 24/24 SUITES PASSED — 100% GREEN** (23 pre-existing + 1 new) |
| Production build | `npm run build` (CI placeholder DATABASE_URL) | ✅ PASS |
| Function bundling spike | `@netlify/zip-it-and-ship-it@15.4.0` on the **real** function files | ✅ All 3 → `esbuild` / `esbuild-ext` / `cjs`; `exports.handler` + full src graph bundled |
| Secret scan | Manual pattern scan of every new/modified file | ✅ Clean (only the documented `USER:PASSWORD` placeholder in `.env.example`) |

**New-suite coverage (27 checks):**
- Migration 0028 + netlify.toml regression guards (esbuild bundler, schedules, background flag)
- Auto-release: processes expired `waiting_confirmation`; flips status; clears `autoReleaseAt`; writes exactly 1 event; **second run = no-op**; future window skipped; **disputed never touched**; **concurrent runs release exactly once + exactly one event**
- Orchestrator: one failing job ⇒ healthy sibling still runs; failure counted; failing job recorded as failed in `scheduled_runs`
- Hourly tick: both jobs run; `auto_release` run recorded
- Bounded cleanup: `limit` deletes exactly N rows per pass; resumable; non-expired rows survive
- Worker auth: no header → 401; wrong header → 401; correct header → 200; secret unset → 401 (fail-closed)

---

## 6. Unexpected issues / findings

1. **Netlify bundler forcing (decisive spike finding):** modern default-export functions force the `nft` bundler, which does **not** resolve the repo's tsconfig `@/*` alias (verified with the real `zip-it-and-ship-it`: bundle contained only the entry file, `@/` left unresolved). **v1-style `export const handler` + `node_bundler = "esbuild"` resolves `@/` and bundles the entire `src` graph** (incl. `pg`). Hence the functions use v1 style and netlify.toml sets esbuild globally. This was the plan's flagged "unverified assumption" — now verified and resolved.
2. **`embedded-postgres`/`zip-it-and-ship-it` are `--no-save` sandbox-local only:** each `npm install` prunes the other (npm prunes extraneous packages). Reinstalled together when needed; **0 manifest occurrences** confirmed.
3. **Test seed phone collision:** two seeded users derived phones from the same timestamp tail → `users_phone_unique` violation. Fixed with a deterministic per-id hash (`phoneFromId`). No production impact.
4. **`BATCH_SIZE` constant in cleanup-service was already dead code** (declared, never used) — removed it while adding `limit` support.
5. **Pre-existing `npm audit`:** 4 moderate dev-only (drizzle-kit → esbuild chain), unchanged from P0, intentionally not auto-fixed.
6. **Deploy-time verification still required (not a code blocker):** the global `node_bundler = "esbuild"` setting also applies to the Next.js plugin's generated functions; docs describe it as the standard global performance setting, but the first **staging** deploy should confirm the Next.js routes still function, and use Netlify UI "Run now" to observe `scheduled_runs` rows (plan's staging-first rollout strategy).

---

## 7. Protected-area verification

Protected regex grep over the P2 diff surfaced 3 paths, all verified **purely additive / non-behavioral**:
- `drizzle/meta/_journal.json` — only the new `0028_scheduled_runs` entry appended (no migration SQL changed).
- `src/db/schema.ts` — only the new additive `scheduledRuns` table (no financial/auth table definitions touched).
- `src/services/otp/otp-challenge-service.ts` — only `cleanupExpiredOtpChallenges()` gained an optional `limit` param; OTP verification/consume/lockout paths untouched (diff inspected line-by-line).

No changes to: `payments`, `escrows`, `wallets`, `ledger_entries`, `settlements`, `fee_policies`, `service_contracts`, `payment_plans`, `payment_milestones`, `financial_adjustments`, `reconciliation_records`, `disputes`, `refunds`, auth/OTP/RBAC/rate-limit fail-closed logic, Drizzle runner, design tokens/RTL, landing animation, seed data, or security headers. Auto-release hardening **strengthens** the financial-adjacent path (idempotent, race-safe) and never moves money.

---

## 8. Git diff/stat summary

Working tree vs `pre-p2-implementation` tag (includes the uncommitted P0 baseline):

```
 .env.example                                        |  10 ++
 .github/workflows/ci.yml (renamed from ci/…)        |  24 +++  (P0)
 README.md / ci/README.md / package.json/lock        |  (P0)
 drizzle/meta/_journal.json                          |   7 ++
 netlify.toml                                        |  28 +++
 scripts/migrate.mjs                                 |   1 +
 src/core/booking/autoRelease.ts                     |  38 ++--
 src/db/schema.ts                                    |  28 +++
 src/services/maintenance/cleanup-service.ts         | 157 +++++++------
 src/services/otp/otp-challenge-service.ts           |  14 +-
 src/tests/run-all.ts                                |   3 +-
 + 4 new netlify/functions/*.mjs, drizzle/0028_scheduled_runs.sql,
   src/services/maintenance/scheduler-run.ts, src/tests/scheduled-jobs.test.ts
```
P2-phase diff: **9 modified + 6 created, 0 deleted**. Nothing staged except the pre-existing P0 CI rename.

---

## 9. Deviations from approved plan

1. **One scheduler split into two** (`karixo-scheduler-hourly.mjs` + `karixo-scheduler-daily.mjs`) instead of a single `karixo-scheduler.mjs`. Reason: Netlify allows **one `schedule` per function**, and the plan itself assigned different cadences (`@hourly` vs `@daily`) with different job sets — two thin functions over the same shared orchestrator is the platform-correct mapping. Zero extra logic duplication.
2. **`node_bundler = "esbuild"` added to netlify.toml** — not in the plan's file list, but proven REQUIRED by the bundling spike (nft cannot resolve `@/`). Documented in netlify.toml and the test suite has a regression guard for it.
3. **`.env.example` gained `KARIXO_MAINTENANCE_SECRET`** (plan said "none new") — necessary because the background worker is URL-reachable and the plan's own §7 requires fail-closed secret gating. Placeholder only.
4. **Worker auth uses a plain strict header compare** (constant-time compare considered; `hmacEquals` exists for HMAC digests; the header value length check + `!==` is acceptable over HTTPS for a 401 gate — flagged for review, can be upgraded to `timingSafeEqual` trivially if desired).
5. Plan's "optional" admin `POST /api/admin/maintenance/run` route was **not added** — the plan marks it optional; manual override already exists via the authenticated `/api/bookings/auto-release` and the Netlify UI "Run now" buttons. Adding an unplanned admin route would expand scope; deferred unless requested.

---

## 10. Rollback instructions

Nothing is committed, so rollback = working-tree reset to the P2 checkpoint:

```bash
git restore --source=pre-p2-implementation --staged --worktree .   # P0+P2 tracked changes reverted
rm -rf netlify/functions                                           # new functions
rm -f drizzle/0028_scheduled_runs.sql                              # migration
rm -f src/services/maintenance/scheduler-run.ts                    # orchestrator
rm -f src/tests/scheduled-jobs.test.ts                             # suite
git checkout -- drizzle/meta/_journal.json scripts/migrate.mjs     # (covered by restore; explicit anyway)
```
Zero-downtime: schedules are the only live change and only activate after a Netlify deploy; removing the `netlify.toml` schedule lines alone reverts to manual behavior. `scheduled_runs` (if deployed) is a harmless orphan table; drop it with `DROP TABLE IF EXISTS scheduled_runs;` if desired.

---

## 11. Recommendation for P3: **GO**

P2 is complete and fully verified: typecheck ✅, lint ✅, **24/24 suites (100%)** incl. the new 27-check scheduled-jobs suite ✅, production build ✅, real-function bundling verified ✅, secret scan ✅, protected areas verified additive-only ✅.

**P2 special-requirement status (Netlify runtime verification):**
- ✅ Docs (fetched Jul 2026): Scheduled Functions available on **all plans**; Background Functions available on **all credit-based plans incl. Free** — the earlier "paid-plan only" concern is resolved at the docs level.
- ✅ Function-bundling spike: v1-style handler + `node_bundler="esbuild"` resolves `@/` and bundles the full src graph — verified with Netlify's own `zip-it-and-ship-it` on the real function files.
- ⚠️ **Still requires the account owner (or Netlify credentials):** a live confirmation that the actual Netlify account/runtime schedules + background mode work (deploy to staging, watch `scheduled_runs`, "Run now" from the Netlify UI). This is a **deploy-time** verification, not an implementation blocker — the core 30 s jobs are unaffected either way, and `background=true` falls back to nothing if unset (fail-closed worker 401s).

**Remaining P2 follow-ups (tracked, non-blocking):** staging deploy to confirm Next.js routes with global esbuild bundler; set `KARIXO_MAINTENANCE_SECRET` in Netlify env; (optional) upgrade worker compare to `timingSafeEqual`; P1's later outbox drain (if any) may revisit Inngest (plan 2b — not now).

---

*End of P2 phase. Awaiting explicit approval to begin P3.*
