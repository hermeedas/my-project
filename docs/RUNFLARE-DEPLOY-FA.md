# استقرار Karixo روی Runflare — راهنمای عملیاتی (فارسی)

این سند تنها مرجعِ استقرار روی Runflare است: از ساخت سرویس تا تأیید نهایی. همهٔ دستورها با همان تصویر/کدی اجرا می‌شوند که در مخزن است؛ هیچ مرحله‌ای «حدس» یا دستکاری دستی دیتابیس ندارد.

> **مرز امنیتی:** مسیر Runflare عمداً ساده‌تر از یک قرارداد چهارنقشی بسته است ولی **هیچ‌کدام از کنترل‌های امنیتی را دور نمی‌زند**: TLS با تأیید CA الزامی است، preflight قبل از بالا آمدن وب اجرا می‌شود، مهاجرت فقط از «دستور استقرار» انجام می‌شود (هرگز از شروع کانتینر) و Worker با نقش PG کم‌اختیار و قفل advisory صف را claim می‌کند.

---

## ۰. خلاصهٔ سه‌خطی

```text
Build command:    (خالی — تصویر Docker خودش build می‌کند)
Deploy command:   node scripts/release-runflare.mjs
Start command:    (خالی — CMD تصویر؛ sh deploy/runflare/web-start.sh)
```

سرویس وب: **Docker**، پورت کانتینر **3000**، Healthcheck: **`/api/live`**.

---

## ۱. پیش‌نیازها

| مورد | مقدار لازم | توضیح |
|---|---|---|
| سرویس PostgreSQL روی Runflare | نسخهٔ ۱۵ یا بالاتر | Connection از داخل Runflare (شبکهٔ خصوصی) و در صورت نیاز از بیرون برای `migrate`. |
| دامنه | یک دامنهٔ HTTPS عمومی | `NEXT_PUBLIC_SITE_URL` باید **مطلق، https و بدون path/credential** باشد؛ preflight همین را بررسی می‌کند. |
| مخزن | همین ریپو، با `Dockerfile` در ریشه | Runflare از ریشه build می‌کند؛ نیازی به مسیر Dockerfile سفارشی نیست. |

> **یک سؤال که باید مالک تأیید کند:** آیا Runflare در پلن شما امکان انتخاب **Dockerfile path** یا **Docker target** را می‌دهد؟ این کیت هر دو حالت را پوشش داده است:
> - اگر build از `Dockerfile` ریشه و target پیش‌فرض انجام شود → همان تصویر درست است (target پیش‌فرض `runflare-web` است با پورت 3000).
> - اگر فیلد Dockerfile Path وجود دارد → همان `Dockerfile` ریشه را بگذارید (خالی/`Dockerfile`).
> - اگر فیلد Docker target وجود دارد → `runflare-web`.
>
> هیچ‌کدام از این سه حالت به تغییر کد نیاز ندارد؛ فقط مطمئن شوید target به `backup` یا `release` اشاره نکند.

---

## ۲. متغیرهای محیطی

در Runflare: **سرویس → Settings → Environment Variables**. مقادیر حساس را با `Mode = Secret` تعریف کنید و از bulk edit (هر خط `name=value`) استفاده کنید. هر تغییر باعث ری‌استارت سرویس می‌شود، پس یک‌جا وارد کنید.

### ۲.۱ الزامی (بدون این‌ها سرویس عمداً بالا نمی‌آید)

برای دیتابیس **تازه و خالی**، `deploy/runflare/postgres-roles.sql` را با DBA/superuser اجرا کنید: `psql -X "$DBA_DATABASE_URL" -f deploy/runflare/postgres-roles.sql`. برای دیتابیس **موجود**، از `scripts/adopt-runflare-postgres.mjs` در یک DBA job استفاده کنید؛ آن مسیر به DB name تأییدشده، legacy role غیراداری و schema مطابق inventory نیاز دارد. مالکیت هر شیء جداگانه با lock timeout منتقل می‌شود، legacy ACL/policy پل می‌ماند و در صورت lock contention می‌توان بدون تغییر داده دوباره اجرا کرد. دستورالعمل و limitations در [`docs/runtime-access-audit-fa.md`](runtime-access-audit-fa.md) است؛ superuser/`CREATEROLE`/`BYPASSRLS` بودن legacy role یا inventory drift عمدداً رد می‌شود.

هر دو مسیر نقش `karixo_runtime` برای وب و `karixo_migrator` برای release را جدا می‌کنند؛ migration role مالک DB/schema ولی `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOBYPASSRLS`, `NOINHERIT` است. در adoption نقش تازه ابتدا `NOLOGIN` ساخته می‌شود؛ migrator موجود نیز باید `NOLOGIN` باشد. اگر `karixo_runtime` موجود و `LOGIN` باشد، حالت آن حفظ می‌شود و ACLهایش یکجا در transaction جایگزین می‌شوند تا شکاف grant ایجاد نشود. پس از adoption، رمزها را در secret manager/پنل provider تنظیم کنید، `LOGIN` لازم را برای release و smoke فعال کنید و فقط پس از آزمون، DSN وب را عوض کنید؛ رمز را در command-line یا log قرار ندهید. نقش `authenticated` باید `NOLOGIN` باشد و مجوز ساخت role به اپلیکیشن داده نمی‌شود.

