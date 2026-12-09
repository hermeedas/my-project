# ممیزی معماری استقرار Karixo روی Runflare

**تاریخ ممیزی:** ۳ دسامبر ۲۰۲۶ (UTC)

**مبنای کد:** شاخهٔ `origin/main`، commit دقیق `ff0276cf0d95a4027da7ea5235307538d5ec2205`

**مخزن:** [brainindezak/karixo-platform](https://github.com/brainindezak/karixo-platform)

**دامنهٔ عملیاتی گزارش‌شده:** `https://karixo.ir`

> **حدود اعتبار:** کد و فایل‌های پیکربندی از `origin/main` در SHA بالا بررسی شده‌اند. وضعیت سرویس‌ها، نقش‌ها، Secretها، متغیرهای Web، پاسخ‌های HTTP و SHA داخل Image در بخش ۴، همگی داده‌هایی هستند که مالک در درخواست ارائه کرده است؛ در این ممیزی به پنل Runflare، دیتابیس Production، Container یا لاگ‌های زنده دسترسی نداشتم و آن‌ها را مستقلاً تأیید نکرده‌ام. هیچ تنظیمی تغییر داده نشد، هیچ Secret ساخته/نمایش داده نشد و Migration اجرا نشد.

## ۱) نتیجهٔ اجرایی

1. معماری کد فعلی دست‌کم به **Web، PostgreSQL و یک اجرای Release/Migration خصوصی و یک‌باره** نیاز دارد. Release از `node scripts/release-runflare.mjs` استفاده می‌کند؛ Web در Startup مهاجرت اجرا نمی‌کند. `DATABASE_URL` نقش `karixo_runtime` و `MIGRATION_DATABASE_URL` نقش `karixo_migrator` است و دومی نباید به پردازش Web برسد. (شواهد: `Dockerfile:55-74,119-132`، `deploy/runflare/web-start.sh:20-26`، `scripts/release-runflare.mjs:23-31,56-64,101-119`، `scripts/migrate.mjs:47-54`.)
2. وضعیت `KARIXO_MANAGED_RUNTIME=true` را **صرفاً به دلیل Health 503 خاموش نکنید**. این مقدار در Dockerfile تعبیه شده (`Dockerfile:52`) و در همین حالت `/api/health` وجود SHA ایمیج، `KARIXO_MANAGED_TARGET_ID`، `KARIXO_MANAGED_TARGET_ENDPOINT` و تطبیق ردیف enrollment داخل DB را لازم دارد (`src/app/api/health/route.ts:24-34`). نبود Target ID/Endpoint در وضعیت گزارش‌شده علت روشنِ readiness 503 است. تکمیل enrollment و تطبیق Target با DB باید بررسی/انجام شود؛ کد مخزن فرایند امنِ ثبت Target در Production را به‌صورت دستور اجرایی کامل مستند نکرده است، پس جزئیات ثبت/مجوز آن را باید DBA/مالک Runflare تأیید کند.
3. **Health check پلتفرم باید `/api/live` باشد، نه `/api/health`.** `/api/live` فقط زنده‌بودن فرایند را می‌سنجد و عمداً DB-dependent نیست (`src/app/api/live/route.ts:1-6`). Dockerfile هم همین endpoint را در Docker `HEALTHCHECK` صدا می‌زند (`Dockerfile:101`). `/api/health` readiness و Target/DB است؛ بنابراین 503 آن جداگانه باید حل شود، اما انتخاب آن به‌عنوان Docker/PaaS liveness probe می‌تواند restart loop بسازد. فایل Runflare نیز مسیر `/api/live` را مشخص می‌کند (`docs/RUNFLARE-DEPLOY-FA.md:17,181-189`).
4. `/api/health/dependencies` در کد وجود دارد، ولی بدون Bearer معتبر عمداً **404** می‌دهد. برای دسترسی، `KARIXO_MANAGED_RUNTIME=true`، `KARIXO_HEALTH_TOKEN` حداقل ۳۲ نویسه، و `Authorization: Bearer …` لازم است (`src/app/api/health/dependencies/route.ts:9-14`). 404 بدون هدر، شاهد نبودن route نیست.
5. در `main` Migrationهای `0102` تا `0107` ثبت و وارد مسیر Release هستند (`drizzle/meta/_journal.json` انتهای journal؛ `scripts/release-runflare.mjs:10-20,113-119`). اما طبق وضعیت گزارش‌شده، در DB Production هنوز اعمال نشده‌اند و کلید RLS نیز provision نشده است. پس **RLS Production را فعال/آماده تلقی نمی‌کنیم**. بعد از اعمال آن Migrationها، `karixo_runtime` بدون هویت تراکنشی fail-closed می‌شود؛ فعال‌کردن `DATABASE_RLS_CONTEXT_ENABLED=true` فقط پس از داشتن secret برنامه و provision موفق همان کلید داخل `karixo_private.rls_signing_key` مجاز است. (شواهد: `drizzle/0102_user_privacy_rls_boundary.sql:1-28,151-179`، `src/db/rls-identity.ts:43-47,156-204` و `scripts/startup-check.mjs:99-106,155-175,184-197`.)
6. `karixo_worker` در وضعیت گزارش‌شده وجود ندارد. Worker یک **سرویس جدا، خصوصی و بدون ingress** است، ولی برای maintenance زمان‌بندی‌شده/queue و health dependencies لازم می‌شود؛ اجرای آن نیازمند گروه NOLOGIN `karixo_worker`، یک LOGIN اختصاصی عضو آن، اتصال DB با آن هویت، Target/endpoint، TLS و grants فایل `deploy/runflare/worker-grants.sql` است (`Dockerfile:78-91`، `scripts/run-worker.mjs:19-35`، `deploy/runflare/worker-grants.sql:1-15`). ساخت Worker را تا آماده‌کردن همین نقش و تنظیمات انجام ندهید.
7. اطلاعات Runflare کنونی نشان می‌دهد `DATABASE_SSL=disable`. این با Runtime/Release کد سازگار **فقط در صورتی** است که DB واقعاً روی شبکهٔ خصوصی باشد و TLS سرور خاموش باشد و DSNها `sslmode=disable` یا بدون `sslmode` داشته باشند. اما دو ناسازگاری مهم وجود دارد: (a) `/api/health` خودش `managedPgConfig()` را صدا می‌زند که `sslmode=disable` را رد می‌کند (`scripts/managed-postgres.mjs:54-56`; `src/app/api/health/route.ts:27-29`); بنابراین اگر DSN Web این query را صریحاً دارد، بعد از اضافه‌کردن Target نیز health 503 می‌ماند. حذف query در حالت `DATABASE_SSL=disable` از نظر runtime config مجاز است اما باید جداگانه با DBA و کد تأیید شود. (b) managed Worker فعلی `DATABASE_SSL=verify-full` را صریحاً اجباری می‌کند (`scripts/run-worker.mjs:19-23`) و TLS-off DB را پشتیبانی نمی‌کند. پس برای Worker production باید DB TLS/CA policy واقعاً قابل verify باشد، یا codebase جداگانه تغییر/بازبینی شود؛ این ممیزی تغییری اعمال نمی‌کند. اگر DB TLS دارد، از `verify-full` و CA معتبر استفاده شود؛ `disable` برای host عمومی مجاز نیست.
8. SHA گزارش‌شده در Image یعنی `483fc85c3b45f0a9074a6df9b7d0f38ad9df9a20` با SHA `main` بررسی‌شده در این ممیزی (`ff0276…`) یکی نیست. **این اثبات نمی‌کند** Image خراب است یا runtime SHA دستی لازم دارد؛ اثبات می‌کند Image ارائه‌شده از همان commit بررسی‌شده ساخته نشده (یا دست‌کم شناسهٔ آن متفاوت است). پس از تأیید گزارش، Image جدید از commit تأییدشده ساخته/منتشر و SHA داخل آن ثبت شود. SHA را دستی در متغیر Runflare قرار ندهید: `web-start.sh` آن را از `/app/image-release-sha` export می‌کند (`Dockerfile:8-17,52,101`؛ `deploy/runflare/web-start.sh:27-37`).
9. مستند `docs/RUNFLARE-DEPLOY-FA.md` در همین `main` در §۳ هنوز عبارت «۵۷ مهاجرت تا 0066» دارد (`:111`) در حالی که journal تا `0107` ادامه دارد. پیش از عملیات Production، این سند و ترتیب Release/RLS باید در طرح change بازبینی شود؛ گزارش حاضر مستند عملیاتی جدید برای ادامهٔ کار است، نه مجوز اجرای Migration.

## ۲) نمودار معماری مطلوب

```text
                       ┌──────────────────────────────────┐
Internet ── HTTPS ───▶│ Runflare Web: karixo-web          │
                       │ Docker target runflare-web        │
                       │ 0.0.0.0:3000, /api/live           │
                       │ karixo_runtime / DATABASE_URL      │
                       └──────┬───────────────┬───────────┘
                              │               │
                   private DB │               │ HTTPS outbound, on-demand
                              ▼               ├── Melipayamak SMS (OTP)
              ┌─────────────────────────┐    ├── Object Storage (هنوز provider
              │ PostgreSQL: karixo-db   │    │   production مشخص/اثبات نشده)
              │ karixo-dxua_db:5432    │    └── پرداخت: فعلاً fail-closed؛
              │ private DNS:            │        live gateway تأییدشده نیست
              │ karixo-db-eep-service   │
              └──────┬──────────┬───────┘
                     ▲          │
    MIGRATION_DATABASE_URL       │ DATABASE_URL با هویت Worker
    karixo_migrator              │
                     │          ▼
       ┌─────────────┴────┐  ┌───────────────────────────────┐
       │ Release, one-shot│  │ Worker, private/no ingress    │
       │ node scripts/    │  │ Docker target worker          │
       │ release-runflare │  │ group karixo_worker + LOGIN   │
       │ .mjs             │  │ برای jobهای queue/maintenance │
       └──────────────────┘  └───────────────────────────────┘

   Managed-target enrollment (DB marker + ID + host:port pin)
   باید مستقل از DSN برقرار باشد؛ Web readiness و Worker آن را بررسی می‌کنند.
```

**نقش‌ها و مرزها:**

- **`karixo_runtime`**: Web runtime، حداقل دسترسی DML؛ نه مالک schema، نه superuser، نه `BYPASSRLS`، نه مجاز به DDL/مدیریت role. `deploy/runflare/postgres-roles.sql:26-49` نقش‌های پایه و حداقل grants schema را برای DB تازه می‌سازد.
- **`karixo_migrator`**: Release/Migration خصوصی و جدا از Web؛ مالک DB/schema طبق bootstrap، ولی بدون superuser/CREATEDB/CREATEROLE و با `NOINHERIT` (`deploy/runflare/postgres-roles.sql:26-49`). `scripts/migrate.mjs --remote` از `MIGRATION_DATABASE_URL` استفاده می‌کند.
- **`authenticated`**: نقش `NOLOGIN` برای سیاست‌های RLS/Realtime، نه DSN سرویس (`postgres-roles.sql:33-45`).
- **`karixo_worker`**: گروه `NOLOGIN` برای grants محدود queue/cleanup. `worker-grants.sql` وجود همین گروه امن را پیش‌شرط می‌گیرد (`:5-12`). آن را به Web یا نقش‌های interactive عضو نکنید. برای اتصال Worker یک LOGIN اختصاصیِ غیر superuser عضو گروه لازم است؛ نام login باید از DBA/مالک تعیین شود، نه از حدس.
- **`karixo_identity_job`**: نقش/job اختصاصی billing/identity؛ تنها اگر آن Worker قابلیت جداگانه فعال است. Migration 0102 سیاست کاربر را فقط در صورت وجود role در زمان اجرا ایجاد می‌کند؛ grants فعلی آن در `deploy/runflare/identity-billing-grants.sql` است. ایجاد/راه‌اندازی این Worker قابلیت مشروط است، نه نیاز Web عمومی.

## ۳) سرویس‌ها، مسئولیت و نیاز ساخت در Runflare

| جزء | نیاز در معماری فعلی | سرویس Runflare مستقل؟ | وضعیت گزارش‌شده / اقدام |
|---|---|---:|---|
| Web `karixo-web` | بله؛ صفحات و APIهای Next.js | موجود | port کانتینر 3000 و Docker target پیش‌فرض `runflare-web`. Health probe `/api/live`. Image ارائه‌شده قدیمی‌تر از SHA ممیزی است. |
| PostgreSQL `karixo-db` | بله؛ منبع اصلی داده | موجود | میزبان داخلی و port/name طبق ورودی مالک؛ TLS mode/`sslmode`/دسترسی شبکه و backup/failover هنوز باید راستی‌آزمایی شود. |
| Release/Migration | بله، در هر release طبق Runbook | اجرای one-shot خصوصی (deploy command یا job خصوصی)؛ نه Web process | باید `MIGRATION_DATABASE_URL` مختص `karixo_migrator` را فقط هنگام Release داشته باشد. معلوم نیست اجرای واقعی deploy command در تنظیم فعلی Runflare به این شکل وصل است یا نه؛ پنل/لاگ Release باید تأیید کند. |
| Worker queue/maintenance | لازم برای کارهای پس‌زمینهٔ خودکار و worker-aware health؛ Web core قابل serve کردن بدون آن است، ولی تعویق آن، cleanup/expiry/auto-release/heartbeat را متوقف می‌کند | بله؛ Docker target `worker`, بدون ingress و port | در حال حاضر Worker و `karixo_worker` گزارش نشده‌اند. بسازید فقط پس از role/login/network/marker/grants و env تکمیل. |
| Worker identity billing | مشروط به فعال‌کردن `IDENTITY_BILLING_MODE=approved-staging` و سیاست/تأیید مربوط | job خصوصی جدا | فعلاً در گزارش Active/Production لازم اثبات نشده؛ هیچ Secret/worker جدیدی برای آن فعال نکنید. |
| SMS Melipayamak | بله برای OTP ورود/تأیید شماره | سرویس Runflare جدا لازم نیست؛ outbound HTTPS از Web | credential و pattern موجود طبق ورودی؛ ارسال واقعی/allowance/e2e به provider در Production تست نشده. |
| پرداخت Zibal/ZarinPal | کد provider دارد، اما live route عمداً fail-closed تا قرارداد جاری provider تأیید شود | نه در این مرحله | merchant Secretها را نسازید/نصب نکنید تا feature به‌صورت رسمی بازبینی و فعال نشده باشد. `src/services/payment/payment-service.ts:38-78`، تست‌های قرارداد و commentهای `.env.example` بخش Payment. |
| Object/file storage | قابلیت آپلود واقعی نیازمند provider پایدار است؛ Production روی `mock` fail-closed است (`storage-service.ts:20-33`) | سرویس S3-compatible خارجی/موجود، اگر منتخب باشد؛ نه necessarily Runflare DB | provider و buckets/keys فعلی نامشخص‌اند. صرفاً پس از انتخاب/تأیید provider، متغیرهای آن را تنظیم کنید؛ `.env.example:287-353` S3 و Arvan را مستند می‌کند. |
| ClamAV scanner | مشروط اما برای قبول آپلود production مهم؛ scanner قطع/ناشناخته باعث رد upload می‌شود | سرویس خصوصی/داخلی یا scanner approved | host فعلی نامعلوم. `src/app/api/files/upload/route.ts:145-153` و `src/services/storage/upload-scan.ts`؛ port default 3310. |
| Realtime/Supabase | اختیاری؛ REST polling جایگزین است و سیستم اصلی داده نیست | Supabase project مستقل فقط اگر Realtime روشن شود | فعلاً فعال‌سازی production مجاز/تأییدشده نیست؛ مستند Runflare می‌گوید RLS/JWT/publication production هنوز نیاز به تأیید دارد (`RUNFLARE-DEPLOY-FA.md:171-177`). |
| Email | در deployment کنونی سرویس email provider اثبات نشده؛ `NOTIFICATION_CHANNELS` شامل email به‌تنهایی provider را ایجاد نمی‌کند | خیر، تا وقتی provider و sender code تعیین نشوند | هیچ `SMTP_*`/provider secret در نمونه env یا مسیر استقرار دیده نشد؛ Email را سرویس لازم اعلام نمی‌کنیم. |
| Redis / Queue service | Redis اختیاری برای rate limit؛ queue فعلی PostgreSQL `release_jobs` است | Redis مستقل لازم نیست وقتی backend=`postgres` | `RATE_LIMIT_BACKEND=postgres` و PostgreSQL موجود است؛ Upstash Redis فقط اگر عمداً backend redis انتخاب شود. Worker queue را DB مدیریت می‌کند؛ `scripts/release-jobs.mjs:15-33,35-76`. |
| Backup job | فرایند بکاپ مستقل/اختیاری عملیاتی، نه request-serving dependency | job خصوصی جدا در صورت تصویب DR/backup | Docker target `backup` موجود است؛ به‌علت عدم احراز پیکربندی، فعلاً این گزارش سرویس فعال موجود اعلام نمی‌کند. `Dockerfile` بخش Backup و `scripts/capture-postgres-backup.mjs`. |
| AI provider | اختیاری برای قابلیت agent/AI | نه، فقط egress API provider هنگام استفاده | کلیدها/endpoint اختیاری؛ بدون آن feature می‌تواند provider نداشته باشد. هیچ credential AI در وضعیت فعلی گزارش نشده. |

## ۴) وضعیت Runflare گزارش‌شده از سوی مالک

### Web

| مورد | مقدار/وضعیت ارائه‌شده | نتیجهٔ ممیزی |
|---|---|---|
| سرویس | `karixo-web` | موجود |
| `DATABASE_URL` | موجود؛ Secret `karixo-web-runtime-secret`, key `DATABASE_URL` | نام متغیر صحیح برای Runtime؛ باید DSN نقش `karixo_runtime` باشد، role واقعی از این ممیزی قابل‌تأیید نیست. |
| `MIGRATION_DATABASE_URL` | در Web موجود نیست | صحیح برای Web runtime؛ اما وجود و اتصال آن به Release هنوز اثبات نشده است. |
| `KARIXO_MANAGED_RUNTIME` | `true` | مطابق Dockerfile؛ readiness gate را فعال می‌کند. خاموش نکنید تا تصمیم معماری/تغییر کد مستند شود. |
| `KARIXO_MANAGED_TARGET_ID` | ناموجود | برای `/api/health` و Worker فعلی لازم است؛ Target ثبت‌شده باید مستقل از DSN و در DB موجود باشد. |
| `KARIXO_MANAGED_TARGET_ENDPOINT` | ناموجود | لازم برای تطبیق host:port با DSN. مقدار دقیق باید از همان hostname/port واقعی internal DB استخراج شود، نه حدس. |
| `DATABASE_RLS_CONTEXT_ENABLED` | ناموجود | مطابق وضعیت گزارش‌شده RLS هنوز rollout نشده؛ بعد از Migration 0102–0107 باید در rollout کنترل‌شده فعال شود. |
| `DATABASE_RLS_CONTEXT_SECRET` | ناموجود | برای RLS-enabled Runtime لازم، dedicated 64-hex (256-bit); **مقدار در این گزارش تولید/نمایش داده نمی‌شود**. |
| `DATABASE_SSL` | `disable` | مشروط به `SHOW ssl=off`, private-only host و عدم تناقض DSN؛ این شرایط هنوز در این ممیزی از Production مشاهده نشده. |
| `KARIXO_RELEASE_SHA` | Shell دستی ناموجود؛ Image شامل `483fc85c3b45f0a9074a6df9b7d0f38ad9df9a20` | نبودن در Shell عادی مشکلی نیست؛ Web entrypoint آن را از Image می‌آورد. SHA ارائه‌شده با commit مبنا `ff0276…` فرق دارد؛ deploy جدید لازم است تا اجرای کد ممیزی‌شده تأیید شود. |
| Secretهای Web گزارش‌شده | auth pepper، DB URL، OTP HMAC، Melipayamak username/password | اتصال‌ها از نظر نام env با مصرف‌کننده‌های کد جور هستند؛ مقادیر را نخوانده‌ام و اعتبار/rotation آنها را تأیید نمی‌کنم. |
| Manual Web گزارش‌شده | `MELIPAYAMAK_PATTERN_ID=520085`, `NEXT_PUBLIC_SITE_URL=https://karixo.ir`, `NEXT_PUBLIC_USE_MOCK_API=false`, `RATE_LIMIT_BACKEND=postgres`, `OTP_PROVIDER=melipayamak`, `DATABASE_SSL=disable` | این نام‌ها در کد واقعی‌اند. `NEXT_PUBLIC_*` باید در Image/build صحیح باشد؛ `DATABASE_SSL` طبق بالا مشروط. |
| WebAuthn | متغیرها در دادهٔ ارائه‌شده ذکر نشده‌اند | وضعیت `WEB_AUTHN_ORIGIN`/`WEB_AUTHN_RP_ID` نامشخص؛ Production auth contract آنها را الزامی می‌داند. |
| Storage/Sentry/Health token/Proxy | وضعیت داده نشده | نامشخص؛ بررسی پنل و Image config لازم است. |

### Database / Migration

| مورد | ارائه‌شده | نتیجه |
|---|---|---|
| سرویس / host / port / db | `karixo-db` / `karixo-db-eep-service` / `5432` / `karixo-dxua_db` | اطلاعات مالک؛ DNS resolution، TLS و اتصال از هر سرویس را مستقلاً تست نکردم. |
| نقش‌ها | `karixo_migrator`, `karixo_runtime`, `authenticated NOLOGIN` وجود دارند | با نقش‌های پایهٔ SQL طراحی‌شده منطبق، ولی attributes/privileges دقیق DB از راه دور خوانده نشدند. |
| `karixo_worker` | در بررسی قبلی وجود نداشت | سرویس Worker را تا ساخت گروه NOLOGIN، login اختصاصی، grants و اتصال role متوقف نگه دارید. |
| Migrationهای 0102–0107 | هنوز اعمال نشده | RLS مرز User Privacy Production هنوز فعال نیست؛ فقط پس از مجوز و برنامهٔ change با backup/restore plan. |
| `karixo_private.rls_signing_key` | جدول هست، رکورد کلید نیست | این برای روشن‌کردن RLS کافی نیست؛ باید با script provisioning، secret برنامه و شروط تأیید اجرا شود. |
| Release service/context | اطلاعات قطعی دربارهٔ Deploy Command/panel env داده نشده | **نامشخص**: تأیید کنید Runflare command را با Image همان commit اجرا می‌کند و envهای Release جدا از Web دارد. |

## ۵) فهرست جامع متغیرهای محیطیِ deployment-relevant

**تعریف وضعیت:** «اجباری» یعنی code path/قرارداد Production برای سرویس مشخص به آن وابسته است؛ «مشروط» فقط با feature انتخابی؛ «پیش‌فرض امن» یعنی مقدار را می‌توان حذف کرد و کد مقدار پیش‌فرض مشخص دارد. واژهٔ «نامشخص» یعنی وجود یا مقدار آن در Runflare در داده‌های ورودی اثبات نشده است.

### ۵.۱ Web runtime — لازم برای شروع، احراز هویت و درخواست‌ها

| نام دقیق | الزام و نوع | سرویس / مصرف‌کننده و default واقعی | وضعیت فعلی گزارش‌شده / اقدام |
|---|---|---|---|
| `DATABASE_URL` | اجباری؛ **Secret** DSN | Web؛ `src/db/index.ts:7-31`, `scripts/startup-check.mjs:95-106`. به‌علاوه در Release برای sync reference/workflow read/write (`release-runflare.mjs:56-64,101-119`). Default امن ندارد. | Web تنظیم است؛ تأیید role = `karixo_runtime`. برای Release هم به context آن وصل شود. |
| `DATABASE_SSL` | اجباری در Production؛ Manual (`verify-full` یا `disable` فقط DB خصوصی بدون TLS) | Web/Release/Worker. `startup-check.mjs` فقط `verify-full` یا `disable` را می‌پذیرد؛ `managed-postgres.mjs:144-169`. | فعلی `disable`; `SHOW ssl`, private DNS و `sslmode` هر دو DSN را بررسی کنید؛ Release باید همان mode را ببیند. |
| `NODE_EXTRA_CA_CERTS` | مشروط؛ path Manual به CA فایل‌mountشده | هر process اتصال TLS، فقط وقتی DB CA خصوصی است. Default Node trust store. `RUNFLARE-DEPLOY-FA.md:80-88`. | وضعیت نامشخص؛ فقط با CA خصوصی mount. فایل CA خود credential نیست ولی باید معتبر/readonly باشد. |
| `NODE_TLS_REJECT_UNAUTHORIZED` | **نباید** روی `0` تنظیم شود؛ اصلاً در Production لازم نیست | Web/Release/Worker؛ کد مقدار `0` را رد می‌کند. `startup-check.mjs:120-122`; `managed-postgres.mjs:151`. | از تنظیم/Secret نسازید؛ پنل را برای override ناامن بازبینی کنید. |
| `NEXT_PUBLIC_SITE_URL` | اجباری؛ Manual public origin | Build و Web؛ default Docker build arg `https://karixo.ir`, `.env.example:73`; `startup-check.mjs:71-88` bare HTTPS لازم دارد. | Manual روی دامنهٔ درست است؛ بررسی کنید همان مقدار در Build args هم بوده، چون NEXT_PUBLIC در bundle compile می‌شود. |
| `SEO_CANONICAL_ORIGIN` | Manual اختیاری / Build | Next config build-time؛ fallback به `NEXT_PUBLIC_SITE_URL`; `next.config.ts:141`, Dockerfile build/run env. | وضعیت نامشخص. اگر canonical domain همین دامنه است، build default هم همین را می‌گذارد؛ جداگانه فقط در صورت نیاز. |
| `NEXT_PUBLIC_API_URL` | غیرضروری برای deployment معمول؛ Public | build default `/api` در Dockerfile:36؛ نمونه `.env.example:76`. | بسازید/Secret نکنید؛ مقدار relative `/api` بماند. |
| `NODE_ENV` | Production؛ non-secret | Dockerfile runtime `production` (`:52`). | image آن را تنظیم می‌کند؛ دستی فقط اگر Runflare آن را override کند. |
| `CONTEXT` | Production؛ non-secret | Dockerfile `production`; Next config برای noindex/build guards (`Dockerfile:52`, `next.config.ts:140`). | از override به `deploy-preview`/`branch-deploy` جلوگیری شود. |
| `PORT` | Manual/service port، default 3000 برای `runflare-web` | Web؛ `deploy/runflare/web-start.sh:40-45`, Dockerfile `:106-116`; Docker default `web` target 8080 است ولی default نهایی `runflare-web` 3000 است. | سرویس فعلی باید target/port همسان داشته باشد؛ target 3000. Runflare در صورت تزریق PORT آن را بفرستد. |
| `NEXT_PUBLIC_USE_MOCK_API` | Production باید `false`؛ public build flag | Dockerfile ENV false (`:36`); startup refuse true (`startup-check.mjs:123-126`). | false موجود. بررسی کنید با Image تولیدی build شده باشد؛ runtime تنها الزام کافی نیست. |
| `AUTH_PASSWORD_PEPPER` | Production اجباری، حداقل 16 char؛ **Secret** | Web و ابزار تولید password hash محلی؛ `startup-check.mjs:126`, `scripts/check-managed-auth.mjs:20`, `.env.example` AUTH section. Rotation، credential کارکنان را invalid می‌کند. | Secret موجود؛ نام کلید درست. تغییر/rotation فقط با برنامهٔ credentials. |
| `OTP_HMAC_SECRET` | Production قراردادی اجباری ≥32 char؛ **Secret** | Web OTP challenge HMAC; `scripts/check-managed-auth.mjs:21`; الگوریتم در `src/services/otp/otp-crypto.ts:43-56`. | Secret موجود؛ اعتبار طول/ثبات را بدون دیدن مقدار از Runflare تأیید کنید. کد در نبودش از DB URL/SMS secret مشتق می‌کند، اما hosted auth check آن را رد می‌کند؛ به fallback اتکا نکنید. |
| `WEB_AUTHN_ORIGIN` | Production اجباری و باید دقیقاً با `NEXT_PUBLIC_SITE_URL` برابر باشد؛ Manual (URL عمومی) | Web staff WebAuthn؛ `scripts/check-managed-auth.mjs:27-29`; resolver default به site URL ولی Production gate آن را مستلزم می‌داند. | نامشخص. برای دامنهٔ اصلی origin HTTPS صحیح را ثبت کنید؛ برای staging origin همان staging باشد. |
| `WEB_AUTHN_RP_ID` | Production اجباری؛ non-secret | Web; `check-managed-auth.mjs:30-33`; RP ID must equal/subdomain suffix of origin. | نامشخص. مقدار باید hostname مربوط به دامنه (برای دامنهٔ اصلی `karixo.ir`) باشد. تأیید دقیق پنل/WebAuthn لازم است. |
| `WEB_AUTHN_RP_NAME` | اختیاری؛ Manual، default واقعی `KARIXO` | Web WebAuthn display name؛ `src/services/webauthn/webauthn-service.ts:29-44`. | نیازی به Secret/تنظیم نیست مگر branding دلخواه. |
| `RATE_LIMIT_BACKEND` | Production نباید `memory` باشد؛ Manual. `postgres` منتخب این استقرار | Web؛ `scripts/check-managed-auth.mjs:22-26`; Rate limiter chooses durable PG; default auto/PG when DB set (`src/core/security/rateLimiter.ts:77`). | `postgres` حاضر. PostgreSQL موجود است، Redis service ایجاد نکنید. |
| `KARIXO_TRUSTED_PROXY_HOPS` | اختیاری؛ Manual integer/خالی؛ پیش‌فرض کد 1 | Web client IP extraction/rate limit/audit; `src/core/utils/clientIp.ts:9-13,103-110`; `.env.example` note. | نامشخص. 1 فقط اگر واقعاً edge proxy hop واحدی باشد؛ topology Runflare باید تأیید شود. مقدار نادرست IP limits را تضعیف/تجمیع می‌کند. |
| `DATABASE_POOL_MAX` | اختیاری؛ Manual عدد 1–64؛ default 10 در هر Web process | Web `src/db/index.ts:28-31`, `managed-postgres.mjs:172-175`; ظرفیت کل = replicas×pool + jobs/ops. | نامشخص، default قابل‌استفاده است؛ در مقیاس‌افزایی DB connection limit را قبل از افزایش replicas محاسبه کنید. |
| `KARIXO_MANAGED_RUNTIME` | در Image اصلی `true`؛ فعلاً تغییر ندهید | Web behaviors/readiness/feature gates; Dockerfile:52; health gate `route.ts:24-30`. | `true` گزارش شده و درست با Image contract است؛ فقدان Target/record است که readiness را می‌بندد. |
| `KARIXO_RELEASE_SHA` | Web از Image؛ **دستی تنظیم نکنید** | `web-start.sh:27-37` از `/app/image-release-sha` به آن export می‌کند؛ health آن را validate می‌کند. | Shell دستی نبودن طبیعی؛ Image قدیمی‌تر از main بررسی‌شده است. |
| `KARIXO_MANAGED_TARGET_ID` | برای managed health readiness اجباری؛ Manual UUID v4 غیر-secret | Web/Worker/maintenance; parse/check در `managed-target.mjs:3-6`, Health `route.ts:27-29`. | Web ندارد؛ DB target enrollment مستقل لازم است. ID Secret نیست، اما نباید حدس زده یا بین DBهای نامرتبط کپی شود. |
| `KARIXO_MANAGED_TARGET_ENDPOINT` | برای managed health readiness اجباری؛ Manual `hostname:port` غیر-secret | Web/Worker; exact pin `managed-target.mjs:9-15`. | ندارد؛ برابر host/port DSN همان target باشد. Host واقعی `karixo-db-eep-service:5432` باید در context شبکه تأیید شود. |
| `KARIXO_HEALTH_TOKEN` | مشروط به endpoint خصوصی dependency; **Secret**، حداقل 32 char | فقط Web; `/api/health/dependencies` route:9-14. | نامشخص. اگر monitor برای storage/worker وابستگی‌ها نصب می‌کنید، Secret بسازید و در مانیتور Authorization Bearer دهید؛ در health URL عمومی یا browser نگذارید. |
| `KARIXO_STARTUP_DB_CHECK` | اختیاری، default true; در Production خاموش نشود | Web preflight؛ `startup-check.mjs:327-333`; اگر RLS روشن باشد، `:117-119` خاموشی را رد می‌کند. | تنظیم نکنید مگر مقدار `true`؛ `false/0` ممنوع عملیاتی. |
| `KARIXO_STARTUP_DB_BUDGET_MS` | اختیاری، default 90,000ms | Web startup bounded DB retries؛ `startup-check.mjs:233-235`. | default حفظ شود، تغییر فقط با شواهد cold-start DB. |
| `KARIXO_STARTUP_REFERENCE_CHECK` | اختیاری، default true | Web startup, read-only catalog report؛ no repair (`startup-check.mjs:345`). | در Production روشن بماند. |
| `KARIXO_STARTUP_ROLE_CHECK` | اختیاری، default true؛ در Production خاموش‌کردن ممنوع | Web runtime role must not be privileged؛ `startup-check.mjs` verify role. | تنظیم نکنید/true. |

### ۵.۲ احراز هویت/SMS و نشست‌ها

| نام | ضرورت/نوع/پیش‌فرض | مصرف‌کننده و شواهد | وضعیت / اقدام |
|---|---|---|---|
| `OTP_PROVIDER` | برای تصمیم صریح، Manual `melipayamak`; نه Secret | `src/services/otp/otp-service.ts:31-43`; Melipayamak تنها provider عملیاتی مستند در `.env.example` SMS section. | موجود؛ `melipayamak` درست. |
| `MELIPAYAMAK_USERNAME` | لازم برای SMS واقعی؛ Secret | Web; `src/services/otp/otp-service.ts:39-43`; provider:106-141. | Secret موجود؛ key درست؛ تست OTP واقعی انجام نشده. |
| `MELIPAYAMAK_PASSWORD` | لازم SMS واقعی؛ Secret | همان؛ provider panel password/API key. | Secret موجود؛ key درست. |
| `MELIPAYAMAK_PATTERN_ID` | لازم SMS واقعی؛ Manual عدد bodyId | Web; `provider.ts:107-141`. | مقدار `520085` گزارش شده؛ تأیید اینکه template approved، متن و placeholder درست‌اند بر عهدهٔ owner/provider. |
| `MELIPAYAMAK_API_URL` | اختیاری؛ Manual HTTPS فقط در Production، default endpoint رسمی در کد | Web outbound SMS; `provider.ts:108,141`; `.env.example` SMS. | لازم نیست اگر از endpoint built-in استفاده می‌شود. Endpoint سفارشی فقط اگر mirror/proxy تأیید شده دارید. |
| `STAFF_TOTP_REQUIRED` | قابلیت/سیاست مشروط؛ Manual true/false؛ default false | Web staff login; `.env.example` auth section. | وضعیت نامشخص؛ rollout به enroll کارکنان وابسته است، نه dependency بیرونی. |
| `STAFF_PASSKEY_LOGIN` | اختیاری false؛ Manual | Web; `webauthn-service.ts:65-68`; staff login passkey only if enabled. | فعال نکنید مگر تصمیم صریح؛ WebAuthn step-up جدا از این است. |
| `SUPER_ADMIN_USERNAME` | مشروط به provisioning break-glass؛ non-secret | Web `super-admin-env.ts:36-49`; اولین ورود idempotently account را ایجاد می‌کند، نه database seed. | وضعیت نامشخص؛ provisioning اولیه باید owner-approved باشد. |
| `SUPER_ADMIN_PASSWORD_HASH` | مشروط؛ Secret-like verifier (هش، نه plaintext) | Web, preferred over plaintext; `docs/RUNFLARE-DEPLOY-FA.md:158-167`, `super-admin-env.ts`. | وضعیت نامشخص. فقط اگر bootstrap مدیر لازم است؛ ترجیح verifier تولیدشده با همان pepper. |
| `SUPER_ADMIN_PASSWORD` | جایگزین ناامن‌تر؛ Secret، از HASH استفاده شود | Web bootstrap hash-on-first-request. | پیشنهاد نمی‌شود؛ اگر hash متغیر باشد، unset. |
| `SUPER_ADMIN_PHONE`, `SUPER_ADMIN_FIRST_NAME`, `SUPER_ADMIN_LAST_NAME` | اختیاری، profile/display | Web; `.env.example` Super-admin section. | لازم نیست مگر مقداردهی profile از پنل. |
| `RECOVERY_CODES_ENABLED` | اختیاری؛ پیش‌فرض `true` در کد | Web recovery-code feature; `src/app/api/auth/recovery/generate/route.ts:18`. | تنظیم لازم نیست، مگر سیاست امنیتی سازمان disable کند. |
| `STEP_UP_WINDOW_SECONDS` | اختیاری؛ Manual عدد 60–3600 ثانیه؛ پیش‌فرض 300 ثانیه | Web step-up freshness (`src/services/auth/step-up-service.ts:14-20`). | لازم نیست تنظیم شود؛ اگر مقدار می‌گذارید داخل دامنهٔ پذیرفته‌شده باشد. |

### ۵.۳ RLS user-privacy rollout — **مشروط به Change مستقل و کنترل‌شده**

| نام دقیق | ضرورت / نوع / مصرف‌کننده | وضعیت فعلی و اقدام |
|---|---|---|
| `DATABASE_RLS_CONTEXT_ENABLED` | بعد از Migrationهای 0102–0107 در Web باید دقیقاً `true` شود؛ Manual، نه Secret. Pool hooks تراکنش‌ها را به identity context امضاشده وصل می‌کنند (`src/db/rls-identity.ts:156-204`). | فعلاً تنظیم نشده و migration/کلید هم طبق ورودی آماده نیست؛ الآن روشن نکنید. قرار دادن `true` پیش از migration/کلید، startup را fail می‌کند؛ migration را اعمال‌کردن بدون فعال‌سازی کنترل‌شده نیز باعث fail-closed/صفر ردیف کاربران در درخواست‌های Web می‌شود. ترتیب rollout باید ابتدا در staging تمرین شود. |
| `DATABASE_RLS_CONTEXT_SECRET` | با feature فعال، دقیقاً 64 hex char/256-bit؛ **Secret اختصاصی Web** (`src/db/rls-identity.ts:43-47`, `startup-check.mjs:99-106`). | فعلاً ناموجود؛ Secret جدید لازم خواهد بود. با `scripts/provision-rls-context-key.mjs` همان مقدار باید provision شود؛ کد script به `MIGRATION_DATABASE_URL` و runtime URL نیز نیاز دارد (`scripts/provision-rls-context-key.mjs:8-17`). مقدار هرگز در CLI/log/report چاپ نشود. |
| کلید DB در `karixo_private.rls_signing_key` | رکورد Singleton داخل DB، نه env | جدول هست اما رکورد نیست طبق ورودی؛ کلید باید با Secret app دقیقاً match شود. بدون این ردیف DB RLS readiness را رد می‌کند (`startup-check.mjs:155-175,184-197`). |
| migrations `0102`–`0107` | DB schema release prerequisite، env نیست | در journal `drizzle/meta/_journal.json` موجودند؛ طبق گزارش هنوز Production اجرا نشده‌اند. `0102` RLS را روی users و سایر identity tables فعال می‌کند (`0102:151+`); `0107` public specialist listing را از view امن می‌دهد (`0107`); فقط Release مصوب/rollback plan. |

**اقدام RLS:** این تغییر را در برنامهٔ change جداگانه انجام دهید. پیش از Production، staging روی DB جداگانه با credentials/roles جدا: image/release هماهنگ؛ Migration rehearsal و catalog review؛ secret generation خارج از این ممیزی؛ provision idempotent؛ Web با flag و Secret؛ تست هویت خود/دیگری/کاربر ناشناس، staff authorization، session revoke, OTP, passkey و marketplace listing به‌عنوان `karixo_runtime`; بررسی startup و health؛ سپس rollout با rollback عملیاتیِ بدون حذف policyها. روش واقعی disable/down برای این مرز را فرض نکنید.

### ۵.۴ Release/Migration — فقط context خصوصی Release

| نام دقیق | ضرورت / نوع / default | منبع/وضعیت / اتصال |
|---|---|---|
| `MIGRATION_DATABASE_URL` | اجباری برای apply Release؛ **Secret** DSN `karixo_migrator` | `release-runflare.mjs:56-64`, `migrate.mjs:47-54`. در Web باید غایب بماند و `web-start.sh:20-22` آن را unset می‌کند. فعلاً Web ندارد (درست)؛ اتصال آن در Release نامشخص/باید بررسی شود. |
| `DATABASE_URL` | اجباری Release برای reference data و workflow mirror؛ Secret با role `karixo_runtime` | `release-runflare.mjs:56-64,101-119`. Web و Release هر دو لازم دارند؛ Release child processes حذف می‌کند MIGRATION URL را برای stepهای runtime/reference (`:101-119`). |
| `DATABASE_SSL` | الزام Production همان Web، دستی | `migrate.mjs:91-114`; sync workflow TLS policy هم دارد (`scripts/sync-workflow-mirror.mjs`). اگر DB private no-TLS انتخاب شده، `disable` + DSN no sslmode/disable؛ در غیر آن `verify-full`. |
| `NODE_EXTRA_CA_CERTS` | مشروط private CA path | فقط اگر دیتابیس TLS با CA خصوصی و certificate mount در Release image/job؛ یک مسیر واقعی، نه placeholder. |
| `CONTEXT` | باید Production/non-preview باشد، Manual یا image env | `release-runflare.mjs:68-72` preview/branch را fail می‌کند؛ Dockerfile image `production`. |
| `KARIXO_MANAGED_TARGET_ID`, `KARIXO_MANAGED_TARGET_ENDPOINT` | `release-runflare.mjs` و `migrate --remote` در Runflare معمولی به آن‌ها نیاز ندارند؛ فقط managed-specific `--managed-apply` path آنها را لازم دارد | `migrate.mjs:37-41,56-58,114`؛ `release-runflare.mjs:37-40` تصریح می‌کند Runflare این مسیر، retired چهار-role managed release contract نیست. بااین‌حال Web/Worker managed health نیازمند target است. نیازی نیست اینها را به‌عنوان مجوز migration به Release بدهید مگر انتخاب رسمی managed migration. |
| `KARIXO_RELEASE_SHA` | Release خودش از Image SHA می‌خواند/نیازهای childها ممکن است | `Dockerfile:8-17`; در `release-runflare.mjs` متغیر دستی لازم نیست. در Release image، image build SHA باید درست باشد. |
| `NODE_ENV` | Production image آن را تنظیم می‌کند | `Dockerfile:52`; چون runtime behavior متاثر است، Release نباید به `development` override شود. |
| `NEXT_PUBLIC_SITE_URL` | build arg/site settings، نه secret | Dockerfile build arg. Release برنامهٔ URL را به‌عنوان credential مصرف نمی‌کند. |
| `NEXT_PUBLIC_USE_MOCK_API` | build-time false | Dockerfile:36. mock UI نباید در production bundle. |
| dotenv/test auth env | ممنوع در Release production | `scripts/hosted-build.mjs` no dotenv/test auth checks; `docs/FINAL-PRODUCTION-HANDOFF-FA.md:12-14`. |

**ترتیب Release موردنیاز کد:** 1) `scripts/migrate.mjs --remote` با `MIGRATION_DATABASE_URL`; 2) `scripts/.build/reference-data.cjs` با runtime `DATABASE_URL`; 3) `scripts/sync-workflow-mirror.mjs --apply` با runtime URL (`release-runflare.mjs:10-20,113-119`). Release باید یکبار اجرا و نتیجهٔ log آن نگهداری شود؛ این اسکریپت در `--check` migration نمی‌زند و فقط `DATABASE_URL` لازم دارد (`:104-110`). Build هم migration نمی‌زند و Web start هم migration نمی‌زند.

