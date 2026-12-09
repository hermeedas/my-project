> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# Karixo Platform — Final End-to-End Product Audit

**Date:** 2026-08-31 · **Build:** commit `17b4500` (P1–P10 hardening, not pushed) · **Environment:** embedded PostgreSQL 18.4 (127.0.0.1:5432), 30 migrations + seed + RBAC sync, `npx next build` OK, app served from `next start -p 3100` (`CONTEXT=deploy-preview`, `NEXT_PUBLIC_USE_MOCK_API=true`).

**Method:** every flow was *executed live* over the HTTP API with a cookie-jar driver (real sessions, real DB rows inspected after each step — escrows, ledger, wallets, transactions, settlements, reviews, notifications). Browser E2E specs remain CI-only (Playwright browsers unavailable in sandbox); page-level checks were done via HTTP (status, redirects, server render) plus code reading.

---

## 1. What was verified live (Flow-by-Flow)

### Flow 1 — Auth (OTP + recovery + sessions) ✅
| Step | Result |
|---|---|
| OTP request/verify (client) | 200, session cookie issued |
| Recovery codes generate | 8 codes, shown once |
| Logout → login with recovery code | 200 |
| **Reuse of a used recovery code** | **400 `INVALID_CODE`** (single-use ✅) |
| Wrong phone | generic error (no account enumeration) ✅ |
| Sessions list | 4 rows, current marked, **no `tokenHash` leak** ✅ |
| Revoke other session / self-revoke / nonexistent | 200 / 400 `CANNOT_REVOKE_CURRENT` / 404 ✅ |
| **OTP verify rate limit** | **429 `RATE_LIMITED` after 5 verifies / 2 min** — limiter works ✅ |

### Flow 2 — Staff TOTP (fail-closed MFA) ✅
Enroll → activate → logout → login **without** TOTP → **403 `TOTP_REQUIRED`** (fail-closed) → login with TOTP → 200.

### Flow 3 — Sessions ✅ (see Flow 1)

### Flow 4 — Marketplace money journey (core) ✅
Executed end-to-end on request `req_1788205237897` / offer `off_1788205237915` / escrow `86bc7cb1…`:

| Step | Result | DB evidence |
|---|---|---|
| Client creates request | 200 | `requests` row |
| Verified specialist creates offer | 200 | `off_…` |
| Client accepts offer | 200 | request `specialist_selected` |
| Payment create | 200 | txn `pay_…` |
| Payment verify | 200 | request `payment_confirmed`; **escrow `held_in_escrow`** |
| Escrow math | — | amount **850,000** · commission **68,000 (8%)** · settlement **782,000** |
| Ledger after payment | — | `payment_succeeded` +850,000 / `platform_fee` +68,000 / `specialist_payable` +782,000 (all `posted`) |
| Specialist wallet | — | locked **782,000** |
| start_service → complete_service → confirm_completion | 200 / 200 / 200 | request `service_started` → `service_completed` (escrow syncs) → `customer_confirmed` |
| Specialist escrow-release | 200 | request `waiting_settlement`, escrow `release_requested` |
| Finance approve (super_admin) | 200 | request + escrow **`settled`**; wallet locked 782,000 → **available 782,000**; ledger `settlement_completed` debit+credit 782,000; txn `settlement/settled` |
| Guards | — | stale `currentStatus` → **409 `STATE_CONFLICT`**; disallowed transition → graceful 403; non-owner / non-selected specialist → 403; **client cannot create offers → 403** |

**Root-cause note (the earlier “create-offer 403” mystery):** not a product bug. The audit driver kept a stale session after an OTP **rate-limit 429** (login failure was silently ignored), so the offer POST ran under the *client's* session and the API correctly answered 403 FORBIDDEN. The rate limiter, the role gate, and the error path all behaved correctly. Driver was fixed (session cleared per identity switch via `/auth/dev-login`) and the journey ran green.

