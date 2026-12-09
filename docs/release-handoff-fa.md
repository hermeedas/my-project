# تحویل مهندسی Karixo — مسیر انتشار ایمن

**وضعیت ممیزی مستقل:** Production No-Go؛ CI ایزوله از مجوز مالک برای staging، پرداخت/استعلام کنترل‌شده و restore واقعی مستقل است. [پیش‌شرط‌ها](FINAL-PRODUCTION-HANDOFF-FA.md).

> **تصمیم جاری:** [تحویل نهایی Production](FINAL-PRODUCTION-HANDOFF-FA.md) مرجع دروازهٔ انتشار و [راهنمای Runflare](RUNFLARE-DEPLOY-FA.md) سکوی مقصد است. نام Arvan/Liara/Gerdoo در دستورهای تاریخی، انتخاب یا تأیید خرید نیست.


**حکم این شاخه: آمادهٔ پذیرش کنترل‌شده روی staging ایزوله؛ انتشار عمومی هنوز No-Go.** این بسته هیچ پایگاه مدیریت‌شده‌ای را تغییر نمی‌دهد و کاندیدهای `drizzle/pending` را به دفتر فعال منتقل نمی‌کند.

## تغییرات مسیر ساخت و انتشار

- فرمان ساخت میزبانی‌شده `npm run build:hosted` است، نه اجرای DDL پیش از build. حالت preview/branch فقط artifact می‌سازد. فرایند `next build` به‌جای DSN واقعی، مسیر Unix socket تازه و خالی می‌گیرد، به متغیرهای خصوصی درگاه/پیامک/ذخیره‌سازی دسترسی ندارد و test auth و mock در bundle آن فعال نیستند. هیچ تنظیم/credential خاص میزبانی به فرایند build منتقل نمی‌شود؛ preview میزبانی‌شده به معنی staging تراکنشی نیست؛ برای runtime preview نباید رازها یا DSN تولید تعریف شوند. فایل‌های dotenv در checkout ساخت میزبانی‌شده رد می‌شوند.
- production قبل از build با اتصال TLS اعتبارسنجی‌شده و **تراکنش فقط‌خواندنی** بررسی می‌شود. نام/پورت، DB، نقش و marker مستقل باید تطبیق کنند؛ نقش superuser برای build/runtime پذیرفته نیست. قفل بررسی با مهاجرت مدیریت‌شده تداخل نمی‌کند و در صورت اجرای آن، ادامهٔ build رد می‌شود. `DATABASE_SSL=verify-full` نام میزبان یا IP پین‌شده را در گواهی بررسی می‌کند. فرایند build حتی پس از عبور از preflight به DB واقعی وصل نمی‌شود.
- گیت، دفتر فعال، markerهای ناقص یا checksum ناسازگار، تعریف/اعتبار ایندکس‌ها، آینهٔ RBAC و ساختار privacy را بررسی می‌کند. با فعال‌بودن سهمیه یا WSS، جدول سهمیه یا publication نیز الزام است. `legacyEntriesUnverified` تعداد tagهای قدیمی بدون checksum مدیریت‌شده است و باید جداگانه با catalog مصوب مقایسه شود. گذشتن از این مرحله **تأیید رفتار نقش runtime، سامانهٔ پیام زنده، پرداخت، پشتیبان یا ظرفیت نیست**.
- کلاینت WSS و CSP یک parser مشترک دارند. فقط وقتی realtime روشن است و origin امن، بدون مسیر اضافه، credential یا wildcard دارد، همان `wss://host[:port]` به `connect-src` اضافه می‌شود. این اصلاح، مانع سمت مرورگر را برمی‌دارد؛ publication و سرور میزبانی‌شده همچنان نیازمند پذیرش‌اند.
- workflow کاندید، در صورت فعال‌بودن در GitHub، بدون راز یا دادهٔ تولید lint/typecheck/قرارداد، ساخت آفلاین، PostgreSQL ایزوله و recovery، و Chromium/Firefox/WebKit را در jobهای جدا اجرا می‌کند. ثبت workflow در مخزن به معنی اجرای موفق CI نیست.

