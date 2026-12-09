# برنامه انتقال کنترل‌شده Karixo به گردو

> **سند تاریخی (فاز تصمیم‌گیری پیش از Runflare):** سکوی نهایی **Runflare** است؛ برای استقرار فعلی [راهنمای Runflare](RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند، دستور فعلی نیستند.



**اجازه استقرار Staging هدف، خرید، اتصال حساب، Production و DNS جداگانه است. این سند دستور خودکار Cutover نیست.**

## ۱. پیش‌شرط و موجودی

- مالک، اپ/محیط Gerdoo آزمایشی مجاز، دامنه یا hostname موقت، پنجره و rollback owner را تعیین کند؛ هیچ دسترسی Production در job آزمایشی نباشد. ثبت موجودی فقط غیرحساس: نسخه و تعداد ردیف DB/اندازه، تعداد فایل در هر باکت/حجم، DNS و webhook های فعلی، نسخه انتشار، فهرست نام Secret و مالک آن‌ها. مقدار کلیدها در پنل یا secret store، نه در Git، چت یا log.
- از گردو **کتبی**: HA، failure domain، SLA، TLS داخلی/CA، `pg_trgm`، سقف connection، ارتقا، مدت بازیابی، WAL/PITR تا timestamp، restore بدون overwrite، هزینه و امکان export. بدون تمرین RPO≤۵ دقیقه و RTO≤۱ ساعت، انتقال DB متوقف و مبدأ حفظ شود. اطلاعات عمومی یا بکاپ روزانه مدرک این SLA نیست.
- مالک Storage، باکت آزمایشی Gerdoo در صورت احراز قابلیت به‌همراه IAM بدون حذف، CORS برای origin آزمایشی، Versioning، سقف egress و امکان checksum را فراهم کند. مقصد بکاپ مستقل با عدم مجوز حذف، آزمایش Object Lock/Versioning؛ NetNegar با لیست مسئولان، Sentry پروژه staging جدا، ClamAV خصوصی و شبکه خروجی برای پیامک/درگاه sandbox. سرویس فعلی به‌صورت fail-closed حفظ می‌شود؛ قرارداد و سمت PSP باید قبل از اجازه پول واقعی آزموده شوند.

## ۲. انتشار Staging

1. با [Dockerfile](../Dockerfile) target های `web`, `worker`, `release` را از یک SHA بسازید و digest آن‌ها را ثبت کنید. تنها build arg های عمومی (`RELEASE_SHA`, `NEXT_PUBLIC_SITE_URL`, DSN عمومی اختیاری و origin آپلود) به build تزریق شوند. داده و DSN تولید در build نیست. Web روی `8080` / Worker بدون پورت؛ Staging نیز `CONTEXT=production` تا dev-auth باز نشود. Site URL هر محیط در زمان build برای آن محیط تنظیم شود.
2. نقش‌های مستقل `migration`, `web`, `worker`, `backup/export` با حداقل grant و بدون superuser؛ `karixo_ops.managed_target` به‌صورت مستقل و مطابق [راه‌اندازی staging مالک](OWNER-STAGING-SETUP.md) enroll شود. نام اپ و محیط را دستی تطبیق دهید. Worker برای صف/receipt/heartbeat فقط grant لازم؛ Web برای heartbeat فقط SELECT، برای intent SELECT/INSERT/UPDATE، و برای خواندن ledger SELECT مستقل. برای RLS پیام و اعلان، grant/policy نامحدود به نقش‌های عمومی ندهید؛ گروه `karixo_backend_api` را با NOLOGIN/NOBYPASSRLS فقط برای Web ایجاد کنید و [SQL اختصاصی](../deploy/runflare/server-rls.sql) را بعد از بررسی پیش‌شرط و فقط توسط مالک جدول اجرا کنید. الگوی Runtime با دادهٔ مصنوعی بررسی شود.
3. snapshot و تمرین restore اولیه؛ در release job خصوصی از همان SHA، ابتدا `node scripts/release-runflare.mjs --check` (فقط خواندنی) با credential مناسب، سپس پس از بازبینی `node scripts/release-runflare.mjs` با `MIGRATION_DATABASE_URL` و تأیید job. مهاجرت قفل advisory و کنترل checksum/ledger دارد. بررسی کاندیداهای schema/index/RBAC از [راهنمای قبلی](schema-rbac-release-fa.md) جداگانه با dry-run و مجوز؛ خودکار اجرا نمی‌شوند. build و start DDL اجرا نمی‌کنند.
4. نام فایل KIV به `0050_kiv_foundation.*` منتقل شده؛ SQL و شناسه ledger مستقل `0043_kiv_foundation` تغییر نکرده‌اند. Platform `0043_platform_schema_health` هنوز pending است. فقط `0051_release_jobs` و `0052_direct_upload_intents` به انتهای journal فعال افزوده شده‌اند. `0028` تاریخ legacy نامرتب دارد، runner از ترتیب journal و tag استفاده می‌کند؛ تغییر تاریخ ثبت‌شده پیش از بررسی دیتابیس موجود ممنوع.
5. Web و Worker را روی digest ثبت‌شده بالا بیاورید؛ `/api/health` و heartbeat، Storage و scanner را بررسی کنید. با worker target صحیح `npm run worker -- enqueue-probe probe:staging001` و دوباره همان فرمان: فقط یک receipt؛ سپس قطع Worker در staging، ازکارافتادن heartbeat، استقرار دوباره و تطبیق شناسه. تست مالی/پیام واقعی فقط sandbox/گیرنده از پیش مجاز.

## ۳. Sync آزمایشی و شمارش مستقل

- روی داده مصنوعی ابتدا export رکورد `stored_files`: `id, owner_user_id, bucket, object_key, visibility, byte_size, content_type` و تمام روابط مرجع (پیام/پرونده/آواتار/نمونه‌کار/درخواست) را همراه checksum بایت ثبت کنید؛ manifest خصوصی و بدون signed URL یا credential. مقصد را با فهرست و خواندن واقعی بایت‌ها دوباره بسازید و تعداد، جمع حجم، SHA-256 هر `id` و ACL را قبل و بعد تطبیق دهید؛ ETag چندبخشی معادل SHA-256 نیست.
- برای مقایسهٔ دو manifest مستقل: `node scripts/compare-file-manifests.mjs source.json destination.json`؛ خروجی فقط آمار است. این ابزار نه جمع‌آوری بایت از Provider انجام می‌دهد نه به دیتابیس یا باکت دست می‌زند؛ روابط مرجع و ACL منبع باید جداگانه از مسیر کاربر آزموده شوند.
- مقصد نسخه staging هرگز نویسنده هم‌زمان روی مبدأ نیست. کپی فایل نباید به معنی تغییر مرجع باشد. برای فایل تاریخی، نگاشت همان شناسه و logical key به locator جدید به همراه migration کنترل‌شده روابط URL قدیمی هنوز به کار اجرایی نیاز دارد؛ تا آن زمان خواندن سابق فعال و فایل‌ها دست‌نخورده باقی می‌مانند. dry-run باید مورد تکراری، صفر بایت، URL تاریخی بدون metadata، خطای ACL و checksum ناقص را جدا لیست کند. فعال‌سازی مستقیم فایل فقط پس از پذیرش CORS، quarantine و scanner واقعی.

## ۴. Cutover و Rollback

- release owner پس از [ماتریس سبز](production-acceptance-tests-fa.md)، تأیید کتبی DB recovery، sign-off مالی و هماهنگی مالک DNS، manifest نهایی، digest پیشین/جدید، DNS و TTL ثبت کند. DNS قبلی را در پنل حفظ کنید؛ انتقال registrar لازم نیست.
- Freeze نوشتن در مبدأ، توقف Worker مبدأ و صف‌های مربوط، ثبت آخرین timestamp/LSN و بازه callback، Sync نهایی و محاسبه checksum/تعداد، replay امن و مغایرت‌گیری مستقل. Smoke فقط‌خواندنی مقصد؛ سپس تغییر DNS فقط با تأیید مالک؛ پس از بررسی مسیرها از داخل/خارج و تأیید تیم، فقط مقصد را writable کنید. مبدأ Read-only بماند.
- **قبل از اولین نوشتن مقصد:** می‌توان DNS و Web را به مبدأ بازگرداند، مشروط به کنترل callback/TTL؛ DB جدید و فایل‌ها حذف نشوند. **پس از اولین نوشتن:** DNS را کورکورانه برنگردانید. نوشتن را freeze کنید، ledger و callback و فایل‌های جدید را جدا reconcile کنید، مسیر reverse sync آزموده و مالک تأیید کند. برای rollback برنامه بعد از ورود فایل Arvan، نسخه‌ای انتخاب کنید که namespace و reader فعال S3 و قواعد حریم خصوصی را بفهمد؛ rollback به نسخه فاقد این قواعد ممنوع.
- معیار توقف: شکست ACL، ذخیره یا checksum، drift ledger/RBAC، مغایرت مالی، نبود بکاپ قابل بازیابی، صف گم‌شده یا عبور از آستانه‌های latency/error. حذف مبدأ، باکت و نسخه‌های قدیمی خارج از این دستور و نیازمند تأیید کتبی جدا است.
