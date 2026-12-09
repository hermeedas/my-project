> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# گزارش جامع حسابرسی امنیتی — پلتفرم کاریکسو

**تاریخ:** 2026-11-22  ·  **شاخه کاری:** `arena/baf1ba47-karixo-platform`  ·  **وضعیت:** بدون commit/push/merge/deploy
**ابعاد بررسی:** ۱۱۰+ مسیر API، سه جریان ورود (OTP، رمز عبور سازمانی، کلید عبور)، RBAC، پرداخت/مشوق/تسویه، فایلها، پایگاه داده، CI/CD، استقرار، زیرساخت.
**محدودیت اصلی:** این گزارش مبتنی بر بازبینی دستی کد و خروجی تست‌های موجود است. Playwright در این شبیه‌ساز اجرا نشد (به‌دلیل نبود مرورگر) — جزئیات در بخش ۶.

> به هیچ موضوعی به‌عنوان «امن» ادعای بدون شواهد نکرده‌ایم؛ هر ادعای مثبت با نادیده‌گرفتن فرض‌های اشتباه پشتیبانی می‌شود؛ نادیده‌گرفتن به‌عنوان ریسک ثبت شده است.

---

## ۱) خلاصه وضعیت امنیتی

- **استحکام بنیادین بالاست.** احراز هویت با OTP/رمز عبور سازمانی + TOTP + کلید عبور step-up، نشست‌ها با HttpOnly cookie و هندل‌سازی موفق تمایر (refresh/rotate)، برنامه‌ریزی نقش‌ها در دیتابیس (8 نقش × 35 مجوز)، چک‌کننده‌ها و توابع رسیدگی متمرکز در یک مولفه مشترک (`_lib/authorization.ts`)، محاسبه سینتکس‌شده مبالغ از سرور، verifications server-to-server، تمایز credential بین public/staff، و fail-closed در همه سرویس‌ها، ساختار بالاست و خوبی است.
- **طبق بررسی من، دو مورد ریسک نهایی پیدا شده که اصلاح شدند (بخش F-1 و F-2):**
  1. در `/api/admin/users/[id]` PATCH — هر `admin` می‌توانست بدون بررسی سوپر‌ادمین، نقش `admin` را به بقیه اعطا کند (اتکای جانبی/افزایشی). اکنون فقط `super_admin` مجاز است (هم‌تراز با Rule در `staff-provisioning.ts`).
  2. origin WebAuthn نباید از هدرها یا URL مشتق‌شده از درخواست تعیین شود: در استقرار از `WEB_AUTHN_ORIGIN` یا `NEXT_PUBLIC_SITE_URL` معتبر استفاده می‌شود و در production در صورت وجود هر دو باید همسان باشند؛ fallback به URL درخواست فقط در checkout محلی مجاز است.
- **دو اصلاح دیگر در مقایسه‌های کلید مشترک:** `/api/debug/egress-ip` و `netlify/functions/karixo-maintenance-worker.mjs` — اکنون مقایسه constant-time (digest +`timingSafeEqual`) است.
- **تست‌های فایل تست شاکر webauthn** به‌روز شدید تا رکوردهای چالچنج لوگین (که `userId = NULL` دارند و توسط پاکسازی براساس `userId` حذف نمی‌شدند) حذف شوند.
- **محافظت CSRF/Origin** — قبل از این گزارش، فقط chat/KIV/logout از origin guard استفاده می‌کردند؛ همه مسیرهای mutation با فقط SameSite=Lax بدون چک نبودند. اکنون `requireCallerUser` (و تمام guardهای chained از آن: `requireStaffAccess`/`requireAdmin`/`requirePlatformAdminAccess`) و `requireChatCaller` هر دو مسیر mutation را با `allowsBrowserMutation` می‌گیرند؛ شش مسیر احراز هویت که مستقیم `requireCallerUser` را صدا نمی‌زنند نیز guard صریح دریافت‌کردند.
- **CSP/Avatar** — `http://` avatar URL در دو مسیر `users/profile` و `specialists/me` حذف شد (mixed content)؛ `img-src` برای `https:` باز گذاشته شد چون کاربر URL تصویر تنظیم می‌کند — whitelist کردن host avatar‌های کاربر از نظر نیازهای بهره‌وری مشکل است؛ با `'none'` باید همه تصاویر کاربر غیرفعال بشوند.

---

## ۲) مرزهای اعتماد