### ۵.۵ Worker/private job

| نام دقیق | ضرورت / نوع / default | وضعیت/اقدام |
|---|---|---|
| `DATABASE_URL` | اجباری؛ **Secret** DSN login اختصاصی عضو `karixo_worker` | Worker pool ثابت max=1 (`run-worker.mjs:24`), DB TLS only. DB role `karixo_worker` باید `NOLOGIN`, safe, non-interactive; login child grants membership. Worker process **نباید Web `karixo_runtime` DSN را صرفاً کپی کند**؛ fixture actual uses separate `fixture_worker` (`run-container-fixture.sh:63-70,99-100`). |
| `DATABASE_SSL` | `verify-full` لازم برای managed Worker | `run-worker.mjs:19-23`. Worker code currently insists `verify-full` when `KARIXO_MANAGED_RUNTIME=true`, and `managedPgConfig` always verified TLS. Thus no `disable` Worker path. |
| `KARIXO_MANAGED_TARGET_ID` | mandatory non-secret UUID v4 | `run-worker.mjs:19-29`; missing target fails startup. |
| `KARIXO_MANAGED_TARGET_ENDPOINT` | mandatory non-secret host:port | `run-worker.mjs:22-29`; must match DSN host and port. |
| `KARIXO_MANAGED_RUNTIME` | image baked true | `run-worker.mjs:13-23`; controls Image SHA use and `DATABASE_SSL` contract. |
| `KARIXO_RELEASE_SHA` | optional injection if correct, image SHA fallback in managed mode | Worker checks injected value equals `/app/image-release-sha` if both set (`run-worker.mjs:12-18`). Let image supply it unless Runflare provides validated matching commit SHA. |
| `MIGRATION_DATABASE_URL` | must be absent | `run-worker.mjs:20` rejects when managed runtime true. Worker must not hold DDL credentials. |
| `NODE_EXTRA_CA_CERTS` | if private CA / TLS cert chain requires it | Must be mounted in Worker container too, not only Web/Release. |
| `KARIXO_DEPLOYMENT_ENV` | optional; currently used in identity pilot gates | Don't set to staging on Production; see identity pilot docs. Not required for generic queue worker. |
| `worker-grants.sql` | SQL setup, not env | Must apply grants after role and migrations. The script validates safe group and interactive membership, then grants queue, maintenance, cleanup functions (`deploy/runflare/worker-grants.sql:1-83`). |