| متغیر | مقدار | چرا الزامی است |
|---|---|---|
| `DATABASE_URL` | DSN نقش `karixo_runtime` (`postgresql://...`) | اتصال وب؛ DML لازم، بدون مالکیت schema/DDL یا CREATEROLE. |
| `MIGRATION_DATABASE_URL` | DSN جداگانهٔ نقش `karixo_migrator` | فقط برای release/migration؛ محرمانه و هرگز به web runtime ندهید. |
| `DATABASE_SSL` | `verify-full` — یا `disable` صریح فقط برای دیتابیس خصوصی بدون TLS (§۲.۳.۱) | در Production فقط `verify-full` یا `disable` پذیرفته می‌شود؛ هر مقدار دیگری رد می‌شود (`database_tls_must_be_verify_full`). با `disable` باید `sslmode=disable` (یا بدون `sslmode`) در هر دو DSN باشد؛ تناقض، رد می‌شود. |
| `DATABASE_RLS_CONTEXT_ENABLED` | `true` | در production الزامی؛ startup/readiness بدون identity تراکنشی fail-closed می‌شود. |
| `DATABASE_RLS_CONTEXT_SECRET` | secret تصادفی ۳۲ بایت، ۶۴ رقم hex | secret-manager برنامه؛ باید با کلید singleton provisionشده در DB برابر باشد. مقدار را log/CLI نکنید. |
| `KARIXO_STARTUP_DB_CHECK` | `true` | بررسی واقعی DB در هر production startup اجباری است؛ `false` باعث رد فوری می‌شود. |
| `NEXT_PUBLIC_SITE_URL` | `https://karixo.ir` (نمونه) | مبنای canonical، callback پرداخت و WebAuthn. |
| `AUTH_PASSWORD_PEPPER` | حداقل ۱۶ کاراکتر تصادفی | verifierهای کارکنان؛ نبودِ آن `staff_pepper_unconfigured` است. |
| `NODE_ENV` | `production` | خود سیستم آن را production تصور می‌کند؛ اگر پلتفرم مقدار دیگری تزریق کرد، این را ست کنید. |
| `NEXT_PUBLIC_USE_MOCK_API` | `false` | mock در Production ممنوع است. |
| `PORT` | `3000` | پلتفرم آن را تزریق می‌کند؛ فقط اگر نکرد، ست کنید. |

### ۲.۱.۱ attestation مستقل Managed Target (الزامی برای Runflare)

`KARIXO_MANAGED_RUNTIME=true` در Web و راه‌اندازی Worker الزام می‌کند که هر سرویس target marker مستقل را با شناسه، endpoint و هویت DB جاری اثبات کند؛ نبود یا عدم تطابق fail-closed است و Health با حذف این کنترل سبز نمی‌شود. این gate علاوه بر بررسی‌های موجود اتصال DB، schema/SELECT، release SHA و TLS/role عمل می‌کند. ابزارهای target-bound (مانند `migrate --managed-*`، backup و maintenance) نیز همین هویت را بررسی می‌کنند.

| متغیر | کاربرد |
|---|---|
| `KARIXO_MANAGED_TARGET_ID` | UUID v4 مستقل همین DB؛ برای Runflare Web و Worker الزامی |
| `KARIXO_MANAGED_TARGET_ENDPOINT` | `host:port` دقیق و مستقل از DSN؛ برای Runflare Web و Worker الزامی |

### ۲.۲ اختیاری ولی لازم برای قابلیت‌ها (هیچ‌کدام قربانی سادگی استقرار نمی‌شود)

| گروه | متغیرها |
|---|---|
| مدیر ارشد (break-glass) | `SUPER_ADMIN_USERNAME`، `SUPER_ADMIN_PASSWORD_HASH` (ترجیح) یا `SUPER_ADMIN_PASSWORD`، `SUPER_ADMIN_PHONE`، `SUPER_ADMIN_FIRST_NAME`، `SUPER_ADMIN_LAST_NAME` |
| Step-up/OTP | `OTP_HMAC_SECRET`، `STAFF_TOTP_REQUIRED`، `STAFF_PASSKEY_LOGIN`، `WEB_AUTHN_ORIGIN`، `WEB_AUTHN_RP_ID` |
| SMS | `OTP_PROVIDER`، `MELIPAYAMAK_USERNAME`، `MELIPAYAMAK_PASSWORD`، `MELIPAYAMAK_PATTERN_ID` |
| پرداخت | `PAYMENT_GATEWAY`، `PAYMENT_WEBHOOK_SECRET`، `ZIBAL_MERCHANT_KEY`، `ZARINPAL_MERCHANT_ID` |
| Storage | `STORAGE_PROVIDER` + کلیدهای همان provider (روی Runflare می‌توانید S3 سازگار با `S3_FORCE_PATH_STYLE=true` استفاده کنید) |
| اسکن فایل | `KARIXO_CLAMD_HOST`، `KARIXO_CLAMD_PORT`؛ نبود scanner در production آپلود را fail-closed می‌کند. `KARIXO_UPLOAD_SCAN_POLICY=allow-unscanned` فقط یک پذیرش ریسک صریح و صرفاً وقتی هیچ scanner enroll نشده است؛ scanner پیکربندی‌شدهٔ خراب همچنان fail-closed است. |
| مشاهده‌پذیری | `SENTRY_DSN`، `SENTRY_ENVIRONMENT` (token آپلود فقط Build) |
| Rate limit | `RATE_LIMIT_BACKEND`، `UPSTASH_REDIS_REST_URL`، `UPSTASH_REDIS_REST_TOKEN` (پیش‌فرض: پایدار روی DB) |

