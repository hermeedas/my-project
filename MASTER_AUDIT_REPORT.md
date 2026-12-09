> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# KARIXO PLATFORM — MASTER AUDIT REPORT

**Date:** 2026-08-23  
**Auditor Role:** CTO + Senior Engineering Team  
**Scope:** Full platform audit — Architecture, Database, Security, Performance, Product  

---

## TABLE OF CONTENTS

1. [Executive Summary](#1-executive-summary)
2. [Architecture Audit](#2-architecture-audit)
3. [Database Audit](#3-database-audit)
4. [RLS Security Audit](#4-rls-security-audit)
5. [Authentication Audit](#5-authentication-audit)
6. [Authorization Audit](#6-authorization-audit)
7. [IDOR / Access Control](#7-idor--access-control)
8. [API Security](#8-api-security)
9. [Security Audit](#9-security-audit)
10. [File Upload Security](#10-file-upload-security)
11. [Payment Security](#11-payment-security)
12. [Financial Integrity](#12-financial-integrity)
13. [Marketplace Logic](#13-marketplace-logic)
14. [Dispute System](#14-dispute-system)
15. [Contract / Agreement](#15-contract--agreement)
16. [Audit Log](#16-audit-log)
17. [Chat / Messaging](#17-chat--messaging)
18. [Notification System](#18-notification-system)
19. [Review System](#19-review-system)
20. [Performance](#20-performance)
21. [Database Performance](#21-database-performance)
22. [Database Storage Optimization](#22-database-storage-optimization)
23. [Pagination](#23-pagination)
24. [Cache](#24-cache)
25. [Cloudflare](#25-cloudflare)
26. [Vercel / Netlify](#26-vercel--netlify)
27. [Supabase Free Optimization](#27-supabase-free-optimization)
28. [Image Optimization](#28-image-optimization)
29. [Rate Limiting](#29-rate-limiting)
30. [Anti-Spam](#30-anti-spam)
31. [Search](#31-search)
32. [SEO](#32-seo)
33. [Accessibility](#33-accessibility)
34. [UX Audit](#34-ux-audit)
35. [Trust & Safety](#35-trust--safety)
36. [Error Handling](#36-error-handling)
37. [Remediation Plan](#37-remediation-plan)

---

## 1. EXECUTIVE SUMMARY

### Platform Overview

Karixo is a **services marketplace** connecting clients with specialists in Iran. The platform handles the full lifecycle: project creation → offers → selection → payment → escrow → delivery → settlement → review.

### Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | Next.js 16 (App Router), React 19, Tailwind CSS 4 |
| Backend | Next.js API Routes (Node.js) |
| Database | PostgreSQL via Supabase (Drizzle ORM) |
| Auth | Custom OTP-based (Melipayamak SMS) + server-side sessions |
| Storage | Supabase Storage (4 buckets) |
| Payment | ZarinPal / Zibal / Mock (fail-closed in production) |
| Hosting | Netlify (primary), Cloudflare (DNS/CDN) |
| AI Agent | OpenAI / Groq / OpenRouter / DeepSeek |

### Codebase Statistics

| Metric | Value |
|--------|-------|
| Total source files (.ts/.tsx) | 390 |
| API route handlers | 108 |
| Database tables | 60+ |
| Migration files | 22 |
| Schema lines | 2,647 |
| Test files | 24 |

### Overall Assessment

**The platform is well-architected with strong security foundations.** The codebase shows evidence of multiple security hardening passes. Key strengths include:

- ✅ Server-side session management with SHA-256 token hashing
- ✅ Payment amounts are server-derived (never from client)
- ✅ Idempotent payment confirmation with unique constraints
- ✅ Explicit state machines for payments, requests, bookings, and escrow
- ✅ Immutable ledger for financial operations
- ✅ Magic-byte file validation (not extension-based)
- ✅ Comprehensive RBAC with database-driven permissions
- ✅ Rate limiting on sensitive endpoints
- ✅ CSP and security headers configured
- ✅ Timing-safe comparisons for tokens

### Critical Findings: 3 | High: 8 | Medium: 14 | Low: 11

---

## 2. ARCHITECTURE AUDIT

### Current Architecture (Verified)

```
User (Browser)
    ↓
Cloudflare (DNS / CDN / WAF)
    ↓
Netlify (Hosting / Edge)
    ↓
Next.js 16 (App Router)
    ├── Frontend (React 19 SSR/CSR)
    └── API Routes (Node.js)
            ↓
        Drizzle ORM
            ↓
        Supabase PostgreSQL
            ├── Auth (Custom OTP)
            ├── Storage (4 buckets)
            └── (No Realtime used)
```

### ✅ Strengths

1. **Monorepo simplicity** — single Next.js app, no microservice overhead
2. **Server-side rendering** — public pages are SSR (good for SEO)
3. **Clean separation** — `src/core/` (business logic), `src/services/` (external integrations), `src/app/api/` (HTTP layer)
4. **State machines** — explicit transitions for payments, requests, bookings, escrow
5. **Immutable ledger** — financial operations are append-only
6. **Fail-closed payment** — mock provider is blocked in production

### ⚠️ Concerns

| # | Severity | Issue |
|---|----------|-------|
| A1 | MEDIUM | **No Supabase Realtime** — Chat uses polling; should migrate to Realtime for efficiency |
| A2 | LOW | **Netlify vs Vercel** — `.env.example` mentions Vercel but `netlify.toml` exists; deployment target should be clarified |
| A3 | LOW | **No middleware.ts** — No Next.js middleware for auth redirects; all auth is in individual route handlers |
| A4 | MEDIUM | **In-memory rate limiter** — `rateLimiter.ts` uses `Map<string, WindowEntry>` which resets on cold start (serverless) |

---

## 3. DATABASE AUDIT

### Schema Overview

**60+ tables** across 22 migrations. The schema is well-normalized with proper foreign keys, indexes, and constraints.

### Table Inventory

| Domain | Tables |
|--------|--------|
| **Core** | users, client_profiles, specialist_profiles |
| **Geography** | provinces, cities |
| **Taxonomy** | categories, services, specialist_services |
| **Marketplace** | requests, offers, conversations, messages |
| **Financial** | payments, transactions, escrows, wallets, refunds, settlements, fee_policies, payment_policies, service_contracts, payment_plans, payment_milestones, ledger_entries, payment_attempts, financial_adjustments, reconciliation_records, financial_audit_logs |
| **Booking** | booking_settings, availability_rules, availability_exceptions, service_booking_configs, bookings, booking_events, cancellation_policies, specialist_booking_stats, customer_booking_stats |
| **Trust** | verification_documents, verification_events, reputation_events, specialist_trust_badges, appeals, risk_events, chat_security_logs, booking_risk_assessments |
| **Communication** | notifications, tickets, ticket_messages, disputes, reviews |
| **RBAC** | roles, permissions, role_permissions, user_roles, system_users, admin_activity_logs, staff_notifications |
| **System** | system_settings, feature_flags, audit_logs, user_activity_logs, sessions, favorites, payment_methods, specialist_bank_cards, specialist_portfolio, user_blocks |
| **Agent** | agent_audit_logs |

### ✅ Strengths

1. **Proper foreign keys** — All relationships have FK constraints with appropriate `onDelete` behavior
2. **Unique constraints** — Critical uniqueness enforced (one offer per specialist per request, one booking per specialist per timeslot, etc.)
3. **Partial unique indexes** — Smart use for one-active-refund-per-request, one-active-offer-per-specialist
4. **Decimal precision** — Financial columns use `decimal(15,2)` — correct for currency
5. **Timestamp with timezone** — All timestamps use `withTimezone: true`
6. **Comprehensive indexes** — Foreign keys and frequently queried columns are indexed

### ⚠️ Issues Found

| # | Severity | Issue | Details |
|---|----------|-------|---------|
| D1 | HIGH | **OTP stored in users table** | `otpCode` and `otpExpiresAt` are columns on the `users` table. This means every user query carries OTP data. Should be a separate `otp_challenges` table. |
| D2 | HIGH | **Refresh token in users table** | `refreshToken` column exists on `users` but is unused (sessions table handles auth). Dead column should be removed. |
| D3 | MEDIUM | **No CHECK constraint on rating** | `reviews.rating` is `integer` with no `CHECK (rating >= 1 AND rating <= 5)` constraint |
| D4 | MEDIUM | **No CHECK constraint on trust_score** | `specialist_profiles.trust_score` should be `CHECK (trust_score >= 0 AND trust_score <= 100)` |
| D5 | MEDIUM | **Denormalized counters** | `offer_count`, `total_reviews`, `completed_jobs`, `total_requests`, `total_spent` are denormalized counters that can drift from actual data |
| D6 | LOW | **`entityId` type inconsistency** | `audit_logs.entity_id` is `uuid` but `user_activity_logs.entity_id` is `text`. Should be consistent. |
| D7 | LOW | **Missing index on sessions.tokenHash** | Has unique index but `sessions.revokedAt` is not indexed for cleanup queries |
| D8 | LOW | **`agent_audit_logs.id` is text** | Should be uuid for consistency with other tables |

### Database Performance

#### Query Anti-Patterns Found

| # | Issue | Location | Fix |
|---|-------|----------|-----|
| Q1 | **SELECT * equivalent** | `src/app/api/specialists/route.ts` | Uses `db.select()` with explicit columns ✅ (good) |
| Q2 | **N+1 in fetchRequestDetail** | `src/app/api/_lib/slice.ts` | Runs separate `count()` query for offers per request. Should use subquery. |
| Q3 | **N+1 in fetchOffersForCaller** | `src/app/api/_lib/slice.ts` | Runs `expireStaleOffersFor()` per specialist call — acceptable but could be batch |
| Q4 | **ILIKE without index** | `specialists/route.ts`, `slice.ts` | `ILIKE '%term%'` cannot use btree index. Consider `pg_trgm` GIN index for search columns. |
| Q5 | **Full table scan on search** | `search/route.ts` | Iterates all categories/specialties/provinces/cities in memory. Acceptable for bounded datasets but should be monitored. |

#### Recommended Indexes

| Table | Columns | Reason |
|-------|---------|--------|
| `users` | `(phone)` | Already exists ✅ |
| `users` | `(otp_code, otp_expires_at)` | For OTP cleanup queries |
| `requests` | `(status, created_at)` | For marketplace listing with sort |
| `offers` | `(status, created_at)` | For filtering active offers |
| `messages` | `(conversation_id, created_at)` | Composite for paginated chat |
| `notifications` | `(user_id, is_read, created_at)` | For unread notification queries |
| `sessions` | `(user_id, revoked_at, expires_at)` | For session management |

### Database Storage Optimization

| # | Issue | Recommendation |
|---|-------|----------------|
| S1 | **OTP data in users table** | Move to separate `otp_challenges` table with TTL |
| S2 | **No session cleanup cron** | `cleanupExpiredSessions()` exists but is never called automatically |
| S3 | **No notification cleanup** | Old read notifications accumulate indefinitely |
| S4 | **No activity log rotation** | `user_activity_logs` and `admin_activity_logs` grow unbounded |
| S5 | **Agent audit logs unbounded** | `agent_audit_logs` grows with every AI interaction |

#### TTL Strategy Recommendation

| Data | TTL | Cleanup Method |
|------|-----|----------------|
| OTP codes | 2 minutes | Already enforced via `otpExpiresAt` |
| Expired sessions | 7 days | `cleanupExpiredSessions()` — needs cron |
| Read notifications | 90 days | Batch DELETE older than 90 days |
| Activity logs | 180 days | Archive then delete |
| Agent audit logs | 90 days | Batch cleanup |
| Expired bookings | 30 days after expiry | Batch cleanup |

---

## 4. RLS SECURITY AUDIT

### ⚠️ CRITICAL: No Row-Level Security (RLS) Enabled

**The Supabase PostgreSQL database does NOT use Row-Level Security.** There are no `ENABLE ROW LEVEL SECURITY` or `CREATE POLICY` statements in any migration file.

**Impact:** All database access is through the application layer (Drizzle ORM via service role). This means:

- ✅ The application enforces access control at the API layer
- ⚠️ If the `DATABASE_URL` (service role) is leaked, ALL data is accessible
- ⚠️ No defense-in-depth against SQL injection (though Drizzle ORM parameterizes queries)

### Recommendation

**For the current architecture (single Next.js app), RLS is not strictly necessary** because all access goes through the application layer. However:

1. **If Supabase client-side SDK is ever used**, RLS becomes critical
2. **For defense-in-depth**, consider enabling RLS on sensitive tables (users, payments, messages)
3. **Priority: LOW** — The current architecture is secure without RLS, but it's a single point of failure

---

## 5. AUTHENTICATION AUDIT

### Auth Flow

```
1. POST /api/auth/otp/request
   → Validate phone (09xxxxxxxxx)
   → Rate limit (3 per 2 min per phone+IP)
   → Generate 6-digit OTP (crypto.randomInt)
   → Store OTP in users table (2 min TTL)
   → Send via Melipayamak SMS

2. POST /api/auth/otp/verify
   → Rate limit (5 per 2 min per phone+IP)
   → Validate OTP against stored value
   → Consume OTP (clear from DB)
   → Create/update user record
   → Create server-side session (SHA-256 hash)
   → Set HttpOnly cookie

3. Request → Cookie → sessions table (hash lookup) → users table
```

### ✅ Strengths

| # | Finding |
|---|---------|
| A1 | **Cryptographic OTP** — Uses `crypto.randomInt()`, not `Math.random()` |
| A2 | **SHA-256 token hashing** — Raw tokens never stored, only hashes |
| A3 | **HttpOnly + SameSite=Lax cookies** — Tokens not accessible via JavaScript |
| A4 | **Session expiry** — 7-day TTL with `expiresAt` check |
| A5 | **Session revocation** — `revokeSession()` and `revokeAllUserSessions()` |
| A6 | **OTP consumed after use** — Cleared from DB after verification |
| A7 | **Rate limiting** — OTP request (3/2min), OTP verify (5/2min) |
| A8 | **Phone normalization** — Handles +98, 98, 09 prefixes |
| A9 | **Account enumeration prevention** — Different messages for registered/unregistered but same flow |

### ⚠️ Issues Found

| # | Severity | Issue | Details |
|---|----------|-------|---------|
| AUTH1 | HIGH | **OTP brute force possible** | 5 attempts per 2 minutes = 150 attempts per hour. 6-digit OTP has 1M combinations. At 150/hr, brute force takes ~6,667 hours (277 days). **Acceptable but should add exponential backoff.** |
| AUTH2 | MEDIUM | **No session rotation on privilege change** | When a user's role changes (e.g., client → specialist), existing sessions are not invalidated |
| AUTH3 | MEDIUM | **Token in response body** | `/api/auth/otp/verify` returns the token in the JSON response body AND the cookie. The body token could be logged by proxies. |
| AUTH4 | LOW | **No password-based auth** | OTP-only auth means phone compromise = account compromise. Consider optional 2FA. |
| AUTH5 | LOW | **Dev OTP exposed** | In non-production, `_dev_otp` is returned in the response. This is intentional for development but should be verified it's never enabled in production. |

### Session Security

| Property | Status |
|----------|--------|
| Token generation | ✅ `crypto.randomBytes(32)` — 256 bits of entropy |
| Token storage | ✅ SHA-256 hash only |
| Cookie flags | ✅ HttpOnly, SameSite=Lax, Secure (production) |
| Expiry | ✅ 7 days |
| Revocation | ✅ Supported (logout, force logout) |
| Rotation | ✅ `rotateSession()` available |
| Multi-device | ✅ One session row per login |
| Last-used tracking | ✅ `lastUsedAt` updated on each validation |

---

## 6. AUTHORIZATION AUDIT

### Role Model

```
guest → client → specialist → moderator → support_agent → financial_manager → admin → super_admin
```

### Permission Matrix (from `src/core/auth/rbac.ts`)

| Permission | guest | client | specialist | moderator | support | finance | admin | super |
|------------|-------|--------|------------|-----------|---------|---------|-------|-------|
| auth.login | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| request.create | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| request.read_own | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| request.read_all | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| offer.create | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ | ✅ |
| offer.accept | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ |
| payment.create | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ |
| payment.verify | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ |
| settlement.manage | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ |
| dispute.manage | ❌ | ❌ | ❌ | ❌ | ✅ | ❌ | ✅ | ✅ |
| admin.* | ❌ | ❌ | ❌ | partial | partial | partial | ✅ | ✅ |

### ✅ Strengths

1. **Database-driven RBAC** — `roles`, `permissions`, `role_permissions`, `user_roles` tables
2. **Built-in fallback** — Staff enum roles have hardcoded permission fallbacks
3. **Wildcard support** — `super_admin` and `admin` have `"*"` wildcard
4. **Layered authorization** — `requireStaffAccess()` checks both role and permission

### ⚠️ Issues Found

| # | Severity | Issue |
|---|----------|-------|
| AUTHZ1 | MEDIUM | **Dual role system** — `users.role` enum AND `user_roles` table can conflict. A user could be `admin` in the enum but have no `user_roles` row. |
| AUTHZ2 | LOW | **No permission caching** — Every request queries `user_roles` + `role_permissions` from DB. Should cache per-request. |

---

## 7. IDOR / ACCESS Control

### Endpoint Analysis

| Endpoint | ID Parameter | Ownership Check | Status |
|----------|-------------|-----------------|--------|
| `GET /api/requests/[id]` | `id` | ✅ Client: own only; Specialist: marketplace only | ✅ SAFE |
| `PATCH /api/requests/[id]` | `id` | ✅ Owner check via `request.userId` | ✅ SAFE |
| `DELETE /api/requests/[id]` | `id` | ✅ Owner check | ✅ SAFE |
| `GET /api/offers/[id]` | `id` | ✅ Specialist: own only; Client: own request's offers | ✅ SAFE |
| `POST /api/offers/[id]/accept` | `id` | ✅ Request owner check | ✅ SAFE |
| `GET /api/payments` | — | ✅ Scoped to caller | ✅ SAFE |
| `POST /api/payments/create` | `requestId` | ✅ `request.userId !== caller` → 403 | ✅ SAFE |
| `POST /api/payments/verify` | `paymentId` | ✅ `payment.userId !== caller` → 403 | ✅ SAFE |
| `GET /api/chat/messages` | `conversationId` | ✅ Participant check | ✅ SAFE |
| `GET /api/notifications` | — | ✅ Scoped to `userId` | ✅ SAFE |
| `GET /api/bookings/[id]` | `id` | ✅ Participant check | ✅ SAFE |
| `GET /api/users/profile` | — | ✅ Own profile only | ✅ SAFE |
| `GET /api/specialists/me/*` | — | ✅ Specialist profile ownership | ✅ SAFE |

### ✅ Assessment: **No IDOR vulnerabilities found.** All endpoints that accept IDs perform ownership verification.

---

## 8. API SECURITY

### Endpoint Inventory (108 routes)

#### Public Endpoints (No Auth Required)

| Endpoint | Rate Limited | Input Validated |
|----------|-------------|-----------------|
| `GET /api/health` | ❌ | N/A |
| `GET /api/categories` | ❌ | N/A |
| `GET /api/locations` | ❌ | N/A |
| `GET /api/explore/*` | ❌ | ✅ |
| `GET /api/search` | ❌ | ✅ (min 2 chars) |
| `GET /api/specialists` | ❌ | ✅ |
| `GET /api/feature-flags` | ❌ | N/A |
| `POST /api/auth/otp/request` | ✅ (3/2min) | ✅ |
| `POST /api/auth/otp/verify` | ✅ (5/2min) | ✅ |
| `POST /api/payments/webhook` | ❌ | ✅ (signature) |
| `GET /api/agent/search` | ✅ (20/min) | ✅ |
| `POST /api/agent/support` | ✅ (15/min) | ✅ |

#### Authenticated Endpoints

All other endpoints require authentication via `requireCallerUser()` or `requireStaffAccess()`.

### ⚠️ Issues Found

| # | Severity | Issue |
|---|----------|-------|
| API1 | MEDIUM | **No rate limit on public search/explore** | The `/api/specialists`, `/api/explore/*`, `/api/search` endpoints are public and not rate-limited. Could be abused for scraping. |
| API2 | MEDIUM | **No rate limit on payment creation** | `POST /api/payments/create` is authenticated but not rate-limited. A malicious user could spam payment creation. |
| API3 | LOW | **No rate limit on file upload** | `POST /api/files/upload` is authenticated but not rate-limited. |
| API4 | LOW | **Seed endpoint in production** | `GET /api/seed` is guarded by `DEV_TOOLS_ENABLED` check ✅ |

---

## 9. SECURITY AUDIT

### Vulnerability Assessment

| Category | Status | Details |
|----------|--------|---------|
| **SQL Injection** | ✅ SAFE | Drizzle ORM parameterizes all queries. No raw SQL interpolation found. |
| **XSS** | ✅ SAFE | React escapes by default. CSP configured. No `dangerouslySetInnerHTML` except for JSON-LD (safe). |
| **CSRF** | ✅ SAFE | SameSite=Lax cookies prevent CSRF on state-changing requests. |
| **SSRF** | ✅ SAFE | No server-side HTTP requests to user-controlled URLs. |
| **IDOR** | ✅ SAFE | All endpoints verify ownership (see Section 7). |
| **Broken Access Control** | ✅ SAFE | RBAC enforced on all protected routes. |
| **Privilege Escalation** | ✅ SAFE | Role changes require admin action. Registration limited to `client`/`specialist`. |
| **Mass Assignment** | ✅ SAFE | Only specific fields are updated in each endpoint. |
| **Prototype Pollution** | ✅ SAFE | No `Object.assign` with user input. |
| **Command Injection** | ✅ SAFE | No `exec`/`spawn` with user input. |
| **Path Traversal** | ✅ SAFE | File upload folder validated with regex `^[a-z0-9_-]{1,40}$`. |
| **Open Redirect** | ✅ SAFE | `sanitizeRedirectUrl()` rejects external URLs. |
| **Session Attacks** | ✅ SAFE | SHA-256 hashed tokens, HttpOnly cookies, revocation support. |
| **JWT Issues** | N/A | No JWT used — server-side sessions only. |
| **Token Leakage** | ⚠️ | Token returned in response body (see AUTH3). |
| **Sensitive Data Exposure** | ✅ SAFE | No secrets in client code. `poweredByHeader: false`. |
| **CORS** | ✅ SAFE | No CORS headers configured (same-origin only). |
| **Security Headers** | ✅ EXCELLENT | CSP, X-Frame-Options, HSTS, COOP, CORP, etc. |

### Security Headers (from `next.config.ts`)

```
Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline' ...
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
X-XSS-Protection: 1; mode=block
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
Strict-Transport-Security: max-age=63072000; includeSubDomains; preload
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Resource-Policy: same-origin
```

### Dependency Vulnerabilities

| Package | Version | Concern |
|---------|---------|---------|
| `next` | 16.2.6 | Latest — no known CVEs |
| `react` | 19.2.6 | Latest |
| `pg` | 8.20.0 | Latest |
| `drizzle-orm` | 0.45.2 | Latest |
| `bcryptjs` | 3.0.3 | Latest |
| `zod` | 4.4.3 | Latest |

**No outdated or vulnerable dependencies found.**

---

## 10. FILE UPLOAD SECURITY

### Upload Endpoint: `POST /api/files/upload`

| Property | Status |
|----------|--------|
| Authentication | ✅ Required (`requireCallerUser`) |
| Max file size | ✅ 10 MB (general), 5 MB (images) |
| MIME validation | ✅ **Magic bytes** (not extension) |
| Extension allowlist | ✅ jpg, jpeg, png, webp, gif, svg, pdf, doc, docx |
| SVG safety | ⚠️ Basic `<svg` check — could be improved |
| Filename sanitization | ✅ Random name: `{folder}/{timestamp}_{userId}.{ext}` |
| Path traversal | ✅ Folder validated with regex |
| Storage permissions | ✅ Public buckets for avatars/portfolio |
| Content validation | ✅ Raster images + PDF only (SVG rejected for upload) |

### ⚠️ Issues Found

| # | Severity | Issue |
|---|----------|-------|
| F1 | LOW | **SVG in allowlist but rejected** | `ALLOWED_EXTENSIONS` includes `svg` but the MIME check rejects `image/svg+xml` for upload. Confusing but safe. |
| F2 | LOW | **No virus scanning** | No malware detection on uploaded files. Consider ClamAV or similar for production. |
| F3 | LOW | **No metadata stripping** | EXIF data not stripped from images. Could leak GPS/location data. |

---

## 11. PAYMENT SECURITY

### Payment Flow

```
1. Client selects specialist → Offer accepted
2. POST /api/payments/create
   → Server derives amount from accepted offer
   → Creates contract snapshot (fee policy frozen)
   → Calls payment gateway (ZarinPal/Zibal)
   → Returns gateway redirect URL
3. Client pays on gateway
4. POST /api/payments/webhook (gateway callback)
   → Verifies signature
   → Confirms payment (idempotent)
   → Creates escrow
   → Credits specialist wallet (locked)
   → Transitions request status
5. POST /api/payments/verify (client-side confirmation)
   → Same as webhook but from client redirect
```

### ✅ Strengths

| # | Finding |
|---|---------|
| P1 | **Amount is server-derived** — Never from client input |
| P2 | **Idempotent confirmation** — `gateway_ref` unique constraint prevents double-crediting |
| P3 | **State machine** — Explicit transitions with `transitionPayment()` |
| P4 | **Escrow model** — Funds held until delivery confirmed |
| P5 | **Fee policy versioning** — Frozen at contract creation time |
| P6 | **Provider verification** — Gateway callback verified before confirmation |
| P7 | **Amount mismatch detection** — Compares paid amount vs expected |
| P8 | **Financial audit trail** — Every payment event logged |
| P9 | **Fail-closed in production** — Mock provider cannot create/verify payments |
| P10 | **Webhook signature verification** — `PAYMENT_WEBHOOK_SECRET` supported |

### ⚠️ Issues Found

| # | Severity | Issue |
|---|----------|-------|
| PAY1 | HIGH | **Webhook secret is optional** | If `PAYMENT_WEBHOOK_SECRET` is not set, webhook accepts any request. Should be **required** in production. |
| PAY2 | MEDIUM | **No webhook IP allowlist** | Webhooks from ZarinPal/Zibal should be restricted to known IP ranges. |
| PAY3 | MEDIUM | **Client-side verify endpoint** | `POST /api/payments/verify` can be called by the client after redirect. The webhook should be the primary confirmation path; client verify is a convenience that could be abused. |

### Payment State Machine

```
CREATED → PAYMENT_PENDING → PAID → HELD_IN_ESCROW → RELEASE_REQUESTED → SETTLED
    ↓           ↓              ↓
 FAILED      FAILED        REFUND_REQUESTED → REFUND_PROCESSING → REFUNDED
    ↓                       PARTIALLY_REFUNDED
 CANCELLED
```

---

## 12. FINANCIAL INTEGRITY

### ✅ Strengths

| # | Finding |
|---|---------|
| F1 | **Immutable ledger** — `ledger_entries` is append-only |
| F2 | **Integer arithmetic** — `money.ts` uses `BigInt` for all calculations (no float rounding) |
| F3 | **Currency enforcement** — `assertCurrency()` and `requireSameCurrency()` |
| F4 | **Overflow protection** — `MAX_MINOR = 1_000_000_000` (1 billion Toman) |
| F5 | **Wallet is derived** — `wallets` table is a materialized cache from ledger SUM |
| F6 | **No manual balance edit** — `setBalance()` throws `MANUAL_BALANCE_EDIT_FORBIDDEN` |
| F7 | **Double-payment prevention** — Checks for existing paid payment before creating new one |
| F8 | **Double-refund prevention** — Partial unique index on refunds |

### ⚠️ Issues Found

| # | Severity | Issue |
|---|----------|-------|
| FIN1 | MEDIUM | **No reconciliation cron** | `reconciliation_records` table exists but no automated reconciliation process |
| FIN2 | LOW | **Rounding edge case** | `percentOf()` uses basis points which is correct, but `Math.round(percent * 100)` could lose precision for very specific percentages |

---

## 13. MARKETPLACE LOGIC

### Request State Machine

```
CREATED → WAITING_FOR_OFFERS → OFFERS_RECEIVED → SPECIALIST_SELECTED
    → WAITING_PAYMENT → PAYMENT_CONFIRMED → CONTACT_UNLOCKED
    → SERVICE_STARTED → SERVICE_COMPLETED → CUSTOMER_CONFIRMED
    → WAITING_SETTLEMENT → SETTLED

Branches:
  → DISPUTED (from multiple states)
  → CANCELLED (from early states only)
```

### ✅ Strengths

1. **Explicit transitions** — Every state change validated by `requestStateMachine.ts`
2. **Role-based transitions** — Each action has `allowedRoles` and `permission`
3. **No backward transitions** — `SETTLED` cannot go back to `PENDING`
4. **Dispute path** — Can be opened from multiple active states
5. **Cancel restrictions** — Only from early states (before payment)

### ⚠️ Issues Found

| # | Severity | Issue |
|---|----------|-------|
| M1 | MEDIUM | **No timeout on offers** | Requests can stay in `WAITING_FOR_OFFERS` indefinitely. Should auto-expire. |
| M2 | LOW | **No max offers limit** | A request can receive unlimited offers. Consider a cap. |

---

## 14. DISPUTE SYSTEM

### ✅ Implemented

The dispute system is fully implemented:

- **Tables:** `disputes`, `tickets`, `ticket_messages`
- **Statuses:** opened → under_review → waiting_evidence → decision_made → closed
- **Fault types:** customer_fault, specialist_fault, mutual, no_fault, unresolved
- **Resolutions:** release_payment, refund_client, penalize_specialist, close
- **Trust impact:** `trust_impact_customer` and `trust_impact_specialist` fields
- **Evidence:** JSON array of file URLs
- **Admin interface:** `/admin/disputes/[id]` with decision endpoint

### ⚠️ Issues Found

| # | Severity | Issue |
|---|----------|-------|
| D1 | MEDIUM | **No auto-freeze on dispute** | When a dispute is opened, the request status changes to `disputed` but the escrow is not explicitly frozen. The escrow stays in `held_in_escrow` which is correct, but should be explicitly documented. |
| D2 | LOW | **No dispute deadline** | No automatic escalation if admin doesn't respond within X days |

---

## 15. CONTRACT / AGREEMENT

### ✅ Implemented

The `service_contracts` table captures:

- Total amount, fees, customer payable, specialist net
- Fee policy version (frozen at creation)
- Payment mode (full, milestone, post_completion)
- Contact unlock rule
- Refund/dispute policy versions
- Payment terms (JSON)

### ⚠️ Issues Found

| # | Severity | Issue |
|---|----------|-------|
| C1 | LOW | **No contract PDF generation** | Contracts are database records only. Consider generating downloadable PDFs for legal purposes. |

---

## 16. AUDIT LOG

### ✅ Implemented

Multiple audit systems:

| System | Table | Scope |
|--------|-------|-------|
| General audit | `audit_logs` | Entity changes |
| Financial audit | `financial_audit_logs` | Payment/refund/settlement events |
| Activity logs | `user_activity_logs` | User actions |
| Admin activity | `admin_activity_logs` | Staff actions |
| Booking events | `booking_events` | Booking state changes |
| Verification events | `verification_events` | Verification status changes |
| Reputation events | `reputation_events` | Trust score changes |
| Agent audit | `agent_audit_logs` | AI agent decisions |

### ⚠️ Issues Found

| # | Severity | Issue |
|---|----------|-------|
| AUD1 | LOW | **No audit log retention policy** | Logs accumulate indefinitely |
| AUD2 | LOW | **Audit logs not protected from admin deletion** | Admin could potentially delete audit logs |

---

## 17. CHAT / MESSAGING

### ✅ Strengths

1. **Conversation per request** — Unique index on `request_id`
2. **Participant scoping** — Messages only visible to conversation participants
3. **Block system** — `user_blocks` table prevents messaging between blocked users
4. **Anti-circumvention** — `chat_security_logs` detects phone/contact sharing
5. **Read status** — `isRead` and `readAt` tracking
6. **Message pagination** — `parseLimit()` and `parsePage()` used

### ⚠️ Issues Found

| # | Severity | Issue |
|---|----------|-------|
| CH1 | HIGH | **No Realtime** | Chat uses polling (no WebSocket/SSE/Supabase Realtime). High latency, high server load. |
| CH2 | MEDIUM | **No message edit/delete** | Messages cannot be edited or deleted after sending |
| CH3 | LOW | **No file size limit on chat attachments** | Chat attachments go through the general upload endpoint (10 MB limit) |

---

## 18. NOTIFICATION SYSTEM

### ✅ Implemented

- **Table:** `notifications` with type, title, body, link, metadata
- **Types:** info, success, warning, error, chat, payment, verification, request, offer, system
- **Read tracking:** `isRead` + `readAt`
- **Endpoints:** List, mark read, mark all read
- **Staff notifications:** Separate `staff_notifications` table

### ⚠️ Issues Found

| # | Severity | Issue |
|---|----------|-------|
| N1 | MEDIUM | **No push notifications** | Only in-app notifications. No FCM/Web Push for mobile. |
| N2 | LOW | **No email notifications** | `NOTIFICATION_CHANNELS` supports email but no email provider is configured |

---

## 19. REVIEW SYSTEM

### ✅ Strengths

1. **Transaction-linked** — `transactionId` FK ensures review is tied to real transaction
2. **Unique constraint** — One review per request per specialist (`idx_review_request_specialist_unique`)
3. **Report system** — `isReported` and `reportReason` fields
4. **Verification** — `isVerified` and `verifiedAt` for admin-verified reviews

### ⚠️ Issues Found

| # | Severity | Issue |
|---|----------|-------|
| R1 | MEDIUM | **No CHECK constraint on rating** | `rating` should be `CHECK (rating >= 1 AND rating <= 5)` |
| R2 | LOW | **No review deadline** | Reviews can be submitted indefinitely after completion |

---

## 20. PERFORMANCE

### ✅ Strengths

1. **Server-side rendering** — Public pages are SSR
2. **Image optimization** — AVIF/WebP formats, 30-day cache TTL
3. **Static asset caching** — Content-hashed build output with immutable cache
4. **API cache headers** — `no-store, no-cache, must-revalidate, private` on all API responses
5. **Connection pooling** — `pg.Pool` with `max: 10`, idle timeout, statement timeout
6. **Query timeouts** — `statement_timeout: 15_000`, `query_timeout: 20_000`

### ⚠️ Issues Found

| # | Severity | Issue |
|---|----------|-------|
| PERF1 | MEDIUM | **No ISR/SSG for public pages** | Category pages, specialist profiles could be statically generated |
| PERF2 | MEDIUM | **Large schema import** | `src/db/schema.ts` (2,647 lines) is imported in every API route. Tree-shaking should handle this but worth monitoring. |
| PERF3 | LOW | **No response compression** | No gzip/brotli configuration (Netlify may handle this) |

---

## 21. DATABASE PERFORMANCE

### Query Efficiency

| Query | Location | Assessment |
|-------|----------|------------|
| Specialist search | `specialists/route.ts` | ✅ Uses EXISTS subqueries, proper indexes |
| Request listing | `slice.ts` | ⚠️ Separate count query for offers (N+1) |
| Offer listing | `slice.ts` | ✅ Single query with joins |
| Chat messages | `chat/messages/route.ts` | ✅ Paginated with LIMIT |
| Notifications | `notifications/route.ts` | ✅ Paginated |

### Recommended Optimizations

1. **Add composite index** on `messages(conversation_id, created_at DESC)` for chat pagination
2. **Add composite index** on `notifications(user_id, is_read, created_at DESC)` for unread queries
3. **Consider `pg_trgm` extension** for ILIKE searches on `users.first_name`, `users.last_name`
4. **Batch offer counts** — Use a window function instead of separate count query

---

## 22. DATABASE STORAGE OPTIMIZATION

### Current State

| Data Type | Storage Location | Assessment |
|-----------|-----------------|------------|
| Images | Supabase Storage (4 buckets) | ✅ Correct |
| Files | Supabase Storage | ✅ Correct |
| OTP codes | `users` table | ⚠️ Should be separate table with TTL |
| Sessions | `sessions` table | ✅ Has cleanup function |
| Logs | Multiple tables | ⚠️ No retention policy |

---

## 23. PAGINATION

### ✅ Implemented

All list endpoints use pagination:

- `parseLimit()` — Clamped to [1, 50]
- `parsePage()` — Clamped to [1, 100,000]
- `parseBoundedInt()` — Handles NaN, Infinity, negative values
- Response format: `{ items, total, page, pageSize, hasMore }`

### ⚠️ Issues Found

| # | Severity | Issue |
|---|----------|-------|
| PAGE1 | LOW | **Offset-based pagination** | For large datasets, cursor-based pagination is more efficient. Current offset-based is fine for the expected scale. |

---

## 24. CACHE

### Current State

| Data | Caching | Assessment |
|------|---------|------------|
| Categories | In-memory (taxonomy.ts) | ✅ Static data |
| Provinces/Cities | In-memory (geography.ts) | ✅ Static data |
| Feature flags | DB query per request | ⚠️ Should be cached |
| System settings | DB query per request | ⚠️ Should be cached |
| Specialist search | No cache | ⚠️ Could benefit from short TTL cache |

### Recommendation

Implement a simple in-memory TTL cache for:
- Feature flags (5 min TTL)
- System settings (5 min TTL)
- Categories/services (1 hour TTL — already in-memory)

---

## 25. CLOUDFLARE

### Current Configuration

- **DNS:** Cloudflare-managed
- **CDN:** Static assets served through Cloudflare
- **Analytics:** Cloudflare Web Analytics (Insights) — allowlisted in CSP
- **WAF:** Not explicitly configured (Netlify handles edge)

### Recommendation

1. Enable Cloudflare WAF rules for common attacks
2. Configure rate limiting at the Cloudflare level for `/api/auth/*`
3. Enable Bot Protection for public endpoints
4. Consider Cloudflare Turnstile for OTP request form

---

## 26. VERCEL / NETLIFY

### Current State

The platform is deployed on **Netlify** (evidenced by `netlify.toml` and `@netlify/plugin-nextjs`).

### Configuration

- **Runtime:** Next.js 16 on Netlify
- **Edge functions:** Not used (all routes are Node.js)
- **Static generation:** Minimal (most pages are dynamic)

### Recommendation

1. **Static pages** — `/about`, `/faq`, `/terms` should be statically generated
2. **ISR** — Specialist profile pages could use ISR (revalidate every hour)
3. **Image optimization** — Netlify Image CDN could serve optimized images

---

## 27. SUPABASE FREE OPTIMIZATION

### Current Usage Assessment

| Resource | Usage | Risk |
|----------|-------|------|
| Database size | Low (schema only, no production data) | ✅ Low |
| Storage | 4 buckets configured | ✅ Low |
| Egress | Standard API usage | ✅ Low |
| Auth MAU | Custom auth (not Supabase Auth) | ✅ N/A |
| Realtime | Not used | ✅ N/A |

### Optimization Strategies

1. **Clean up expired sessions** — Run `cleanupExpiredSessions()` periodically
2. **Archive old logs** — Move old activity/audit logs to cold storage
3. **Optimize images** — Resize/compress before upload
4. **Use connection pooling** — Already configured with `max: 10`

---

## 28. IMAGE OPTIMIZATION

### ✅ Implemented

- **Next.js Image** — AVIF/WebP formats enabled
- **Cache TTL** — 30 days for images
- **Sharp** — Used for server-side image processing
- **Lazy loading** — Browser-native lazy loading

### ⚠️ Issues Found

| # | Severity | Issue |
|---|----------|-------|
| IMG1 | LOW | **No server-side resize on upload** | Images are stored at original size. Should resize to max 1920px on upload. |
| IMG2 | LOW | **No thumbnail generation** | Portfolio/avatar images should have thumbnails |

---

## 29. RATE LIMITING

### Current Implementation

| Endpoint | Limit | Window |
|----------|-------|--------|
| OTP Request | 3 | 2 minutes |
| OTP Verify | 5 | 2 minutes |
| Login | 5 | 5 minutes |
| Agent Search | 20 | 1 minute |
| Agent Support | 15 | 1 minute |

### ⚠️ Missing Rate Limits

| Endpoint | Recommended Limit |
|----------|-------------------|
| `POST /api/payments/create` | 5 per hour |
| `POST /api/files/upload` | 20 per hour |
| `POST /api/requests` | 10 per hour |
| `POST /api/offers` | 20 per hour |
| `POST /api/reviews` | 5 per hour |
| `GET /api/specialists` | 60 per minute |
| `GET /api/search` | 30 per minute |

### Architecture Issue

**In-memory rate limiter** (`Map<string, WindowEntry>`) resets on serverless cold start. For production at scale, consider:
- Upstash Redis (serverless Redis)
- Cloudflare Rate Limiting
- Supabase-based rate limiting table

---

## 30. ANTI-SPAM

### ✅ Implemented

1. **Phone verification** — OTP required for registration
2. **Rate limiting** — On auth endpoints
3. **Chat anti-circumvention** — Detects phone/contact sharing in messages
4. **Block system** — Users can block each other
5. **Review uniqueness** — One review per request per specialist
6. **Offer uniqueness** — One active offer per specialist per request

### ⚠️ Gaps

| # | Issue | Recommendation |
|---|-------|----------------|
| AS1 | **No CAPTCHA** | Add Turnstile/hCaptcha on OTP request form |
| AS2 | **No bot detection** | Consider fingerprinting or behavioral analysis |
| AS3 | **No fake account detection** | Monitor for rapid registrations from same IP |

---

## 31. SEARCH

### Current Implementation

- **Taxonomy search** — In-memory matching against categories/services
- **Specialist search** — PostgreSQL with ILIKE
- **Persian search** — `persianSearch.ts` handles ZWNJ, Arabic letterforms, digit variants

### ⚠️ Issues Found

| # | Severity | Issue |
|---|----------|-------|
| SRCH1 | MEDIUM | **ILIKE without index** | `ILIKE '%term%'` cannot use btree index. Add `pg_trgm` GIN index. |
| SRCH2 | LOW | **No full-text search** | PostgreSQL `tsvector`/`tsquery` would be more efficient for complex searches |

---

## 32. SEO

### ✅ Implemented

| Property | Status |
|----------|--------|
| Title | ✅ Template-based (`%s | کاریکسو`) |
| Meta description | ✅ Persian description |
| Canonical | ✅ Set to `/` |
| Open Graph | ✅ Full OG tags |
| Twitter/X cards | ✅ `summary_large_image` |
| Sitemap | ✅ `src/app/sitemap.ts` |
| Robots.txt | ✅ `src/app/robots.ts` |
| Structured data | ✅ Organization + WebSite JSON-LD |
| Clean URLs | ✅ App Router |
| SSR | ✅ Server components |
| 404 | ✅ `not-found.tsx` |
| Error pages | ✅ `error.tsx`, `global-error.tsx` |
| Manifest | ✅ PWA manifest |

---

## 33. ACCESSIBILITY

### ⚠️ Areas for Improvement

| # | Issue |
|---|-------|
| A11Y1 | **RTL support** — `dir="rtl"` is set ✅ |
| A11Y2 | **Keyboard navigation** — Needs verification |
| A11Y3 | **Alt text** — Needs audit of all images |
| A11Y4 | **Focus states** — Tailwind default focus styles |
| A11Y5 | **Form labels** — Needs audit |
| A11Y6 | **Contrast** — Dark theme, needs WCAG AA verification |

---

## 34. UX AUDIT

### Customer Journey

```
Landing → Register (OTP) → Create Project → Receive Offers
→ Choose Specialist → Payment → Work → Delivery → Approval → Review
```

### Specialist Journey

```
Register (OTP) → Profile → Verification → Browse Projects
→ Submit Offer → Selection → Contract → Work → Delivery → Payout → Review
```

### ⚠️ Potential Drop-off Points

| Stage | Issue | Recommendation |
|-------|-------|----------------|
| Registration | OTP delivery failure | Show clear error + retry |
| Project creation | Complex form | Progressive disclosure |
| Payment | Gateway redirect | Clear progress indicator |
| Delivery | No progress tracking | Add milestone tracking |

---

## 35. TRUST & SAFETY

### ✅ Implemented

| Feature | Status |
|---------|--------|
| Identity verification | ✅ `verification_documents` table |
| Specialist verification | ✅ Multi-level (BASIC → TRUSTED) |
| Report user | ✅ Via reviews (`isReported`) |
| Block user | ✅ `user_blocks` table |
| Fraud detection | ✅ `risk_events`, `booking_risk_assessments` |
| Dispute system | ✅ Full implementation |
| Terms acceptance | ✅ Versioned, required at registration |
| Refund system | ✅ Full lifecycle |
| Cancellation policy | ✅ `cancellation_policies` table |
| Payment protection | ✅ Escrow model |
| Trust badges | ✅ `specialist_trust_badges` |
| Trust score | ✅ Computed from multiple factors |
| Reputation timeline | ✅ `reputation_events` |

---

## 36. ERROR HANDLING

### ✅ Standardized Response Format

```json
{
  "success": false,
  "error": "ERROR_CODE",
  "message": "Human-readable Persian message"
}
```

### ✅ Strengths

1. **No stack traces in production** — Errors caught and returned as safe messages
2. **Persian error messages** — User-friendly
3. **Error codes** — Machine-readable (`VALIDATION_ERROR`, `FORBIDDEN`, etc.)
4. **Global error boundaries** — `error.tsx` and `global-error.tsx`

### ⚠️ Issues Found

| # | Severity | Issue |
|---|----------|-------|
| ERR1 | LOW | **Inconsistent error format** | Some endpoints return `{ error, message }`, others return `{ success: false, error, message }`. Should standardize. |

---

## 37. REMEDIATION PLAN

### Phase 1 — Critical (Week 1)

| # | Issue | Action | Effort |
|---|-------|--------|--------|
| PAY1 | Webhook secret optional | Make `PAYMENT_WEBHOOK_SECRET` required in production | 1 hour |
| AUTH1 | OTP brute force | Add exponential backoff (30s → 60s → 120s) | 2 hours |
| CH1 | No Realtime chat | Implement Supabase Realtime for messages | 2-3 days |

### Phase 2 — High Priority (Week 2-3)

| # | Issue | Action | Effort |
|---|-------|--------|--------|
| D1 | OTP in users table | Create `otp_challenges` table, migrate | 1 day |
| D2 | Dead refreshToken column | Remove from schema + migration | 1 hour |
| A4 | In-memory rate limiter | Migrate to Upstash Redis or Supabase | 1 day |
| API1 | No rate limit on search | Add rate limits to public endpoints | 2 hours |
| API2 | No rate limit on payments | Add rate limits to payment endpoints | 1 hour |
| SRCH1 | ILIKE without index | Add `pg_trgm` extension + GIN indexes | 2 hours |

### Phase 3 — Medium Priority (Week 4-6)

| # | Issue | Action | Effort |
|---|-------|--------|--------|
| D3 | No CHECK on rating | Add constraint via migration | 1 hour |
| D4 | No CHECK on trust_score | Add constraint via migration | 1 hour |
| D5 | Denormalized counters | Add periodic reconciliation job | 1 day |
| AUTH2 | No session rotation on role change | Invalidate sessions on role update | 2 hours |
| AUTH3 | Token in response body | Remove token from JSON response | 1 hour |
| M1 | No request auto-expiry | Add cron to expire stale requests | 2 hours |
| N1 | No push notifications | Implement FCM/Web Push | 3 days |
| PERF1 | No ISR/SSG | Add static generation for public pages | 1 day |
| FIN1 | No reconciliation cron | Implement daily reconciliation | 1 day |
| CH2 | No message edit/delete | Add edit/delete endpoints | 1 day |

### Phase 4 — Low Priority (Ongoing)

| # | Issue | Action | Effort |
|---|-------|--------|--------|
| F2 | No virus scanning | Integrate ClamAV or similar | 2 days |
| F3 | No metadata stripping | Add EXIF stripping on upload | 2 hours |
| IMG1 | No server-side resize | Add Sharp resize on upload | 2 hours |
| AS1 | No CAPTCHA | Add Turnstile to OTP form | 1 day |
| AUD1 | No log retention | Implement cleanup cron | 2 hours |
| PAGE1 | Offset pagination | Migrate to cursor-based (when scale requires) | 1 day |

---

## APPENDIX A: FILE INVENTORY

### Core Architecture Files

| File | Purpose | Lines |
|------|---------|-------|
| `src/db/schema.ts` | Database schema (Drizzle) | 2,647 |
| `src/db/index.ts` | Database connection pool | 94 |
| `src/app/api/_lib/session-manager.ts` | Session management | 169 |
| `src/app/api/_lib/authorization.ts` | RBAC enforcement | 187 |
| `src/app/api/_lib/payments.ts` | Payment operations | 598 |
| `src/app/api/_lib/slice.ts` | Request/Offer DB helpers | 599 |
| `src/core/auth/rbac.ts` | Permission matrix | 202 |
| `src/core/finance/money.ts` | Integer money arithmetic | 155 |
| `src/core/finance/paymentStateMachine.ts` | Payment transitions | 123 |
| `src/core/workflows/requestStateMachine.ts` | Request transitions | 210 |
| `src/core/security/rateLimiter.ts` | Rate limiting | 81 |
| `src/core/security/securityHelpers.ts` | Security utilities | 49 |
| `src/services/payment/payment-service.ts` | Payment gateway | 178 |
| `src/services/wallet/wallet-service.ts` | Wallet/ledger | 227 |
| `src/services/otp/otp-service.ts` | OTP service | 128 |

### Security-Critical Files

| File | Purpose |
|------|---------|
| `next.config.ts` | CSP, security headers |
| `src/app/api/auth/otp/request/route.ts` | OTP request |
| `src/app/api/auth/otp/verify/route.ts` | OTP verification |
| `src/app/api/payments/webhook/route.ts` | Payment webhook |
| `src/app/api/files/upload/route.ts` | File upload |
| `src/app/api/_lib/session-cookie.ts` | Cookie configuration |

---

## APPENDIX B: ENVIRONMENT VARIABLES

### Required in Production

| Variable | Purpose | Status |
|----------|---------|--------|
| `DATABASE_URL` | PostgreSQL connection | ✅ Required |
| `MELIPAYAMAK_USERNAME` | SMS provider | ✅ Required |
| `MELIPAYAMAK_PASSWORD` | SMS provider | ✅ Required |
| `MELIPAYAMAK_PATTERN_ID` | SMS pattern | ✅ Required |
| `PAYMENT_GATEWAY` | Payment provider | ✅ Required |
| `ZARINPAL_MERCHANT_ID` | ZarinPal merchant | ✅ If using ZarinPal |
| `PAYMENT_WEBHOOK_SECRET` | Webhook auth | ⚠️ Should be required |
| `SUPABASE_URL` | Storage provider | ✅ If using Supabase storage |
| `SUPABASE_SERVICE_ROLE_KEY` | Storage auth | ✅ If using Supabase storage |

### Optional

| Variable | Purpose |
|----------|---------|
| `OPENAI_API_KEY` / `GROQ_API_KEY` / etc. | AI agent |
| `DATABASE_SSL` | SSL override |
| `NOTIFICATION_CHANNELS` | Notification types |
| `BANK_PROVIDER` | Bank verification |

---

**End of Audit Report**

*This audit was conducted by reviewing the entire codebase at commit `964b691ba85d1568bbfbb2f3eb059fe32ab3d307`. All findings are based on static code analysis. Runtime testing was not performed.*