### هشدار migration 0061 روی دیتابیس دارای داده

`0061_schema_health_indexes` سه ایندکس فعال برای `settlements.approved_by`، `slot_reservations.specialist_id` و `bookings.user_id` اضافه می‌کند. ساخت عادی `CREATE INDEX` می‌تواند هنگام ساخت، نوشتن روی هر جدول را متوقف کند؛ موفقیت روی DB خالی یا merge مجوز اجرای آن روی production نیست. مالک و DBA باید اندازهٔ جدول، فضای دیسک، قفل‌ها، backup و پنجرهٔ تغییر را پیش از apply بررسی کنند. اگر لازم است، ابتدا همان تعریف‌ها را جداگانه با `CREATE INDEX CONCURRENTLY` خارج از transaction روی مقصد تأییدشده بسازند و تعریف و وضعیت `valid/ready/live` را کنترل کنند. خود migration پیش و پس از ساخت، برخورد نام و تعریف/اعتبار را بررسی می‌کند و ایندکس موجود را حذف یا تعویض نمی‌کند؛ توقف یا marker ناقص نیازمند بررسی است، نه retry کور. patch مستقل `0043_platform_schema_health` همچنان خارج از journal است و شامل ایندکس‌های دیگری نیز هست.

در Web روی Runflare، `WEB_AUTHN_ORIGIN`، `WEB_AUTHN_RP_ID`، `NEXT_PUBLIC_SITE_URL`، `AUTH_PASSWORD_PEPPER` و `OTP_HMAC_SECRET` باید در runtime مطابق نمونهٔ محیط و الزامات `check-managed-auth` تنظیم شوند؛ startup نامعتبر را رد می‌کند. origin برای preview مستقر نیز باید پیکربندی شود و از Host درخواست استخراج نمی‌شود.

## ترتیب کار برای مالک محیط

| گام | عملیات | معیار توقف/پذیرش |
|---|---|---|
| ۱ | staging خصوصی با دادهٔ مصنوعی، CA معتبر، نقش runtime محدود و enrollment مستقل طبق [راه‌اندازی staging مالک](OWNER-STAGING-SETUP.md) آماده شود. | DSN یا نقش مشترک با تولید، TLS بدون اعتبارسنجی، یا marker نامعتبر ⇒ توقف. به نقش runtime فقط `USAGE` روی `karixo_ops` و `SELECT` روی marker لازم اعطا شود، نه اختیار تغییر marker. خود مجوزهای برنامه جدا بررسی شوند. |
| ۲ | `npm run migrate:managed:check` و `npm run sync:rbac -- --check --managed` با نقش‌های مصوب. اختلاف‌ها، retention، ظرفیت اجرای DDL هم‌زمان و snapshot قبل از تغییر مرور شوند. | اختلاف ناشناخته، ایندکس همنام اشتباه، ledger ناقص یا `review_required` ⇒ توقف، نه بازنویسی خودکار. جزئیات ایندکس و RBAC در همان سند را ببینید. |
| ۳ | بعد از مجوز مالک، دستورهای اصلاحی فقط روی staging؛ کاندید platform/chat با برنامهٔ مرحله‌ای و no-op down. `0043_kiv_foundation` و shadow مالی جدا و در این مسیر اجرا نشوند. | catalog مرحلهٔ بعد باید نتیجه را تأیید کند؛ نام‌های همنام جای تعریف واقعی را نمی‌گیرند. |
| ۴ | با همان config runtime و `CONTEXT=production`، `npm run build:hosted -- --check` اجرا شود؛ این فرمان build یا DDL نمی‌زند. Deploy عادی فقط پس از نتیجهٔ سبز و بازبینی legacy ledger. | `issues: []` لازم است، کافی نیست. `npm run build` به‌تنهایی گیت انتشار نیست؛ مسیر انتشار `node scripts/release-runflare.mjs` است. |
| ۵ | پذیرش واقعی روی staging: RLS و حساب غیرعضو، WebAuthn و تداوم کلیدها، قطع و اتصال چند replica، MinIO خصوصی و بازیابی سازگار DB/bucket، مرورگرهای واقعی، پایش و rollback. | شواهد عددی برای بار و بازیابی ثبت شوند؛ به جای آن از سنجهٔ localhost به‌عنوان SLA استفاده نشود. مسیر مالی واقعی تا تأیید تطبیق مستقل بسته بماند؛ حذف برای همه بدون سیاست مدرک/مجوز فعال نشود. |