فهرست کامل و دسته‌بندی‌شدهٔ همهٔ متغیرها در [`.env.example`](../.env.example) است. `MIGRATION_DATABASE_URL` فقط برای deploy command است؛ entrypoint وب آن را پیش از preflight از محیط process پاک می‌کند و فقط `DATABASE_URL` runtime به Next می‌رسد. چهار متغیر کنترلی برای عیب‌یابی preflight؛ غیرفعال‌کردن DB/Role check در production مجاز نیست:

| متغیر | پیش‌فرض | کاربرد |
|---|---|---|
| `KARIXO_STARTUP_DB_CHECK` | `1` | `0` فقط برای دیباگ محلی بدون RLS؛ production با RLS آن را رد می‌کند. |
| `KARIXO_STARTUP_DB_BUDGET_MS` | `90000` | بودجهٔ انتظار برای آمادهٔ شدن دیتابیس هنگام بالا آمدن کانتینر. |
| `KARIXO_STARTUP_REFERENCE_CHECK` | `1` | `0` فقط برای راه‌اندازی اضطراری؛ نبودِ دادهٔ مرجع در این حالت فقط هشدار می‌دهد. |
| `KARIXO_STARTUP_ROLE_CHECK` | `1` | `0` فقط برای دیباگ محلی؛ در Production ممنوع است. production باید دقیقاً `karixo_runtime` با `LOGIN NOINHERIT`، بدون عضویت role، مالکیت DB/schema/relation یا `CREATE` و بدون `SUPERUSER`/`BYPASSRLS`/`REPLICATION`/`CREATEROLE`/`CREATEDB` باشد؛ خارج production فقط هشدار ثبت می‌شود. |

### ۲.۳ گواهی CA دیتابیس

`DATABASE_SSL=verify-full` یعنی گواهی سرور باید به یک CA مورد اعتماد برسد. اگر Runflare دیتابیس را با CA خصوصی می‌دهد:

1. فایل CA را در یک فایل خواندنی در تصویر/مسیر پایدار قرار دهید (مثلاً mount یک Secret روی `/app/certs/db-ca.pem`).
2. `NODE_EXTRA_CA_CERTS=/app/certs/db-ca.pem` را ست کنید.
3. سرویس را restart کنید و لاگ `database_ready` را ببینید.

اگر Runflare PostgreSQL از CA عمومی استفاده می‌کند، هیچ کار اضافه‌ای لازم نیست. **راه‌حل ممنوع:** `NODE_TLS_REJECT_UNAUTHORIZED=0` یا `DATABASE_SSL=require` — preflight هر دو را رد می‌کند و این عمدی است.

### ۲.۳.۱ دیتابیس خصوصی بدون TLS — انتخاب صریح `DATABASE_SSL=disable`

اگر PostgreSQL داخلی Runflare TLS ندارد — یعنی `SHOW ssl` مقدار `off` برمی‌گرداند و `server.crt`/`server.key` در مسیر دیتابیس وجود ندارند — آنگاه `verify-full` هرگز برقرار نمی‌شود: سرور به SSLRequest پاسخ `N` می‌دهد و preflight با `database_unreachable` + `code: connection_failed` شکست می‌خورد، چون این خطا در لایهٔ پروتکل pg تولید می‌شود و هیچ `code` ندارد. برای این وضعیت، `disable` را **صریحاً** انتخاب کنید:

1. `DATABASE_SSL=disable` را هم در سرویس web و هم در context اجرای دستور استقرار (`node scripts/release-runflare.mjs`) ست کنید؛ هر دو به همان دیتابیس وصل می‌شوند.
2. در `DATABASE_URL` (نقش `karixo_runtime`) و `MIGRATION_DATABASE_URL` (نقش `karixo_migrator`) یا `sslmode=disable` بگذارید یا پارامتر `sslmode` را حذف کنید. تناقض در هر دو جهت رد می‌شود: `sslmode=verify-full` (یا هر مقدار دیگر) زیر دروازهٔ `disable`، و `sslmode=disable` زیر دروازهٔ `verify-full` — هر دو با `database_url_rejected` + `url_policy_violation` پیش از هر اتصال.
3. فقط برای آدرس داخلی/خصوصی مجاز است (نام سرویس دیتابیس که به IP خصوصی resolve می‌شود، مثل `10.0.0.0/8`). هرگز برای میزبان عمومی استفاده نکنید.

این یک انتخاب آگاهانه است، نه یک باگ و نه دور زدن رمزنگاری: ترافیک دیتابیس روی شبکهٔ خصوصی بدون رمزنگاری جابه‌جا می‌شود، چون سرور هیچ گواهی‌ای برای تأیید ندارد. چیزی جعل یا تضعیف نمی‌شود — `rejectUnauthorized` هرگز `false` نمی‌شود، `NODE_TLS_REJECT_UNAUTHORIZED=0` همچنان رد می‌شود و پیش‌فرض در همهٔ محیط‌های دیگر `verify-full` باقی می‌ماند. نقش‌ها و حداقل دسترسی‌ها دقیقاً مانند حالت قبل بدون تغییر می‌مانند: `karixo_runtime` فقط DML و `karixo_migrator` مالک DB/schema با `NOINHERIT` بدون superuser. startup هر بار خط `database_tls_disabled` را ثبت می‌کند تا این انتخاب در لاگ پلتفرم دیده شود. به‌محض اینکه provider به دیتابیس TLS بدهد، هر دو مقدار را به `verify-full` (به‌همراه CA در صورت نیاز، §۲.۳) برگردانید.