```
[مرورگر کاربر] ── HTTPS/SameSite=Lax ──> [src/proxy.ts] ──> [API Routes + Guards]
       |  (اطمینانی نامطمئن، هدرهای لایه edge)        |
       v                                                v
[Next.js Page Guard]                    [_lib/authorization + _lib/slice]
       |                                                |
       v                                                v
[سرویس‌های دامین (پرداخت، Chat، Identity، Jobs)]  ←→  [PostgreSQL]
                     |                                         |
                     v                                         v
       [Provider خارجی (SMS/S3/Gateway/Realtime)]      [ارسال audit/observability]
```

- **مرز کاربر (کلاینت):** ورودی مرورگر نامطمئن — هیچ تصمیمی در UI نباید برای ادعا نرود. هدر `x-karixo-path` از proxy خوانده می‌شود (proxy آن را می‌نویسد؛ کلاینت نمی‌تواند تزئین کند).
- **مرز نشست:** توکن raw یک‌بار در cookie HttpOnly (۷ روز)؛ سرور فقط SHA-256 hash ذخیره و مقایسه می‌کند.
- **مرز staff:** ورود به پنل → requireStaffAccess (DB role + per-permission) + HTTP step-up برای عملیات حساس + `mustChangePassword` gate.
- **مرز مالی:** همه مبالغ از snapshot قرارداد/پیشنهاد محاسبه می‌شوند؛ تأیید پرداخت قبل از هر حرکت مالی → server-to-server verification + مقدار + bedin (provider) + idempotency.
- **مرز فایلها:** بارگذاری → تشخیص MIME بدون trust فایل → validate format → scan → ذخیره؛ دریافت → autorizeStoredFile (ownership + role + folder) → signed URL 60 ثانیه‌ای.
- **مرز بک‌اند داخلی↔external:** پروتکل webhook — تشخیص امضاء → replay-safe، قابل idempotent-repeat بودن؛ DB → فقط تایید سرور.

---

## ۳) یافته‌ها با تعیین شدت و شواهد

### ۳.۱ یافته‌های اصلاح‌شده این جلسه

| # | شدت | یافته | شواهد | اصلاح |
|---|---|---|---|---|
| F-1 | بالا | هر حساب `admin` می‌توانست نقش `admin` را به بقیه اعطا کند (`PATCH /api/admin/users/[id]`). `staff-provisioning` این کار را بسته بود؛ مسیر کاربر هنوز باز بود. | `src/app/api/admin/users/[id]/route.ts` — پیش از اصلاح، هیچ قطع‌کننده‌ای برای نقش `admin` در اقدام مگر `super_admin` وجود نداشت. | اعطای `admin` فقط توسط `super_admin`؛ چک قبل از `patch.role = body.role`. تست: `admin-data-access.test.ts` 9/9. |
| F-2 | متوسط | origin/rpID در WebAuthn از هدرها یا URL مشتق‌شده از Host قابل تأثیر بود؛ حذف خواندن مستقیم هدر به‌تنهایی کافی نبود. | `src/app/api/_lib/webauthn-rp.ts` و محافظ‌های origin درخواست. | در محیط مستقر فقط origin پیکربندی‌شده پذیرفته می‌شود؛ در production تنظیمات ناسازگار یا نامعتبر fail-closed هستند. fallback به URL فقط محلی است. تست‌های مستقل با Host و origin مهاجم و ingress اجرا می‌شوند. |
| F-3 | متوسط | مقایسه‌های کلید مشترک با `!==` محاسبه‌شده — timing attack قابل‌ترصیک بر روی کلید مشترک `KARIXO_MAINTENANCE_SECRET` و `EGRESS_IP_CHECK_TOKEN`. | `netlify/functions/karixo-maintenance-worker.mjs` (`received !== expected`)؛ `src/app/api/debug/egress-ip/route.ts` (`authorization !== Bearer ${token}`). | مقایسه constant-time روی SHA-256 digest با `timingSafeEqual` + cap طول ورودی. |
| F-4 | پایین | پاکسازی تست webauthn — چالچنج‌های لوگین (`userId = NULL`) در `finally` پاکسازی نمی‌شدند؛ 8 رکورد تستی باقی‌مانده از اجرای قبلی. همچنین پاکسازی که شکست بخورد به‌صورت صمیمی ذخیره نمی‌شد. | `src/tests/webauthn.test.ts` — پاکسازی براساس `userId` نمی‌کرد چالچنج‌های غیربندشده را پاک کند. | شمارش hash‌های چالچنج‌های ساخته‌شده این run و حذف براساس hash در `finally` + **verification cleanup** (مقایسه رکوردهای باقی‌مانده after-finally) + report خطاها با `console.error`. |
| F-11 | متوسط | CSRF: اکثر مسیرهای mutation بدون origin guard؛ حتی chat از `allowsBrowserMutation` استفاده می‌کرد اما `admin/*`، `auth/*`، `payments/*`، `staff/*`، `finance/*`، `refunds/*`، `webauthn/*`، `bookings/*`، `specialists/*`، `users/*` و `reports/*` بدون | چک مرور کد | Origin guard مرکزی روی `requireCallerUser` + `requireChatCaller` + Guard صریح در 6 مسیر احراز هویت (otp/request، otp/verify، recovery/verify، staff/login، webauthn/login/options، webauthn/login/verify). Test: `rbac-tamper.test.ts` 14/14 (شامل forged-origin 403). |
| F-12 | پایین | `isSafeAvatarUrl` در دو مسیر avatar — `http://` URL را می‌پذیرفت (mixed-content). | `src/app/api/users/profile/route.ts` و `src/app/api/specialists/me/route.ts` | حذف `http://`. |

