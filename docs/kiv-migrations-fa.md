# اجرای امن migrationهای Platform و KIV

این سند عملیات مهاجرت را تفکیک می‌کند؛ **هیچ‌یک از فرمان‌های این سند در این مرحله روی Production اجرا نشده‌اند.**

## دو مسیر مستقل

### Platform

- فایل‌های Platform در `drizzle/*.sql` و ترتیبشان در `drizzle/meta/_journal.json` ثبت می‌شوند.
- `scripts/migrate.mjs` فقط journal اصلی را می‌خواند؛ حالت پیش‌فرض محلی است و مقصد مدیریت‌شده مسیر صریح خودش را دارد. مسیر ساخت بدون مهاجرت در [release-handoff-fa.md](release-handoff-fa.md) آمده است.
- migration پیشنهادی `drizzle/pending/0043_platform_schema_health.sql` عمداً بیرون journal مانده است. پس از بررسی و تأیید مسئول پروژه باید جداگانه به مسیر/journal رسمی منتقل شود؛ در وضعیت فعلی deploy runner آن را نمی‌بیند.

### KIV

- `drizzle/pending/0050_kiv_foundation.sql` فقط برای دیتابیس PostgreSQL مجزای KIV است؛ نه دیتابیس Platform. فایل در journal Platform نیست و نباید با `scripts/migrate.mjs` اجرا شود.
- اجرای مدیریت‌شدهٔ یک‌باره با `npm run migrate:kiv` انجام می‌شود؛ فقط روی Node.js خودمیزبان، با `KIV_APP_SELF_HOSTED=true`, `KIV_DATABASE_SELF_HOSTED=true`, `KIV_DATABASE_URL` خصوصی، `DATABASE_URL` مجزای برنامه و `KIV_RATE_LIMIT_HMAC_SECRET` معتبر. TLS لازم است، جز PostgreSQL محلی که صریحاً `KIV_DATABASE_SSL=disable` دارد.
- بررسی فقط‌خواندنی وضعیت: `npm run migrate:kiv -- --status`. وضعیت‌خوانی URL یا credential را چاپ نمی‌کند.
- اجرای apply در `NODE_ENV=production` بدون `KIV_MIGRATION_ALLOW_PRODUCTION=YES` رد می‌شود. این متغیر را فقط پس از تأیید مستقل release تنظیم کنید؛ در این مأموریت تنظیم نشده است.

## محافظ‌های runner

- قفل advisory در PostgreSQL اجرای هم‌زمان دو runner را serialize می‌کند.
- پیش از DDL، runner checksum دقیق SQL را در `public.kiv_migration_history` با `status=running` ثبت می‌کند؛ سپس migration تراکنشی را اجرا، ۳۱ شیء مورد انتظار (۱۰ جدول، ۱۹ index، function و trigger) را بررسی و در پایان وضعیت را `applied` می‌کند.
- apply دوباره با ledger، checksum و schema کامل یک no-op است. checksum متفاوت، شیء موجود بدون ledger، وضعیت `running`/`failed` یا schema ناقص همگی **توقف fail-closed** هستند؛ هیچ retry یا repair خودکاری ندارند.
- قطع اتصال قبل از ثبت نهایی ممکن است ledger را `running` بگذارد؛ اگر DDL commit شده ولی ثبت نهایی انجام نشده باشد، schema کامل همراه `running` دیده می‌شود. در هر دو حالت اجرای دوباره ممنوع است تا مسئول DB ledger و catalog را بررسی کند.
- `--status` حضور جدول‌ها، indexها، function و trigger را با ledger و checksum مقایسه می‌کند. این کنترل حضور objectهاست، نه audit کامل تعریف هر ستون/constraint.

## Recovery و rollback

در `running`, `failed`, `untracked-schema`, `checksum-mismatch` یا `schema-incomplete`:

1. اجرای مجدد runner را متوقف کنید؛ خروجی `--status` و `public.kiv_migration_history` را بررسی کنید.
2. از DB جداگانه backup بگیرید و objectهای موجود را با SQL migration و وضعیت PostgreSQL تطبیق دهید.
3. فقط پس از تعیین اینکه DDL کاملاً rollback شده یا کاملاً commit شده، وضعیت ledger را با review دو نفره reconcile کنید. اجرای blind `DELETE` یا تغییر status ممنوع است.
4. rollback دستی فقط با `drizzle/pending/0050_kiv_foundation.down.sql` و پس از export/retention review مجاز است؛ SQL rollback وقتی هر یک از جدول‌های KIV داده داشته باشد عمداً exception می‌دهد.
5. down migration ledger را پاک نمی‌کند. پس از rollback، runner schema ناقص را تشخیص داده و apply نمی‌کند؛ reconcile ledger باید دستی و ثبت‌شده باشد.

## ترتیب و scope

- Platform: migrationهای journal تا `0042`، سپس migration Platform `0043` فقط پس از تأیید و ثبت رسمی آن.
- KIV: روی دیتابیس خصوصی مجزای KIV، migration یک‌بارهٔ `0043_kiv_foundation` پیش از هر فعال‌سازی؛ مستقل از شماره/توالی journal Platform.
- Capture، inference، artifact read/review workflow و تصمیم خودکار با اجرای migration فعال نمی‌شوند. Capture همچنان opt-in است و تصمیم هویتی فقط انسانی است.
- تمام اجرای این مأموریت محدود به PostgreSQL موقت/sandbox بوده است؛ Production ممنوع بوده و دست‌نخورده مانده است.