---

## ۳. آماده‌سازی داده‌ها (یک‌بار، از ماشین خودتان)

مهاجرت و دادهٔ مرجع **فقط از داخل** شبکهٔ دیتابیس یا با یک اتصال TLS تأییدشده (یا اتصال صریح private-network برای دیتابیس بدون TLS، §۲.۳.۱) ممکن است. دو راه دارید:

### راه الف — دستور استقرار روی Runflare (توصیه‌شده)

دستور `node scripts/release-runflare.mjs` در همان تصویر اجرا می‌شود و مراحل را به ترتیب انجام می‌دهد:

```text
1) node scripts/migrate.mjs --remote        → تمام migrationهای ثبت‌شده تا 0109، به ترتیب journal (فقط افزایشی)
2) node scripts/.build/reference-data.cjs   → دادهٔ مرجع (استان/شهر، دسته/خدمت، هر دو مجموعهٔ RBAC، feature flag)
3) node scripts/sync-workflow-mirror.mjs --apply → هم‌سان‌سازی service_booking_configs با منبع TS
```

در حالت apply: idempotent (هر استقرار دوباره اجرا می‌شود)، تک‌مرحله‌ای و قابل مشاهده در لاگ، بدون چاپ DSN/رمز، و fail-closed (اگر `DATABASE_URL`، `MIGRATION_DATABASE_URL` یا bundle نباشد، **شکست** می‌دهد، نه no-op). migrationهای اعمال‌شده و journal قبلی را ویرایش نکنید؛ 0109 فقط اصلاح forward-only است. پیش از rollout سرویس Web با نسخهٔ جدید، تمام migrationهای journal را با migrator اعمال کنید، سپس کلید ۳۲‌بایتی RLS را با `scripts/provision-rls-context-key.mjs` در secret manager و singleton خصوصی DB همسان کنید؛ `DATABASE_RLS_CONTEXT_ENABLED=true` را فقط پس از provision موفق فعال کنید. کد startup این نسخه فعال بودن RLS و DB-probe را در production اجباری می‌کند. حالت `--check` فقط به `DATABASE_URL` خواندنی نیاز دارد و هیچ مهاجرتی اجرا نمی‌کند.

> **RBAC:** هم کاتالوگ مدیریتی قدیمی (۲۳ مجوز) و هم ماتریس مجوزدهی برنامه (۳۶ مجوز، ۸ نقش) از منابع کد sync می‌شوند؛ هم‌پوشانی مجوزها حذف یا بازنویسی نمی‌شود. اگر نقش ماتریس موجود غیرفعال/غیرسیستمی باشد یا پیوند غیرمنتظره‌ای با یکی از مجوزهای ماتریس پیدا شود، انتشار fail-closed می‌شود تا مالک اختلاف را بازبینی کند. مجوزها/پیوندهای سفارشی خارج از ماتریس دست‌نخورده می‌مانند.

### راه ب — از ماشین خودتان (اگر Runflare دستور استقرار ندارد)

```bash
# 1) Runtime DSN (role karixo_runtime) و release/migration DSN را جدا وارد کنید.
export DATABASE_URL="postgresql://karixo_runtime:PASS@DB_HOST:PORT/DB"
export MIGRATION_DATABASE_URL="postgresql://karixo_migrator:PASS@DB_HOST:PORT/DB"
export DATABASE_SSL=verify-full
export NODE_EXTRA_CA_CERTS="/path/to/db-ca.pem"   # فقط اگر CA خصوصی است

# جایگزین — دیتابیس خصوصی Runflare بدون TLS (SHOW ssl = off؛ §۲.۳.۱):
# export DATABASE_URL="postgresql://karixo_runtime:PASS@DB_HOST:PORT/DB?sslmode=disable"
# export MIGRATION_DATABASE_URL="postgresql://karixo_migrator:PASS@DB_HOST:PORT/DB?sslmode=disable"
# export DATABASE_SSL=disable

# 2) ساخت bundle (یک‌بار بعد از هر تغییر در taxonomy/rbac/feature flags)
npm ci
npm run build:reference

# 3) همان دستور استقرار، همین‌جا
node scripts/release-runflare.mjs
```

خروجی موفق:

```json
{"status":"ok","synced":{"provinces":31,"cities":1037,"categories":125,"services":901,"roles":8,"permissions":57,"rolePermissions":159,"featureFlagsAdded":8},"totals":{...}}
{"component":"workflow_mirror","event":"applied",...,"consistent":true}
{"component":"release","event":"done","mode":"apply"}
```

### Enrollment اختیاری برای ابزارهای target-bound

Migration `0108_managed_target_enrollment` فقط schema/table را با مالکیت `karixo_migrator` می‌سازد و به runtime فقط `SELECT` می‌دهد؛ marker عمداً خودکار ساخته نمی‌شود. چون Runflare Web/Worker readiness و startup آن را الزام می‌کنند، پس از migration باید با job عملیاتی زیر marker را ثبت کنید. UUID v4 را مستقل برای همین DB بسازید، endpoint را از provider به‌صورت `host:port` دقیق pin کنید و برای clone/restore دیتابیس UUID تازه انتخاب کنید؛ تا زمان enrollment، Health/Worker باید fail-closed بمانند:

```bash
# در one-off release job / secret manager؛ DSN فقط به job migrator داده شود.
export NODE_ENV=production CONTEXT=production KARIXO_MANAGED_RUNTIME=true
export KARIXO_MANAGED_TARGET_ID="<uuid-v4-for-this-database>"
export KARIXO_MANAGED_TARGET_ENDPOINT="<db-host>:<port>"
export KARIXO_MANAGED_TARGET_ENROLL_CONFIRM="ENROLL:<همان-uuid-v4>"
# از قبل به secret manager افزوده شده: MIGRATION_DATABASE_URL, DATABASE_SSL
npm run managed-target:enroll
```

Enrollment فقط با نقش دقیق `karixo_migrator` که مالک schema/table است، DB primary، DB OID جاری، endpoint مطابق DSN و تأیید متنی دقیق می‌پذیرد؛ نقش superuser/`CREATEROLE`/`CREATEDB`/`BYPASSRLS`/replication رد می‌شود. اجرای مجدد روی همان target idempotent است؛ marker موجود برای target/DB دیگر بازنویسی نمی‌شود. پس از موفقیت، envهای موقت/confirmation را از job حذف کنید و همان ID و endpoint مستقل را به Web و Worker بدهید. Health/Worker marker، DB OID، role و endpoint را بررسی می‌کنند و در نبود/عدم تطابق fail-closed می‌مانند.

### بررسی بدون نوشتن (rehearsal)

```bash
node scripts/release-runflare.mjs --check
```

فقط گزارش می‌دهد: `reference_data --check` (شمارش داده‌ها و تطبیق دقیق role/permission/linkهای ماتریس؛ exit 3 برای gap، نقش ناسازگار یا پیوند اضافه/کم) و `sync-workflow-mirror` (exit 3 اگر drift باشد). هیچ نوشتنی انجام نمی‌شود.

### مدیر ارشد

مدیر ارشد **در دیتابیس ساخته نمی‌شود**؛ با متغیرهای محیطی تعریف و در اولین ورود به‌صورت idempotent ساخته می‌شود (`ensureSuperAdminFromEnv`). هش را از قبل بسازید:

```bash
AUTH_PASSWORD_PEPPER='<همان pepper سرویس>' node scripts/hash-password.mjs '<رمز قوی>'
# خروجی: verifier کامل → در SUPER_ADMIN_PASSWORD_HASH قرار دهید
```

ورود: `/super-admin/login` با `SUPER_ADMIN_USERNAME` + رمز.

---

### Realtime/RLS در PostgreSQL خام — verification blocker هنوز باز است

Migration قدیمی `0029_realtime_rls.sql` فقط وقتی نقش `authenticated` غایب باشد آن را ایجاد می‌کند؛ bootstrap DBA آن را از پیش می‌سازد تا migrator بدون `CREATEROLE` بماند. Migrationهای `0065_chat_runtime_rls.sql` و `0066_notifications_runtime_rls.sql` اکنون به‌صورت محلی روی fixture disposable بررسی می‌شوند: chat بر مبنای participant و notification بر مبنای recipient؛ Realtime notification از JWT subject استفاده می‌کند. این‌ها جایگزین بررسی deployment-specific تابع‌های `SECURITY DEFINER`، ACLهای role و claim واقعی provider نیستند.

fixture محلیِ disposable پس از migration را می‌توان با `scripts/tests/realtime-rbac.integration.test.mjs` بررسی کرد؛ اسکریپت فقط URL loopback با نام پایگاه‌دادهٔ `*_security_test` می‌پذیرد و `authenticated` را به‌صورت واقعی در PostgreSQL اجرا می‌کند.

این طرح **هنوز تأیید production نیست**: fixture محلی participant/nonparticipant و notification ownership را می‌آزماید، اما target واقعی با authenticated و runtime نقش‌های مجزا هنوز باید بررسی شود؛ شامل دسترسی مستقیم جداول جانبی، عدم توانایی runtime در DDL/role management، تطابق JWT در Realtime و عضویت Supabase publication در صورت استفاده از Supabase. تا ثبت موفق شواهد target، Realtime روی Runflare/PostgreSQL خام را production-ready تلقی نکنید. هیچ GRANT گسترده به `PUBLIC` یا `authenticated` و هیچ خاموش‌کردن RLS برای سبزکردن تست قابل‌قبول نیست.

---

## ۴. ساخت سرویس وب

1. **New Service → Docker** و اتصال مخزن (GitHub).
2. Build: از `Dockerfile` ریشه. اگر پلتفرم پرسید، target = `runflare-web` (پیش‌فرض هم همین است).
3. Port / Target Port = **3000**.
4. Health check (اگر Runflare فیلد دارد): path = `/api/live`، کد موفقیت = 200.
5. Environment Variables = بخش ۲.
6. Start command را **خالی** بگذارید: `CMD` تصویر `sh deploy/runflare/web-start.sh` است.
7. Deploy command (اگر فیلد دارد) = `node scripts/release-runflare.mjs`.