### Flow 5 — Reviews ✅
Review after settlement (client) → 200; specialist `trust_score` 92 → **100**, rating 5.00; **duplicate review → 409 `DUPLICATE_REVIEW`** (DB unique index backstop). Lifecycle gate (`REVIEW_NOT_AVAILABLE` before confirmation) is in the route.

### Flow 6 — Notifications ✅
Client had 7 notifications from Flow 4 with correct Persian content and links (`پروژه شما آغاز شد`, `پروژه تکمیل شد`, `امکان ثبت نظر`, `پرداخت موفق`, `پیشنهاد جدید`). Mark-read / read-all (PATCH) → `isRead: true`. `staff/notifications` works for support (`system.status.view` is in the support builtin set).

### Flow 7 — Search / explore / data scoping ✅
`/search?q=کولر` → service “تعمیر کولر گازی” + results; `/explore/requests`, `/explore/specialists`, `/categories`, `/locations`, `/favorites` all 200. **Scoping verified:** client sees only own requests (6/6 owned); specialist sees only marketplace feed (`waiting_for_offers`/`offers_received`); staff sees all. Request detail: unrelated specialist → **403**; owner → 200.

### Flow 8 — Dashboards ✅ (with a caveat, see issues)
`/client/trust`, `/specialists/me/summary` + `/earnings` (wallet 782,000 available), `/staff/dashboard`, `/admin/dashboard` (real KPIs: totalRevenue 850,000, totalCommission 68,000 from the test flow), `/admin/analytics`, `/admin/activity-log`, `/admin/roles`, `/admin/users`, `/system/status` — all 200 for the right roles.

### Flow 9 — Withdrawals ✅
Add bank card → 200 (Luhn-validated, masked PAN returned, no PAN leak); withdrawal request 500,000 → **wallet debited immediately** (782,000 → 282,000, funds reserved), ledger `payout_requested` −500,000; finance list + approve → settlement `completed`, txn `settlement/settled` 500,000.

### Flow 10 — Chat ✅
Per-request conversation auto-created (`conv_req_…`, participants client + specialist); message POST → 200 with sender/content/attachment fields; unknown conversation → 404.

### Flow 11 — RBAC matrix (spot-checked) ✅
| Caller | Target | Result |
|---|---|---|
| client | `/admin/users`, `/finance/withdrawals`, `/specialists/me/withdrawals`, `POST /offers`, `/client/trust`(as specialist) | all **403** ✅ |
| specialist | `/admin/dashboard`, finance escrow process, `/client/trust` | all **403** ✅ |
| support_agent | `/admin/users` 200 (has `admin.users.view`) · finance escrow process **403** · `/admin/finance` 403 · staff dashboard 200 | correct ✅ |
| super_admin | `/admin/finance`, `/admin/roles`, `/admin/analytics`, `/admin/activity-log`, `/system/status` | all **200** ✅ |
| unverified specialist | `POST /offers` on open request | **200 — no verification gate** (see issues) |

---

## 2. Issues found — classified (Product / Test / Config / Env)

### 🔴 1. Dispute & arbitration workflow is a silent dead-end *(product)*
- The `disputes` table is **never inserted into anywhere in the codebase** (verified: no `insert(disputes)` in `src/`; only reads/updates).
- The client “مرکز داوری و حل اختلاف” page (`/client/requests/[id]/dispute`) posts a **ticket** with `category:"dispute"` — it lands in `tickets`, never becomes a `disputes` row.
- Consequence: the escrow **dispute-hold safety valve is non-functional** — the release/settlement check `SELECT … FROM disputes WHERE request_id=… AND status NOT IN ('closed')` is always empty, so disputed money is never held. `admin/disputes` list stays empty and the arbitration decision route (`release`/`refund` funds) is **unreachable dead logic**.
- Severity: for a payments platform, a money-safety feature that silently never fires is a release blocker **unless disputes are explicitly descoped** (then the UI page + admin decision UI should be hidden/gated and the escrow checks documented as not-yet-wired).

