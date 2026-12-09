> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# Karixo vs World-Class Open Source — Forensic Benchmark Report

**Date:** 2026-08-31
**Scope:** Full-platform benchmark of the Karixo codebase against the most mature open-source projects per subsystem
**Method:** (1) read-only forensic audit of the Karixo implementation (547 files, 60+ DB tables, 108 API routes, 23 test suites); (2) research of architecture/patterns of ~25 benchmark repositories — judged by architecture and engineering practice, not star count; (3) per-subsystem gap analysis, severity ranking, and change recommendations
**Constraint honored:** No code was installed, modified, refactored, deleted, or replaced. This report ends with recommendations awaiting explicit approval.

---

## 0. Executive Summary

Karixo is far stronger than its star count (zero — it is private) would suggest. Its financial architecture — **non-custodial, append-only ledger, server-derived amounts, fail-closed production providers, idempotent webhooks, dispute-blocks-settlement** — is objectively ahead of what Medusa or Saleor ship by default for a marketplace, and the audit/test discipline (23 suites incl. a route-scan invariant test) is unusual for any project. The engineering is genuinely mature.

The highest-leverage gaps are not in the financial core — they are in **plumbing and platform infrastructure**:

1. **No real-time layer** (chat WebSocket is a mock; UI polls). A services marketplace with escrow, settlement and dispute events needs realtime delivery. **(Critical)**
2. **No background job/scheduler infrastructure** — auto-release, request expiry, OTP/session cleanup are admin-triggered endpoints or dead code. Industry standard is a worker + scheduler (Saleor runs Celery worker + Celery Beat; Medusa v2 has a workflow engine). **(Critical)**
3. **Search is split-brain** — the global search and AI agent read a *static, seeded* specialist registry while the browse page queries Postgres; the two diverge the moment real specialists register. **(High)**
4. **No caching strategy** — every API response is `no-store`, no ISR/Redis, no client-side server-state cache (custom `fetch` wrapper re-fetches everything). **(High)**
5. **No E2E tests** — 23 unit/integration suites but zero browser tests on the flows that matter (auth, payment, booking). **(High)**
6. **No observability** — console logs + a `POST /api/logs` sink; no Sentry/OTel/SigNoz, no tracing. **(High)**
7. **Hand-rolled a11y-critical primitives** (Modal, Select, Drawer, Tabs) instead of Radix/shadcn patterns — a real screen-reader/keyboard risk, despite a genuine effort (aria-label codemods, focus styles, 44px targets). **(High)**

Everything in the financial core, the provider abstraction, the OTP security posture, the state-machine discipline, and the Persian-first RTL experience should **not** be replaced. Recommended adoption is **selective and additive** — patterns, not rewrites.

---

## 1. Current Architecture (as audited)

| Layer | Current Karixo |
|---|---|
| **Frontend** | Next.js 16 App Router, React 19, TypeScript 5.9, Tailwind v4, custom design tokens (`globals.css` `@theme`), framer-motion + Lenis, Vazirmatn font |
| **Backend** | Next.js Route Handlers (`src/app/api`, 108 routes), serverless on Netlify (`@netlify/plugin-nextjs`) |
| **Database** | PostgreSQL (Supabase pooler) via Drizzle ORM; 60+ tables, 26 SQL migrations in `drizzle/`, deploy-time `scripts/migrate.mjs` (fails build on schema drift) |
| **Auth** | Custom OTP (Melipayamak SMS), HMAC-digested challenges in `otp_challenges`, SHA-256-hashed session tokens, HttpOnly cookies, sessions table, enumeration-safe responses, rate limiting + backoff |
| **RBAC** | Static permission matrix in `src/core/auth/rbac.ts` (8 roles × 38 permissions), staff-access guards per route |
| **State machines** | Hand-rolled pure transition tables: payment, booking, request, escrow, settlement (`src/core/finance`, `src/core/booking`) |
| **Payments** | Gateway abstraction (ZarinPal / Zibal / Mock / Fail-Closed), server-derived amounts, provider verify + amount match, idempotent confirm, HMAC webhook (secret required in production), rate-limited webhook |
| **Ledger / wallet** | Append-only `ledger_entries` (single-entry, credit/debit + account codes), `wallets` as a derived cache recomputed from `SUM(ledger)` — **never** `balance += n`; `setBalance()` throws |
| **Escrow** | Escrow rows track protected payments; settlement requires staff `approve`; open disputes block settlement; specialist cannot self-release |
| **Realtime** | Mock WebSocket (`wsService.ts`) + REST polling; DB-persisted messages |
| **Notifications** | In-app, DB-persisted (polling), no push/email/SMS channels beyond OTP |
| **Search** | DB-first specialist search (`/api/specialists`, `/api/explore/specialists`); **but** global `/api/search` + AI agent use static `src/db/specialists.ts` seed array and in-memory taxonomy matching |
| **AI** | Rule-based Persian intent engine + optional frontier LLM (OpenRouter/Groq/OpenAI/DeepSeek/Anthropic) with tool calling, domain-guarded system prompt, audit logs |
| **Rate limiting** | Memory (dev) / Postgres (production) / Upstash Redis, fail-closed when durable backend fails |
| **Storage** | Provider abstraction: Mock / Supabase Storage, magic-byte validation, 4 buckets (3 public, 1 private KYC), signed URLs |
| **Observability** | Custom `loggerService` (console + `POST /api/logs`), admin SQL dashboards |
| **Analytics** | Cloudflare Web Analytics (browser) + custom in-app events + DB-backed admin analytics |
| **SEO** | Metadata API, `sitemap.ts`, `robots.ts`, OG/Twitter images, JSON-LD, canonical, per-service slugs |
| **PWA** | Manifest, install prompt, RTL `fa` |
| **Testing** | 23 `node:assert`-based suites run via tsx against real Postgres in CI (GitHub Actions); route-invariant scanner test |
| **CI/CD** | GitHub Actions (typecheck/lint/build/test w/ Postgres service) → Netlify deploy; migrations run pre-build |
| **Docs** | 15+ root-level audit reports, `docs/` (booking, trust, api-contracts, backup-recovery, ci-cd) |

### Codebase facts observed
- `package.json` name is still `nextjs-postgresql-template` (cosmetic debt).
- 60+ tables incl. `roles`/`permissions`/`rolePermissions`/`systemUsers` (a parallel, DB-backed RBAC layer) alongside the static TS matrix — two RBAC sources of truth.
- `netlify.toml` runs migrations before build; `next.config.ts` ships a documented CSP + security headers, AVIF/WebP, and `no-store` on all `/api/*`.
- Auto-release / expiry / cleanup services exist as functions but have **no scheduler**; `/api/bookings/auto-release` is an admin-triggered endpoint.
- Chat README claims "Real-time Chat" — implementation is polling over REST (documentation vs. reality mismatch).

---

## 2. Benchmark Universe (repositories studied)

