# گزارش نهایی و جامع — موتور توانمندی متخصص (Phase 0 تا Phase 4)

> زبان گزارش: فارسی · تاریخ: ۲۰۲۶-۰۹-۰۵ · مخزن: `brainindezak/karixo-platform`
> شاخه: `arena/01a070c3-karixo-platform` · پایه: `f215238` (main) · HEAD نهایی: `0753fa4` (push شده)

این گزارش تمام موارد خواسته‌شده در بند ۶ صورت‌مسئله را پوشش می‌دهد: فازهای انجام‌شده، کامیت‌ها و وضعیت push، فایل‌ها/ماژول‌های تغییر یافته، تغییرات پایگاه‌داده/مهاجرت، معماری گردش‌کار خدمت‌محور، ماتریس توانمندی، معماری احراز/آنبردینگ، نقاط اعمال امنیت سمت سرور، نتایج دقیق تست‌ها، نتایج build/typecheck/lint، نتایج اسموک تست زمان‌اجرا، محدودیت‌های شناخته‌شده، و مواردی که عامدانه بیرون از دامنه گذاشته شده‌اند.

---

## ۱) خلاصه اجرایی

کل برنامه از ممیزی اولیه (Forensic Audit) تا **Phase 4** به‌طور کامل پیاده‌سازی، تست و push شد. اصل حاکم بر تمام کار: **تکامل معماری موجود، نه بازنویسی آن**. هیچ تاکسونومی رقیب دوم، هیچ داشبورد موازی، و هیچ منطق احراز هویت سخت‌کدشده‌ای در داشبوردهای فردی ایجاد نشد. تمام قواعد کسب‌وکار از منابع حقیقت موجود در مخزن (service taxonomy، service-requirements، service-risk، permissionSystem، identityStatus) مشتق می‌شوند.

**قاعده طلایی امنیت که در سراسر کار رعایت شد:** وضعیت نمایش/غیرفعال بودن در فرانت‌اند هرگز مجوز (authorization) نیست. هر اقدام محافظت‌شده سمت سرور با نگهبان توانمندی اعمال می‌شود؛ یک اقدام قفل‌شده در UI نیز سمت سرور رد می‌شود (403).

| فاز | عنوان | کامیت | وضعیت |
|-----|-------|-------|-------|
| Audit | ممیزی معماری توانمندی متخصص | `794b206` | ✅ |
| Phase 0 | یکپارچه‌سازی چهار منبع متناقض وضعیت متخصص | `bcb06b0` | ✅ |
| Phase 1 | گردش‌کار خدمت‌محور + رجیستری پیش‌نیازها + کانفیگ توانمندی | `3ac0ea4` | ✅ |
| Phase 2 | رجیستری توانمندی + اعمال سمت سرور + وضعیت آنبردینگ | `5e61bd5` | ✅ |
| Phase 3 | یک داشبورد مرکزی مبتنی بر توانمندی | `080dbec` | ✅ |
| **Phase 4** | **گردش‌کارهای خدمت‌محور + سخت‌سازی قیمت تحویل + اسموک زمان‌اجرا + پاکسازی seed** | **`0753fa4`** | **✅** |

---

## ۲) کامیت‌ها و وضعیت push

- **شاخه:** `arena/01a070c3-karixo-platform`
- **پایه (branched from):** `f215238645929fc27dafd2446b90c1a51edb2a62` روی `main`
- **HEAD نهایی:** `0753fa4f4abacd052894c9c3979e9659fb345c5f`
- **تأیید push:** `git ls-remote origin` مقدار `0753fa4…` را برای `refs/heads/arena/01a070c3-karixo-platform` برمی‌گرداند؛ یعنی remote HEAD == local HEAD. Working tree کاملاً تمیز است (هیچ فایل موقت/`.local.*` باقی نمانده).

زنجیره کامل کامیت‌ها (`f215238..HEAD`):

```
0753fa4 feat(specialist): Phase 4 — per-service workflows, delivery-price hardening & runtime smoke
080dbec feat(specialist): Phase 3 — one central capability-driven dashboard engine
5e61bd5 feat(specialist): Phase 2 — capability registry, server enforcement, onboarding state
3ac0ea4 feat(specialist): Phase 1 — service-aware workflow, requirement registry, capability config
bcb06b0 fix(specialist): Phase 0 — unify the four contradictory sources of specialist state
794b206 docs: forensic audit of the specialist capability architecture
```

---

## ۳) فایل‌ها و ماژول‌های تغییر یافته (Phase 4 + پاکسازی seed)