Worker Image target has no `EXPOSE`/public ingress, runs `node scripts/run-worker.mjs` (`Dockerfile:78-91,193`). Platform service must keep one logical queue consumer per deployment topology (advisory locks constrain concurrent job class, but replica sizing/race behavior should be rehearsed); SIGTERM is handled. If Runflare disallows portless service, documented fallback is private scheduler job using same SHA/environment (`docs/RUNFLARE-DEPLOY-FA.md:193-198`).

### ۵.۶ فایل‌ها، Object Storage و scanner

**تنها provider مورد توصیهٔ Runflare در `.env.example`، `STORAGE_PROVIDER=s3` است؛ اما وجود یک endpoint/provider یا bucket واقعی در وضعیت کنونی اثبات نشده.** تا object-store انتخاب نشده، هیچ نام endpoint یا credentialی را invent نکنید. وقتی owner/provider انتخاب شد، برای provider=`s3` هر پنج نوع purpose باید با bucket/key مستقل تنظیم شود؛ access/secret keyهای scoped به هر bucket Secret هستند:

| Variable(s) | نوع/سرویس | مصرف / پیش‌فرض |
|---|---|---|
| `STORAGE_PROVIDER` | Manual Web؛ مقدار `s3` برای مسیر پیشنهادی | `storage-service.ts:20-33`; در Production mock fail-closed. |
| `KARIXO_S3_ENDPOINT` | Manual HTTPS endpoint | S3 provider host; `.env.example:315`. |
| `KARIXO_S3_REGION` | Manual (provider region) | موردنیاز config، default عمومیِ قابل اتکا تعریف نشده. |
| `KARIXO_S3_PROFILE_BUCKET`, `KARIXO_S3_PROFILE_ACCESS_KEY`, `KARIXO_S3_PROFILE_SECRET_KEY` | bucket/region Manual؛ access/secret **Secret** | avatars/profile. |
| `KARIXO_S3_PORTFOLIO_BUCKET`, `KARIXO_S3_PORTFOLIO_ACCESS_KEY`, `KARIXO_S3_PORTFOLIO_SECRET_KEY` | bucket Manual؛ keys Secret | portfolio media. |
| `KARIXO_S3_REQUESTS_BUCKET`, `KARIXO_S3_REQUESTS_ACCESS_KEY`, `KARIXO_S3_REQUESTS_SECRET_KEY` | bucket Manual؛ keys Secret | request attachments. |
| `KARIXO_S3_CHAT_BUCKET`, `KARIXO_S3_CHAT_ACCESS_KEY`, `KARIXO_S3_CHAT_SECRET_KEY` | bucket Manual؛ keys Secret | chat objects. |
| `KARIXO_S3_VERIFICATION_BUCKET`, `KARIXO_S3_VERIFICATION_ACCESS_KEY`, `KARIXO_S3_VERIFICATION_SECRET_KEY` | bucket Manual؛ keys Secret | verification/KYC evidence; bucket باید private و دسترسی از مسیر مجاز باشد. |
| `KARIXO_S3_DIRECT_UPLOAD_ENABLED` | feature flag Manual default false | فقط پس از signed PUT/CORS/scanning review. |
| `NEXT_PUBLIC_KARIXO_S3_DIRECT_ORIGIN` | Build-time public origin، غیر-secret | لازم فقط اگر direct upload فعال است؛ در bundle/CSP عمومی می‌شود. باید با exact storage origin برابر باشد. |
| `KARIXO_CLAMD_HOST`, `KARIXO_CLAMD_PORT` | host Manual؛ port default 3310 | Web→private ClamAV TCP scanner؛ `upload-scan.ts` و `.env.example:353`. سرویس scanner فقط وقتی upload capability باید فعال باشد. |