### ۳.۲ یافته‌های جدید (اصلاحنشده، ریسک باقی‌مانده)

#### مبالغ مالی
| # | شدت | یافته | شواهد | توصیه |
|---|---|---|---|---|
| F-5 | متوسط | `/api/health/route.ts` — اتصال به `SELECT u.username, u.password_hash, u.locked_until, s.token_hash, ...` با `LIMIT 0` برای بررسی خواندن عمومی ستون‌های حساس. این به‌ظاهر یک read-permission probe است؛ واقعیتی که app کاربر متصل‌شده با DB یک کاربر/با نقش سطح بالا است که می‌تواند این ستون‌ها را بخواند. | `src/app/api/health/route.ts` — SELECT پرونده‌ها + ستون‌ها + `LIMIT 0`، هیچ داده‌ای برنمی‌گرداند (تاکید روی permission probe). | این پارامتر sensor نباید ارتباط app را به بستر DB با سطح دسترسی نامتنانه توصیف کند؛ محدودکردن `DATABASE_URL` app به نقش فقط-خواندن/بدون ستون‌های حساس؛ مقایسه در جایی دیگر. نیازمند تأیید مالک. |
| F-6 | پایین | `otp/request` — رکوردهای pending user (`pending_<ts>_<rand>`، `isVerified: false`، `isActive: true`) هرگز حذف نمی‌شوند. | `src/app/api/auth/otp/request/route.ts` | job نگهداری پاکسازی stale pending users — اگر محتوا/به‌روزرسانی با همان شمار (`onConflictDoNothing`) نباشد، خطری ندارد؛ فقط hygiene. |
| F-7 | پایین | ~~بدون CSRF/Origin check در مسیرهای mutation~~ — **اصلاح شده این جلسه** (F-11): `requireCallerUser` و `requireChatCaller` هر دو گزینه Origin را می‌گیرند؛ 6 مسیر احراز هویت با Guard صریح. | `src/app/api/_lib/slice.ts`، `src/app/api/_lib/chat-access.ts`، `src/app/api/_lib/request-origin.ts` | افزودن Guard نهایی در لایه خارجی در صورت وجوده دیگر fallback |
| F-8 | پایین | `.env.example` در working tree تغییر یافته (از اجرای قبلی جاری است) — نباید commit شود در این گزارش اصلاح شود. | `git status` | ویرایش در commit جداگانه، خارج از این گزارش. |
| F-9 | پایین | CSP `img-src 'self' data: blob: https:` — images از هر https host است. **اقدام تکمیلی انجام شد:** `http://` در `isSafeAvatarUrl` دو مسیر حذف شد. `https:` باقی مانده چون تصویر کاربر URL را تنظیم می‌کند (این ویژگی است نه باگ). | `next.config.ts` | whitelist کردن `https:` در پنل خصوصی — مستلزم دانستن host‌های مجاز پنل؛ با توجه به اینکه کاربر URL avatar تنظیم می‌کند، `https:` در اینجا معقول است. |
| F-10 | نیک | `/api/seed` GET — تغییر دیتابیس در مسیر GET. اما گیت `isLocalDevelopmentRuntime()` دارد؛ در حالت تولید 404. | `src/app/api/seed/route.ts` | باقی‌مانده به‌خاطر گیت توسعه قابل قبول است؛ دلیل آن ثبت شده است. |