آمار کامیت نهایی: **۱۸ فایل، +۲۲۵۲ / −۳۶ خط**.

### ۳-۱) پاکسازی seed (اولین قدم تأییدشده)
- `src/db/seed-db.ts` — حذف دو مقدار سخت‌کدشده `profileCompletionScore: 95` و `: 45`. اکنون گام ۷ برای هر ۱۸ پروفیل متخصص، امتیاز را با همان منطق موجود `refreshProfileCompletionScore` بازمحاسبه می‌کند. **بدون بازطراحی سیستم.** نتیجه: verified-dev=۳۸، unverified=۲۵، curated=۵۰ (مطابق فرمول زنده، نه مقدار دریفت‌کرده ۹۵).

### ۳-۲) سخت‌سازی قیمت/تحویل (رفع باگ واقعی F3)
- `src/core/specialist/deliveryCapabilities.ts` — افزودن هلپر سخت‌گیرانه `coerceNumeric()` که جایگزین تمام فراخوانی‌های `Number()` برای `priceOverride`، `durationMinutes` و `radiusKm` شد. بولین/آرایه/آبجکت/رشته‌های غیرعددی **رد** می‌شوند؛ رشته عددی با فاصله اطراف پذیرفته می‌شود؛ `durationMinutes: 0` همچنان «تنظیم‌نشده» است. کد خطای جدید `PRICE_OVERRIDE_INVALID` و کرانه‌های `PRICE_OVERRIDE_BOUNDS` (۱ تا ۱۰¹³−۱ = سقف خود ستون `decimal(15,2)`).
- `src/app/api/specialists/me/service-booking-configs/route.ts` — پایدارسازی `priceOverride` با `String(n)` (ستون decimal دریزل رشته می‌خواهد). قیمت **فقط** در `service_booking_configs.price_override` نوشته می‌شود (ستون زنده‌ای که `api/bookings` می‌خواند)؛ **هرگز** در `specialist_services.price` (ستون مرده/فقط‌نوشتنی).

### ۳-۳) معماری گردش‌کار و داشبورد مرکزی
- `src/core/specialist/workflowPresentation.ts` (جدید) — لایه خالص و fail-closed برای تبدیل پروفایل گردش‌کار به داده نمایشی.
- `src/components/specialist/capability/WorkflowPanel.tsx` (جدید) — پنل گردش‌کار، پیچیده‌شده در `CapabilityGate`.
- `src/components/specialist/onboarding/OnboardingRail.tsx` (جدید) — ریل پیشرفت آنبردینگ (فقط UX).
- `src/components/specialist/capability/CapabilityNavLinks.tsx` (جدید) — لینک‌های ناوبری مبتنی بر توانمندی.
- `src/components/specialist/capability/modules.tsx` و `CapabilityDashboard.tsx` و `src/components/layout/Navbar.tsx` — به‌روزرسانی برای یک داشبورد مرکزی.
- `src/app/specialist/services/page.tsx` — سیم‌کشی فرم `priceOverride` ↔ API.
- `src/core/hooks/queries/serviceConfigs.ts` (جدید) + `keys.ts` — هوک کوئری کانفیگ خدمت.

### ۳-۴) تست و اسموک
- `src/tests/phase4-workflows.test.ts` (جدید، suite 46) — ۷۳ بررسی، شامل ۶ رگرسیون F3 (1f0–1f5) و یک گارد متن‌کد که `coerceNumeric(` حداقل ۴ بار ظاهر شود و هیچ `Number(body.`/`Number(rawArea.` خامی باقی نمانده باشد.
- `src/tests/run-all.ts` — ثبت suite 46.
- `src/tests/capability-render.test.ts` — به‌روزرسانی (suite 45).
- `scripts/smoke-specialist.mjs` (جدید) + `package.json` (+۱ خط: `smoke:specialist`) — اسموک زمان‌اجرای idempotent با ۷۳ بررسی.

---

## ۴) تغییرات پایگاه‌داده و مهاجرت

### ۴-۱) مهاجرت `0032_specialist_capability_config` (کاملاً additive)
هیچ ستونی حذف/تغییر نوع داده نشده، هیچ مقدار enum حذف نشده، هیچ سطر موجود معنایش تغییر نکرده، و هیچ تاکسونومی جدیدی معرفی نشده:

1. **`booking_service_category`** — افزودن سه مقدار گردش‌کار خدمت‌محور: `project`، `shift`، `multi_day` (با `ADD VALUE IF NOT EXISTS`، قبل از `no_booking`).
2. **`specialist_profiles.onboarding_state`** — ستون `jsonb DEFAULT '{}'::jsonb NOT NULL` برای پیشرفت آنبردینگ قابل‌ادامه. **صریحاً فقط UX/پیشرفت است و هرگز منبع authorization نیست** — هر توانمندی از هویت + صلاحیت خدمت + tier رزرو حل می‌شود، پس ویرایش این ستون هیچ دسترسی‌ای اعطا نمی‌کند. `{}` یعنی «از داده موجود استنتاج کن» تا متخصصان قدیمی مجبور به گذراندن مجدد آنبردینگ نشوند.
3. **`verification_documents.document_type`** — افزودن CHECK constraint روی `('national_card','selfie','license','certificate')` به‌صورت `NOT VALID` (سطرهای قدیمی rescan نمی‌شوند تا یک سطر legacy باعث شکست deploy نشود). این فهرست آینه `DOCUMENT_TYPES` در `src/db/service-requirements.ts` است.

### ۴-۲) Backfill (در TypeScript، نه SQL)
Backfill مشتق‌شده `service_booking_configs.service_category`/`.booking_mode` عمداً در فایل SQL نیست. منطق اشتقاق در `src/db/service-workflow.ts` (روی تاکسونومی قانونی + طبقه‌بند ریسک) زندگی می‌کند؛ پیاده‌سازی مجدد آن در SQL دقیقاً همان «دومین منبع حقیقت» را می‌ساخت که این مهاجرت برای حذفش وجود دارد. `scripts/sync-service-workflow.mjs` آن را idempotent اعمال می‌کند و `scripts/migrate.mjs` پس از این فایل اجرا می‌کند.

### ۴-۳) اعتبارسنجی مهاجرت (fresh DB و migrated DB)
- **fresh-DB == migrated-DB:** روی تمام ستون‌های Phase 4 یکسان (نتیجه یکسان). مهاجرت idempotent است.
- تنها تفاوت: `agent_audit_logs` که در زمان اجرا ensure می‌شود (ربطی به Phase 4 ندارد).
- **توزیع گردش‌کار در DB seed شده:** ۵۸ سطر کانفیگ برای ۱۷ متخصص → appointment=۵۱، project=۳، shift=۲، inspection=۲.

---

## ۵) معماری گردش‌کار خدمت‌محور

منبع حقیقت تک‌تاکسونومی `src/db/service-workflow.ts` است (بدون تاکسونومی رقیب). کل کاتالوگ **۹۰۱ خدمت** به دسته‌های گردش‌کار زیر مشتق می‌شود (`WORKFLOW_STATS`):

| دسته گردش‌کار | برچسب فارسی | تعداد خدمت |
|---------------|-------------|------------|
| `appointment` | وقت ملاقات | ۷۵۱ |
| `project` | پروژه‌ای (تحویل مرحله‌ای) | ۵۸ |
| `consultation` | جلسه مشاوره | ۴۸ |
| `multi_day` | چندروزه | ۱۸ |
| `shift` | شیفتی (حضور مستمر) | ۱۷ |
| `inspection` | بازدید و کارشناسی | ۹ |
| `project_meeting` | جلسه پروژه | ۰ (جایگاه رزروشده) |
| `no_booking` | بدون رزرو آنلاین | ۰ |
| **مجموع** | | **۹۰۱** |

**مدل‌های گردش‌کار متفاوت** (وقت ملاقات / ساعتی / پروژه‌ای / چندروزه / شیفتی / مشاوره / بازدید) از طریق همین یک منبع مشتق می‌شوند. `deriveWorkflowProfile` و `classifyServiceWorkflow` پروفیل هر خدمت را تعیین می‌کنند؛ `WorkflowPanel` آن را در داشبورد مرکزی نمایش می‌دهد و `CapabilityGate` هر عملیات محافظت‌شده را می‌پوشاند. داشبوردهای موازی به ازای هر خدمت ساخته نشد — **یک داشبورد مرکزی** با ۱۵ ماژول برای ۱۸ کلید توانمندی.

**بازکردن تدریجی (progressive unlocking):** توانمندی‌ها بر اساس پیش‌نیازها (صلاحیت خدمت از `getServiceRequirements`/`evaluateRequirements`، tier رزرو از `getSpecialistPermissionLevel`، هویت از `identityStatus`، گردش‌کار از `deriveWorkflowProfile`) به‌تدریج باز می‌شوند. UX «توانمندی قفل‌شده» با `LockedCapability` ارائه می‌شود.