هر bucket key مستقل/کم‌اختیار و با storage provider انتخاب‌شده تولید شود؛ key گروهیِ تمام‌دسترسی یا secret storage در browser/public variable قرار ندهید. Direct upload envها از مسیر server-side normal uploads جدا هستند؛ بازکردن direct endpoint مستلزم signing/CORS/content scanning واقعی است.

**Providerهای جایگزین، مشروط و نباید هم‌زمان بی‌دلیل تنظیم شوند:**

- `STORAGE_PROVIDER=arvan`: `ARVAN_S3_ENDPOINT`, `ARVAN_S3_REGION`, و همان پنج گروه `ARVAN_S3_{PROFILE,PORTFOLIO,REQUESTS,CHAT,VERIFICATION}_{BUCKET,ACCESS_KEY,SECRET_KEY}`؛ credentials secret. `ARVAN_DIRECT_UPLOAD_ENABLED` و `NEXT_PUBLIC_ARVAN_DIRECT_ORIGIN` صرفاً direct upload/build conditional. `.env.example:334-353`.
- `STORAGE_PROVIDER=supabase`: `SUPABASE_URL` Manual + `SUPABASE_SERVICE_ROLE_KEY` Secret (بای‌پس RLS)؛ `SUPABASE_ANON_KEY` هم fallback است ولی از دید امنیتی برابر service key نیست. چهار bucket (avatars, portfolios, attachments public; documents private) باید وجود داشته باشند (`.env.example` Storage section; `src/services/storage/storage-provider.ts:165-220`). فقط در صورت owner انتخاب Provider.
- `CHAT_MINIO_UPLOADS=false` فعلاً default: تا روشن نشده MinIO endpoint/bucket/keys لازم نیست. اگر روشن شود: `CHAT_MINIO_ENDPOINT`, `CHAT_MINIO_BUCKET`, `CHAT_MINIO_ACCESS_KEY`, `CHAT_MINIO_SECRET_KEY`, `CHAT_MINIO_REGION` (default `us-east-1`), `CHAT_MINIO_UPLOADS=true`; جدا از provider S3 عمومی (`.env.example:294-302`). MinIO service در معماری فعلی انتخاب نشده؛ نسازید مگر feature مصوب.
- `CHAT_PRIVACY_FILTERS=false`, `CHAT_PARTICIPANT_STATE=false`, `CHAT_UPLOAD_QUOTA_ENABLED=false`: feature flags؛ quota وابسته به migration/writers و MinIO نیست مگر feature تأیید شود (`.env.example:287-302`).

### ۵.۷ Payment, notifications, realtime, analytics, AI و قابلیت‌های غیرفعال

| نام | سرویس/نوع/پیش‌فرض | الزام و اقدام |
|---|---|---|
| `PAYMENT_GATEWAY` | Web Manual (`mock`, `zarinpal`, `zibal` names are provider switches) | Production mock success forbidden؛ live provider contract فعلاً در code fail-closed (`src/services/payment/payment-service.ts:38-78`, `.env.example` Payment). برای current Production variable/Secret لازم فرض نکنید؛ تا پذیرش gateway، پرداخت واقعی را غیرفعال/واضح fail-closed نگه دارید. |
| `PAYMENT_WEBHOOK_SECRET` | Web **Secret** conditional | اگر POST webhook authenticity header policy فعال شد؛ optional code comments `.env.example` Payment. Gateway secret در حال حاضر نیاز نیست مگر flow مصوب. |
| `ZARINPAL_MERCHANT_ID` | **Secret**, conditional | فقط پس از تأیید live ZarinPal و فعال‌شدن code contract. `ZARINPAL_SANDBOX` Manual; callback URL optional/default. فعلاً Secret ایجاد نکنید. |
| `ZARINPAL_SANDBOX`, `ZARINPAL_CALLBACK_URL` | non-secret Manual conditional | callback باید دامنهٔ واقعی callback باشد؛ هیچ موردی در وضعیت فعلی ارائه نشده. |
| `ZIBAL_MERCHANT_KEY` | **Secret**, conditional | فقط پس از تأیید live Zibal. |
| `ZIBAL_CALLBACK_URL` | non-secret Manual conditional | callback؛ code default site origin plus path (`src/services/payment/zibal-provider.ts`). |
| `NOTIFICATION_CHANNELS` | Web Manual; `.env.example` default `in_app`, code resolver fallback `in_app,sms` | SMS channel به OTP provider وصل است؛ email/push کانال ذکر شدن در لیست، خودش provider/email service ایجاد نمی‌کند (`src/services/notification/notification-service.ts:5,34`). وضعیت env فعلی نامشخص. |
| `BANK_PROVIDER` | Web feature; نمونه `mock` | در Production provider واقعی ownership validation وجود ندارد، mock fail-closed. نیازی به بانک‌سرویس جدا اعلام نمی‌شود (`src/services/bank/bank-service.ts:13`). |
| `NEXT_PUBLIC_REALTIME_ENABLED` | Build-time public flag؛ default Docker `false` | realtime خاموش بماند تا production RLS/claims/publication با target واقعی تأیید شود. |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | public build values conditional | فقط با Realtime فعال؛ URL/anon key public هستند و Secret نیستند، اما همچنان به Environment صحیح محدود شوند. |
| `SUPABASE_JWT_SECRET` | Server-only **Secret** conditional | Realtime JWT minting; `/api/realtime/token` fail-closed when absent. فقط اگر Realtime موردتأیید است. |
| `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN` | DSN non-secret/public-by-design, optional build+Web | Error-only monitoring; client DSN ممکن است به browser bundle برود. اگر Sentry انتخاب شده، build-time NEXT_PUBLIC مقدار با runtime server DSN همخوان. |
| `SENTRY_ENVIRONMENT` | Web Manual optional; defaults `NODE_ENV` per `.env.example` | برچسب telemetry، نه secret. |
| `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN` | CI/build source-map upload only؛ token Secret | `next.config.ts:174-179`; token فقط CI build job و هرگز Web/runtime، source maps upload optional. `NEXT_PUBLIC_SENTRY_ENVIRONMENT` صرفاً Docker ARG است و consumer مشخصی در `main` پیدا نشد؛ نسازید/به‌کار نبرید مگر تغییر کد. |
| `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY`, `DEEPSEEK_API_KEY`, `AI_API_KEY` | اختیاری Web AI؛ **Secret** فقط provider منتخب | `KarixoAgentCore.ts:295-316`, `realAiAgent.ts:239-253`; بدون AI usage/service نیاز نیست. چند key هم‌زمان اضافه نکنید. |
| `AI_ENDPOINT`, `AI_MODEL` | اختیاری Manual | Endpoint/model override، code defaults وجود دارند؛ فقط با API-compatible provider انتخاب‌شده. |
| `KIV_*` | disabled-by-default؛ دیتابیس/کلید کاملاً جدا و اختیاری | `.env.example` KIV block; هرگز `KIV_DATABASE_URL` را به `DATABASE_URL` یا DB فعلی وصل نکنید. هیچ KIV service لازم/فعال اعلام نشده. |
| `IDENTITY_*`, `APIIR_*` | staging-only verification/billing workflow gates; secrets and owner approvals conditional | `scripts/run-identity-worker.ts:15-23`, `pilot-config.ts`; feature runbooks/approval لازم‌اند؛ موجودیت سرویس/Secret فعلی ثابت نشده، فعال نکنید. |
| `FINNOTECH_*` | sandbox probe only | `scripts/finnotech-sandbox.mts:5-16`; نه runtime Web requirement؛ synthetic sandbox only. |
| `RBAC_SYNC_ONLY` | feature control | DB role/permissions sync behavior؛ default off per `.env.example`; برای پایهٔ Web به‌خودی‌خود service یا secret نیست. |
| `MELIPAYAMAK_API_URL` | optional; endpoint override | فوق. |
| `ARVAN_DIRECT_UPLOAD_ENABLED`, `NEXT_PUBLIC_ARVAN_DIRECT_ORIGIN` | legacy Arvan direct upload only | feature disabled by default. |