> **یادداشت build (تجربهٔ deploy v1):** فاز «Collecting page data» در `next build` تعدادی فرآیند فرزند برای پیش‌ساخت صفحه‌ها می‌سازد و تعداد پیش‌فرض در Next.js 16.4.5 برابر «تعداد هستهٔ builder − ۱» است؛ روی builder ۸۰ هسته‌ای Runflare یعنی ۷۹ فرآیند هم‌زمان، که اوج مصرف حافظه باعث می‌شود سیستم‌عامل build را بکشد (OOM) — لاگ بدون هیچ خطی همان‌جا تمام می‌شود و کد خروجی هم ثبت نمی‌شود (SIGKILL/۱۳۷). در `next.config.ts` مقدار `experimental.cpus = 2` ست شده و یک تست قرارداد CI عدد آن را به بازهٔ امن ۱ تا ۴ قفل می‌کند. اگر لاگ build بدون خطا در «Collecting page data» متوقف شد: اول بررسی کنید این مقدار حذف نشده باشد، دوم مصرف RAM builder را ببینید (اوج build سرد حدود ۳٫۵ گیگابایت است، عمدتاً فاز کامپایل Turbopack).

### سرویس worker (اختیاری، فقط اگر jobهای زمان‌بندی‌شده لازم‌اند)

همان تصویر، target = `worker`، بدون پورت عمومی، بدون ingress. اگر Runflare سرویس بدون پورت قبول نمی‌کند، این سرویس را نسازید و jobها را با یک scheduler خصوصی (cron + همان SHA و همان env) اجرا کنید. جزئیات jobها: [سند تحویل release](release-handoff-fa.md) و کد `scripts/run-worker.mjs`.

> **هشدار:** سرویس worker را روی ingress عمومی نگذارید. تصویر worker عمداً بدون exposure و با `startup_failed` در نبود pgboss/env طراحی شده است.

---

## ۵. تأیید سلامت پس از استقرار

```bash
# 1) زنده بودن فرآیند (بدون DB) — برای healthcheck پلتفرم
curl -fsS https://<دامنه>/api/live
# {"ok":true}

# 2) readiness — اتصال + SELECT روی جداول کلیدی
curl -fsS https://<دامنه>/api/health
# {"ok":true}

# 3) کاتالوگ واقعی (نه خالی)
curl -fsS https://<دامنه>/api/categories | head -c 200
# باید ۱۲۵ دسته/۹۰۱ خدمت داشته باشد

# 4) صفحه‌های عمومی
for p in / /services /specialists; do curl -s -o /dev/null -w "%{http_code} $p\n" "https://<دامنه>$p"; done
```

مقدار `release` توسط `web-start.sh` از فایل `/app/image-release-sha` (ساختِ release-meta، با SHA کامل commit) خوانده و export می‌شود؛ اگر نباشد preflight در Production رد می‌شود. رویداد `rls_context_not_enabled` (اطلاع‌رسانی، نه خطا) یعنی rollout هویت RLS هنوز خاموش است و فقط preflight مهاجرت بررسی شد:

در لاگ سرویس باید این ترتیب را ببینید:

```json
{"component":"web","event":"starting","port":"3000","node":"v22..."}
{"component":"startup","event":"config_ok","origin":"https://<دامنه>","release":"<40hex>"}
{"component":"startup","event":"database_ready","attempts":1}
{"component":"startup","event":"reference_data","categories":125,"services":901,"provinces":31,"roles":5,"incomplete":[]}
▲ Next.js 16.x  ✓ Ready
```

---

## ۶. کدهای خطای preflight و اقدام

خروجی preflight همیشه یک خط JSON است: `{"component":"startup","event":"startup_blocked","reason":"...","detail":"...?"}`. کد ۲ = پیکربندی رد شد، **قبل** از هر اتصال؛ کد ۳ = دیتابیس/اسکیما. هیچ‌گاه DSN، رمز یا نام کاربری چاپ نمی‌شود.