### بازگشت

بازگشت build به نسخه‌ای که داخل build مهاجرت می‌زند توصیه نمی‌شود. روی staging جداسازی preflight و اعمال migration را حفظ کنید؛ در صورت وقفه، deploy را متوقف کنید و marker ناقص را دستی کامل یا پاک نکنید. راهکار rollback حفظ جداول حریم خصوصی، اشیای MinIO و شواهد رزرو است، نه اجرای down مخرب یا بازگشت به باینری بدون فیلتر حریم. راهنمای تکمیلی: [چت، اتصال زنده و ذخیره‌سازی](realtime-storage-hardening-fa.md).

## شواهد محلی این تحویل

- ساخت میزبانی‌شدهٔ ایزوله با DSN ساختگی تزریق‌شده و بدون مصرف آن: **۲۱۸/۲۱۸** صفحه. lint، typecheck و **۵۴/۵۴** آزمون متمرکز موفق. ممیزی وابستگی‌های production در این اجرا یافته‌ای گزارش نکرد.
- PostgreSQL **۱۸٫۴** یک‌بارمصرف: **۷۲/۷۲** کاندید و **۱۰/۱۰** سناریوی یکپارچه. گیت catalog اختلاف RBAC، حذف موقت ایندکس، نبود publication و اجرای خارج از تراکنش فقط‌خواندنی را رد کرد. مانور TLS جداگانه، رد CA نامعتبر و marker نادرست و عدم ایجاد دفتر مهاجرت را تأیید کرد.
- مانور WAL مصنوعی مجدداً دو نقطهٔ بازیابی، بایت دقیق فایل و مجوز پس از restore را تأیید کرد. این مانور RPO/RTO مدیریت‌شده یا bucket واقعی را اندازه نمی‌گیرد.
- Chromium روی build واقعی برنامه **۳۰/۳۰** موفق، با یک skip عمدیِ پروب بار. Firefox/WebKit و اجرای CI میزبانی‌شده در این محیط تأیید نشده‌اند.

### بازآزمایی مرورگرهای GitHub

Firefox ورود یک polyfill مربوط به Node به بستهٔ مرورگر را با خطای CSP آشکار کرد؛ کد redirect از رمزنگاری سرور جدا شد و وجود polyfill VM به شکست build در CI تبدیل شد، بدون افزودن `unsafe-eval`. WebKit روی loopback HTTP کوکی `Secure` و بارگذاری مواردی از UI را نپذیرفت؛ مسیر تست Firefox/WebKit اکنون HTTPS واقعی روی proxy محلی با گواهی موقت دارد. برنامه همچنان کوکی `Secure` صادر می‌کند. در این مسیر، استثنای گواهی فقط برای workspace یک‌بارمصرف است و service worker به دلیل محدودیت اعتماد گواهی در Playwright مسدود می‌ماند؛ سناریوی Chromium استاندارد و قرارداد مستقل worker آن را جدا پوشش می‌دهند. اجرای [پیشین GitHub](https://github.com/brainindezak/karixo-platform/actions/runs/44518145667) Chromium **۳۰** و WebKit **۲۳** آزمون موفق داشت؛ Firefox سابقهٔ اجرای سبز و یک ناپایداری navigation داشته، پس نتیجهٔ workflow جاریِ commit انتشار ملاک نهایی است.