**ایمیل:** در `origin/main` (نمونه env و code paths)، SMTP/provider credential یا mail SDK runtime configuration برای استقرار پیدا نشد؛ `NOTIFICATION_CHANNELS=email` به‌تنهایی کارگزار email نیست. بنابراین Email provider در فهرست سرویس‌های ضروری قرار نمی‌گیرد.

#### متغیرهای باقیماندهٔ runtime/feature و مصرف‌شونده‌های dynamic

| نام متغیر | نوع/مصرف | وضعیت |
|---|---|---|
| `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` | public token for site verification، build/layout metadata (`src/app/layout.tsx:88-91`) | Optional؛ فقط اگر Google Search Console verification نیاز است؛ secret نیست. |
| `NEXT_PUBLIC_BRAND_KNOWS_ABOUT` | public comma-separated SEO entity terms (`src/app/layout.tsx:99-127`) | Optional; default از category DB/code؛ secret نیست. |
| `NEXT_PUBLIC_BRAND_SAMEAS` | public comma-separated official profile URLs (`src/app/layout.tsx:134-135`) | Optional; مقدارهای واقعی brand owner تامین کند. |
| `KARIXO_API_LOGGING` | `true` فقط برای sampling HTTP logs با managed runtime (`src/core/observability/http-metrics.ts:43-53`) | Optional; default off. روشن‌کردن logging باید با PII/log retention review باشد. |
| `KARIXO_API_LOG_SAMPLE_BPS` | Optional integer 0–10000; default `1000` basis points یعنی 10% وقتی logging روشن است (`http-metrics.ts:47-52`) | Manual, نه secret؛ نامشخص در وضعیت فعلی. |
| `RECOVERY_CODES_ENABLED` | recovery code UI/API flag; default true (`src/app/api/auth/recovery/generate/route.ts:18`) | Optional. |
| `KARIXO_DEPLOYMENT_ENV` | deployment label, e.g. staging; identity pilot gating (`src/services/identity/pilot-config.ts:7-9`) | برای production عمومی لازم نیست؛ روی Production نباید به‌اشتباه staging قرار گیرد. |
| `IDENTITY_MANAGED_TARGET_ID` | target ID جداگانه برای identity staging (`pilot-config.ts:10-15`) | staging-only; باید برابر target ID اصلی باشد و DB name هم staging نشان دهد؛ لازم نیست Web Production عمومی. |
| `IDENTITY_HMAC_KEY` | 64-hex dedicated key for staging identity fixture fingerprints (`pilot-config.ts:39-42`) | **Secret مشروط staging**؛ برای production عمومی ایجاد نکنید. |
| `IDENTITY_STAGING_USER_IDS`, `IDENTITY_STAGING_REVIEWER_IDS`, `IDENTITY_STAGING_DECISION_IDS` | allowlist IDs برای staging reviewers/users/decisions | مشروط staging؛ non-secret identifiers, کمینه نگه داشته شود. |
| `IDENTITY_STAGING_OTP_CONFIRMATION`, `IDENTITY_STAGING_OTP_PHONE_HMACS`, `IDENTITY_CHANGE_SMS_CONFIRMATION`, `IDENTITY_CHANGE_PHONE_FIXTURE_HMACS` | explicit owner-approved fixture gates / hashed test phone allowlists | staging only; برای production عمومی تنظیم نشود. |
| `IDENTITY_ENFORCE_STAGING_SETTLEMENT`, `IDENTITY_IBAN_METHOD`, `IDENTITY_VIDEO_MIME`, `IDENTITY_STAGING_VIDEO_CAPTURE`, `IDENTITY_BUSINESS_WORKER` | policy/feature gates for staging identity capabilities | مشروط به identity verification flow و provider approvals؛ سرویس عمومی Runflare requirement نیست. |
| `IDENTITY_BILLING_MODE`, `IDENTITY_BILLING_OWNER_IDS`, `IDENTITY_BILLING_ZIBAL_APPROVAL` | approved-staging identity billing controls | staging-only, owner approval required. |
| `IDENTITY_BILLING_ZIBAL_REPORT_TOKEN` | provider reconciliation/report token؛ **Secret مشروط** | فقط staging billing با gateway/provider agreement. |
| `IDENTITY_CHANGE_ENCRYPTION_KEY` | identity change sealed data key؛ **Secret** | فقط feature identity change اگر کد مسیر آن را فعال می‌کند؛ نگهداری/rotation مستقل و approved. |
| `APIIR_TOKEN` | APIIR credential؛ **Secret مشروط** | فقط staging owner-approved APIIR verification؛ not generic live Production OTP. |
| `APIIR_LIVE_CONFIRMATION`, `APIIR_STAGING_SERVICES`, `APIIR_PERSONINFO_GENDER_CODES`, `APIIR_STAGING_FIXTURE_HMACS`, `IDENTITY_EXTENDED_PROVIDER_CONFIRMATION` | APIIR capability allowlists/explicit staging gates | staging-only and owner-approved; absent/unset means provider not enabled (`src/services/identity/apiir.ts:48-61,143`). |
| `KARIXO_IDENTITY_PILOT` | pilot switch; staging-only exact `isolated-staging` | `pilot-config.ts:30-33`; do not set on generic production. |
| `E2E_ALLOW_TEST_AUTH`, `ALLOW_TEST_AUTH` | explicit test-auth gates | Test-only; never Production. |
| `IDENTITY_BILLING_ZIBAL_REPORT_TOKEN` | Secret conditional provider reporting | as above. |
| `KIV_APP_SELF_HOSTED`, `KIV_DATABASE_SELF_HOSTED`, `KIV_DATABASE_URL`, `KIV_RATE_LIMIT_HMAC_SECRET`, `KIV_CASES_ENABLED`, `KIV_CAPTURE_ENABLED`, `KIV_POLICY_VERSION`, `KIV_CONSENT_VERSION`, `KIV_RETENTION_POLICY_VERSION`, `KIV_ARTIFACT_RETENTION_DAYS`, `KIV_STORAGE_MODE`, `KIV_STORAGE_ROOT`, `KIV_KEYRING_JSON`, `KIV_ACTIVE_KEY_VERSION` | all isolated KIV feature/database/storage settings (`.env.example` KIV block) | disabled by default; dedicated separate DB and isolated storage only after governance review; no KIV service in current deployment. `KIV_DATABASE_URL`/`KIV_RATE_LIMIT_HMAC_SECRET`/keyring are Secret; paths/mode/versions are Manual. |

Build sample additionally advertises `SENTRY_ENVIRONMENT`; direct project `process.env.SENTRY_ENVIRONMENT` consumer was not found in the audited source, so treat it as optional telemetry convention, not required config. `NEXT_PUBLIC_SENTRY_ENVIRONMENT` appears as Docker ARG only and has no consumer found. `IDENTITY_VIDEO_MIME` default is code `video/webm`; no service requirement absent approved identity workflows. `BANK_PROVIDER=mock` in `.env.example` is not a live bank integration: provider implementation fails closed for real Production operations.

### ۵.۸ Build / container / CI / backup-only env

| نام | مرحله و نوع | تصمیم |
|---|---|---|
| `RELEASE_SHA` | Docker build ARG؛ non-secret، full 40 hex | ورودی preferred برای دقیقاً شناساندن source commit (`Dockerfile:8-17`, CI workflow `release-candidate.yml:164-168`). در Image برای گزارش به `KARIXO_RELEASE_SHA` تبدیل می‌شود. اگر builder آن را inject نمی‌کند، Dockerfile hash محتوایی می‌سازد؛ در آن حالت شناسه الزاماً git SHA نیست. |
| `NEXT_PUBLIC_KARIXO_RELEASE_SHA` | Docker build-time public identifier، non-secret | `Dockerfile:41` برابر resolved `RELEASE_SHA` در build قرار می‌دهد؛ Sentry client release (`sentry.client.config.ts:17`). آن را دستی در Runtime set نکنید. |
| `NEXT_PUBLIC_SITE_URL` | Docker build ARG + runtime env | مقدار `https://karixo.ir`; public/compiled. Build باید یکسان با production origin باشد. |
| `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_ARVAN_DIRECT_ORIGIN`, `NEXT_PUBLIC_KARIXO_S3_DIRECT_ORIGIN` | Docker build ARGهای public conditional | فقط با قابلیت مربوطه؛ secret نیستند و اطلاعاتی که browser نباید بداند داخلشان نگذارید. Dockerfile:28-35,101-107. |
| `NEXT_PUBLIC_REALTIME_ENABLED` | Docker ENV build default false | در Dockerfile:36; تغییر پنل runtime الزاماً JS bundle قبلاً compileشده را عوض نمی‌کند. |
| `NEXT_PUBLIC_API_URL` | Docker ENV build default `/api` | Client relative path، در build بماند. |
| `NEXT_TELEMETRY_DISABLED` | Docker ENV `1` | build/runtime operational; default image. لازم نیست دستی در Runflare تکرار شود. |
| `NODE_ENV`, `CONTEXT`, `PORT` | image/runtime defaults | Dockerfile:52,106-116. override فقط با دلیل/تست. |
| `KARIXO_IMAGE_RELEASE_SHA_FILE`, `KARIXO_WEB_HOST` | local-only/testing overrides | `web-start.sh:29,40`; در Production مسیر پیش‌فرض `/app/image-release-sha` و bind `0.0.0.0`; تنظیم نکنید. |
| `KARIXO_ALLOW_BACKUP_CAPTURE`, `BACKUP_DATABASE_URL`, `KARIXO_BACKUP_ROLE`, `KARIXO_BACKUP_ALLOW_RLS_READ`, `KARIXO_BACKUP_RCLONE_CONFIG`, `KARIXO_BACKUP_DESTINATION`, `KARIXO_BACKUP_AGE_RECIPIENT` | Backup-only private job | `.env.example:356-365`; set only if backup target/job officially created. DB capture also requires `KARIXO_MANAGED_TARGET_ID`, `KARIXO_MANAGED_TARGET_ENDPOINT`, `NODE_EXTRA_CA_CERTS`, `NODE_TLS_REJECT_UNAUTHORIZED` not 0; no `DATABASE_URL` or `MIGRATION_DATABASE_URL` in the backup process (`scripts/capture-postgres-backup.mjs:33-39`). `BACKUP_DATABASE_URL` uses dedicated backup role; `KARIXO_BACKUP_RCLONE_CONFIG` is secret config mount/path; destination and AGE recipient are non-secret config/public recipient. Never add backup credentials to Web. Backup decrypt key never mounted on publisher per Dockerfile comments. |
| `KARIXO_ADOPTION_*` | one-time DBA adoption script only | `scripts/adopt-runflare-postgres.mjs:22-24`; not Web/Release/Worker env. Use only for approved existing DB adoption. |
| `RLS_KEY_PROVISION_CONFIRM`, `RLS_KEY_ROTATION_CONFIRM`, `RLS_KEY_ROTATION_WINDOW_APPROVED` | destructive/privileged operator confirmations | `scripts/provision-rls-context-key.mjs`; not persistent Runflare env. Never store `YES` flags in production service settings. |
| `MIGRATION_ALLOW_REMOTE`, `KIV_MIGRATION_ALLOW_PRODUCTION` | legacy/migration guard on dedicated tools | not normal release env; don't set on Web. |
| `KARIXO_E2E_*`, `IDENTITY_TEST_*`, `FIXTURE_*`, `KARIXO_TEST_*`, `SEO_SMOKE_*`, `PLAYWRIGHT_*`, `KARIXO_WSS_FIXTURE_*`, `KARIXO_RLS_TEST_*`, `KARIXO_RBAC_TEST_*` | CI/test/local fixture only | found in scripts/tests or isolated fixture runner; never Production. This review searched `process.env`, computed `process.env[...]`, Dockerfile, shell Runflare launch, `.env.example`; examples include `IDENTITY_FIXTURE_SOCKET`, `KARIXO_DISPOSABLE_TEST_SOCKET`, `KARIXO_TEST_RLS_SECRET`, `FIXTURE_SOCKET`, `E2E_BASE_URL`. |