---

## ۶) ماتریس توانمندی (۱۸ کلید)

منبع حقیقت: `src/core/specialist/capabilities/registry.ts`. توزیع scope: **۱۱ baseline، ۳ service، ۲ tier، ۱ resource، ۱ workflow**.

| کلید | scope | منبع تصمیم (engine مالک) |
|------|-------|--------------------------|
| `profile` | baseline | نقش جلسه — از ثبت‌نام فعال |
| `messages` | baseline | نقش جلسه |
| `notifications` | baseline | نقش جلسه |
| `opportunities` | baseline | نقش جلسه |
| `services` | baseline | نقش جلسه |
| `qualifications` | baseline | نقش جلسه |
| `documents` | baseline | نقش جلسه |
| `portfolio` | baseline | نقش جلسه |
| `analytics` | baseline | نقش جلسه |
| `support` | baseline | نقش جلسه |
| `wallet` | baseline | نقش جلسه |
| `offers` | service | `getServiceEligibility` (به ازای هر خدمت claim‌شده) |
| `jobs` | service | صلاحیت خدمت + در هر transition بازبررسی می‌شود |
| `pricing` | service | صلاحیت خدمت + کانفیگ |
| `calendar` | tier | نردبان رزرو `getSpecialistPermissionLevel` |
| `booking` | tier | tier + eligibility + کانفیگ |
| `payout` | resource | هویت + منبع مالکیت‌شده جدا (کارت بانکی) |
| `service_workflow` | workflow | اینکه آیا هیچ خدمت claim‌شده این گردش‌کار را دارد |

نکته: سه کلید `profile`/`notifications`/`support` عامدانه کارت داشبورد ندارند → ۱۵ ماژول برای ۱۸ کلید.

---

## ۷) معماری احراز و آنبردینگ

- **مرکزیت:** منطق احراز در یک منبع مرکزی متمرکز است و در داشبوردهای فردی سخت‌کد نشده. mapping خدمت → احراز → توانمندی از `service-requirements.ts` و `service-workflow.ts` و `identityStatus.ts` مشتق می‌شود.
- **پیش‌نیازها و بازکردن تدریجی:** هر توانمندی با یک گارد یگانه تصمیم گرفته می‌شود (رفع F-6: هیچ endpoint محافظت‌نشده‌ای بی‌صدا باقی نمانده).
- **`onboarding_state` JSONB:** فقط UX/پیشرفت. قابل‌ادامه (step، completedSteps، serviceSelectedAt، dismissedAt). `{}` = استنتاج از داده موجود (متخصصان قدیمی مجبور به onboarding مجدد نیستند). هرگز authorization نیست.
- **الزامات احراز خدمت‌محور:** از رجیستری پیش‌نیازهای موجود (national_card/selfie/license/certificate) مشتق می‌شود؛ CHECK constraint مهاجرت ۰۰۳۲ همین فهرست را در سطح DB تضمین می‌کند.

---

## ۸) نقاط اعمال امنیت سمت سرور (۱۲ مسیر گاردشده)

نگهبان توانمندی در `src/app/api/_lib/capability.ts` تعریف شده و در **۱۲ مسیر API** اعمال می‌شود. هر اقدام محافظت‌شده — حتی اگر در UI قفل/پنهان باشد — سمت سرور با 403 رد می‌شود.

| # | مسیر | توانمندی محافظت‌شده |
|---|------|---------------------|
| 1 | `specialists/me/route.ts` | `profile` (baseline) |
| 2 | `specialists/me/cards/route.ts` | `profile`/`payout` |
| 3 | `specialists/me/cards/[id]/route.ts` | کارت‌ها |
| 4 | `specialists/me/portfolio/route.ts` | `portfolio` (POST/DELETE) |
| 5 | `specialists/me/portfolio/[id]/route.ts` | `portfolio` |
| 6 | `specialists/me/service-booking-configs/route.ts` | `services`/`pricing` (POST) |
| 7 | `specialists/me/withdrawals/route.ts` | `payout` (resource) |
| 8 | `specialists/me/escrow-release/route.ts` | `jobs` (service) |
| 9 | `specialists/me/booking-settings/route.ts` | `calendar` (tier) |
| 10 | `specialists/me/capabilities/route.ts` | GET — role-first، در غیر این صورت 403 |
| 11 | `bookings/[id]/route.ts` | `jobs` (PATCH) |
| 12 | `workflows/request-transition/route.ts` | transition گردش‌کار |