| کد (`reason`) | معنا | اقدام |
|---|---|---|
| `site_url_missing` | `NEXT_PUBLIC_SITE_URL` خالی است | مقدار https بدهید |
| `site_url_invalid` | رشته URL نیست | اصلاح کنید |
| `site_url_must_use_https` | http یا پروتکل دیگر | https |
| `site_url_must_be_bare_origin` | path/query/credential دارد | فقط `https://host[:port]` |
| `site_url_must_be_hostname` | به‌جای دامنه، IP است | نام دامنه بدهید |
| `database_url_missing` | `DATABASE_URL` ست نشده | Connection سرویس دیتابیس را کپی کنید |
| `image_release_sha_missing` | در production هویت build ایمیج (`KARIXO_RELEASE_SHA`) خالی است | ایمیج را از Dockerfile این commit بسازید؛ مقدار دستی env را ست نکنید — مقدار معتبر فقط از `/app/image-release-sha` می‌آید |
| `image_release_sha_invalid` | مقدار ۴۰ کاراکتر hex نیست | `RELEASE_SHA` (یا `GITHUB_SHA`) را در build بررسی کنید؛ ایمیج را دوباره بسازید |
| `payment_rls_migration_missing` | migrationهای RLS پرداخت (۰۰۶۸–۰۰۷۱) یا privilegeهای `karixo_runtime` اعمال نشده | `node scripts/release-runflare.mjs` (یا `migrate:managed`) را اجرا کنید؛ grant گسترده ندهید |
| `privacy_rls_migration_missing` | migrationهای 0102–0109 یا قرارداد RLS/view لازم نصب نشده | release مجاز را تا انتهای journal اجرا کنید؛ schema/ACL را دستی گسترده نکنید |
| `rls_context_required` | production بدون `DATABASE_RLS_CONTEXT_ENABLED=true` | secret برنامه و کلید DB را مطابق ترتیب انتشار provision کنید، سپس سرویس را restart کنید |
| `runtime_database_role_required` | DSN production نقش دقیق `karixo_runtime` نیست | DSN را با secret نقش non-owner `karixo_runtime` اصلاح کنید |
| `runtime_role_identity_invalid` | نقش جاری غیر از `karixo_runtime`، بدون LOGIN، دارای INHERIT یا عضویت role است | role separation و `DATABASE_URL` را با DBA بررسی کنید؛ role capability را به runtime ندهید |
| `runtime_role_owner_bypass` | runtime مالک DB/schema/relation یا دارای CREATE است و می‌تواند RLS را دور بزند | مالکیت/ACL را با migrator/DBA اصلاح کنید؛ object ownership یا CREATE را به runtime ندهید |
| `database_tls_must_be_verify_full` | `DATABASE_SSL` غیر از `verify-full` و غیر از `disable` صریح | مقدار را درست کنید؛ فقط برای دیتابیس خصوصی بدون TLS از `disable` + `sslmode=disable` استفاده کنید (§۲.۳.۱)، وگرنه TLS را پایین نیاورید |
| `node_tls_verification_disabled` | `NODE_TLS_REJECT_UNAUTHORIZED=0` | حذف کنید |
| `staff_pepper_unconfigured` | `AUTH_PASSWORD_PEPPER` کوتاه/خالی | ≥۱۶ کاراکتر تصادفی |
| `mock_api_flag_forbidden_in_production` | `NEXT_PUBLIC_USE_MOCK_API` روشن | `false` |
| `database_url_rejected` + `detail` | DSN پیش از اتصال رد شد | `detail` یکی از: `url_malformed` (رشتهٔ URL نامعتبر)، `url_policy_violation` (پارامتر ناشناخته، `sslmode` ناسازگار با دروازهٔ `DATABASE_SSL`، یا تناقض `sslmode`/`DATABASE_SSL`)، `tls_verification_failed` |
| `database_unreachable` + `code` | اتصال برقرار نشد | `code` = `ENOTFOUND`/`ECONNREFUSED`/`28P01`/`tls_verification_failed`/`connection_failed` — به‌ترتیب DNS، شبکه/پورت، رمز، CA، سایر |
| `tls_verification_failed` | (داخل `code` یا `detail`) CA ناشناخته/self-signed | CA درست را mount و `NODE_EXTRA_CA_CERTS` را ست کنید |
| `schema_not_migrated` | جدول/اسکیمای لازم نیست | `node scripts/release-runflare.mjs` را اجرا/بررسی کنید |
| `rls_context_secret_invalid` | rollout هویت RLS فعال است اما secret برنامه ۲۵۶بیتی معتبر نیست | secret-manager را بررسی کنید؛ مقدار secret را در log یا CLI وارد نکنید |
| `rls_requires_startup_database_check` | RLS فعال است ولی preflight دیتابیس غیرفعال شده | `KARIXO_STARTUP_DB_CHECK=true` نگه دارید |
| `rls_context_migration_missing` | migration 0063 یا توابع لازم در DB نیستند | migration را از مسیر release مجاز اعمال کنید |
| `rls_context_key_not_provisioned` | کلید هنوز در schema خصوصی provision نشده | اپراتور مجاز با `scripts/provision-rls-context-key.mjs` آن را provision کند |
| `rls_context_runtime_privileges_invalid` | runtime دسترسی لازم به setter/accessor ندارد | migration grants/role separation را بررسی کنید؛ privilege گسترده ندهید |
| `rls_context_key_mismatch` | کلید env با کلید خصوصی DB تطابق ندارد | secret manager و provisioning history را تطبیق دهید؛ کلید را log نکنید |
| `runtime_role_privileged` | نقش runtime با `SUPERUSER`/`BYPASSRLS`/`REPLICATION`/`CREATEROLE`/`CREATEDB` وصل شده — RLS عملاً دور زده می‌شود | `DATABASE_URL` را به نقش `karixo_runtime` برگردانید؛ نقش را با `ALTER ROLE ... NOSUPERUSER NOBYPASSRLS ...` اصلاح کنید؛ هرگز grant گسترده به runtime ندهید |
| `runtime_role_check_disabled_in_production` | `KARIXO_STARTUP_ROLE_CHECK=0` در Production ست شده | آن را حذف کنید؛ این بررسی در Production قابل غیرفعال‌سازی نیست |
| `reference_data_incomplete` | اسکیما هست، دادهٔ مرجع نه | همان دستور استقرار. این مورد **فقط هشدار** است: وب بالا می‌آید ولی کاتالوگ خالی است |

مسیر پاسخ‌های خطا در `deploy/runflare/web-start.sh`: اگر preflight شکست بخورد، کانتینر با همان کد خارج می‌شود و Runflare آن را «unhealthy/restart» نشان می‌دهد. لاگ را بخوانید، env را اصلاح کنید، سرویس را restart کنید؛ **نیازی به rebuild تصویر نیست**.

---

## ۷. به‌روزرسانی نسخه

هر استقرار = build تازه از همان commit + اجرای دوبارهٔ `node scripts/release-runflare.mjs`.

