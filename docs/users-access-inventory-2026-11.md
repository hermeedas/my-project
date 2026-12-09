# `public.users` دسترسی‌ها — موجودی مرحله‌ای ۲۰۲۶-۱۱

این سند inventory ایستا و قابل‌تکرار از دسترسی‌های برنامه است؛ **تأیید مجوزها یا اثبات authorization نیست**. اسکریپت مولد: `node scripts/audit-users-access.mjs --json`؛ آزمون snapshot آن `scripts/tests/users-access-inventory.test.mjs` است. اسکن روی `src/` و `scripts/` انجام می‌شود؛ SQL migrationها، dynamic SQL و نقش واقعی pool باید جداگانه با review کاتالوگ PostgreSQL بررسی شوند.

## شمارش و تفسیر ۶۹/۲۷ قبلی

عبارت‌های `from(users)` و `update(users)` در جست‌وجوی متنی شامل test fixture، static assertions و مواردی می‌شوند که call واقعی نیستند. AST parser در source فعلی این تفکیک را می‌دهد:

| دسترسی مستقیم Drizzle | کل hitها در `src/` | محصول (`src/` به‌جز tests) |
|---|---:|---:|
| `FROM users` | ۶۷ | ۵۱ |
| `INNER JOIN users` | ۲۹ | ۲۵ |
| `LEFT JOIN users` | ۲۳ | ۲۳ |
| `UPDATE users` | ۲۶ | ۱۷ |
| `INSERT users` | ۴۰ | ۴ |
| `DELETE users` | ۴۳ | ۰ |

این‌ها **call site** هستند، نه query یکتا: یک query ممکن است هم `.from(users)` داشته باشد و هم `.join(users, ...)`. به همین دلیل عدد ۶۹ خواندن قبلی را نباید با تعداد query واقعی یکی دانست. آزمون snapshot تغییر عمدی این فهرست را مجبور به review می‌کند.

بازبینی این inventory باعث شد هر ۱۰ projection تمام‌ستونی Drizzle در مسیرهای pre-auth و provisioning/bootstrap با projectionهای صریح جایگزین شوند؛ مسیرهای محصولی اکنون صفر `.select()` تمام‌ستونی دارند. این تغییر فقط overfetch را کم می‌کند و مجوز SQL را محدود نمی‌سازد. اسکن همچنین ۳۲ خط SQL محصولی با الگوی `FROM/JOIN/UPDATE/INSERT users` شناسایی می‌کند. تطبیق SQL regex ممکن است false positive داشته باشد و SQL ساخته‌شدهٔ dynamic را کامل پوشش نمی‌دهد.

## گروه‌بندی مسیرها و حداقل دادهٔ مشاهده‌شده

| Call chain / خانواده | فایل‌ها و عملیات شاخص | ستون/عملیات مشاهده‌شده | هویت و ریسک |
|---|---|---|---|
| OTP درخواست | `src/app/api/auth/otp/request/route.ts` | lookup با `phone`; projection فقط `id, role, is_active, is_verified, deleted_at, suspended_at`; درج `id, phone, role, is_active, is_verified` | بدون session؛ نیازمند lookup/ثبت‌نام امضاشده و پاسخ ضد-enumeration |
| OTP تأیید و ثبت‌نام | `src/app/api/auth/otp/verify/route.ts` | lookup محدود با `phone/id`; projection `id, phone, first_name, last_name, role, active/verified, deleted/suspended, accepted_terms, terms_version`; تغییر phone verification، نام، role، terms و login time | بدون session تا اعتبار OTP؛ بدنهٔ role نباید مجوز تعیین نقش privileged باشد |
| بازیابی حساب | `src/app/api/auth/recovery/verify/route.ts` | projection محدود به فیلدهای auth/profile بازگشتی با `phone`; تغییر `last_login_at` | pre-auth؛ هنوز باید به function محدود با OTP/recovery proof منتقل شود |
| ورود WebAuthn کارکنان | `src/app/api/auth/webauthn/login/verify/route.ts` | projection محدود account/auth با id متصل به credential؛ به‌روزرسانی `last_login_at` | قبل از session، وابسته به challenge و credential معتبر |
| Provisioning/bootstrap کارکنان | `src/services/auth/staff-provisioning.ts`, `staff-auth-service.ts`, `super-admin-bootstrap.ts`, `src/app/api/admin/system-users/...` | lookup موجود با projectionهای محدود (staff provisioning: `id, role, username, email`; bootstrap: `id, first_name, last_name`); درج/تغییر role، نام، email، active/deleted، username و password-change flag | setup/admin/worker context؛ patchهای پویا باید فیلدبه‌فیلد بررسی شوند |
| مالک: پروفایل و حذف حساب | `src/app/api/users/profile/route.ts`, `profile/delete/route.ts`, `src/app/api/specialists/me/route.ts` | نام، phone/email، avatar و owner-row lock؛ تغییر پروفایل/soft-delete و anonymization | بخشی در transaction با هویت امضاشده؛ حذف حساب **hard delete نیست** |
| صفحه و session context | `src/app/api/_lib/page-guard.ts`, `session-manager.ts`, `_lib/slice.ts` | `must_change_password`, role، profile/session projection؛ session manager تمام ستون‌های فعلی user را از function یا legacy join می‌سازد | پس از verify session؛ bootstrap یک مسیر جدا و pre-auth است |
| جست‌وجوی عمومی/SEO | `services/search/specialistSearch.ts`, `/api/specialists`, `/api/explore/specialists`, `services/seo/serviceSeo.ts` | join به users؛ public projection از `id, first_name, last_name, avatar_url`; predicates فعال، role، حذف/تعلیق | باید از projection/view عمومی با ستون‌های کم استفاده کند؛ contact نباید در این projection باشد |
| مدیریت، گزارش، مالی، پشتیبانی و chat | `admin/users`, reports/disputes/finance, `api/chat/conversations`, `services/tickets/*`, `api/agent/logs`, notifications | نام و role؛ بعضی مسیرها phone/email، admin user full record، dashboard count، تماس گیرنده | roleهای staff/finance یا participant؛ مجوز باید بر اساس capability و رابطهٔ واقعی باشد، نه فقط route prefix |
| worker و identity | `scripts/run-identity-worker.ts`, `services/identity/{pilot,assurance,billing,changes,...}.ts`, `deploy/runflare/identity-billing-grants.sql` | raw SQL در `users`; worker billing از گروه `karixo_identity_job` ستون‌های id/phone/role/identity epoch/status می‌خواند و lock می‌کند؛ تغییرات account identity نیز phone/status را لمس می‌کنند | pool خصوصی worker با membership اجباری؛ grant ستونی هست اما RLS روی users فعال نیست. `IdentityAssurance` هم pool تزریقی می‌گیرد و caller/pool آن باید برای هر API/job جدا trace شود |