**نگاشت گارد (Phase 2):** `profile`(baseline): me PATCH، cards · `portfolio`(baseline): portfolio POST/DELETE · `services`(baseline): service-booking-configs POST · `payout`(resource): withdrawals POST · `jobs`(service): escrow-release POST، bookings/[id] PATCH · `calendar`(tier): booking-settings POST · capabilities GET نقش-اول → 403. **۱۱ baseline فعال؛ hidden ⇒ 403؛ ناشناخته ⇒ 403.**

**تقویت ضد escalation (Phase 4):** دسته گردش‌کار سمت سرور مشتق می‌شود؛ مقادیر قاچاق‌شده از سمت کلید (service ID دستکاری‌شده، URL param، وضعیت کلاینت) نادیده گرفته می‌شوند. هیچ مسیر ارتقای دسترسی از طریق دستکاری state کلاینت وجود ندارد.

---

## ۹) تست‌ها و نتایج دقیق

### ۹-۱) سوئیت کامل تست — 🎉 ALL 46/46 GREEN
اجرا با `npm test` (پس از رفع F3):

| سوئیت | فایل | بررسی‌ها | نتیجه |
|-------|------|----------|-------|
| 43 | (capability engine) | ۷۳ | ✅ |
| 44 | (enforcement) | ۳۷ | ✅ |
| 45 | `capability-render.test.ts` (react-dom/server + QueryClient) | ۱۱۶ | ✅ |
| 46 | `phase4-workflows.test.ts` | ۷۳ | ✅ |
| **کل** | **۴۶ سوئیت** | — | **🎉 46/46 GREEN** |

### ۹-۲) رگرسیون‌های F3 (در suite 46، ۱f0–1f5)
- 1f0: coercion رد می‌شود (بولین/آرایه/آبجکت) · 1f1: رشته‌های جزئاً عددی رد می‌شوند (`"12abc"`، `"1,200"`) · 1f2: تحمل فاصله (`" 450000 "` → ۴۵۰۰۰۰۰) · 1f3: سخت‌سازی duration/radius · 1f4: سمانتیک `0` (duration=0 یعنی تنظیم‌نشده) · 1f5: گارد متن‌کد (`coerceNumeric(` ≥ ۴ بار، هیچ `Number(body.`/`Number(rawArea.` خام باقی نمانده).

---

## ۱۰) نتایج build / typecheck / lint

| مرحله | ابزار | نتیجه |
|-------|-------|-------|
| Typecheck | `tsc --noEmit` | ✅ پاک (بدون خطا) |
| Lint | ESLint | ✅ پاک (بدون خطا/هشدار) |
| Production Build | `next build` | ✅ `Compiled successfully in 10.7s` — ۲۱۰ صفحه استاتیک تولید شد، Finalizing کامل |

---

## ۱۱) نتایج اسموک تست زمان‌اجرا

### ۱۱-۱) اسموک تخصصی (`scripts/smoke-specialist.mjs` / `npm run smoke:specialist`)
**۷۳ بررسی، ۰ شکست — سه بار اجرا (idempotent، هر بار ۷۳/۰).** پوشش:
- انواع نمایندگی خدمت (۵ دسته claim‌شده) · رفت‌وبرگشت قیمت (price round-trip) · **reject-never-coerce** (بولین/آرایه/آبجکت رد می‌شوند) · دسته مشتق‌شده سمت سرور (مقادیر قاچاق‌شده نادیده) · وضعیت‌های enabled/locked/hidden · **ارتقای دسترسی غیرمجاز** (403 ×۶ + 401 ×۲) · اسکن PII (هیچ نشتی در پاسخ توانمندی) · **fallback داشبورد legacy** (flag OFF → اعمال تغییرناپذیر، flag ON → بازمی‌گردد).

### ۱۱-۲) اسموک رگرسیون مسیرهای واقعی
**۷۳/۷۳ مسیر واقعی پاس شد** (جریان‌های client/specialist/admin + APIها؛ بدون 5xx). نکته: ۸ URL که قبلاً اشتباه فرض شده بودند (`/api/services`، `/api/provinces`، `/api/users/me`، `/api/conversations`، `/bookings`، `/messages`، صفحات `/admin/verification`، `/requests`) در مخزن وجود ندارند؛ معادل‌های واقعی استفاده شد (`/api/locations`، `/api/auth/session`، `/api/chat/conversations`، `/client/bookings`، `/chat`). `/requests` فقط `[id]` + layout دارد (بدون `page.tsx`) پس 404 صحیح است، نه رگرسیون.