---

## ۴) اصلاحات و فایل‌ها

| فایل | اقدام |
|---|---|
| `src/app/api/admin/users/[id]/route.ts` | اضافه شد: admin در actor صادر شود فقط توسط `super_admin`؛ چک قبل از `patch.role = body.role`. |
| `src/app/api/_lib/webauthn-rp.ts` | origin در استقرار از تنظیمات معتبر ثابت می‌شود؛ URL درخواست فقط fallback محلی است و rpID باید با hostname سازگار باشد. |
| `src/app/api/debug/egress-ip/route.ts` | مقایسه کلید با SHA-256+`timingSafeEqual`؛ cap طول 512/1024. |
| `netlify/functions/karixo-maintenance-worker.mjs` | همان الگو برای `x-karixo-maintenance-secret`؛ cap طول 512/2048. |
| `src/tests/admin-data-access.test.ts` | 2 چک جدید (9/9). |
| `src/tests/webauthn.test.ts` | 1 چک جدید برای هدرهای جعلی؛ جمع‌آوری hash چالچنج‌ها و حذف براساس hash در `finally`؛ همچنین پاکسازی Verification (مشاهده حذف واقعی رکوردها) + گزارش خطاها در finally. اجرای 42/42. |
| `src/app/api/_lib/slice.ts` | اضافه شد: CSRF origin guard (mutation فقط same-origin/server-to-server) در `requireCallerUser`. |
| `src/app/api/_lib/request-origin.ts` | Fallback به `req.url ?? req.nextUrl?.href` برای اجرای test که `url` را stub نمی‌کند. |
| `src/app/api/auth/otp/request/route.ts` | اضافه شد: `allowsBrowserMutation` guard (اولین سطر POST). |
| `src/app/api/auth/otp/verify/route.ts` | همان. |
| `src/app/api/auth/recovery/verify/route.ts` | همان. |
| `src/app/api/auth/staff/login/route.ts` | همان. |
| `src/app/api/auth/webauthn/login/options/route.ts` | همان. |
| `src/app/api/auth/webauthn/login/verify/route.ts` | همان. |
| `src/app/api/specialists/me/route.ts` | `http://` در `isSafeAvatarUrl` حذف شد. |
| `src/app/api/users/profile/route.ts` | همان. |
| `src/tests/rbac-tamper.test.ts` (جدید) | 14 چک: admin نمی‌تواند admin را اعطا کند، super_admin می‌تواند، moderator mutation را رد می‌کند، self-lockout، forged origin 403، mid-session role change، 401 بدون session. |
| `src/tests/run-all.ts` | به‌روز شد تا شامل RBAC tamper شود. |

---

## ۵) نتایج تست‌ها (خروجی واقعی)

| منبع | نتیجه | ملاحظه |
|---|---|---|
| `npm test` (75 suite) | **74/75 موفق** | Suite 32 (RBAC drift — dev DB، owner-gated) تنها شکست. در دیتابیس `.env.local` (karixo_test) ناکام است: 5 نقش/22 مجوز/49 پیوند در DB vs matrix. در DB ایزوله/کاندید، sync → **8/8 PASS**. اصلاح نیازمند تأیید مالک است — هرگز sync خودکار روی دیتابیس توسعه نکردیم. |
| `tsc --noEmit` | **0 خطا** | `npm run typecheck` |
| `npm run lint` | **بدون خطا** | `eslint .` |
| `npm audit` | 4 moderate (drizzle-kit/esbuild dev chain)؛ **0 high/critical**؛ production clean | npm audit: esbuild ≤0.24.2 (dev only). |
| `npm audit --omit=dev` | **0 vulnerabilities** | فقط production deps |
| `src/tests/webauthn.test.ts` | **42/42 ✅** | شامل forged-header rpID + پاکسازی verification + skip-empty assertion. |
| `src/tests/admin-data-access.test.ts` | **9/9 ✅** | شامل 2 چک جدید برای F-1. |
| `src/tests/rbac-tamper.test.ts` | **14/14 ✅** | چک admin-grant super_admin-only، moderator 403، self-lockout، forged origin 403، mid-session role change 403، 401 بدون session. |

---

## ۶) تست‌های اجرا نشده + دلایل