### 🔴 2. Production integrations are stubs (mock/preview only) *(env/config)*
- `POST /api/payments/webhook` → **503 `WEBHOOK_UNCONFIGURED`**; payment success is simulated by `verify` (mock provider).
- `POST /api/realtime/token` → **503 `REALTIME_NOT_CONFIGURED`**; chat currently works but without a realtime provider.
- These are not code bugs — the platform is architected for providers to be plugged in. But **release to real production requires wiring a payment gateway (webhook secret) and a realtime provider**; without them the payment confirmation and chat-realtime features don't exist in prod. Also: no `financial_manager` / `moderator` dev test account exists, so those RBAC surfaces aren't reachable in dev login (test-coverage gap, not a code bug).

### 🟠 3. Settlement transaction records gross instead of net *(product/accounting)*
- Escrow settlement txn: `transactions` row `type=settlement, amount=850,000` (gross) while the actual money movement is **782,000** (net of 8% commission). The withdrawal txn records 500,000 correctly. An auditor reconciling `transactions` vs `ledger_entries` will see a 68,000 phantom difference per escrow.
- Related: `settlements` table carries both `amount` (decimal) and nullable `amount_minor` (integer) — dual representation, `amount_minor` unused in the withdrawal path (dead column).
- Also: ledger has `platform_fee` +68,000 credit with **no offsetting debit/liability entry** — the ledger isn't strictly double-entry balanced across the lifecycle (no asset/liability accounts). Consistent and auditable for the money that moves, but not a full GL.

### 🟠 4. Staff dashboard shows static placeholder KPIs and takes role from query string *(product)*
- `/api/staff/dashboard` returns hard-coded strings (“کاربران جدید امروز: ۲۳”, “درآمد کل: ۴۵۰M تومان”, …) — only the super_admin DB-latency card is live.
- `role = searchParams.get("role") || "admin"` — **not derived from auth**: a `support_agent` calling without `?role=` receives the **admin KPI set** (role-scoping leak in the UI; misleading metrics presented as real). The UI (`RolePanelShell`) passes the role explicitly, so it looks right in-app, but the API contract is wrong and the numbers are fake.

### 🟠 5. No verification gate on offer creation *(product decision)*
- An **unverified** specialist (`verificationStatus: pending`) can create offers on open requests (200). If the platform intends “verified specialists only” to bid, this is a gap; otherwise the marketplace must clearly badge pending specialists (the UI does show badges — confirm product intent). Worth an explicit decision before release.

### 🟡 6. Reviews require a client-supplied `specialistId` that must match the server (redundant field)
The API validates `body.specialistId === request.selectedSpecialistId`; the UI loads it from request detail so it works, but the field is unnecessary and an easy source of 400s for API clients. Derive it server-side.

### 🟡 7. Marketplace feed exposes `userId` + raw `address` to every specialist
`GET /requests` (specialist) returns internal `userId` and the full `address` for all open requests. `phone`/`email` are correctly hidden and the contract has `contactUnlockRule: "on_contract"` for contact data — but the street address should probably be masked to city/area until a contract is formed (privacy decision).

### 🟡 8. Dev-account UX friction with rate limiting
5 OTP verifies / 2 min with no `Retry-After` surfaced in the response body — fine as a security control, but for the dev accounts it means rapid identity switching hits 429 with no visible countdown (minor DX; consider `Retry-After` header).

---

## 3. What works and can be improved (non-blockers) — 🟢 / 🟡

- **Auth + sessions + MFA + recovery:** solid, fail-closed, no enumeration, no token-hash leak, single-use codes, revoke semantics correct. 🟢
- **Money journey (request→…→settle→withdraw):** escrow math, wallet lock/unlock, double-entry-ish ledger, state machines (request + escrow) with stale-state 409s — all consistent. 🟢
- **RBAC:** every boundary spot-checked returned the correct 403/200; ownership gates on request detail and transitions enforced. 🟢
- **Notifications, reviews, search, chat, dashboards, admin ops:** functional with correct Persian content and links. 🟢
- **Prod config:** migrations run before build (Netlify), esbuild bundler for scheduled functions, maintenance secret fail-closed, dev tools fail-closed in production (`devMode.ts`), CI uses mock only for e2e jobs. 🟢
- **Improvements worth backlogging:** settle txn gross→net semantics; dedupe `settlements.amount`/`amount_minor`; review `specialistId`; mask `address`/`userId` in feed; staff-dashboard live KPIs + auth-derived role; verification-gate decision; `Retry-After` header; dead `disputes` code (or wire it).