| تغییر در کد | لازم است؟ |
|---|---|
| مهاجرت SQL جدید در `drizzle/` | بله (مرحلهٔ ۱ خودکار) |
| تغییر taxonomy/شهر/ماتریس دسترسی/کاتالوگ نقش/مجوز/feature flag | بله (مرحلهٔ ۲ خودکار؛ bundle در build ساخته می‌شود؛ اختلاف مبهم RBAC به‌جای حذف خودکار، release را متوقف می‌کند) |
| تغییر قواعد رزرو (`service-workflow.ts`) | بله (مرحلهٔ ۳ خودکار) |
| تغییر UI/API بدون تغییر داده | خیر (استقرار معمولی کافی است) |

rollback: تصویر قبلی را redeploy کنید؛ اسکیما به عقب برنمی‌گردد، پس مهاجرت‌ها همیشه سازگارِ عقب‌رو باشند (الگوی فعلی: افزودن ستون/جدول، بدون حذف مخرب).

### نکتهٔ همزمانی

`migrate --remote` یک advisory lock می‌گیرد. اگر دو استقرار هم‌زمان شروع شوند، دومی با `another release is migrating this database` خارج می‌شود؛ استقرار را دوباره اجرا کنید.

---

## ۸. پشتیبان‌گیری و بازیابی

پیش از هر استقرار روی دیتابیس تولیدی، snapshot/backup بگیرید. مسیر پشتیبان‌گیری رمزنگاری‌شدهٔ مخزن (target `backup` + `docs/backup-and-disaster-recovery-fa.md`) مستقل از Runflare کار می‌کند و به `pg_dump` نیاز دارد:

```bash
docker build --target backup -t karixo-backup .
# سپس با env و mountهای مستندشده در docs/backup-and-disaster-recovery-fa.md اجرا کنید
```

---

## ۹. چه چیزهایی عمداً ساده نشده‌اند

| قابلیت | وضعیت روی Runflare |
|---|---|
| TLS تأییدشده (`verify-full`) | الزامی، در سه لایه: `managed-postgres.mjs`، preflight، و `migrate --remote` |
| مدیر ارشد از env | حفظ شده؛ مسیر `/api/auth/super-admin/bootstrap` عمداً 410 است |
| دادهٔ مرجع کامل | با `reference-data.cjs` داخل تصویر؛ بدون شبکه/tsx |
| هم‌سانی workflow رزرو | با `sync-workflow-mirror.mjs` از همان منبع TS |
| Rate limit پایدار | پیش‌فرض DB؛ Redis اختیاری |
| Realtime | اختیاری با fallback؛ برای Runflare خاموش بمانید مگر با تست |
| Worker/jobها | تصویر `worker` جدا؛ هرگز روی ingress عمومی |
| Backup رمزنگاری‌شده | target `backup` مستقل |

---

## ۱۰. اسکریپت‌های مرتبط

| دستور | کار |
|---|---|
| `npm run build:reference` | ساخت `scripts/.build/reference-data.cjs` از منبع TS (در Docker خودکار) |
| `npm run release` | همان دستور استقرار (`release-runflare.mjs`) |
| `npm run release -- --check` | rehearsal بدون نوشتن |
| `npm run db:sync-reference` | فقط دادهٔ مرجع (apply idempotent) |
| `npm run db:sync-reference:check` | فقط بررسی gap دادهٔ مرجع |
| `npm run start:runflare` | اجرای entrypoint وب روی پورت `$PORT` |
| `node scripts/sync-workflow-mirror.mjs` | بررسی drift رزرو (`--apply` برای اصلاح) |
| `node scripts/startup-check.mjs` | preflight دستی (همان چیزی که کانتینر اجرا می‌کند) |

---

## ۱۱. فهرست تأیید نهایی (checklist)

- [ ] سرویس PostgreSQL ساخته و Connection گرفته شده
- [ ] CA/TLS مشخص شده و `NODE_EXTRA_CA_CERTS` در صورت نیاز ست شده — یا دیتابیس خصوصی بدون TLS به‌صراحت با `DATABASE_SSL=disable` انتخاب شده (§۲.۳.۱)
- [ ] `DATABASE_URL` (نقش runtime)، `MIGRATION_DATABASE_URL` (نقش migration)، `DATABASE_SSL` (`verify-full`؛ یا `disable` صریح برای دیتابیس خصوصی بدون TLS با `sslmode=disable` در هر دو DSN)، `NEXT_PUBLIC_SITE_URL`، `AUTH_PASSWORD_PEPPER` ست شده‌اند
- [ ] `SUPER_ADMIN_*` (ترجیحاً با hash) ست شده‌اند
- [ ] Deploy command = `node scripts/release-runflare.mjs` و موفق بوده
- [ ] سرویس وب: پورت 3000، healthcheck `/api/live`، healthy
- [ ] `/api/health` کد 200 می‌دهد
- [ ] `/api/categories` ۲۵ دستهٔ سطح‌بالا و ۹۰۱ خدمت از دیتابیس (نه seed ثابت) برمی‌گرداند
- [ ] ورود `/super-admin/login` با رمز انجام شد و 2FA/Step-up بررسی شد
- [ ] دامنه و HTTPS و canonical درست است
- [ ] Backup اولیه گرفته شد
- [ ] (اختیاری) worker/jobها با scheduler خصوصی تنظیم شدند