### ستون‌ها و شکل query

مراجع Drizzle مستقیم روی ستون‌های `id, phone, email, username, first_name, last_name, avatar_url, role, is_active, is_verified, must_change_password, last_login_at, phone_verified_at, email_verified_at, accepted_terms, terms_version, terms_accepted_at, deleted_at, suspended_at, created_at, updated_at` دیده می‌شوند. ستون SQL-only `identity_role_epoch` در migration `0060_identity_dispatch_fence.sql` و worker identity استفاده می‌شود، اما تا زمان این audit در Drizzle `users` schema ثبت نشده بود؛ schema هم‌تراز شد. Credential hash قبلاً از `users` جدا و در `user_auth_credentials` قرار گرفته است؛ این کار را این مرحله تکرار نمی‌کند.

همهٔ ۱۰ projection تمام‌ستونی Drizzle که در inventory اولیه مشخص شده بود، اکنون به انتخاب ستون‌های مشخص تبدیل شده‌اند؛ آزمون inventory نبود هرگونه `select()` تمام‌ستونی در کد محصول را الزام می‌کند. این کار overfetch را رفع می‌کند، اما privilege سطح SQL را تغییر نمی‌دهد و functionهای pre-auth را جایگزین نمی‌کند. AST resolver projectionهای ثابت و predicateهای ذخیره‌شده مانند `SEARCH_SELECT`/`PUBLIC_SPECIALIST_CONDITIONS` را resolve می‌کند، ولی aliasهای پیچیده و dynamic SQL نیازمند review دستی‌اند.

## وابستگی‌های دیتابیس و pool

- Migration baseline `0062` ابتدا `SELECT, INSERT, UPDATE, DELETE` table-wide می‌دهد. `0096` فقط `DELETE` را revoke می‌کند؛ `SELECT/INSERT/UPDATE` همچنان broad هستند.
- `karixo_identity_job` در `deploy/runflare/identity-billing-grants.sql` گروه `NOLOGIN` جدا است؛ مجوز آن به ستون‌های مشخص محدود است، اما row policy ندارد. pool worker باید membership و endpoint attestation را حفظ کند.
- `karixo_rls_user_id()`/امضای transaction در `0063`, session bootstrap در `0064`, policy/functionهای chat/notification/finance و identity در `0065`–`0078`, profile projection/functionها در `0079`–`0087`, و guards در `0088`–`0095` از ستون‌های users برای وضعیت/role/owner استفاده می‌کنند. بیشتر این‌ها `SECURITY DEFINER`های owner-scoped یا predicateهای policy هستند؛ مالک، `search_path`, EXECUTE ACL و مسیر dependency هر function باید در catalog audit مرحلهٔ کامل به‌صورت ماشینی assert شود.
- View عمومی `karixo_marketplace_requests` (`0088`) دادهٔ requests را کمینه می‌کند، نه پروفایل specialists. View مجزای عمومی specialists هنوز جایگزین join مستقیم users نشده است.

## معماری لازم برای rollout نهایی

1. عملیات pre-auth (`phone` lookup، pending-user create/resolve، ثبت‌نام، recovery و staff lookup) به functionهای جداگانهٔ purpose-bound و امضاشده منتقل شود؛ پاسخ‌های OTP باید enumeration-resistant باشند.
2. public specialist surfaces به projection/view مشخصی منتقل شوند که فقط فیلدهای public را نشر دهد؛ projection نباید راه تماس یا email را شامل کند.
3. مسیرهای owner با RLS transaction identity و column grants محدود شوند؛ profile self-service، soft delete، terms و avatar test مثبت/منفی داشته باشند.
4. دسترسی staff/admin و service/worker جدا شود: functionهای دارای capability برای دادهٔ contact، RLS برای row boundaries و role محدود مستقل برای identity worker. raw SQL identity API و call chain تزریق Pool باید مشخص شود.
5. فقط پس از pass شدن مسیرهای بالا، grants مستقیم users به‌تدریج برداشته شود. `REVOKE SELECT/INSERT/UPDATE` اکنون قابل‌اعمال نیست: جست‌وجوی عمومی، login/register، admin/contact و joinهای رابطه‌ای به آن تکیه دارند.

**وضعیت:** فقط hard-delete Runtime/backend/identity-job در `0096` بسته شده و در PostgreSQL موقت آزموده شده است. تماس/اطلاعات شخصی، enum کاربران بدون identity، تغییر role/status و grantهای table-wide هنوز در معرض دسترسی مستقیم نقش برنامه هستند. این سند inventory کاملِ معناشناختی یا اعلام production-ready بودن نیست.