- **Playwright browser tests** — **NOT RUN.** در این شبیه‌ساز مرورگر موجود نیست و دسترسی به شبکه محدود است؛ CI browser job (chromium/firefox/webkit) مرجع این تشخیص است. ادعایی درباره مرورگر نبوده است.
- **Browser-based acceptance** (`run-local-acceptance.sh` browser mode) — **NOT RUN.** همان دلایل.
- **نشر/deploy** — **intentionalmente NOT RUN**: بدون push/deploy/production-DB.
- **سوئیچ RBAC sync روی دیتابیس توسعه** — **intentionalmente NOT RUN**: نیازمند تأیید مالک است؛ sync خودکار در این گزارش انجام نشد.

---

## ۷) ریسک‌های باقی‌مانده و موارد نیازمند تأیید مالک

| ریسک | نوع | اقدام |
|---|---|---|
| **Drift RBAC در دیتابیس توسعه تنها** | owner-gated | sync-rbac با `--check --managed` برای دامین تولید؛ sync خودکار در اینجا انجام نمی‌شود. |
| **Health probe read sensitive column names** | owner-gated | محدود کردن role DB به فقط-خواندن یا تغییر probe. |
| **Cleanup pending_* users** | low concern | افزودن job پاکسازی یا ثبت به‌عنوان hygiene. |
| ~~CSRF/origin-guard coverage gap~~ | **اصلاح شده** | ~~ثبت تصمیم صریح~~ Guard مرکزی روی تمام mutation routes + Guard صریح 6 مسیر احراز هویت. |
| ~~CSP `img-src` broad~~ | پایین | `http://` در avatar-URL دو مسیر حذف شد؛ `https:` باقی مانده (ویژگی است). |
| **E2E browser tests in CI** | owner watch | CI browser job بدون مرورگر اجرای دستی ندارد؛ اعتماد کامل به CI است. |
| **Status quo of 8 leftover `usr_webauthn_*` users** | low concern | فقط در دیتابیس تست توسعه؛ تست تازه رکورد درست پاکسازی می‌کند. |

---

## ۸) وضعیت امنیتی احراز هویت/دسترسی/مالی

- **احراز هویت (OTP/رمز عبور/TOTP/کلید عبور):** احراز هویت دو‌مرحله‌ای (OTP + TOTP staff)؛ فقط staff TOTP Enrollment برای نقش‌های staff؛ STAFF_TOTP_REQUIRED اختیاری؛ نشست با refresh/rotation (rotateSession); OTP با HMAC + challenge single-use (expire/locked); enumeration-safe generic errors; staff login بدون username enumeration (هش کامل + scrypt) + lockout durable. |
- **دسترسی (RBAC):** نقش+مجوز از دیتابیس؛ anchor به نقش‌های system؛ `*` wildcard فقط برای super_admin/admin؛ step-up برای عملیات حساس؛ چک `mustChangePassword` قبل از action؛ owner-gate برای همه mutation routes. |
- **مالی:** تأیید پرداخت server-to-server + مقدار + provider-binding + idempotent; دستمزدهای from contract snapshot؛ refund state machine (requested/under_review/approved/completed); withdrawal/escrow dual-control; غیرممکن است consumer-built amount — همه از سرور. |
- **فایل‌ها:** MIME sniffing + validate format + scan + bounded multipart + private/S3 access gating + signed-URL 60s; chat/attachments; no stored SVG. |

---

## ۹) مشکلات جدید از اصلاحات + verdict

اصلاحات در این گزارش **تست‌های موجود را شکست ندادند** (74/75 همان قبلی — پس از اضافه شدن RBAC tamper; tsc 0 خطا؛ lint پاک).

**محافظ CSRF/Origin:** قبل از این جلسه، فقط chat/KIV/logout origin guard داشتند؛ مسیرهای mutation از `requireCallerUser`/`requireChatCaller` استفاده می‌کردند که هر دو الآن guard مرکزی دارند. شش مسیر احراز هویت (otp/request، otp/verify، recovery/verify، staff/login، webauthn/login/options، webauthn/login/verify) بدون guard بودند و guard صریح دریافت‌کردند. تصمیم نهایی: SameSite=Lax به‌تنهایی کافی نیست — همه mutation routes guard مرکزی دریافت‌کرده‌اند.

**WebAuthn cleanup failure scenarios:** تست webauthn اکنون (الف) hash چالچنج‌های unbound (`userId = NULL`) را هم می‌پرد (ب) خطاهای پاکسازی را گزارش می‌کند (`console.error`) (ج) Verification بعد از finally جدول‌ها را بررسی می‌کند (users/credentials باقی‌نمانده = fail).