---

## 4. Final table

| Feature | مسیر E2E | وضعیت | شواهد تست | مشکل احتمالی | اولویت |
|---|---|---|---|---|---|
| ورود با OTP + خروج | `POST /auth/otp/request|verify`, `/auth/logout` | ✅ کار می‌کند | 200؛ ورود و خروج موفق؛ خطای عمومی برای شماره غلط | محدودیت ۵ بار/۲ دقیقه بدون `Retry-After` | 🟢 |
| کدهای بازیابی (Recovery) | `POST /auth/recovery/generate|verify` | ✅ کار می‌کند | ۸ کد؛ ورود با کد 200؛ استفاده مجدد → 400 `INVALID_CODE` | — | 🟢 |
| TOTP کارکنان | `POST /auth/totp/enroll|verify` + ورود | ✅ کار می‌کند (fail-closed) | بدون TOTP → 403 `TOTP_REQUIRED`؛ با TOTP → 200 | — | 🟢 |
| نشست‌ها | `GET /auth/sessions`, `/auth/sessions/[id]/revoke` | ✅ کار می‌کند | لغو جلسه دیگر 200؛ خود 400؛ ناموجود 404؛ بدون نشت tokenHash | — | 🟢 |
| ثبت درخواست | `POST /requests` | ✅ کار می‌کند | 200 `req_…`؛ فقط مالک لیست/جزئیات خود را می‌بیند | فید بازار `address` و `userId` را به همه متخصصان نشان می‌دهد | 🟡 |
| ثبت پیشنهاد | `POST /offers` | ✅ کار می‌کند | متخصص 200؛ **کلاینت 403**؛ درخواست بسته 409 | **گیت احراز ندارد** — متخصص تاییدنشده هم پیشنهاد می‌دهد | 🟠 |
| انتخاب متخصص / پذیرش | `POST /offers/[id]/accept` | ✅ کار می‌کند | مالک 200؛ غیرمالک 403؛ کارکن (admin/super_admin) مجاز | — | 🟢 |
| پرداخت | `POST /payments/create|verify` | ✅ کار می‌کند | 200؛ txn `paid`؛ escrow `held_in_escrow` (850,000/68,000/782,000) | درگاه واقعی + webhook در prod پیکربندی نشده (503) | 🔴 (env) |
| صندوق امانی و تسویه | `POST /specialists/me/escrow-release`, `/finance/escrows/[id]/process` | ✅ کار می‌کند | release→`waiting_settlement`؛ approve→`settled`؛ کیف پول ۷۸۲٬۰۰۰ قفل→آزاد؛ دفترکل دوطرفه | txn تسویه مبلغ ناخالص (850,000) ثبت می‌شود نه خالص (782,000) | 🟠 |
| گردش کار سرویس | `POST /workflows/request-transition` | ✅ کار می‌کند | start→complete→confirm همه 200؛ وضعیت قدیمی → 409؛ انتقال غیرمجاز → 403 | — | 🟢 |
| نظرات و امتیاز | `POST /reviews` | ✅ کار می‌کند | 200؛ تکراری → 409 `DUPLICATE_REVIEW`؛ trust 92→100 | نیاز به `specialistId` از سمت کلاینت (فیلد اضافی) | 🟡 |
| اعلان‌ها | `GET/PATCH /notifications`, `/notifications/read-all` | ✅ کار می‌کند | ۷ اعلان صحیح فارسی؛ read-all → `isRead:true` | — | 🟢 |
| جستجو و کاوش | `GET /search`, `/explore/*` | ✅ کار می‌کند | «کولر» → سرویس تعمیر کولر گازی؛ explore 200 | — | 🟢 |
| چت | `GET /chat/conversations`, `POST /chat/messages` | ✅ کار می‌کند | کانورسیشن خودکار per-request؛ پیام 200؛ کانورسیشن ناموجود 404 | realtime provider در prod (503) | 🔴 (env) |
| برداشت وجه متخصص | `POST /specialists/me/withdrawals`, `/finance/withdrawals/[id]/process` | ✅ کار می‌کند | برداشت ۵۰۰٬۰۰۰؛ کیف پول فوری کسر؛ approve→`completed`؛ ledger `payout_requested` | ستون `amount_minor` بلااستفاده در `settlements` | 🟡 |
| داشبوردها | `/staff/dashboard`, `/admin/dashboard`, `/specialists/me/*` | ✅ کار می‌کند (با اخطار) | همه 200 با داده‌های واقعی در /admin؛ متریک‌های پرسنلی زنده نیستند | KPIهای استاتیک؛ نقش از query string نه از auth → support ممکن است KPI ادمین ببیند | 🟠 |
| مدیریت ادمین | `/admin/users|finance|roles|analytics|activity-log`, `/system/status` | ✅ کار می‌کند | همه 200 برای super_admin؛ 403 برای نقش‌های بدون مجوز | — | 🟢 |
| اختلاف و داوری | `/client/requests/[id]/dispute`, `/admin/disputes/[id]/decision` | ❌ **ناقص (dead-end)** | تیکت `dispute` ثبت می‌شود (200) ولی **هیچ ردی در جدول disputes ساخته نمی‌شود**؛ لیست ادمین خالی؛ تصمیم داوری غیرقابل‌دسترس | توقف وجه در اختلاف (حفاظت صندوق امانی) هرگز فعال نمی‌شود؛ مسیر تصمیم، کد مرده | 🔴 |
| احراز هویت متخصص | `POST /specialists/me/documents`, `/admin/verification/review` | ✅ (کد و UI موجود) | کارت بانکی Luhn-معتبر ثبت شد؛ PAN ماسک‌شده | بدون گیت احراز در ثبت پیشنهاد (نگاه به بالا) | 🟠 |
| پیکربندی Production | `netlify.toml`, CI, `devMode.ts` | ✅ امن است | migration قبل از build؛ dev-tools در prod بسته حتی با flag مock | درگاه پرداخت و realtime باید در prod وصل شوند | 🔴 (env) |

