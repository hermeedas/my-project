# گزارش ممیزی جریان متخصص — Product + UX + Architecture Audit

تاریخ: ۱۴۰۴/۰۶/۱۲ (2026-09-03) · شاخه: `arena/01a066d8-karixo-platform`

این گزارش نتیجهٔ ممیزی کامل جریان متخصص از ثبت‌نام تا رزرو است:
`Registration → Service Selection → Qualification → Evidence → Admin Review → Profile → Service Delivery → Marketplace → Offers → Booking`

---

## ۱) مشکلات پیدا‌شده

### مشکلات قطعی که کاربر مطرح کرد

1. **شروع نادرست احراز صلاحیت (Issue #1).**
   پس از ثبت‌نام متخصص، مستقیماً به `/specialist/verification` هدایت می‌شد و یک **فرم عمومی و یکسان** (کارت ملی، سلفی، مجوز، گواهینامه) به همه نمایش داده می‌شد؛ بدون توجه به اینکه متخصص چه خدماتی دارد. احراز صلاحیت باید **service-driven** باشد.

2. **گم‌شدن متخصص پس از بستن verification (Issue #2).**
   هیچ مسیر دائمی در داشبورد برای «ادامهٔ احراز صلاحیت / دیدن وضعیت هر خدمت / اقدام بعدی» وجود نداشت. تنها لینک، یک کارت «نحوه ارائه خدمات» بود که وضعیت qualification را نشان نمی‌داد. هیچ API متخصص‌محور برای وضعیت per-service qualification وجود نداشت (فقط API ادمین بود).

3. **taxonomy ناقص و موازی در «نحوه ارائه خدمت» (Issue #3).**
   صفحهٔ `/specialist/services` از یک `<select>` تخت استفاده می‌کرد که خدمات را فقط بر اساس نام زیردسته از دیتابیس گروه‌بندی می‌کرد — نه سلسله‌مراتب canonical چهارسطحی `Category → Subcategory → Group → Service`. این با پیکر رسمی سایت (مثلاً `client/create-request`) ناسازگار بود.

### مشکلات کشف‌شده در ممیزی گسترده (repository-wide)

4. **دو مسیر review مدرک با رفتار متفاوت (duplicate / inconsistent verification).**
   - Endpoint canonical: `admin/specialists/[id]/documents/[docId]/review` — identity را از **مدارک الزامی** (کارت ملی + سلفی) بازمحاسبه می‌کرد. ✅ درست.
   - Endpoint قدیمی: `admin/verification/review` — با تایید **هر مدرک** (حتی یک گواهینامهٔ تنها) `verificationStatus` را روی `approved` می‌گذاشت. این یک **security/consistency gap** بود: متخصص می‌توانست بدون تایید هویت واقعی، «تایید هویت شده» شود.

5. **عدم sync خودکار qualification پس از تایید هویت (state drift).**
   وقتی متخصص یک خدمت کم‌ریسک (LOW) را **قبل از** تایید هویت claim می‌کرد، ردیف qualification با وضعیت `pending` ساخته می‌شد. موتور قانون می‌گوید LOW + identity-approved = auto-approved، اما هیچ‌جا این ردیف‌ها هنگام تایید هویت دوباره ارزیابی نمی‌شدند → متخصص برای همیشه `pending` می‌ماند و نمی‌توانست offer/booking بگیرد، بدون هیچ توضیحی.

### مواردی که سالم بودند (تایید شد، تغییر نکرد)

- **موتور qualification** (`core/trust/qualification.ts`) و **service-risk** (`db/service-risk.ts`): معماری تک‌منبعی، server-authoritative، مقاوم به forgery. ✅
- **Gate در offers و bookings**: هر دو از `checkServiceEligibility` (identity + per-service qualification) استفاده می‌کنند. ✅
- **فیلتر marketplace/search**: از `approvedQualificationExistsSql` استفاده می‌کند؛ متخصص فاقد صلاحیت در نتایج ظاهر نمی‌شود. ✅
- **taxonomy تک‌منبعی** (`db/taxonomy.ts` → `taxonomy-seed.ts`): DB یک mirror خالص است. ✅
- **admin review qualification**: با `evaluateQualificationReview` تصمیم می‌گیرد؛ CRITICAL بدون مجوز هرگز approve نمی‌شود. ✅

---

## ۲) موارد اصلاح‌شده (root-cause، با حفظ معماری Karixo)

| # | اصلاح | فایل‌ها |
|---|-------|---------|
| 1 | **ثبت‌نام متخصص → انتخاب خدمات first** به‌جای فرم عمومی verification. redirect به `/specialist/services?onboarding=1`. | `app/register/page.tsx` |
| 2 | **API متخصص‌محور per-service qualification** (جدید). برای هر خدمت claim‌شده: risk، مدارک لازم (`evidenceHints`)، وضعیت، مسیر (documented/experiential/auto)، `qualified`، `eligibilityCode` و **اقدام بعدی به فارسی** را برمی‌گرداند. session-scoped، بدون افشای PII/URL مدرک. | `app/api/specialists/me/qualifications/route.ts` (جدید) |
| 3 | **صفحهٔ دائمی «احراز صلاحیت خدمات»** (جدید): گیت هویت + شمارنده‌های خلاصه + لیست per-service با وضعیت/مدرک/اقدام بعدی + لینک ادامه. loading/error/empty state کامل. | `app/specialist/qualifications/page.tsx` (جدید) |
| 4 | **کارت دائمی داشبورد**: وضعیت احراز صلاحیت (approved/total، actionRequired) + پیام هوشمند + لینک. متخصص دیگر گم نمی‌شود. | `app/specialist/dashboard/page.tsx`, `core/hooks/queries/dashboard.ts`, `core/hooks/queries/keys.ts` |
| 5 | **یکپارچه‌سازی taxonomy canonical** در «نحوه ارائه خدمت»: جایگزینی `<select>` تخت با پیکر آبشاری `Category → Subcategory → Group → Service` از `db/taxonomy.ts`. حذف کامل لیست موازی/hardcoded. + **پیش‌نمایش سطح احراز صلاحیت** خدمت انتخاب‌شده (risk + مدارک لازم + لینک). | `app/specialist/services/page.tsx` |
| 6 | **رفع باگ endpoint قدیمی review**: اکنون identity را از مدارک الزامی (کارت ملی + سلفی) بازمحاسبه می‌کند — دقیقاً مثل endpoint canonical. دیگر یک مدرک تنها هویت را approve نمی‌کند. | `app/api/admin/verification/review/route.ts` |
| 7 | **Reconciliation خودکار qualification پس از تایید هویت**: تابع جدید `reconcileQualificationsOnIdentityApproval` که ردیف‌های LOW با وضعیت `pending` را به `approved` ارتقا می‌دهد (فقط از طریق موتور مشترک؛ ردیف‌های manual-review هرگز دست‌کاری نمی‌شوند). به **هر دو** endpoint review وصل شد. | `core/trust/qualification-db.ts`, هر دو route review |
| 8 | **مسیرهای واضح‌تر UX**: banner در صفحهٔ verification که توضیح می‌دهد صلاحیت service-driven است + لینک به qualifications/services؛ backHref به میز کار؛ آیتم «احراز صلاحیت خدمات» در منوی Navbar متخصص. | `app/specialist/verification/page.tsx`, `components/layout/Navbar.tsx` |

**تجربهٔ نهایی متخصص** (هدف تحقق‌یافته): چه خدماتی انتخاب کرده → برای کدام‌ها qualification لازم است → چه مدرکی/شاهدی لازم است → وضعیت بررسی → چه تایید شده → چه باقی مانده — همه در یک صفحهٔ دائمی و یک کارت داشبورد، بدون سخت‌گیری بیش از حد (LOW خودکار تایید می‌شود).

---

## ۳) مواردی که فقط نیاز به تصمیم محصولی دارند (اصلاح نشد — گزارش)

1. **بازنشستگی کامل endpoint قدیمی `admin/verification/review`.** اکنون رفتارش با canonical هم‌راستا شد، اما همچنان یک مسیر دوم است. توصیه: در فاز بعد به‌کلی حذف شود و همه‌جا از `documents/[docId]/review` استفاده شود (نیاز به هماهنگی با هر UI/تست وابسته).
2. **مسیر بارگذاری مدرک per-service.** امروز مدارک سراسری‌اند (national_card/selfie/license/certificate). برای اینکه متخصص «برای این خدمتِ خاص چه مدرکی» بارگذاری کند (مثلاً scope مجوز)، به مدل مدرک با تگ سرویس/دسته نیاز است. تصمیم محصولی: آیا مدرک per-service می‌خواهید یا سراسری کافی است؟
3. **درخواست تعریف خدمت جدید توسط متخصص.** taxonomy بسته است (۹۰۱ خدمت). اگر متخصص خدمتی خارج از taxonomy دارد، جریان «درخواست افزودن خدمت» وجود ندارد. تصمیم: لازم است؟
4. **آستانه‌های experiential (سال سابقه، تعداد نمونه‌کار، trust score).** اعداد فعلی در موتور محکم‌اند و منطقی؛ اما تنظیم دقیق آن‌ها یک تصمیم محصولی/ریسک است.
5. **UX پیام‌های gate در offer/booking.** بک‌اند کد خطای دقیق (`LICENSE_REQUIRED` / `QUALIFICATION_REQUIRED`) برمی‌گرداند، اما صفحهٔ opportunity فقط `data.message` را toast می‌کند. می‌توان یک CTA مستقیم به «/specialist/qualifications» اضافه کرد (بهبود، نه باگ).

---

## ۴) نتایج تست‌ها

- **typecheck (`tsc --noEmit`)**: ✅ سبز.
- **lint (`eslint .`)**: ✅ سبز.
- **build (`next build`)**: ✅ موفق — مسیر `/specialist/qualifications` کامپایل شد.
- **تست‌های واحد (pure/source-level)**: ✅
  - Suite 38 «Verification & Service Qualification»: **۹۲ passed / ۰ failed** (شامل ۱۱ تست جدید بخش 4b + تست‌های DB بخش 5.6 که با DB اجرا می‌شوند).
  - Suite 19 Delivery Capabilities: 17/17 · Suite 28 Query Keys: 23/23 · Suite 29 UI A11y: 48/48.
- **live integration smoke** (dev server، mock API): ✅
  - `GET /api/specialists/me/qualifications` بدون auth → **401** با envelope فارسی صحیح.
  - صفحات `/specialist/*` بدون لاگین → **307** به `/login?next=...` (deep-link حفظ می‌شود؛ متخصص دقیقاً به همان‌جا برمی‌گردد).
  - `GET /api/categories` → 200 با ۲۵ دستهٔ canonical.
  - `/register` → 200.

### محدودیت محیط
سندباکس **PostgreSQL و دسترسی شبکهٔ apt ندارد**. بنابراین بخش‌های DB-backed سوییت‌ها (۲۰ سوییت از ۳۸) با `ECONNREFUSED 127.0.0.1:5432` رد می‌شوند — این خطاها **محیطی‌اند، نه منطقی**. تست جدید DB (`5.6 reconcile ...`) هنگام در دسترس بودن DB اجرا می‌شود؛ منطق آن به‌صورت pure نیز پوشش داده شده است. توصیه: اجرای `npm test` روی محیطی با `DATABASE_URL` معتبر برای پوشش کامل.

---

## ۵) نقاطی که هنوز نیاز به توجه دارند

1. **اجرای full test suite با DB واقعی** برای تایید تست‌های DB-backed (به‌ویژه `5.6` reconcile و بخش‌های marketplace/explore).
2. **پشتیبان‌گیری/مهاجرت داده‌های موجود**: متخصصانی که پیش از این fix، خدمت LOW را pending داشتند، تا اولین رویداد review هویت به‌صورت خودکار ارتقا نمی‌یابند. در صورت نیاز، یک اسکریپت backfill یک‌باره می‌تواند `reconcileQualificationsOnIdentityApproval` را روی همهٔ متخصصان identity-approved اجرا کند.
3. **تصمیم‌های محصولی بخش ۳** (به‌ویژه مدرک per-service و بازنشستگی endpoint قدیمی).
4. **بهبود UX gate در opportunity/offer** با CTA مستقیم به مرکز احراز صلاحیت.
