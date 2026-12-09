# چک‌لیست امنیت انتشار کاریکسو

**گیت انتشار:** مشتری نباید از allowlist وارد KYC شود. در staging مجاز، ورود OTP عادی، پاسخ ۴۰۴ صفحه/مسیر KYC و عدم درج proof را آزمون کنید؛ کد ملی عمومی نباید خوانده یا ذخیره شود. دربارهٔ سوابق تاریخی بدون تصمیم retention/مالک عملیات حذف انجام ندهید. [یافته‌ها و گیت انتشار](release-handoff-fa.md).

> **سند تاریخی (فاز تصمیم‌گیری پیش از Runflare):** سکوی نهایی **Runflare** است؛ برای استقرار فعلی [راهنمای Runflare](RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند، دستور فعلی نیستند.



وضعیت «در کد» معادل «تأیید روی گردو» نیست. مدرک هر کنترل با SHA، زمان UTC، نام محیط، آزمون منفی و نتیجه بدون Secret ثبت شود.

| کنترل | پیاده‌سازی/شرط بررسی |
|---|---|
| مسیر و اعتبار TLS | DB رمزگذاری‌شده با CA و hostname معتبر؛ URI دورزننده و `rejectUnauthorized:false` در runtime حذف. پورت DB فقط شبکه خصوصی؛ Origin edge با گواهی واقعی و اتصال HTTPS سرتاسری. mismatch و عدم اعتماد locally رد شده؛ Gerdoo نامعلوم. |
| نقش‌ها و DDL | Release-only migration با قفل و endpoint/marker؛ توقف DDL auth در حالت Gerdoo و آزمایش غیرمالک. نقش Web نه superuser نه مالک و نه عضو DDL؛ Worker و Backup مستقل. تغییر grant و سیاست RLS از job operator؛ هیچ `authenticated` یا `anon` عضو گروه backend نباشد. |
| فایل خصوصی | API auth و RBAC، باکت خصوصی، ۶۰ ثانیه، no-store/no-referrer، no DELETE از سرور. آزمون منفی مالک دیگر و Staff بدون مجوز، روش قدیمی هم جدا، مسیر فایل عمومی فقط تصاویر پروفایل/نمونه‌کار. IAM ذخیره‌سازی S3، signed URL، Versioning، scanner update و CORS پلن واقعی لازم است. |
| آپلود | سقف بدنه و هم‌زمانی؛ magic/format + scanner؛ signed PUT قرنطینه و کنترل بایت/hash/MIME. اتصال scanner فقط در شبکه خصوصی؛ unavailable مانع انتشار. عدم تبدیل فایل قرنطینه به URL قابل دانلود، no-auto-retry برای نتیجه مبهم. EICAR و چند MIME ناسازگار با داده مصنوعی روی محیط مجاز. |
| Edge | DNS/Gerdoo HTTPS و WAF ابتدا Detection؛ verify کش فقط برای محتوای عمومی و bypass نشدن no-store. محدودیت بدنه و overhead multipart، آپلود مستقیم خارج CDN اپ. قواعد مستقل OTP، ثبت‌نام، login و پرداخت؛ تکیه بر subject/ACL و proxy مورداعتماد. callback را challenge/block/کش نکنید؛ واکنش block mode فقط پس از پذیرش. |
| احراز هویت | dev-auth/mock production غیرفعال؛ تست OTP و مرورگر واقعی HTTPS، recovery و Step-up. سشن/توکن به لاگ و Sentry نرود. Verify دامنه WebAuthn staging و prod جدا. KYC/KIV و تأیید شبا بدون سیاست/adapter مصوب و قرارداد واقعی فعال نشوند. |
| مشاهده‌پذیری | id درخواست API تولید سمت سرور؛ spoof نشود. Sentry allowlist برای release/trace/error class/minimal stack، بدون replay/chat/OTP/شماره ملی/شبا/body/header/signed URL. تست receipt واقعی Hamravesh با داده مصنوعی. لاگ ingress هم path حساس و query را ثبت نکند. |
| بکاپ/عملیات | token پایش، secret rotate، replica drain و failure: web، worker، DB، storage. سنجش alert واقعی از مسیر داخل و خارج. مقصد مستقل بکاپ، runtime بدون delete. |

راه‌اندازی آزمایشی نباید کلید واقعی Production، تخریب داده، DNS تغییر یافته یا فرستادن سند هویتی واقعی داشته باشد.