### ۱۱-۳) Fallback داشبورد legacy (تأیید نهایی)
- **flag OFF** (`feature.central_dashboard=false`): `presentation.central_dashboard === false`، **اعمال گارد NOT flag-gated** (withdrawal همچنان 403 BANK_CARD_REQUIRED)، همه ۱۸ توانمندی حل می‌شوند، `GET /specialist/dashboard` → 200 (بدنه legacy رندر می‌شود).
- **flag ON:** `presentation.central_dashboard === true`، هیچ تغییر وضعیت توانمندی (فقط نمایش)، `GET /specialist/dashboard` → 200 (موتور مرکزی رندر می‌شود).

---

## ۱۲) محدودیت‌های شناخته‌شده

1. **`document_type` CHECK به‌صورت `NOT VALID`** اضافه شده (تا deploy روی داده legacy نشکند). نیاز به `ALTER TABLE … VALIDATE CONSTRAINT` پس از ممیزی داده دارد.
2. **دو دسته گردش‌کار خالی:** `project_meeting` و `no_booking` در تاکسونومی تعریف شده‌اند اما ۰ خدمت دارند (جایگاه رزروشده برای انعطاف آینده، نه باگ).
3. **`onboarding_state`** فقط UX است؛ هیچ منطق authorization به آن وابسته نیست (طراحی عمدی).
4. **`specialist_services.price`** ستون مرده/فقط‌نوشتنی باقی مانده (عمداً دست‌نخورده — قیمت زنده در `service_booking_configs.price_override` است)؛ پاکسازی آن بیرون از دامنه این فاز است.
5. **اسموک/تست DB را کثیف می‌کند** → پس از اجرا `npm run seed` + `npm run sync:workflow` لازم است (در این جلسه انجام شد؛ seed baseline بازگردانده شد و flag روی ON تنظیم شد).

---

## ۱۳) موارد عامدانه بیرون از دامنه

- **توانمندی‌های `contracts` (۱۸) و `reviews` (۱۹):** به درخواست صریح کاربر **DEFER** شدند (در ماتریس فعلی ۱۸ کلید فعال است، این دو افزوده نشدند).
- **F-9 (booking-price) و H-8:** جریان‌های کاری جداگانه، خارج از این دامنه.
- **`specialist_services.price` مرده:** پاکسازی/حذف آن بیرون از دامنه (فقط از نوشتن در آن پرهیز شد).
- **هیچ بازطراحی سیستم `profileCompletionScore`:** فقط پاکسازی seed drift با منطق موجود (مطابق دستور).
- **حفظ رفتار موجود:** تمام auth/RBAC/payment/booking/wallet/marketplace بدون تغییر باقی ماند، مگر جایی که Phase 4 اکیداً الزام می‌کرد (سخت‌سازی coercion قیمت و افزودن `priceOverride` به کانفیگ).

---

## ۱۴) جمع‌بندی کیفیت (Quality Gate)

| دروازه | وضعیت |
|--------|-------|
| سوئیت کامل تست | ✅ 46/46 GREEN (۷۳+۳۷+۱۱۶+۷۳) |
| Typecheck (tsc) | ✅ پاک |
| ESLint | ✅ پاک |
| Production Build | ✅ ۲۱۰ صفحه، بدون خطا |
| اعتبارسنجی مهاجرت (fresh + migrated) | ✅ یکسان، idempotent |
| اسموک زمان‌اجرا (specialist) | ✅ ۷۳/۰ ×۳ (idempotent) |
| اسموک رگرسیون مسیرهای واقعی | ✅ ۷۳/۷۳، بدون 5xx |
| وضعیت enabled/locked/hidden | ✅ تأیید شد |
| عدم ارتقای دسترسی نقش غیرمجاز | ✅ 403×۶ / 401×۲ |
| fallback داشبورد legacy | ✅ flag OFF/ON هر دو سالم |
| عدم نشت PII در پاسخ توانمندی | ✅ اسکن پاک |
| عدم رگرسیون جریان‌های موجود | ✅ تأیید شد |
| باگ واقعی آشکارشده توسط تست (F3) | ✅ **رفع شد** (نه تضعیف تست) |

**وضعیت نهایی: تمام فازها (Audit + Phase 0–4) کامل، تست‌شده، و push شده. HEAD = `0753fa4`. Working tree تمیز.**