`PATH`, `HOME`, `NEXT_RUNTIME`, `NODE_OPTIONS`-style platform/container internals can be injected by Node/OS/platform; no project-specific need to create a Runflare variable for them. `PGPORT`/`PG*` env are fixture/tooling only: production DSN must be explicit and code rejects unsafe DB URL overrides.

## ۶) Project Secrets و اتصال به env در Runflare

### روش Runflare که مستندات رسمی می‌گویند

مستند رسمی Runflare برای Secrets می‌گوید وارد Project/آیتم شوید، **Secrets** را باز کنید، Secret با `Name` بسازید، یک یا چند key/value اضافه کنید؛ سپس در Environment Variables آیتم، متغیر را با **Mode=Secret**، **Type=Running** و انتخاب نام Secret/key به آن متصل کنید. مستند رسمی Environment Variables نیز می‌گوید تنظیم در سطح سرویس است و ذخیرهٔ تغییرات باعث restart همان سرویس می‌شود. بنابراین: Secretهای مرکزی در Project، اما binding به env **برای هر سرویس جداگانه** ایجاد و scope آن دقیقاً کنترل شود. اگر UI جاری Runflare «Secret project-wide» را از «Secret آیتمی» تفکیک می‌کند یا امکان reuse چند سرویس را نشان نمی‌دهد، از قابلیت selector همان پنل پیروی کنید و این رفتار را قبل از استفاده عملی verify کنید؛ مستندات بازیابی‌شده تضمین صریحی دربارهٔ reuse بین سرویس‌ها نمی‌دهند.

منابع رسمی:

- [ساخت Secrets و اتصال به Environment Variable](https://docs.runflare.com/general/create-secrets/) — key/value، binding، Running و جدا بودن runtime/build.
- [تنظیم متغیر محیطی](https://runflare.com/docs/setup-environment-variable/) — scope سرویس، mode Secret، restart بعد از ذخیره و bulk edit.
- [Runflare Documentation](https://docs.runflare.com/) — مرجع عمومی انتخاب نوع پروژه و مستندات سرویس‌ها.

مستندات رسمی که در دسترس این ممیزی بود، نحوهٔ binding یک Secret به متغیر Running را توضیح می‌دهد؛ اما از آن نمی‌توان پشتیبانی قطعی از reuse یک Secret در چند service، Docker build-arg injection، target selection یا CA file mount را نتیجه گرفت. این قابلیت‌ها را در UI/plan فعلی Runflare تأیید کنید. Dockerfile خودش `NEXT_PUBLIC_SITE_URL`/default target را فراهم می‌کند و fallback SHA دارد؛ اگر Release SHA دقیق git commit لازم است، build context باید `RELEASE_SHA=<full commit>` را واقعاً inject کند. اگر private CA لازم باشد، Runflare باید فایل CA را به‌صورت mounted file بدهد یا image/runtime certificate mechanism دیگری داشته باشد؛ صرف Secret-as-environment، `NODE_EXTRA_CA_CERTS` را به path فایل تبدیل نمی‌کند.

### ماتریس Secret ↔ env

**نام‌های Secret در ستون زیر نام پیشنهادی/فعلی برای سازمان‌دهی‌اند؛ هیچ مقدار واقعی در این فایل نیست.** نام‌های موجود از وضعیت گزارش‌شدهٔ کاربر نقل شده‌اند.

| نام Secret (Project) | Key دقیق داخل Secret | env در سرویس | سرویس/استفادهٔ صحیح | reuse / مرزبندی |
|---|---|---|---|---|
| `karixo-web-runtime-secret` *(گزارش‌شده، موجود)* | `DATABASE_URL` | `DATABASE_URL` | Web؛ DSN role `karixo_runtime` | قابل binding فقط به Web و Release runtime sync context؛ اگر Runflare reuse را پشتیبانی کند. DB credential اختصاصی؛ نه browser. |
| `karixo-migrator-release-secret` *(ایجاد/اتصال لازم در Release، وجود نامشخص)* | `MIGRATION_DATABASE_URL` | `MIGRATION_DATABASE_URL` | فقط Release/Migration؛ DSN `karixo_migrator` | به Web/Worker ندهید. جدا از Runtime DB credential. |
| `karixo-auth-password-pepper-secret` *(گزارش‌شده)* | `AUTH_PASSWORD_PEPPER` | `AUTH_PASSWORD_PEPPER` | Web؛ auth password hashing | فقط Web و ابزار hash مجاز؛ این pepper نباید به browser/build arg برود. |
| `karixo-otp-hmac-secret` *(گزارش‌شده)* | `OTP_HMAC_SECRET` | `OTP_HMAC_SECRET` | Web OTP crypto | Web-only؛ dedicated، با migration/DB key اشتراک نداشته باشد. |
| `karixo-melipayamak-username-secret` *(گزارش‌شده)* | `MELIPAYAMAK_USERNAME` | `MELIPAYAMAK_USERNAME` | Web SMS provider | provider credential فقط Web؛ Release/Worker لازم ندارد. |
| `karixo-melipayamak-password-secret` *(گزارش‌شده)* | `MELIPAYAMAK_PASSWORD` | `MELIPAYAMAK_PASSWORD` | Web SMS provider | credential جداگانه؛ هیچ‌وقت `NEXT_PUBLIC_`/Build ARG نیست. |
| `karixo-database-rls-context-secret` *(برای rollout آینده لازم؛ هنوز موجود نیست)* | `DATABASE_RLS_CONTEXT_SECRET` | `DATABASE_RLS_CONTEXT_SECRET` | Web RLS identity signing؛ هم‌مقدار با رکورد private DB پس از provisioning | جدا از OTP, pepper و DB password؛ اگر API key موقت provision job لازم است، فقط در context آن؛ نه persistent Release/Web elsewhere. |
| `karixo-health-token` *(مشروط؛ وضعیت نامشخص)* | `KARIXO_HEALTH_TOKEN` | `KARIXO_HEALTH_TOKEN` | Web dependencies endpoint و trusted monitor client | فقط Web + monitor Authorization؛ reuse میان staging/prod ممنوع. |
| `karixo-worker-db-credential` *(مشروط به Worker؛ هنوز نقش/group گزارش نشده)* | `DATABASE_URL` | `DATABASE_URL` | فقط Worker، DSN login اختصاصی عضو `karixo_worker` | Secret DB credential جدا از Web؛ نمی‌تواند `karixo_runtime` Web URL را بی‌بررسی reuse کند. |
| `karixo-s3-profile-secret` *(مشروط به S3)* | `KARIXO_S3_PROFILE_ACCESS_KEY`, `KARIXO_S3_PROFILE_SECRET_KEY` | همان دو env | Web uploads profile | Key جدا/least privilege bucket-specific؛ Release و browser نه. |
| `karixo-s3-portfolio-secret` *(مشروط)* | `KARIXO_S3_PORTFOLIO_ACCESS_KEY`, `KARIXO_S3_PORTFOLIO_SECRET_KEY` | همان | Web portfolio writes | به bucket مربوط محدود باشد. |
| `karixo-s3-requests-secret` *(مشروط)* | `KARIXO_S3_REQUESTS_ACCESS_KEY`, `KARIXO_S3_REQUESTS_SECRET_KEY` | همان | Web request attachment writes | مستقل. |
| `karixo-s3-chat-secret` *(مشروط)* | `KARIXO_S3_CHAT_ACCESS_KEY`, `KARIXO_S3_CHAT_SECRET_KEY` | همان | Web chat uploads | مستقل. |
| `karixo-s3-verification-secret` *(مشروط)* | `KARIXO_S3_VERIFICATION_ACCESS_KEY`, `KARIXO_S3_VERIFICATION_SECRET_KEY` | همان | Web KYC/verification | bucket private؛ key محدود به مسیر bucket. |
| `karixo-payment-webhook-secret` *(فقط پس از enable مصوب)* | `PAYMENT_WEBHOOK_SECRET` | `PAYMENT_WEBHOOK_SECRET` | Web webhook verification | payment-specific؛ لاگ یا browser نه. |
| `karixo-zibal-merchant-secret` *(فقط live approved)* | `ZIBAL_MERCHANT_KEY` | همان | Web provider | نه Web تا زمان تأیید live integration. |
| `karixo-zarinpal-merchant-secret` *(فقط live approved)* | `ZARINPAL_MERCHANT_ID` | همان | Web provider | نه Web تا زمان تأیید live integration. |
| `karixo-supabase-storage-secret` *(فقط provider=supabase)* | `SUPABASE_SERVICE_ROLE_KEY` | همان | Web storage backend privileged | فقط Web؛ هرگز public/browser. |
| `karixo-supabase-realtime-jwt-secret` *(فقط Realtime approved)* | `SUPABASE_JWT_SECRET` | همان | Web JWT minting only | جدا از service role key و anon key؛ runtime server only. |
| `karixo-upstash-rate-limit-secret` *(فقط اگر backend=redis)* | `UPSTASH_REDIS_REST_TOKEN` | همان | Web rate limiter | فقط در صورت انتخاب redis؛ حال حاضر `postgres` است پس نسازید. |
| `karixo-ai-provider-secret` *(فقط provider انتخابی)* | یکی از `OPENAI_API_KEY` / `OPENROUTER_API_KEY` / `GROQ_API_KEY` / `DEEPSEEK_API_KEY` | همان env انتخابی | Web agent | provider key یکسان را بین محیط‌ها reuse نکنید؛ فقط یک مورد لازم است. |
| `karixo-sentry-source-map-secret` *(CI-only، نه Project Web)* | `SENTRY_AUTH_TOKEN` | CI build job only | upload sourcemap | به Web/Release/Worker ندهید؛ org/project values غیر-secret و نامشخص. |
| `karixo-chat-minio-secret` *(فقط MinIO feature)* | `CHAT_MINIO_ACCESS_KEY`, `CHAT_MINIO_SECRET_KEY` | همان | Web chat upload service | فعلاً feature off؛ ایجاد نشود. |
| `karixo-backup-publisher-secret` *(فقط backup job مصوب)* | `BACKUP_DATABASE_URL` و backup-only credential/config key | فقط `backup` image/job | بکاپ DB/objects | هرگز Web/Worker/Release در دسترس نداشته باشد؛ encrypt/decrypt key separation از Dockerfile مستند است. |

**Manual/public values, نه Secret:** `NEXT_PUBLIC_SITE_URL`, `SEO_CANONICAL_ORIGIN`, `PORT`, `DATABASE_SSL`, `CONTEXT`, `NODE_ENV`, `OTP_PROVIDER`, `MELIPAYAMAK_PATTERN_ID`, `RATE_LIMIT_BACKEND`, `KARIXO_MANAGED_TARGET_ID`, `KARIXO_MANAGED_TARGET_ENDPOINT`, `WEB_AUTHN_ORIGIN`, `WEB_AUTHN_RP_ID`, `DATABASE_POOL_MAX`, `KARIXO_TRUSTED_PROXY_HOPS`, bucket names/regions/endpoints, public storage origins, callbacks and feature flags. هر مقدار public که با `NEXT_PUBLIC_` شروع می‌شود ممکن است browser-readable باشد؛ **هیچ secret در آن قرار نگیرد.**

## ۷) Build، Startup، Health، Release و scaling

### Build/Deploy

- Dockerfile ریشه، Docker target پیش‌فرض نهایی `runflare-web` روی port 3000 است (`Dockerfile:106-116,153-155`). هدف نادرست `backup`/`release`/`worker` را برای Web انتخاب نکنید.
- Build image شامل build-time reference-data bundle و Next artifact است (`Dockerfile:23-50,64-76`). Build خودش DB migration نمی‌زند (`scripts/hosted-build.mjs`; `docs/FINAL-PRODUCTION-HANDOFF-FA.md:12-14`).
- تنظیم Build/Deploy طبق repo: Build command خالی (Dockerfile انجام می‌دهد)، Deploy command `node scripts/release-runflare.mjs`، Start command خالی تا CMD `sh deploy/runflare/web-start.sh` اجرا شود (`docs/RUNFLARE-DEPLOY-FA.md:9-17`).
- Release command باید یا Deploy command واقعی Runflare با image همان revision و متغیرهای Release باشد، یا job خصوصی جدا. **نمی‌توان از داده‌های حاضر تعیین کرد Runflare کنونی deploy command را با همین container/context اجرا می‌کند.** تأیید از پنل و log stepها لازم است.
- «Release/Migration URL در Web نیست» درست است. راه امن: Release env جدا دارد؛ حتی اگر Runflare command را در same service context اجرا کند، `web-start.sh` قبل از Node آن را حذف می‌کند (`:20-22`). با این حال Secret در config همان سرویس ممکن است به command scope دسترسی داده باشد؛ بنابراین ترجیح job/service خصوصی با scope واضح و audit است.

### Startup و health

- `web-start.sh` process را روی `0.0.0.0` و `$PORT` اجرا می‌کند؛ در شروع فقط preflight read-only است، migration/seed ندارد (`deploy/runflare/web-start.sh:20-54`).
- `/api/live` = liveness؛ Docker check هر 30 ثانیه، timeout 5s، start-period 40s، 3 retries (`Dockerfile:101`). در Runflare target port 3000 و health path `/api/live` انتخاب شود.
- `/api/health` = DB schema/readiness + در managed mode target ID/endpoint/DB row. فعلی 503 طبق دادهٔ ورودی با نبود target vars سازگار است (`src/app/api/health/route.ts:11-35`).
- `/api/health/dependencies` = private extended readiness؛ Bearer token لازم، سپس worker heartbeat (40s) + queue overdue/failure و S3 provider ready را بررسی می‌کند (`src/app/api/health/dependencies/route.ts:9-26`). قرار نیست به‌صورت unauthenticated `/api/health/dependencies` پاسخ 200 بدهد.
- Build SHA داخل image و release SHA runtime را source کنترل می‌کند؛ user-supplied Shell env absence expected. ولی mismatching old image needs replacement.

### Release/Migrations

- Database باید PostgreSQL 15+ طبق Runbook (`RUNFLARE-DEPLOY-FA.md:21-27`). DB `karixo-dxua_db`, host `karixo-db-eep-service`, port 5432 همان ورودی مالک است؛ استفاده از private hostname باید در خود Web/Release/Worker resolution شود.
- برای DB خالی: `deploy/runflare/postgres-roles.sql` یک‌بار با DBA اجرا می‌شود؛ اسکریپت عمداً DB موجود/public non-empty را refuse می‌کند. چون DB کنونی ظاهراً populated است، این bootstrap را دوباره اجرا نکنید. برای DB موجود، مسیر adoption نیازمند DBA job/review و اجرای `scripts/adopt-runflare-postgres.mjs` است؛ هدف این ممیزی اجرای آن نیست.
- پس از role prep/adoption، Release DSN باید user=`karixo_migrator`; Web user=`karixo_runtime`. `authenticated` NOLOGIN می‌ماند. User-reported state می‌گوید این دو role حاضرند؛ وضعیت flags/owner/ACL واقعی DB نیاز به DBA read-only verification دارد.
- Release باید journal migrations، reference tables و workflow mirror را sync کند. در snapshot فعلی journal تا `0107` آمده. اجرای 0102–0107 بدون RLS key/identity env یک قطع دسترسی بالقوه است؛ پیش از Release باید rollout آماده باشد، نه اینکه صرفاً «migration موفق» ملاک است.
- Migration Role به Web ندهید. `web-start.sh` این متغیر را unset می‌کند اما بهتر است اساساً secret آن در Web service scope نباشد.

### Worker و ظرفیت

- Queue در PostgreSQL (`release_jobs`) است؛ Worker هر ~60s queue scheduling می‌کند، loop delivery دارد، advisory locks و heartbeat می‌نویسد (`scripts/run-worker.mjs:47-60`, `scripts/release-jobs.mjs:15-33,35-89`). Redis جدا برای همین jobها لازم نیست.
- `karixo_worker` گروه NOLOGIN از DDL migrations/role bootstrap به طور تضمینی خودکار ایجاد نمی‌شود و grants در `worker-grants.sql` جداست. فایل grants را پس از اعمال migrations و ساخت گروه/LOGIN به‌صورت change مصوب اجرا کنید. Worker credential را از Web جدا نگه دارید.
- Capacity planning طبق `docs/FINAL-PRODUCTION-HANDOFF-FA.md:27`: DB connection budget = `web replicas × DATABASE_POOL_MAX` + Worker یک اتصال + Release/Migration + ops/backup slots. `DATABASE_POOL_MAX` در برنامه default 10; شروع با replica/pool محافظه‌کار و DB max connections واقعی، پس از load test افزایش یابد.
- Shared PostgreSQL queue و scheduler دارای lock است؛ چند Worker ممکن است safety lock داشته باشند ولی throughput/duplicate/latency/lock contention باید با همان تعداد replica planned تست شود.

## ۸) دسته‌بندی نهایی A–D

### A. ضروری و آماده (بر اساس اطلاعات کاربر؛ نه live verification)

- Web و DB سرویس Runflare موجودند و DSN runtime روی Web هست.
- `AUTH_PASSWORD_PEPPER`, `OTP_HMAC_SECRET`, Melipayamak username/password به‌صورت Secret و `MELIPAYAMAK_PATTERN_ID`, `OTP_PROVIDER=melipayamak`, `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_USE_MOCK_API=false`, `RATE_LIMIT_BACKEND=postgres` گزارش شده‌اند.
- `MIGRATION_DATABASE_URL` در Web موجود نیست؛ این **درست** است.
- `KARIXO_MANAGED_RUNTIME=true` از Image آمده و **با runtime code contract منطبق است**؛ خود این مقدار نباید به‌خاطر health 503 خاموش شود.
- نبودن `KARIXO_RELEASE_SHA` در shell manual به‌تنهایی مشکلی نیست؛ `web-start.sh` از Image آن را export می‌کند.
- Startup قبلی طبق گزارش مالک `config_ok`, `database_ready`, `reference_data` و Next Ready بوده؛ این نتیجه متعلق به همان image/زمان گزارش‌شده است، نه تست انجام‌شده توسط ممیزی.

### B. ضروری اما تنظیم‌نشده/تأییدنشده

1. `KARIXO_MANAGED_TARGET_ID` + `KARIXO_MANAGED_TARGET_ENDPOINT` در Web و marker درست در `karixo_ops.managed_target`؛ همین‌ها blocking readiness 503 هستند.
2. Release context/service و `MIGRATION_DATABASE_URL` Secret برای نقش `karixo_migrator`; باید با `DATABASE_URL` runtime URL و `DATABASE_SSL` هم‌خوانی داشته باشد. وضعیت Release binding نامشخص است.
3. `WEB_AUTHN_ORIGIN` و `WEB_AUTHN_RP_ID`; وضعیت فعلی نامشخص، اما Production auth contract آن‌ها را لازم می‌داند. مقدارها باید با karixo.ir دقیقاً مطابق شوند.
4. تصمیم قطعی TLS: DB private/TLS-off را با `SHOW ssl` verify کنید. فعلی `disable` فقط در آن حالت مجاز؛ Release همان mode. اگر TLS/private CA است، `verify-full` + `NODE_EXTRA_CA_CERTS` mount.
5. Image جدید از commit تأییدشده؛ SHA گزارش‌شده با `main` audit SHA فرق دارد.
6. Object Storage provider/config/Buckets: وضعیت نامشخص؛ اگر uploads در Production عرضه می‌شوند، provider واقعی لازم است، نه mock. Storage egress, private documents bucket, scanner readiness تست شود.
7. RLS release rollout: migrations 0102–0107، secret 64-hex، DB key row و enabled flag همگی هنوز کامل نیستند. برنامه/تست staging قبل از production لازم است.
8. اگر health dependencies monitor می‌خواهید: `KARIXO_HEALTH_TOKEN` در Web و auth header monitor؛ بدون آن 404 رفتار مورد انتظار است.

### C. مشروط یا قابلیت غیرفعال

- `karixo_worker` group + worker login/service, Worker secret/target/TLS/grants؛ برای cleanup/expiry/queue/health-monitor کامل لازم، نه HTTP Web process. Worker absent فعلی با عدم عرضهٔ job processing سازگار نیست.
- S3/Arvan/Supabase storage and ClamAV service بر اساس provider/upload workflows.
- Payment webhook/merchant credentials فقط پس از تأیید رسمی live provider؛ فعلاً live payment fail-closed.
- Realtime/Supabase, `SUPABASE_JWT_SECRET`, public anon vars, publication/RLS verification—خاموش بماند تا پذیرش Production.
- `IDENTITY_*` job, `karixo_identity_job`, APIIR/Finnotech staging credentials/decision IDs—فقط owner-authorized staging.
- Sentry DSN optional, token CI-only; AI keys optional; MinIO/Chat quota flags disabled; KIV database and keys disabled and separate; Backup target/job optional but strongly worth a separate DR approval.
- Optional `SUPER_ADMIN_*` first-admin bootstrap; staff TOTP/Passkey login policy; configure with security owner approval, not as extra services.

### D. اشتباه، زائد یا متناقض

- **نتیجهٔ 503 `/api/health` با وضعیت target env ناموجود توضیح داده می‌شود**؛ اشتباه این است که برای سبزشدن endpoint managed runtime را خاموش کنید. Target gate از image/source می‌آید و semantically به managed target pinning متصل است.
- **`/api/health/dependencies` 404 بدون Bearer**، رفتار مخفی‌سازی endpoint است، نه route missing. این endpoint را health check ساده/عمومی نکنید.
- `DATABASE_SSL=disable` اگر DB public یا TLS-enabled باشد اشتباه/ناامن است. افزون بر آن، اگر DSN همین flag را به‌صورت `sslmode=disable` داشته باشد `/api/health` در parser managed رد می‌شود؛ Worker نیز به‌علت شرط `verify-full` شروع نمی‌شود. این را پیش از افزودن Worker یا اعلام readiness حل کنید.
- `MIGRATION_DATABASE_URL` در Web runtime اضافی و پرخطر است؛ در Web config قرار ندهید، حتی اگر startup آن را پاک کند.
- `KARIXO_RELEASE_SHA` دستی روی Web نامعتبر/غیرضروری و ممکن است با image SHA اختلاف پیدا کند.
- `NEXT_PUBLIC_*` حاوی هر secret اشتباه است؛ build artifact/browser آن را منتشر می‌کند.
- `NEXT_PUBLIC_SENTRY_ENVIRONMENT` در Dockerfile build ARG است اما consumer در `main` پیدا نشد؛ نیاز Runflare ثابت نشده، تنظیم نکنید.
- Redis، Email, Realtime Supabase, Live payment, MinIO, KIV و AI service را صرفاً چون code/example آنها را دارد نسازید؛ قابلیت‌ها شرطی‌اند.
- مستند Runflare فعلی migration sequence را هنوز تا 0066 توصیف می‌کند، ولی migration journal تا 0107 است. استفاده از آن excerpt به‌عنوان فهرست کامل production migration گمراه‌کننده خواهد بود.

## ۹) دستورالعمل مرحله‌ای پنل Runflare (پس از تأیید این گزارش)

**این‌ها برنامه‌اند، نه عملیات انجام‌شده.** ذخیره/تغییر هر Environment Variable طبق Runflare ممکن است سرویس را restart کند؛ مرحله‌های Web را در maintenance/change window انجام دهید.

### مرحلهٔ ۰ — پیش‌شرط و snapshot وضعیت

1. از پنل فعلی export/ثبت کنید (بدون چاپ Secret values): service settings, Docker target/port, deploy command, health probe, attached Secrets/keys, DB network/TLS config, release logs, image SHA.
2. تأیید کنید این پروژه Production همان `karixo-web` و `karixo-db` در DB `karixo-dxua_db` است، نه staging/preview. endpoint DNS داخلی و port را از panel/service networking بردارید.
3. با DBA از session مجاز فقط `SHOW ssl`, `SELECT current_database(), current_user`, role attributes، target table existence/row ID mapping، applied migration tags و `karixo_private.rls_signing_key` row state بررسی شود. هیچ password/secret در terminal/log چاپ نکنید.
4. backup snapshot/restore plan، WAL/PITR, capacity و owner approval را پیش از هر migration قطعی کنید؛ این ممیزی به backup یا restore سرویس دسترسی نداشت.

### مرحلهٔ ۱ — هماهنگ‌کردن Target/Health

5. از DB owner تأیید بگیرید که `karixo_ops.managed_target` چگونه و به‌وسیلهٔ چه DBA-controlled procedure ثبت می‌شود؛ منبع اصلی این جدول/روش enrollment در migration journal فعلی پیدا نشد. ID باید UUIDv4 مستقل، endpoint باید host:port داخلی دقیق و DB marker باید `database_oid` همین database باشد. هیچ ردیفی را با query حدسی وارد نکنید. Web runtime identity فقط `USAGE` روی `karixo_ops` و `SELECT` روی marker را بگیرد و حق تغییر marker نداشته باشد (`docs/FINAL-PRODUCTION-HANDOFF-FA.md:28`; `managed-target.mjs:19-29`).
6. پس از ثبت تأییدشده، `KARIXO_MANAGED_TARGET_ID` و `KARIXO_MANAGED_TARGET_ENDPOINT` را در env Web به‌صورت **Manual** اضافه کنید. در Worker نیز همین دو مقدار (برای همان DB target) فقط پس از ساخت سرویس Worker تنظیم شوند.
7. Runflare health check: path `/api/live`, port 3000, HTTP 200; نه `/api/health` و نه private dependencies URL.
8. با درخواست مجاز از خارج: `/api/live` باید 200 بماند؛ `/api/health` باید پس از Target setup و schema match 200 شود؛ اگر نه، reason دقیق را از app logic/logهای secret-free بررسی کنید. Do not bypass managed gate.

### مرحلهٔ ۲ — Secrets و env فعلی Web

9. در Project → Secrets فهرست existing secret metadata را مرور کنید؛ مقدارهای موجود را نمایش/کپی نکنید. نام/key دقیق گزارش‌شده در بخش ۶ را چک کنید. اگر Runflare فقط per-service Secret دارد، همان secretها را در Service context بسازید؛ ادعای project-wide reuse را تا دیدن UI تایید نکنید.
10. در Web → Environment Variables برای هر credential فقط mode **Secret**, usage **Running**, نام Secret و key درست را وصل کنید. موارد فعلی (DB runtime، pepper، OTP HMAC، SMS username/password) را نگه دارید؛ `MELIPAYAMAK_PATTERN_ID=520085`, `OTP_PROVIDER=melipayamak`, `RATE_LIMIT_BACKEND=postgres`, `NEXT_PUBLIC_USE_MOCK_API=false`, site URL مطابق باشند.
11. `MIGRATION_DATABASE_URL` را در Web اضافه نکنید. `NODE_ENV=production`, `CONTEXT=production`, target/health values؛ `DATABASE_SSL` مطابق نتیجهٔ TLS audit؛ `WEB_AUTHN_ORIGIN=https://karixo.ir`, `WEB_AUTHN_RP_ID=karixo.ir` را پس از تأیید origin/domain اضافه کنید.
12. `KARIXO_TRUSTED_PROXY_HOPS` را فقط پس از معلوم‌بودن تعداد proxy hop تنظیم کنید؛ در غیر این صورت default را حفظ کنید و تست client IP انجام دهید. `DATABASE_POOL_MAX` را فعلاً default 10 نگه دارید مگر DB connections budget approved باشد.
13. برای dependencies endpoint، اگر monitor مصوب دارید Secret `KARIXO_HEALTH_TOKEN` بسازید، آن را فقط به Web bind کنید و monitor secret store را با Bearer header وصل کنید. Token را در URL یا browser نگذارید.

### مرحلهٔ ۳ — Release/Migration

14. ساختن یک release binding/job جدا: Image همان commit موردتأیید و `node scripts/release-runflare.mjs`; Workdir/image شامل `drizzle`, `scripts/.build/reference-data.cjs` و scripts. `DATABASE_URL` با runtime principal و `MIGRATION_DATABASE_URL` با migrator principal؛ `DATABASE_SSL` و CA policy یکسان با انتخاب DB؛ `CONTEXT=production`; هرگز ingress نداشته باشد.
15. ابتدا روی staging جداگانه `node scripts/release-runflare.mjs --check` (فقط read check؛ migration اجرا نمی‌کند) و Release rehearsal انجام دهید. لاگ باید stepهای migrate/reference_data/workflow_mirror و `done` نشان دهد؛ هیچ DSN/password log نشود.
16. Production migration فقط پس از staging/DBA review/backup approval. در حال حاضر 0102–0107 اعمال‌نشده‌اند؛ این تغییر user privacy boundary و application queries را عوض می‌کند. با برنامهٔ rollout/rollback و RLS test plan مجزا پیش بروید.

### مرحلهٔ ۴ — RLS User Privacy rollout (تغییر حساس، پیشنهاد بعد از rehearsal)

17. Secret مستقل 256-bit بسازید خارج از این ممیزی و آن را در Web تحت `DATABASE_RLS_CONTEXT_SECRET` وصل کنید؛ مقدار را در chat/report/CLI/log چاپ نکنید.
18. با DBA script `scripts/provision-rls-context-key.mjs` را فقط با confirmation flow و مهاجرت لازم اجرا کنید؛ script هر دو DSN را می‌گیرد و key را در private schema provision/rotate می‌کند (`:8-17,65+`). script را به Web Startup یا deploy routine عمومی اضافه نکنید.
19. طراحی دقیق ترتیب یک deployment که هم migrationها را اعمال و هم پیش از گرفتن traffic key/context را فعال کند، از مستند موجود به‌طور خودکار روشن نیست. روی staging همین Runflare lifecycle را تمرین و ثابت کنید که هیچ Web replica بدون 0102–0107 + matching DB key + env flag `true` سرویس نمی‌دهد. از enable/disable دستی جداگانه بدون lock/change plan بپرهیزید.
20. پس از کلید و migrations تأییدشده، `DATABASE_RLS_CONTEXT_ENABLED=true` را در Web بگذارید و route-level smoke tests را با accountهای synthetic انجام دهید. بعد از موفقیت، access audit و logs را نگهداری کنید. تا آن زمان RLS Production را disabled/unready اعلام کنید.

### مرحلهٔ ۵ — Worker/Storage قابلیت‌های عملیاتی

21. اگر jobهای queue/cleanup باید فعال باشند، DBA نقش group `karixo_worker NOLOGIN` و LOGIN اختصاصی Worker را بسازد/verify کند؛ grants `deploy/runflare/worker-grants.sql` را بعد از همه migrations (از جمله 0102) با owner مجاز اجرا کند. این فایل فقط grants، policy و check انجام می‌دهد؛ هیچ password در git/CLI نباشد.
22. Runflare Worker service را از Dockerfile target `worker`, start command تصویر، بدون public ingress/port، private DB network بسازید. Envهای بخش ۵.۵ را secret-bind کنید؛ `MIGRATION_DATABASE_URL` هرگز ندهید. `DATABASE_SSL` باید `verify-full`; TLS CA mount، target id/endpoint و same-image SHA.
23. S3 vendor/service را تنها پس از انتخاب قطعی ایجاد/آماده کنید. پنج bucket اختصاصی و ACL/private policy، region/endpoint، scoped keys را بر اساس data classifications بسازید؛ `STORAGE_PROVIDER=s3` و config بخش ۵.۶ را Web bind کنید. Secretها فقط access/secret keys؛ bucket/endpoint non-secret.
24. ClamAV internal service فقط اگر file uploads در Production فعال‌اند؛ web env `KARIXO_CLAMD_HOST`/port، network ACL محدود Web-to-scanner. Test clean file, infected test fixture, outage = upload denied.
25. `Realtime`, `Email`, `Payment`, `MinIO`, `Identity job`, `KIV` هیچ‌کدام را تا owner/product/security approval و provider contract جدا فعال نکنید.

## ۱۰) Production acceptance testها (هنوز اجرا نشده در این ممیزی)

1. Build از commit مصوب؛ ثبت دقیق git SHA و تطبیق `/app/image-release-sha`. image inspect target=runflare-web, Node 22, non-root user, EXPOSE 3000.
2. Runflare container starts, startup logs `config_ok`, `database_ready`, reference data complete; هیچ DSN/secret چاپ نشود.
3. `/api/live` 200 با DB outage simulation (نباید liveness restart کند). `/api/health` 200 فقط پس از target binding؛ invalid/unmatched target باید readiness fail-closed باشد.
4. `/api/health/dependencies` بدون auth باید 404؛ با valid Bearer باید فقط به monitor network scope داده شود و worker/storage state درست گزارش شود. Token، header و body logs redacted.
5. از هر service context DNS resolution/connection به `karixo-db-eep-service:5432`. تست TLS: `SHOW ssl`, verify-full valid CA or explicit disable private network; invalid CA/hostname fails; no `NODE_TLS_REJECT_UNAUTHORIZED=0`.
6. تأیید DB identities/grants: `karixo_runtime` `NOSUPERUSER/NOBYPASSRLS/NOCREATEDB/NOCREATEROLE`; `karixo_migrator` DDL only in Release; `authenticated NOLOGIN`; Worker login only in `karixo_worker`, no payment write privilege; Release and Web cannot use worker role unless approved.
7. Release once: migration ledger tags reaches `0107`, RBAC/reference/workflow mirror checks complete; repeat release is safe/idempotent; `--check` no writes. Do not run against Production before explicit approval.
8. RLS rollout staged acceptance: user A sees own/private records; B cannot see A's rows; anon sees no private rows; public specialist view has only allowed columns/eligible rows; profile/search/SEO routes still return public listing; staff paths require active staff proof; WebAuthn and OTP; activity log append, session revoke signed RPC; key rotation/recovery. Verify with `karixo_runtime` and truly unprivileged clients, not table owner.
9. SMS: valid OTP request delivered from exact approved Melipayamak pattern, status/error mapping, provider timeout/rate limit; login verify; never log OTP or full phone. Confirm `OTP_HMAC_SECRET` remains same across replicas/redeploys.
10. Auth security: `check-managed-auth` returns no issues; `WEB_AUTHN_ORIGIN === NEXT_PUBLIC_SITE_URL`, RP ID expected, cookies `Secure`, TOTP/session expiry/revocation, password pepper stable, superadmin bootstrap owner-managed.
11. Rate limiting: distributed across 2+ Web replicas, `RATE_LIMIT_BACKEND=postgres`, failure mode is fail-closed, client IP extraction matches real XFF/proxy hops.
12. File storage: uploads for each category, signed URL read rights; verification docs private, unauthorized direct request denied; scanner clean/infected/unavailable cases; object keys versioning/retention and DB/object consistency; restore test from backup.
13. Worker: starts against correct image SHA/Target; heartbeat refreshed (<40s); no queue overdue/failure; test auto-release, OTP/session/activity retention and request expiry; restart/SIGTERM, duplicate concurrency locks, DB/network outage, recovery from failed/dead jobs. Do not set `/api/health/dependencies` as public healthcheck.
14. Capacity: DB connection max vs Web replica count and pool, worker one connection, Release/ops/backup reserve, peak read/write, long transactions, locks, file sizes/egress; alerts for DB pool waiting, high latency, queue lag, provider errors and disk/storage quotas.
15. Recovery/DR: take independent encrypted backup, restore in isolated DB/storage, verify latest accepted transaction, schema/migration ledger, role grants, RLS key/secret restoration procedure and object/file references. Provider's automated backup claim is not restore evidence.
16. Payment: currently no live payment readiness claim. Before enabling any payment provider, owner must review current official provider contract, sandbox round trip, webhook authenticity/replay, idempotency/refund/settlement/reconciliation and PCI/legal responsibilities.
17. Realtime: only after separate review, prove Postgres publication membership, JWT subject maps to `authenticated`, RLS isolates participants and notifications on actual Runflare target, token expiry and REST polling fallback.
18. Email: no provider path currently established; do not acceptance-test or advertise delivery until product chooses and code/provider integration exists.

## ۱۱) شواهد کد مهم و نقشهٔ مرجع

| تصمیم | مرجع اصلی در `origin/main` |
|---|---|
| Image/targets/ports/SHA/healthcheck | `Dockerfile:8-17,20-50,52-76,78-116,153-155`; `.github/workflows/release-candidate.yml:156-220` |
| Web entrypoint hides migrator DSN and exports image SHA | `deploy/runflare/web-start.sh:20-54` |
| DB roles/bootstrap | `deploy/runflare/postgres-roles.sql:1-70` |
| Worker least privilege | `deploy/runflare/worker-grants.sql:1-83`; `scripts/run-worker.mjs:11-62` |
| Release sequence | `scripts/release-runflare.mjs:1-120`; `scripts/migrate.mjs:24-54,87-169`; `docs/RUNFLARE-DEPLOY-FA.md:9-17,102-156` |
| managed readiness & target | `src/app/api/health/route.ts:11-35`; `scripts/managed-target.mjs:1-31`; `Dockerfile:52` |
| public liveness vs dependency status | `src/app/api/live/route.ts:1-6`; `src/app/api/health/dependencies/route.ts:9-26`; `Dockerfile:101` |
| RLS identity binding | `drizzle/0102_user_privacy_rls_boundary.sql:1-28,151-179`; `drizzle/0103_preauth_signed_account_functions.sql`; `drizzle/0104_session_revoke_all_signed_rpc.sql`; `drizzle/0105_activity_log_signed_rpc.sql`; `drizzle/0106_users_marketplace_counterpart_policy.sql`; `drizzle/0107_users_public_listing_visibility.sql`; `src/db/rls-identity.ts:43-47,156-204`; `scripts/provision-rls-context-key.mjs:8-17` |
| Production auth contract | `scripts/check-managed-auth.mjs:17-33`; `docs/FINAL-PRODUCTION-HANDOFF-FA.md:22-32` |
| Storage | `.env.example:287-353`; `src/services/storage/storage-service.ts:20-50`; `src/services/storage/arvan-s3.ts:22-43`; `src/app/api/files/upload/route.ts:145-155` |
| OTP/payment/external provider | `.env.example` SMS/Payment sections; `src/services/otp/otp-service.ts:28-43`; `src/services/otp/otp-crypto.ts:43-56`; `src/services/payment/payment-service.ts:38-78` |
| Realtime readiness | `.env.example` Realtime section; `scripts/hosted-build.mjs:24-29`; `src/app/api/realtime/token/route.ts`; `docs/RUNFLARE-DEPLOY-FA.md:171-177` |
| all current migration tags | `drizzle/meta/_journal.json` (tail includes 0102–0107) |
| Runflare project Secrets/env UI behavior | [official Secrets docs](https://docs.runflare.com/general/create-secrets/), [official Environment Variables docs](https://runflare.com/docs/setup-environment-variable/) |

## ۱۲) اولویت کارها

**P0 — پیش از هر تغییر Production:**

1. تأیید endpoint/TLS/private-only بودن DB و DSN mode؛ دوری از `DATABASE_SSL=disable` اگر یکی از شرایطش برقرار نیست.
2. Health contract: enrollment record + ID + endpoint؛ `/api/live` برای platform probe؛ verify `/api/health` 200 بعد از Target.
3. Rebuild/redeploy image از commit مورد تأیید (نه SHA قدیمی گزارش‌شده)؛ verify SHA exact.
4. Web auth env contract: `WEB_AUTHN_ORIGIN` + `WEB_AUTHN_RP_ID`, `AUTH_PASSWORD_PEPPER`, `OTP_HMAC_SECRET`, OTP provider, site URL; secrets key names/scope verify.
5. Confirm Release command/service + migrator DSN binding, migration target and logs. Confirm backup/restore before new RLS migrations.

**P1 — پیش از قرار دادن file/queue workflows در دسترس کاربران:**

6. Select and configure durable object store + bucket scopes + malware scanner, smoke/restore.
7. Build worker group/login + grants and private Worker service, if recurring jobs/queue required; monitor heartbeat/queue.
8. Design, rehearse, approve RLS 0102–0107 + signing-key provisioning + env activation choreography. Do not call RLS ready before post-rollout tests.

**P2 — صرفاً با تأیید owner/product/security:**

9. Payment gateway live; Supabase realtime; Email provider; identity verification/billing job; AI keys; MinIO/chat quota; backup publisher config. None should be fabricated just to fill blank env slots.

**جمع‌بندی نهایی:** برای تکمیل config فعلی، اول **Target enrollment/health**, **Release-only migrator Secret**, **WebAuthn origins**, **DB SSL fact** و **fresh image SHA** را حل/تأیید کنید. سپس به‌صورت plan مجزا Storage/Worker و RLS rollout را آماده کنید. اطلاعات فعلی برای ادعای Production-ready، RLS-ready، payment-ready، file-storage-ready یا worker-ready کافی نیست.