| Project | Benchmark target | Why it matters here |
|---|---|---|
| [medusajs/medusa](https://github.com/medusajs/medusa) (MIT) | Commerce backend architecture, workflows, payment modules | v2 decoupled modules + durable workflow engine + scheduled jobs + Link Modules; the reference for commerce domain modeling in TS |
| [saleor/saleor](https://github.com/saleor/saleor) (BSD-3) | Commerce/marketplace backend, worker architecture | GraphQL-native core + separate **API / Worker (Celery) / Scheduler (Celery Beat)** processes + 160+ webhooks; production reference for separating background work |
| [calcom/cal.com](https://github.com/calcom/cal.com) → **Cal.diy** (MIT) | Booking/scheduling engine, availability, conflict handling | Went closed-source Apr 2026; OSS continuation is Cal.diy. Reference for slot generation, reservation/race-condition handling, Redis caching of availability |
| [statelyai/xstate](https://github.com/statelyai/xstate) (MIT) | State-machine library vs hand-rolled tables | The gold standard, but community consensus (research) is it is overkill for API-driven CRUD; Karixo's pure transition tables are the right shape already |
| [TanStack/query](https://github.com/TanStack/query) (MIT) | Client server-state caching | `staleTime`/`gcTime`, dedup, optimistic updates, prefetch+hydrate with App Router; the missing layer in Karixo's `apiService` |
| [shadcn-ui/ui](https://github.com/shadcn-ui/ui) (MIT) + [radix-ui/primitives](https://github.com/radix-ui/primitives) (MIT) | UI component & a11y foundation | Radix = WAI-ARIA primitives (dialog, select, tabs, drawer); shadcn = copy-paste Tailwind styling on top. Karixo hand-rolls these; a11y risk |
| [centrifugal/centrifugo](https://github.com/centrifugal/centrifugo) (Apache-2.0) | Realtime delivery (chat, presence, notifications) | Self-hosted PUB/SUB, WebSocket/SSE, JWT auth, history/recovery, Redis/Postgres/NATS scale-out; alternative: Supabase Realtime (already in stack) |
| [socketio/socket.io](https://github.com/socketio/socket.io) (MIT) | Realtime framework (Node) | Most-adopted Node realtime; heavier coupling than Centrifugo; best-effort delivery |
| [meilisearch/meilisearch](https://github.com/meilisearch/meilisearch) (MIT) | Typo-tolerant instant search | Rust, sub-50ms, simplest DX, self-hostable; leader in dev-friendly search |
| [typesense/typesense](https://github.com/typesense/typesense) (GPL-3) | Typo-tolerant search, more control | C++, fastest benchmarked; more config; both beat hand-rolled ILIKE |
| [paradigmxyz/pg_search](https://github.com/paradedb/paradedb) (PostgreSQL) + native `pg_trgm`/FTS | Search inside Postgres | Zero new service; Karixo already added pg_trgm; Persian stemmer/config needs care |
| [TaskforceAI/bullmq](https://github.com/taskforcesh/bullmq) (MIT) | Redis job queue | Production standard for Node queues (1M+ weekly downloads) |
| [inngest/inngest](https://github.com/inngest/inngest) (source-available OSS) | Durable serverless workflows + cron | Runs natively on Vercel/Netlify; step-level retries, crons, events — best fit for Karixo's serverless deployment |
| [triggerdotdev/trigger.dev](https://github.com/triggerdotdev/trigger.dev) (Apache-2.0) | Long-running TS tasks, AI workflows | OSS, self-hostable, PostgreSQL-backed |
| [better-auth/better-auth](https://github.com/better-auth/better-auth) (MIT) | Type-safe self-hosted auth | Plugin: 2FA, SSO, orgs; DB sessions with rotation; the 2026 default for "own your auth" in TS |
| [nextauthjs/next-auth](https://github.com/nextauthjs/next-auth) (ISC) | Auth.js v5 | ~2.5M weekly downloads; App Router; OAuth breadth; maintainers now point new projects to Better Auth |
| [casbin/casbin](https://github.com/casbin/casbin) (Apache-2.0) | Policy-based authorization | Model/per-policy file RBAC/ABAC; heavier than Karixo needs today |
| [zenstackhq/zenstack](https://github.com/zenstackhq/zenstack) (MIT) | Access-policy layer over Prisma | Policy-as-code; ties to Prisma (Karixo uses Drizzle) |
| PostgreSQL **RLS** | DB-enforced row isolation | Defense-in-depth for multi-tenant marketplaces; fail-closed by default (returns 0 rows on missing context) |
| [tigerbeetle/tigerbeetle](https://github.com/tigerbeetle/tigerbeetle) (Apache-2.0) | Purpose-built double-entry ledger | Native debit/credit, atomic transfers, balance flags at DB level; ~14× transfer throughput vs Postgres; **ledger accelerator, not a general DB** |
| [posthog/posthog](https://github.com/PostHog/posthog) (MIT, OSS core) | Product analytics + error tracking + flags | 100k errors/mo free, self-hostable, session replay; bundles analytics+errors+flags |
| [getsentry/sentry](https://github.com/getsentry/sentry) (FSL) | Error monitoring | The safe default; heavy self-host (Kafka/ClickHouse); GlitchTip (MIT) is a lightweight drop-in |
| [sigp/signoz](https://github.com/SigNoz/signoz) (Apache-2.0) | OTel-native observability (traces/metrics/logs) | OTel standard; heavier ops |
| [microsoft/playwright](https://github.com/microsoft/playwright) (Apache-2.0) | E2E browser tests | The 2026 E2E standard (6M weekly downloads); tracing, sharding, visual regression |
| [vitest-dev/vitest](https://github.com/vitest-dev/vitest) (MIT) | Unit/component testing | Vite-native, fastest; Karixo currently uses `node:assert` + tsx (works, but no watch/component rendering) |
| [pmndrs/react-three-fiber](https://github.com/pmndrs/react-three-fiber) (MIT) + drei | 3D in React | The 3D standard; bundle/GPU cost — Karixo's canvas frame-sequence approach is often the *better* choice for a marketplace |
| [motiondivision/motion](https://github.com/motiondivision/motion) (MIT, ex-framer-motion) + [darkroomengineering/lenis](https://github.com/darkroomengineering/lenis) (MIT) | Animation | Karixo already uses both — appropriate |
| [amannn/next-intl](https://github.com/amannn/next-intl) (MIT) | i18n/RTL for App Router | ~2KB, RTL-native; only needed if Karixo expands beyond Persian |
| [remorses/drizzle-orm](https://github.com/drizzle-team/drizzle-orm) (Apache-2.0) | ORM (already in use) | Correct choice vs Prisma for SQL-first TS; no change |
| [refinedev/refine](https://github.com/refinedev/refine) (MIT) | Admin panel framework | B2B CRUD panels; alternative to more custom admin code |
| [marmelab/react-admin](https://github.com/marmelab/react-admin) (MIT) | Admin panel framework | Same category |

---

## 3. Findings per Subsystem

Format per subsystem: **Current** → **Benchmark** → **Verdict** → **Gaps** → **Recommendation** (Risk | Priority).

---

### 3.1 Frontend framework & rendering
- **Current:** Next.js 16 App Router, React 19, RSC usage, metadata API, error/global-error/not-found boundaries, PWA manifest.
- **Benchmark:** Next.js is the benchmark. Medusa/Saleor ship no frontend (headless) — they expect a Next.js storefront.
- **Verdict:** Already world-class; nothing to adopt here.
- **Gaps:** Public pages (services, landing) are not using ISR/`unstable_cache`/`cacheComponents`; everything is dynamic-by-default. No `middleware.ts` (so no edge route protection, though this is a documented deliberate CSP tradeoff).
- **Recommendation:** Adopt Next.js cache profiles (`cacheLife`/`cacheTag`) for public catalog pages and sitemap-able content; keep dashboards dynamic. *(Low risk | Medium)*

### 3.2 UI component layer & design system
- **Current:** 33 hand-rolled `src/components/ui/*` components (Button, Input, Modal, Drawer, Tabs, Select, Toast, Pagination, OtpInput…), Tailwind v4 tokens, RTL, Vazirmatn, framer-motion + Lenis, canvas frame sequences.
- **Benchmark:** shadcn/ui (~1.5M weekly downloads) + Radix primitives (~4M): WAI-ARIA-compliant dialog/combobox/listbox patterns, focus traps, keyboard nav, escape dismissal, screen-reader announcements — for free.
- **Verdict:** The visual layer is strong; the *behavior* layer of Modal/Select/Drawer/Tabs is hand-rolled and is the single biggest a11y exposure. Radix exists precisely because these five behaviors are the hard 5% (focus trap, roving tabindex, aria-modal, portal/hydration boundaries, scroll lock).
- **Gaps:** No focus-trap/restore guarantee in Modal/Drawer; Select/Tabs likely lack roving-tabindex + ARIA combobox/listbox; no component tests; no keyboard-only QA; no visual regression.
- **Recommendation:** Do **not** restyle the design system. Swap the *behavior* of the a11y-critical primitives for Radix (Dialog, Select, Tabs, DropdownMenu, Toast) and keep the Tailwind styling — this is literally the shadcn pattern, adopted selectively. Add `eslint-plugin-jsx-a11y` + axe-core in tests. *(Low–Medium risk; mostly additive | High)*

### 3.3 Client data fetching & server state
- **Current:** Custom `apiService` (fetch wrapper with timeout, error normalization) + per-page `useEffect` fetches; no cache, no dedup, no optimistic updates, no retry, no background refetch; `NEXT_PUBLIC_USE_MOCK_API` flag.
- **Benchmark:** TanStack Query v5 — cache w/ `staleTime`/`gcTime`, request dedup, exponential retry, optimistic mutations, prefetch+dehydrate/hydrate with App Router (official Next.js guidance), plus `useSuspenseQuery`. tRPC's client wraps TanStack Query for the same reason.
- **Verdict:** `apiService` is a fine thin client; it is missing an entire layer (server-state cache) that every mature Next.js app standardizes on.
- **Gaps:** Repeated identical requests; no stale-while-revalidate on dashboards; loading flicker; no optimistic UI on offers/payments/favorites.
- **Recommendation:** Introduce TanStack Query in the client-heavy surfaces (client/specialist dashboards, chat, notifications) as an additive layer *over* `apiService` (keep the error normalization). *(Low risk, additive | High)*

### 3.4 Backend/API architecture
- **Current:** 108 Next.js Route Handlers; shared `_lib/` (session, authorization, rate-limit, payments, notify, activity, pagination); provider abstraction; zod used in parts; `docs/api-contracts.md` manual.
- **Benchmark:** Medusa v2: decoupled modules + workflow engine + Link Modules. Saleor: GraphQL-native + webhook event layer (160+ webhooks). Cal.diy: tRPC routers with zod input schemas.
- **Verdict:** For a single deployable app, Route Handlers + shared libs are appropriate and clean. The separation is good (route = thin HTTP + orchestration, `_lib/` = domain ops).
- **Gaps:** No generated/validated API contract (manual docs drift); no typed RPC (tRPC) — REST is fine for public/SEO surfaces; response envelope inconsistent (`{success,data}` vs `{error,message}`) — handled by `normalizeNotifications`-style shims, a smell; `package.json` still `nextjs-postgresql-template`.
- **Recommendation:** Standardize the response envelope; generate OpenAPI from zod schemas (or adopt tRPC for internal dashboards later); rename package. *(Low risk | Medium)*

### 3.5 Marketplace & commerce domain model
- **Current:** Requests→Offers→Contract (fee snapshot)→Payment Policy→Payment→Escrow→Delivery→Settlement→Review; categories/services/specialistServices; bookings; availability engine; cancellation policies; disputes; appeals; reports; trust badges.
- **Benchmark:** Medusa v2 commerce modules (cart/order/payment/fulfillment/inventory) with module boundaries and durable workflows; Saleor channels/warehouses/promotions.
- **Verdict:** Karixo's domain model is *more* marketplace-specific and better suited to its use case than Medusa/Saleor (which are catalog+order engines). Contract snapshots, fee-policy versioning, milestone/post-completion policies are ahead of both.
- **Gaps:** No true "outbox/event" layer — domain events are implicit (notification + activity written inline); no workflow compensation (a failed settlement mid-chain leaves manual reconciliation — mitigated by `reconciliation-records`); no quote/estimate history beyond AI.
- **Recommendation:** Introduce a lightweight **transactional outbox** (write domain events in the same DB transaction; a worker dispatches them) — this is the Medusa/Saleor event pattern and unlocks realtime + notifications + analytics without new services. *(Medium risk — touches money paths; do behind financial tests | High)*

### 3.6 Booking & scheduling
- **Current:** Booking state machine (18 statuses, 20 actions, role+permission-gated), availability engine, booking settings, customer-confirmation window, auto-release, no-show, cancellation policy, deposit system.
- **Benchmark:** Cal.com/Cal.diy: `AvailableSlotsService` with schedule repos, busy-times aggregation, booking limits, **temporary slot reservation to prevent double-booking**, Redis caching of slots. (Cal.com went closed-source Apr 2026; Cal.diy is the MIT continuation.)
- **Verdict:** The state machine is mature (comparable to Cal.com's workflow discipline). The **slot reservation/race-condition** handling is the gap — Cal.com reserves a slot in DB when a user selects it, releasing on expiry; Karixo's availability engine should be checked for double-booking under concurrency (there is a `concurrency-safety.test.ts` — verify it covers slot grabs, not just row locks).
- **Gaps:** No slot reservation lease; no timezone/DST model (Iran has DST transitions; Jalali calendar adds complexity — check booking settings for tz); availability likely not cached; no recurrence.
- **Recommendation:** Adopt Cal.diy's *pattern*: lease/reservation rows with TTL for selected slots; add timezone to availability; cache computed slots (Redis) with invalidation on booking. *(Medium risk | High)*

### 3.7 Payments & gateway abstraction
- **Current:** ZarinPal/Zibal/Mock/FailClosed providers; server-derived amounts; provider verify + amount/currency match; idempotent `confirmPaymentForRequest`; HMAC webhook (secret mandatory in prod); webhook rate limit; `payment_attempts`; payment state machine; refund bounds.
- **Benchmark:** Medusa payment modules (payment session + provider), Stripe-style idempotency keys, Saleor payment orchestration (multi-gateway by market).
- **Verdict:** Among the strongest parts of Karixo — objectively better default posture than most OSS commerce engines (fail-closed mock in production is rare and correct).
- **Gaps:** No explicit **idempotency-key API surface** for payment creation retries (currently relies on request-scoped dedupe — verify); refunds are manual (no gateway-initiated refund mapping for Zibal/ZarinPal return codes); no payment-intent-style expiration/cleanup job (ties into scheduler gap).
- **Recommendation:** Add explicit `Idempotency-Key` support on `POST /api/payments/create`; keep everything else. *(Low risk | Medium)*

### 3.8 Escrow & protected payment (non-custodial)
- **Current:** Escrow rows, settlement requires staff approve, open disputes block settlement, specialist cannot self-release, contact unlock contract-based, anti-circumvention detection, trust/risk engines.
- **Benchmark:** No OSS project does non-custodial marketplace escrow well — Medusa/Saleor are payment-pass-through; legal escrow requires a licensed PSP. Karixo's "protected payment + policy-based release" framing is *more honest* than most (which wrongly call their holding accounts "escrow").
- **Verdict:** Keep as-is. This is a differentiated strength. Do not "fix" toward a custodial model.
- **Gaps:** Auto-release requires a scheduler (see 3.16); escrow lifecycle events not streamed to users in realtime (see 3.13).
- **Recommendation:** Wire escrow events into the outbox/realtime layer. *(Low risk | Medium)*

### 3.9 Ledger & wallet (non-custodial payables)
- **Current:** Append-only `ledger_entries`, single-entry with `direction` + account codes, wallets = derived cache from `SUM(ledger)`, `setBalance` forbidden, `financial_audit_logs`, reconciliation records, integer minor units (Toman).
- **Benchmark:** TigerBeetle — double-entry schema, atomic transfers, balance flags enforced *in the database*, deterministic simulation testing; benchmarks show ~14× transfer throughput vs Postgres and immutable audit trails; but it is a *ledger accelerator* — "most production deployments will run both" (TigerBeetle + Postgres).
- **Verdict:** Single-entry-with-direction is legitimate for payables tracking and is far better than `balance += n`. The immutability discipline (no UPDATE/DELETE of posted rows, refresh from SUM) matches TigerBeetle's core principle. At Karixo's scale, Postgres is the right ledger DB; TigerBeetle is not warranted yet.
- **Gaps:** No DB-level invariant that debit=credit (single-entry can't enforce balancing); a bug that writes one leg goes undetected; no per-transfer atomicity guarantee across the two legs (release() posts 2 rows — is it in one tx? verify); `amount_minor` stored as `Number` (float64) in one column — minor-unit risk for very large values.
- **Recommendation:** (a) Make the two-leg posts atomic in a single transaction with a shared `transaction_id` (group id exists — verify both legs share it); (b) add a **balancing CHECK**: every ledger group's debits=credits or, at minimum, per-account `SUM >= 0` guard; (c) keep `amountMinor` as bigint in DB (migrate `int8` if it is `int4`); (d) revisit TigerBeetle only at 10⁶+ transfers/day. *(Medium risk — financial code, needs the existing financial test suites to gate it | Medium)*

### 3.10 Authentication, OTP, sessions
- **Current:** OTP-only phone auth (Melipayamak), `otp_challenges` with HMAC digests, per-phone+IP rate limit with backoff, enumeration-safe generic responses, sessions table (SHA-256 token hash), HttpOnly cookie, session invalidation on role change, dev test accounts, `dev-login` gated.
- **Benchmark:** Better Auth (type-safe, DB sessions w/ rotation, plugins: 2FA/TOTP, SSO, orgs) and Auth.js v5 (~2.5M weekly downloads); both are drop-in libraries. 2026 community consensus: "own your auth" ⇒ Better Auth.
- **Verdict:** The OTP flow itself is more hardened than most OSS defaults (many libraries don't rate-limit auth endpoints out of the box — a documented gap of Auth.js/Better Auth). The custom implementation is justified: Melipayamak + Iranian phone validation has no library equivalent.
- **Gaps:** No account recovery (OTP-only, no backup codes → lost SIM = lost account); no MFA/TOTP for staff; no session list/revoke-other-devices UX; no email fallback; no passwordless passkeys; staff accounts share the same OTP path.
- **Recommendation:** Adopt the *patterns* (backup codes, session registry UI, TOTP for staff, magic-link/email fallback) — implement inside the existing auth code rather than replacing it (replacement = data migration + custom Iranian SMS integration rework for zero user-visible gain). *(Medium risk | High for staff TOTP, Medium for backup codes)*

### 3.11 RBAC & authorization
- **Current:** Static TS permission matrix (`rbac.ts`, 8 roles × 38 permissions) + DB-backed `roles/permissions/rolePermissions/systemUsers` tables + per-route `requireStaffAccess` + ownership checks (IDOR-tested). Session resolves current role from DB.
- **Benchmark:** Casbin (policy files, ABAC/RBAC), ZenStack (policy-as-code over Prisma), Postgres RLS (DB-enforced row isolation, fail-closed).
- **Verdict:** App-layer authorization is genuinely good (route-scan test enforces "every mutating route is guarded" — a rare, excellent invariant). The **two sources of truth** (TS matrix + DB tables) is the actual flaw — they can drift.
- **Gaps:** No RLS defense-in-depth (app runs as a privileged pool role; a single missed check = full exposure — their own MASTER_AUDIT_REPORT flagged RLS as NOT RUN); dual RBAC systems; no permission audit trail for "who can do what" changes (there is `auditLogs`/`permissions` admin — verify it writes).
- **Recommendation:** (a) Reconcile: make the DB `roles/permissions` the source of truth and *generate* the TS matrix from it (or vice versa) — one source only; (b) evaluate RLS on the most sensitive tables (messages, payments, documents) using a session-variable pattern with a non-owner app role — **as guardrail, not replacement** for app checks; (c) keep the route-scan test. *(Medium risk | High)*

### 3.12 Database & migrations
- **Current:** Drizzle ORM + `pg`, 26 migrations, deploy-time `migrate.mjs` failing builds on drift, `ensure-auth-schema` runtime self-heal, statement/query timeouts, pool bounds, SSL resolution, FK index coverage migrations (0019/0025), pg_trgm added.
- **Benchmark:** Drizzle vs Prisma: for a SQL-first team, Drizzle is the correct modern choice (no query-engine layer, raw SQL escape hatch). Migration discipline here is above average.
- **Gaps:** No `drizzle-kit` drift check in CI (schema vs migrations); `ensure-auth-schema` runtime DDL is a pragmatic hack that can race under concurrency (verify it's idempotent/guarded); no read replicas strategy; no per-tenant partitioning (fine at this scale).
- **Recommendation:** Add a CI drift check (`drizzle-kit check` or SQL introspection diff); keep everything else. *(Low risk | Low)*

### 3.13 Real-time (chat, presence, live updates)
- **Current:** `wsService.ts` is a **mock** (random fake typing events, no network); chat works via REST polling; notifications poll. README claims "Real-time Chat."
- **Benchmark:** Centrifugo (self-hosted PUB/SUB, WebSocket/SSE/WebTransport, JWT auth, channel history + reconnect recovery, presence, Redis/Postgres/NATS scaling; direct alternative to Pusher/Ably/Socket.io) or **Supabase Realtime** (already in the stack — DB change events + Broadcast + Presence; free with Supabase). Socket.io: most-adopted Node option but best-effort and couples app to transport.
- **Verdict:** This is the biggest architectural gap relative to the product promise. A marketplace whose trust UX is built on payment/escrow/dispute events needs push semantics.
- **Gaps:** No presence, no typing, no read receipts push, no unread badge push, no event feed for escrow/settlement changes, polling cost on serverless (every 5–10s × users = cold starts + DB load).
- **Recommendation:** Prefer **Supabase Realtime** (zero new infra; channel = conversation id; authorization via RLS/JWT) for v1, or **Centrifugo** (better control, self-hosted, history/recovery) if moving off Supabase; wire domain events (3.5 outbox) → publish. Keep REST as the source of truth; realtime as delivery. *(Low–Medium risk, additive | Critical)*

### 3.14 Notifications
- **Current:** In-app DB notifications with polling; `notify-types`; notification cleanup (90-day retention); no email/SMS/push beyond OTP SMS.
- **Benchmark:** Saleor: 160+ webhooks; Medusa: event bus subscribers. Open-source notification rails: Resend/Nodemailer (email), FCM/APNs (push), Kavenegar/Melipayamak (SMS).
- **Verdict:** In-app is correct to have; the absence of push/email channels limits engagement (request-offer latency is the product).
- **Gaps:** No email templates; no push (PWA push is natural here); no digest; notifications created inline (no outbox).
- **Recommendation:** Phase 1: PWA Web Push (standard, free, no new infra) on top of the existing notification rows; Phase 2: transactional email (Resend or self-hosted) for payments/refunds; route through the outbox. *(Low risk, additive | Medium)*

### 3.15 Search
- **Current:** `/api/specialists` + `/api/explore/specialists` are DB-first (good); **but** global `/api/search` and the AI agent use `src/db/specialists.ts` — a static seed array — plus in-memory taxonomy iteration; `ILIKE %q%` on names/bio (pg_trgm exists).
- **Benchmark:** Meilisearch (sub-50ms, typo tolerance, facets, self-hosted, ~7× faster indexing than Elasticsearch in benchmarks) / Typesense (fastest, more control) / `pg_search` or native Postgres FTS+pg_trgm (zero new service; Supabase even offers it).
- **Verdict:** The static-registry seam was documented as "the seam that will be swapped for real database queries" — the swap never happened; real registered specialists can be invisible to global search while fake seeded ones are visible. This is a correctness bug, not just a perf issue.
- **Gaps:** Stale data divergence; no typo tolerance (Persian keyboards produce ZWNJ/variant errors — `persianSearch.ts` mitigates in-memory only); no faceted filters server-side; no relevance tuning; no highlighting.
- **Recommendation:** (a) Delete the static specialist registry from global search and the agent; query Postgres (pg_trgm + FTS with a Persian text-search config or `pg_search`). (b) Add Meilisearch only when corpus crosses ~100k rows or typo-tolerance becomes a product requirement — one binary, one index, `specialists`/`requests` sync via outbox. *(Medium risk | High)*

### 3.16 Background jobs & scheduling
- **Current:** `autoRelease`, `expireStaleRequests`, `cleanupService` exist but are **admin-triggered endpoints**; nothing runs on a schedule. Auto-release of customer-confirmation windows, request expiry (7/30-day), OTP/session/notification cleanup all depend on a human hitting an endpoint.
- **Benchmark:** Saleor separates **API / Worker / Scheduler** processes (Celery + Celery Beat); Medusa v2 has scheduled jobs + durable retryable workflows (Redis-backed); BullMQ (1M+ weekly downloads) is the Redis standard; **Inngest** and **Trigger.dev** are serverless-native (Inngest explicitly supports Netlify) with crons + step retries + dashboards.
- **Verdict:** This is the second-biggest infrastructure gap. Trust-critical mechanics (auto-settlement windows, offer expiry) silently depend on manual triggers.
- **Gaps:** No retries/backoff for job failures; no job observability; no dead-letter; no distributed locking (two serverless instances could double-process — mitigated by idempotent DB ops, but verify `for update` usage in jobs).
- **Recommendation:** **Inngest** (runs on Netlify serverless, no Redis/worker infra, crons + events + retries, OSS self-host option) for v1; wrap existing services (`autoReleaseExpiredConfirmations`, `expireStaleRequests`, `cleanupService`, OTP cleanup) as scheduled functions; keep the admin-trigger endpoints as manual override. If self-hosting Node infra later, BullMQ. *(Low risk — existing services are already idempotent/batched | Critical)*

### 3.17 Caching & performance
- **Current:** `no-store` on all `/api/*` (correct for user data); no cache for public catalog; no Redis beyond optional rate-limit backend; `statement_timeout`/pool guards; AVIF/WebP; no bundle analysis.
- **Benchmark:** Cal.com caches availability in Redis; TanStack Query caches client-side; Next.js cache profiles (`cacheLife`/`cacheTag`) for RSC; Vercel/Netlify ISR for public pages.
- **Verdict:** Correct-by-default for private data, but the public surfaces (services, specialists list, taxonomy) are re-rendered/re-queried every request on serverless = cold-start + DB pressure.
- **Gaps:** No ISR/`cacheTag` for public pages; no Redis cache for availability/search/taxonomy; no `react cache()` memoization of taxonomy arrays (they're static TS modules — cheap, fine); no performance budget in CI (Lighthouse CI absent).
- **Recommendation:** ISR/revalidate for public catalog pages; Redis (Upstash) cache for availability windows + specialist search results with tag-based invalidation; add Lighthouse CI + bundle-size checks to the GitHub Actions workflow. *(Low risk | Medium)*

### 3.18 Observability & logging
- **Current:** `loggerService` (in-memory ring + console in dev; `POST /api/logs` in prod — a client endpoint that writes... where? verify sink), `userActivityLogs`/`adminActivityLogs`/`agentAuditLogs`/`financialAuditLogs` (good audit trails).
- **Benchmark:** Sentry (5k errors/mo free; the safe default; heavy self-host — FSL) / GlitchTip (MIT, Sentry-SDK-compatible, lightweight self-host) / SigNoz (Apache-2.0, OTel-native traces+metrics+logs).
- **Verdict:** Audit *data* is excellent; operational *telemetry* is absent. There is no error alerting, no trace correlation across gateway/SMS/DB, no request logging, no performance monitoring.
- **Gaps:** No error grouping/alerting (a webhook failure or pool starvation is silent); no request tracing (which route, how slow); `/api/logs` pattern is a request-time sink that can fail silently.
- **Recommendation:** Add Sentry (or GlitchTip for OSS/data-residency) with `captureException` in the existing error handlers — ~1 day of work, immediate payoff; add structured logging (pino) server-side; keep the audit tables as-is (they're compliance-grade). *(Low risk | High)*

### 3.19 Analytics
- **Current:** Cloudflare Web Analytics (privacy-friendly, aggregate) + custom in-app `analyticsService` (in-memory events + `POST /api/analytics`) + DB-backed admin SQL dashboards.
- **Benchmark:** PostHog (OSS core; 100k errors/mo + analytics + session replay + feature flags free; self-hostable) / Plausible (privacy-first, lightweight).
- **Verdict:** For a marketplace, funnel analytics (request→offer→payment→settlement), session replay for support, and A/B flags are product-critical; current custom events have no retention, no funnels, no replay.
- **Gaps:** No product analytics (funnels, retention); no session replay; feature flags are DB-only (no targeting/experimentation); admin dashboards are hand-rolled SQL.
- **Recommendation:** PostHog self-hosted (or cloud free tier) for product analytics + session replay; keep DB dashboards for financial KPIs (they're already real); wire events through the outbox. *(Low risk, additive | Medium)*

### 3.20 Testing & CI/CD
- **Current:** 23 `node:assert` suites (agent, security, validation, business-rules, concurrency, schema-health, pool-resilience, production-hardening…) run via tsx against real Postgres in GH Actions; route-scan invariant test; migration-runner in CI; typecheck/lint/build gates.
- **Benchmark:** Industry standard 2026: **Vitest** (unit/component; 8M weekly downloads) + **Playwright** (E2E; 6M weekly downloads) with tracing/sharding/visual regression; MSW for API mocking.
- **Verdict:** Unusually strong for the project size — the invariant-style tests (scan all routes for guards) are a best practice most projects never adopt. But the runner is bespoke (`node:assert` + tsx + manual harness), has no component rendering, no watch mode, and **zero E2E coverage**.
- **Gaps:** No browser E2E on auth/payment/booking flows (the exact flows that break in prod); no component tests; no MSW; no coverage reporting; test suite requires `.env.local` + Postgres (fine in CI, awkward locally — `start-local-db.mjs` exists).
- **Recommendation:** Add **Playwright** for the critical journeys (OTP login → create request → offer → payment → settlement → review; staff dispute resolution), running in CI with a seeded staging DB; adopt Vitest + Testing Library incrementally for the a11y-critical components when Radix is introduced; keep the existing suites (they encode hard-won incident knowledge). *(Low–Medium risk | High)*

### 3.21 DevOps, deployment & infrastructure
- **Current:** Netlify (build = `migrate.mjs && next build`), Cloudflare DNS/CDN, GH Actions CI, `.env.example` comprehensive, fail-closed env logic.
- **Benchmark:** Saleor ships API/Worker/Scheduler/Dashboard as separate deployables (Railway/K8s templates); Medusa v2 expects Redis + Postgres services; mature projects have IaC + staging envs + preview envs (Netlify has deploy previews — used, per dev-login gating).
- **Verdict:** Simple and correct for a serverless-first product. The single-process model is *appropriate* — adopting K8s now would be malpractice.
- **Gaps:** No Docker compose for reproducible local dev (they have `start-local-db.mjs`); no staging environment distinct from production (Netlify branch deploys exist but no separate DB); no IaC; no automated deployment of migrations to staging before prod; no load test.
- **Recommendation:** Docker-compose local parity (postgres + optional redis) — cheap, big onboarding win; separate staging DB + `DEPLOY_CONTEXT`-aware migration gating; k6/artillery smoke load test on the payment + search routes. *(Low risk | Medium)*

### 3.22 File storage
- **Current:** Storage provider abstraction (Mock/Supabase), magic-byte validation, 4 buckets (avatars/portfolios/attachments public; **documents private** KYC), signed URLs, `GET /api/files/:id` authz.
- **Benchmark:** S3-compatible storage with presigned URLs (MinIO/R2/S3), server-side type/size validation, malware scanning, content-disposition headers.
- **Verdict:** The private-bucket + app-level authz pattern is correct (better than many projects that put KYC in public buckets). Magic-byte validation is above average.
- **Gaps:** No max-size enforcement visible at upload boundary (verify — Supabase caps at 50MB, but per-type limits are better); no virus scanning for documents (ClamAV or provider scanning) — meaningful for a trust product; presigned-URL uploads would offload serverless memory (large files via serverless request bodies are risky); no EXIF stripping on avatars (privacy).
- **Recommendation:** Presigned upload URLs for large files; size/type matrix per bucket; EXIF strip via sharp (already a dependency); consider ClamAV via a scheduled scan or provider. *(Low–Medium risk | Medium)*

### 3.23 SEO & structured data
- **Current:** Metadata API with full OG/Twitter/robots, dynamic `sitemap.ts`, `robots.ts`, per-service slugs (`/services/[slug]`), canonical, JSON-LD in layout, OG image generation.
- **Benchmark:** Next.js metadata patterns are the benchmark; Saleor/Medusa leave SEO to the storefront.
- **Verdict:** Already strong. One gap: JSON-LD is only site-level; service/category/specialist pages could carry `Service`/`ProfessionalService` schema, and reviews could use `AggregateRating` (with careful policy to avoid schema-spam penalties).
- **Recommendation:** Add per-page JSON-LD (Service, LocalBusiness, AggregateRating only for verified reviews); ensure sitemap uses `lastModified` and splits if >50k URLs. *(Low risk | Low)*

### 3.24 Accessibility
- **Current:** Focus-visible outlines, 44px touch targets, aria-label codemods already applied (scripts/a11y-*.mjs!), RTL, semantic HTML, `lang="fa" dir="rtl"`, color contrast tokens.
- **Benchmark:** Radix/shadcn (WCAG 2.1 AA patterns, screen-reader tested), axe-core automated audits, keyboard-only test passes.
- **Verdict:** Better than typical, but the hand-rolled primitives (3.2) mean the hardest patterns (dialog focus trap, combobox, tabs roving tabindex) are unverified. RTL + screen readers is a double-hard corner (Vazirmatn, Jalali dates read back phonetically — consider `Intl` number/date formatting rather than string interpolation in aria-labels).
- **Gaps:** No axe-core in CI; no keyboard-only test pass; no screen-reader QA (NVDA/VoiceOver); aria-live for toast/session expiry; focus management after route change.
- **Recommendation:** axe-core + jsx-a11y in CI; keyboard-only test script; Radix swaps for Modal/Select/Tabs/Drawer; audit aria-labels on dynamic content. *(Low risk | High)*

### 3.25 i18n & RTL
- **Current:** 100% Persian, hardcoded strings, `date-fns-jalali`, Vazirmatn, RTL global. Deliberate and coherent ("Persian-First" is the brand).
- **Benchmark:** next-intl (~2KB, App Router-native, RTL support) is the standard if multi-language is planned.
- **Verdict:** Do **not** introduce i18n for its own sake — Persian-only is a defensible product decision and hardcoded Persian avoids translation debt. But strings are inline in components (no strings module), which makes *any* future localization or tone-of-voice governance a full-codebase sweep.
- **Gaps:** No strings catalog; no locale-aware URL strategy; mixed Persian/Arabic-Indic digit usage risks (they have `persianSearch` normalization — verify display digits are consistent via `Intl.NumberFormat('fa-IR')`).
- **Recommendation:** Only if expansion is on the roadmap: adopt next-intl *incrementally* starting with the auth + payment flows; otherwise just extract a `src/core/i18n/fa.ts` strings module for governance. *(Low risk | Low)*

### 3.26 3D & animation
- **Current:** Canvas frame-sequence scrubber (scroll-driven, no WebGL), framer-motion + Lenis smooth scroll, CountUp, RevealOnScroll, interactive bento, marquee, custom cursor.
- **Benchmark:** Three.js/R3F is the 3D standard (95% of 3D-site projects should use it *if* they need true 3D), but R3F adds bundle + GPU cost and needs `useFrame` discipline, LOD, disposal, etc.
- **Verdict:** For a **service marketplace**, the frame-sequence canvas approach is the *better* engineering choice: marketing-grade motion without shipping a 3D runtime to every mobile visitor. This is a case where Karixo is already stronger/more appropriate than the "popular" option.
- **Gaps:** None material; verify frame assets are lazy-loaded and WebP/AVIF (they ship .png + .webp pairs) and reduced-motion honored (check `prefers-reduced-motion`).
- **Recommendation:** Keep. Add `prefers-reduced-motion` handling if absent; only consider R3F for a specific product feature (e.g., 3D preview of a service) — not for the landing page. *(No change | —)*

### 3.27 Security posture (cross-cutting)
- **Current:** Documented CSP (+ `'unsafe-inline'` script tradeoff), security headers, HSTS preload, COOP/CORP, no `poweredByHeader`, webhook HMAC, enumeration-safe OTP, rate limits (memory/Postgres/Redis, fail-closed), magic-byte upload validation, IDOR-tested ownership checks, account-status gating, session hash storage, financial audit logs, RLS **not** enabled.
- **Benchmark:** OWASP ASVS L1/L2 as the checklist; Saleor's SOC2/GDPR/PCI-DSS posture; RLS as DB guardrail; dependency scanning (Dependabot), secrets scanning (gitleaks), SAST (CodeQL/Semgrep).
- **Verdict:** Security-conscious and clearly improved by the audit-driven remediation reports. Remaining gaps are tooling + RLS + a few specifics.
- **Gaps:** No SAST/secret-scan/dependency-scan in CI (Dependabot exists on GitHub but not wired in this repo's workflow); no RLS; CSRF: verify mutating routes validate Origin/Referer or double-submit (CSP `form-action 'self'` helps; sameSite cookie is assumed — verify); `dev-login` route is a foot-gun even gated (ensure it's compile-time stripped in production, not just runtime-checked); Cloudflare Web Analytics is the only third-party script (good).
- **Recommendation:** Add CodeQL + Dependabot + gitleaks to CI; verify `sameSite=Lax/Strict` + CSRF origin checks; gate `dev-login` behind an env flag that *unregisters* the route in production; evaluate RLS per 3.11; run the OWASP ASVS L1 checklist as a standing doc. *(Low risk | High)*

### 3.28 Admin panel
- **Current:** ~25 custom admin routes (users, specialists, finance, disputes, roles, permissions, reports, tickets, audit, activity, system, features, analytics, agent logs) — hand-built with the same design system.
- **Benchmark:** Refine / React Admin (framework for CRUD panels: auth, RBAC, forms, tables, i18n out of the box).
- **Verdict:** Custom admin is cohesive with the product UI and already feature-complete; replacing it with a framework is a rewrite with no user value. This is fine.
- **Gaps:** No bulk actions, no keyboard navigation for staff, no export variety (there is export), tables lack TanStack Table sorting/filtering (complexity).
- **Recommendation:** Keep custom; optionally adopt TanStack Table for the two heaviest admin grids (users, finance) as an additive component. *(Low risk | Low)*

---

## 4. Ranked Master Findings (severity × impact → priority)

| # | Finding | Severity | Impact | Priority | Recommendation (pattern/repo) |
|---|---|---|---|---|---|
| F1 | No real-time delivery (mock WS; polling) — chat/escrow/settlement events never push | High | Product-critical trust UX; serverless polling cost | **Critical** | Supabase Realtime or Centrifugo; outbox → publish |
| F2 | No scheduler/worker — auto-release, expiry, cleanup are manual endpoints | High | Trust mechanics (auto-settlement windows) silently depend on humans | **Critical** | Inngest (Netlify-native) or BullMQ; keep manual overrides |
| F3 | Global search + AI agent read static seeded specialist registry; DB browse diverges | High | Real specialists invisible in global search; data correctness bug | **High** | Remove static seam; Postgres FTS/pg_trgm; Meilisearch later |
| F4 | No observability/alerting (errors, traces, perf) | High | Silent production failures (webhook, pool, gateway) | **High** | Sentry or GlitchTip; pino structured logs |
| F5 | No E2E tests on money/auth flows | High | The flows that break in prod have no browser coverage | **High** | Playwright (auth, payment, booking journeys) |
| F6 | Hand-rolled Modal/Select/Drawer/Tabs a11y behavior | Medium-High | Screen-reader/keyboard failures on core flows | **High** | Radix primitives + keep Tailwind styling (shadcn pattern) |
| F7 | No client/server-state cache | Medium | Duplicate fetches, stale dashboards, no optimistic UI | **High** | TanStack Query over existing apiService |
| F8 | Dual RBAC sources (TS matrix + DB tables) can drift; no RLS | Medium-High | Authorization divergence; no DB guardrail | **High** | Single source of truth; optional RLS as defense-in-depth |
| F9 | No account recovery / staff MFA / session management UX | Medium | Lost SIM = lost account; staff accounts OTP-only | **High (staff MFA) / Medium | Backup codes, TOTP, session registry (patterns from Better Auth) |
| F10 | Booking slots lack lease/reservation + timezone model | Medium | Double-booking risk under concurrency; tz bugs | **High** | Cal.diy reservation pattern; tz on availability; Redis cache |
| F11 | Single-entry ledger without balancing invariant; two-leg posts atomicity to verify | Medium | Undetected single-leg errors | **Medium** | DB-level balancing checks; atomic group posts; bigint minor units |
| F12 | No caching on public catalog (no ISR/Redis) | Medium | Cold starts + DB pressure on serverless | **Medium** | ISR/cacheTag; Upstash Redis for availability/search |
| F13 | No product analytics/funnels/replay; flags without experimentation | Medium | Can't measure or optimize the funnel | **Medium** | PostHog self-hosted; wire via outbox |
| F14 | No transactional outbox/event layer | Medium | Inline side-effects; no reliable event fan-out | **Medium-High | Outbox pattern (Saleor/Medusa event layer) |
| F15 | Uploads: no size matrix, no AV scan, no presigned URLs | Medium | Ops/privacy risk on KYC docs; serverless memory | **Medium** | Presigned URLs; sharp EXIF strip; ClamAV/scan |
| F16 | No SAST/secret-scan/dependency scanning in CI | Medium | Supply-chain/secret exposure | **Medium** | CodeQL, Dependabot, gitleaks |
| F17 | `dev-login` route not compile-time stripped; verify CSRF/sameSite | Medium | Foot-gun in prod deploy | **Medium** | env-gated route unregistration; CSRF origin check |
| F18 | Response envelope inconsistency; manual API contract | Low | Drift; shim code | **Medium** | Standardize envelope; OpenAPI from zod |
| F19 | No staging DB/infra; no Docker compose; no load test | Low-Medium | Deploy risk; onboarding friction | **Medium** | Docker compose; staging env; k6 smoke |
| F20 | No axe-core/keyboard-only a11y gates in CI | Low-Medium | Regression of a11y fixes | **Medium** | axe-core + jsx-a11y + keyboard test pass |
| F21 | Package name `nextjs-postgresql-template`; docs-vs-reality (README "Real-time Chat") | Low | Trust/documentation debt | **Low** | Rename; fix README claims |
| F22 | No component tests / Storybook / visual regression | Low | Slow iteration on design system | **Low** | Vitest + RTL on new Radix components; Storybook optional |
| F23 | No per-page JSON-LD (Service/AggregateRating) | Low | Missed SEO upside | **Low** | Add structured data per service page |
| F24 | i18n: no strings module (Persian-only OK) | Low | Future localization sweep | **Low** | Optional next-intl; extract strings module |

---

## 5. Strengths — What Should NOT Change

These are the areas where the current Karixo implementation is **already stronger or more appropriate** than the benchmarked alternatives. Explicitly: do not replace them.

1. **Non-custodial financial architecture.** Append-only ledger, derived wallet cache, `setBalance` forbidden, server-derived amounts, policy snapshots (fee-policy versioning, contract snapshots), dispute-blocks-settlement. Medusa/Saleor do not offer this; replacing it with a custodial/escrow model or with TigerBeetle-now would be a downgrade. TigerBeetle is a *future* accelerator, not a rewrite.
2. **Fail-closed production posture.** Mock payment/storage/OTP providers refuse to run in production; webhook secret mandatory; rate-limit backend failure denies rather than bypasses. Most OSS projects fail *open*. Keep this invariantly.
3. **Provider abstraction seam.** Payment/storage/OTP/bank/notification as swappable providers with normalized errors + timeouts is the Medusa-module pattern, done lightly. Keep.
4. **Hand-rolled pure transition tables** for payment/booking/request/escrow/settlement. Research consensus (XState community threads) is that a library adds ceremony without correctness for API-driven flows; Karixo's pure functions are testable and dependency-free. Adopt XState only if a *client-side* multi-step wizard (e.g., checkout) becomes complex enough — not today.
5. **OTP security posture.** HMAC'd challenges, enumeration-safe responses, rate limit + backoff, challenge invalidation on send-failure. Do not swap in an auth library wholesale — the Iranian-SMS + phone-validation requirements have no drop-in OSS equivalent.
6. **Route-scan invariant testing** ("every mutating route is guarded"). This is a best practice most open-source projects lack. Keep and extend.
7. **Migration discipline** — deploy-time migration runner that fails the build on schema drift; 26 incremental SQL migrations; FK index coverage. Keep.
8. **Persian-first RTL experience** — Vazirmatn, Jalali dates, RTL tokens, `persianSearch` normalization. This is the product's moat; a generic i18n refactor would dilute it.
9. **Frame-sequence canvas animation instead of Three.js/R3F** on the landing page. The right cost/benefit for a service marketplace; WebGL would add bundle + GPU load for a utilitarian page. Keep (add reduced-motion if missing).
10. **Custom admin panel.** Feature-complete, on-brand; Refine/React Admin would be a rewrite without user value. Keep.
11. **Drizzle + `pg`** over Prisma. SQL-first, no query-engine layer. Keep.
12. **DB-backed admin analytics** for financial KPIs (real queries, real money). Keep; add product analytics alongside, don't replace.
13. **In-app notification persistence** with retention cleanup. Keep; add push/email channels on top.
14. **CSP + security headers** with documented tradeoffs. Keep; the `'unsafe-inline'` script decision is documented and deliberate.
15. **The 23 existing test suites.** They encode incident knowledge (production mock-payment fail-closed, OTP echo regression, unguarded-route scanner). Never delete; extend.

---

## 6. Changes That Should NOT Be Made (even though "popular")

| Proposal that will be tempting | Why it should be rejected |
|---|---|
| Migrate to Medusa/Saleor as the commerce backend | The marketplace domain (requests/offers/contracts/escrow) is not their catalog+order model; rewriting = years of regressions for zero feature gain. Use them as *architecture reference* only. |
| Adopt TigerBeetle as the ledger now | At Karixo scale, Postgres + append-only discipline is sufficient; TigerBeetle adds an operator burden and a second system of record. Revisit at ≥1M transfers/day. |
| Move auth to Better Auth/Auth.js wholesale | Would orphan the hardened Iranian OTP flow and require a user-data migration for no visible user benefit. Copy their *patterns* (backup codes, session UI, TOTP). |
| Adopt XState for the server-side state machines | Pure transition tables already enforce legality server-side; XState adds an actor runtime for no additional guarantee. |
| Rewrite the UI on shadcn/ui wholesale | Would destroy the bespoke Persian design system. Swap only the a11y-critical behavior primitives for Radix and keep the styling. |
| Move to Prisma | No advantage for this codebase; Drizzle's SQL-first approach matches the existing migration discipline. |
| Introduce Kubernetes/microservices | Single serverless deployable is the correct complexity level. Split only when the worker (F2) proves insufficient. |
| Switch search to Elasticsearch | Elasticsearch is the "enterprise default" but heavier than needed; Meilisearch/Typesense/PG FTS are the right range. |
| Add a full i18n framework now | Persian-only is a product decision; next-intl adds routing/middleware complexity without revenue impact today. |
| Replace the custom AI agent with LangChain | The rule-based + optional-LLM + guardrail design is leaner and Persian-tuned; LangChain would add dependency weight, not correctness. |
| Make the platform custodial ("real escrow") to look more mature | Legally and financially the current non-custodial, policy-based protected-payment framing is the defensible choice in the Iranian regulatory context. |
| Add GraphQL (Saleor-style) | REST + Route Handlers serve SEO pages and internal dashboards; GraphQL is a schema-maintenance burden with no consumer demand. |

---

## 7. Recommended Adoption Roadmap (phased, awaiting approval)

**Phase 0 — zero-code housekeeping (days):** rename package; fix README "Real-Time Chat" claim; document RLS decision; add axe-core/jsx-a11y + CodeQL/Dependabot/gitleaks to CI.

**Phase 1 — trust & reliability (weeks):** Inngest scheduled jobs wrapping the existing auto-release/expiry/cleanup services (F2); Sentry/GlitchTip error capture (F4); Supabase Realtime for chat + event feed (F1); remove the static specialist registry from global search + agent (F3); Playwright E2E on auth→payment→settlement journey (F5).

**Phase 2 — performance & UX (1–2 months):** TanStack Query on dashboards (F7); ISR + Upstash Redis for public catalog/availability (F12); Radix swaps for Modal/Select/Drawer/Tabs (F6); booking slot leases + timezone (F10); backup codes + staff TOTP (F9).

**Phase 3 — architecture hardening (quarter):** transactional outbox (F14); ledger balancing invariants + bigint minor units (F11); RBAC single source of truth + optional RLS on sensitive tables (F8); presigned uploads + scan (F15); PostHog analytics (F13); staging env + load test (F19).

Each phase is independently shippable; none requires replacing the existing architecture.

---

## 8. Sources & References (key benchmarks)

- Medusa v2 architecture (modules, workflows, Link Modules, scheduled jobs): [medusajs.com/v2-overview](https://medusajs.com/v2-overview), [medusajs/medusa](https://github.com/medusajs/medusa)
- Saleor worker/scheduler separation, webhooks, GraphQL core: [saleor/saleor](https://github.com/saleor/saleor), [KT.Team Saleor profile](https://kt.team/instruments/saleor)
- Cal.com architecture (AvailableSlotsService, reservation/race handling, Redis caching) and Apr-2026 Cal.diy continuation: [DeepWiki Cal.com](https://deepwiki.com/calcom/cal.com), [Pinggy self-hosted Calendly alternatives](https://pinggy.io/blog/self_hosted_calendly_alternatives/)
- XState tradeoffs (use for complex FSMs, not general state; boilerplate; side-effects debate): [codewithseb guide](https://www.codewithseb.com/blog/state-machines-react-xstate-patterns-guide), [r/reactjs XState thread](https://www.reddit.com/r/reactjs/comments/ilfi4c/my_experience_with_using_state_machines_xstate_in/)
- TanStack Query v5 + Next.js App Router prefetch/hydrate (official guidance): [Next.js docs — TanStack Query](https://nextjs.org/docs/app/guides/client-side-data-fetching/tanstack-query), [nerdleveltech prefetch tutorial](https://nerdleveltech.com/tanstack-query-nextjs-app-router-prefetch-tutorial)
- shadcn/ui + Radix (copy-paste ownership, Radix a11y = focus traps/ARIA/keyboard): [PkgPulse headless component guide](https://www.pkgpulse.com/guides/best-react-component-libraries-2026), [StarterPick shadcn vs Radix](https://starterpick.com/guides/shadcn-vs-radix-vs-headless-ui-2026), [Easton Dev shadcn a11y](https://eastondev.com/blog/en/posts/dev/20260330-shadcn-radix-accessibility/)
- Realtime: Centrifugo (self-hosted PUB/SUB, history/recovery, scale-out): [centrifugal/centrifugo](https://github.com/centrifugal/centrifugo); Supabase Realtime vs alternatives: [buildmvpfast comparison](https://www.buildmvpfast.com/alternatives/pusher-channels); Socket.io: [libhunt realtime](https://www.libhunt.com/topic/real-time)
- Search: Meilisearch vs Typesense vs PG FTS benchmarks and tradeoffs: [Meilisearch Typesense review](https://www.meilisearch.com/blog/typesense-review), [Medium search showdown](https://medium.com/@sohail_saifii/algolia-vs-typesense-vs-meilisearch-the-search-solution-showdown-287b6d82ba02), [Postgres FTS vs rest (HN)](https://news.ycombinator.com/item?id=33203370)
- Background jobs: BullMQ / Inngest / Trigger.dev comparison: [nodejs.tech 2026 guide](https://nodejs.tech/posts/best-nodejs-background-jobs-queue-platforms-2026/), [buildmvpfast Inngest-vs-Trigger-vs-BullMQ](https://www.buildmvpfast.com/blog/inngest-vs-trigger-dev-vs-bullmq-background-jobs-nextjs-2026), [starterpick 2026](https://starterpick.com/guides/background-jobs-inngest-vs-bullmq-vs-trigger-2026)
- Auth: Better Auth vs Auth.js vs Clerk 2026 landscape: [logrocket best auth library Next.js 2026](https://blog.logrocket.com/best-auth-library-nextjs-2026/), [PkgPulse Next.js auth 2026](https://www.pkgpulse.com/guides/best-nextjs-auth-solutions-2026), [dev.to auth 2026](https://dev.to/md8_habibullah/auth-in-2026-from-drop-in-to-full-control-pick-your-poison-55k1)
- TigerBeetle vs Postgres ledger (14× transfers, double-entry, balance flags, "run both"): [backend.how 1B payments/day](https://backend.how/posts/1b-payments-per-day/), [Interledger Rafiki integration](https://interledger.org/developers/blog/rafiki-tigerbeetle-integration/), [TigerBeetle double-entry Elixir guide](https://medium.com/@altuntasfatih42/building-a-double-entry-ledger-with-elixir-and-tigerbeetle-f0f9fcc37408)
- RLS as defense-in-depth (fail-closed semantics, FORCE RLS, pitfalls): [mydba.dev RLS guide](https://mydba.dev/blog/postgres-row-level-security-guide), [queryplane RLS in practice](https://queryplane.com/blog/postgres-row-level-security-in-practice/), [dev.to RLS vs app filtering](https://dev.to/dvoraj75/why-postgresql-row-level-security-is-the-right-approach-to-django-multitenancy-3e1m)
- Observability/analytics: Sentry vs GlitchTip vs PostHog vs SigNoz 2026: [securityboulevard Sentry alternatives](https://securityboulevard.com/2026/04/best-sentry-alternatives-for-error-tracking-and-monitoring-2026/), [inventivehq comparison](https://inventivehq.com/blog/best-error-tracking-tools-sentry-alternatives-compared)
- Testing: Vitest + Playwright as the 2026 stack (unit base + focused E2E): [codecudos Playwright vs Vitest](https://codecudos.com/blog/playwright-vs-cypress-vs-vitest-2026), [PkgPulse testing compared](https://www.pkgpulse.com/blog/testing-libraries-compared), [Medium Next.js testing 2026](https://medium.com/@securestartkit/next-js-testing-in-2026-vitest-playwright-0caf6dd1f829)
- 3D: R3F vs Three.js vs WebGL tradeoffs (when WebGL is/isn't worth it): [creativedevjobs R3F vs Three.js](https://www.creativedevjobs.com/blog/react-three-fiber-vs-threejs), [utsubo Three.js perf tips](https://www.utsubo.com/blog/threejs-best-practices-100-tips), [mdx.so WebGL vs Three.js](https://mdx.so/blog/webgl-vs-three-js-which-technology-for-your-3d-website)
- i18n/RTL: next-intl as the App Router standard incl. RTL: [intlpull next-intl guide](https://intlpull.com/blog/next-intl-complete-guide-2026), [nextjslaunchpad i18n guide](https://nextjslaunchpad.com/article/nextjs-internationalization-next-intl-app-router-i18n-guide)

---

*End of report — per instruction, no codebase changes were made. Awaiting explicit approval of Phase 0–3 recommendations.*