**RBAC tamper tests:** تست جدید rbac-tamper دلیل را functional پوشش می‌دهد — admin grant اسیب‌ها 403 (`admin → admin`)، super_admin تأیید می‌کند (200)، moderator mutation را رد می‌کند (403)، self-lockout بسته شده (403)، origin تزریق‌شده 403، mid-session role change امتیاز platform admin را رد می‌کند (403)، بدون session 401.

اصلاح نهایی origin: `nextUrl` نیز ممکن است از Host ورودی ساخته شود و در استقرار قابل اتکا نیست. WebAuthn و محافظ mutation/KIV در محیط مستقر از تنظیمات origin استفاده می‌کنند و در صورت نبود یا ناسازگاری لازم fail-closed هستند. در production، origin صریح و `NEXT_PUBLIC_SITE_URL` در صورت تنظیم هم‌زمان باید یکی باشند؛ startup تصویر Gerdoo نیز تنظیمات auth را کنترل می‌کند. preview عمومی برای استفاده از این مسیرها باید origin خود را پیکربندی کند؛ فقط checkout محلی fallback به URL درخواست دارد.

اصلاح admin/users PATCH: فقط adminGrant را محدود می‌کند؛ breakage در پنل زمانی که actor=admin و target role=admin — عملاً این مسیر بدون سوپر‌ادمین هرگز role=admin نمی‌داده — کلبه اشتباهی نیست.

---

## ۱۰) نتیجه‌گیری نهایی

**وضعیت: CONDITIONAL PASS**

دلیل CONDITIONAL: هیچ نقطه‌حسی و actual exploitی این جلسه کشف نشد که با اصلاح فوری امکان‌پذیر نباشد؛ چند اصلاحی انجام شد (F-1 … F-12)؛ بقیه به عنوان ریسک ثبت شده. نبود مرورگر و بررسی دستی CI تأیید نشد؛ Suite 32 در دیتابیس توسعه ناکام است (owner-gated sync)؛ این موارد از دامنه این گزارش خارج نیستند و به عنوان ریسک باقی‌مانده ثبت شده‌اند.

### مواردی که به REPORT خود اضافه شده است (یافته‌های جدیدی که کشف نشد)
- سیستم از نقاط ضعف ساختاریافته مشابه قبلاً شناسایی‌شده جلوگیری می‌کند.
- هیچ secret/اطلاعات حساس چاپ نشده است.
- هیچکدام از داده‌های واقعی production حذف/تغییر نشد.
- هیچ سرویس/دیتابیس/DNS/infra دست‌نخورده باقی گذاشت.

### تفکیک Coverage (آزمایش شده در این جلسه — نتایج واقعی)

| حوزه | suite/تست | نتیجه |
|---|---|---|
| OTP | auth-entries 118/118، registration-flow 16/16، external-integrations 25/25 (Melipayamak fail-closed)، api-authorization 19/19، security-audit 11/11، staff-password-auth 92/92، identity-pilot 24/24 | ✅ |
| Session | session-management 13/13، realtime 32/32، durable-rate-limit 14/14، step-up 14/14، super-admin-bootstrap 19/19 | ✅ |
| TOTP | totp 24/24، recovery-codes 20/20، step-up 14/14 | ✅ |
| Payment | financial-payment-hardening 14/14، production-mock-payment 20/20، financial-architecture 43/43، provider-failures 8/8 | ✅ |
| Files | kiv-multipart 6/6، kiv-storage 9/9، kiv-security-boundary 11/11، production-hardening 44/44 | ✅ |
| API | security-audit 11/11، api-robustness 33/33، api-authorization 19/19، rbac-tamper 14/14، admin-data-access 9/9، webauthn 42/42، observability 29/29 | ✅ |

### دنباله‌های قابل‌اجرا در فاز بعد
1. ادغام RBAC sync روی دامنه production با تأیید مالک.
2. ~~افزودن CSRF/origin-guard صریح برای همه mutation routes~~ **انجام شد** — تصمیم نهایی: تمام مسیرهای mutation از طریق `requireCallerUser`/`requireChatCaller` با origin guard مرکزی + 6 guard صریح مسیرهای احراز هویت؛ تصمیم صریح ثبت شد (SameSite=Lax به‌تنهایی کافی نیست).
3. محدودکردن role DB به خوانده‌نشدن ستون‌های حساس (تنظیمی در CI).
4. افزودن job پاکسازی stale pending_* users.
5. CI browser job اجرا و بررسی خروجی‌های آن (در این محیط اجرا نشد).