---

## 5. Verdict — آیا پلتفرم برای انتشار آماده است؟

**پاسخ: تقریباً — هسته اصلی آماده است، اما ۳ مورد باید پیش از انتشار واقعی حل یا صریحاً از محدوده خارج شوند.**

1. 🔴 **مسیر اختلاف/داوری** عملاً به بن‌بست می‌خورد (میزان سنجش: هرگز `disputes` ردی ساخته نمی‌شود؛ حفاظت وجه در اختلاف خاموش است). یا باید متصل شود (تیکت dispute → پرونده داوری) یا UI و کد تصمیم‌گیری به‌طور صریح غیرفعال/مخفی شود.
2. 🔴 **وابستگی‌های محیط واقعی**: درگاه پرداخت (webhook) و realtime هنوز stub هستند (503) — برای prod باید فراهم‌کننده واقعی وصل شود.
3. 🟠 **دقیق‌سازی مالی و داشبورد**: ثبت مبلغ تسویه به‌صورت خالص در `transactions`، متریک‌های زنده داشبورد پرسنلی و نقش مبتنی بر auth.

با این سه مورد (یا تصمیم صریح محصول درباره آن‌ها)، نسخه MVP پس از P1–P10 **برای انتشار آماده است**: مسیر پول کامل (درخواست → پیشنهاد → پرداخت → صندوق امانی → تسویه → برداشت → نظر → چت)، احراز هویت، نشست‌ها، MFA، RBAC و اسکوپ‌بندی داده‌ها همگی به‌صورت زنده سبز شدند و ۳۵/۳۵ سویت تست + build در حالت سبز باقی مانده‌اند.
