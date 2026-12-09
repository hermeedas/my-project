# معماری مقصد Production کاریکسو — گردو کلاد

> **سند تاریخی (فاز تصمیم‌گیری پیش از Runflare):** سکوی نهایی **Runflare** است؛ برای استقرار فعلی [راهنمای Runflare](RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند، دستور فعلی نیستند.



**وضعیت: آماده‌سازی در مخزن؛ استقرار واقعی و Cutover انجام نشده‌اند.** معماری زیر جایگزین پیشنهاد قدیمی خرید سرویس برای این انتقال است. پیامک و درگاه فعلی حفظ می‌شوند. هیچ حساب یا سرویس جدیدی خریداری یا متصل نشده است.

```mermaid
flowchart LR
  U[مرورگر] --> E[DNS / TLS / edge واجد شرایط]
  E -->|HTTPS تا Origin| W[Gerdoo Web replicas]
  U -->|PUT کوتاه به قرنطینه| A[S3 خصوصی واجد شرایط؛ اولویت Gerdoo]
  W -->|TLS تأییدشده| P[(Gerdoo PostgreSQL)]
  W -->|سنجش فایل و انتشار| A
  W --> C[ClamAV شبکه خصوصی]
  R[Release job خصوصی] -->|نقش Migration و قفل| P
  B[Worker خصوصی همان SHA] -->|SQL و heartbeat| P
  J[Backup runner مستقل از Web] --> P
  J --> A
  J -->|فقط رمزگذاری‌شده| L[بکاپ در حساب و مقصد مستقل]
  N[NetNegar] -->|پایش از داخل و خارج| E
  W -->|رویداد پالایش‌شده| S[Hamravesh Sentry]
  W -->|اتصال فعلی| X[پیامک و درگاه]
```

- **محیط‌ها:** Staging و Production با DB، باکت، نقش، Secret، دامنه و marker متفاوت. Web و Worker در همان اپ و همان محیط؛ build از یک commit، digest های جداگانه بر اساس target. Worker هیچ ingress ندارد. حداقل دو Web پس از احراز ظرفیت و امکان کنترل rollout؛ افزونگی خود PostgreSQL جداگانه اثبات می‌شود. `DATABASE_POOL_MAX` در هر فرایند وب (پیش‌فرض ۱۰)، Worker یک، و برای migration، Cron، backfill، backup و اتصال اپراتور رزرو جدا.
- **فایل‌ها:** باکت خصوصی جدا برای پروفایل، نمونه‌کار، چت، مدارک در صورت فعال‌بودن، و `request-attachments` برای حفظ قابلیت فعلی درخواست خدمات بدون درهم‌آمیختن ACL. برای تصاویر عمداً عمومی پروفایل/نمونه‌کار، باکت همچنان خصوصی است و API فقط نوع و رکورد مجاز را به لینک کوتاه تبدیل می‌کند. دانلود chat فقط از مسیر پیام و عضو گفتگو؛ اسناد فقط مالک یا Staff واجد مجوز و متصل به پروندهٔ ارسال‌شده. پیوست S3 درخواست: مالک و متخصص منتخب/دارای پیشنهاد یا مجاز به بازارِ همان درخواست. RBAC روی staging واقعی هنوز آزموده نشده است.
- **همزیستی:** آپلود S3 با `STORAGE_PROVIDER=s3` و `KARIXO_S3_*` پس از احراز قابلیت؛ namespace `s3/v1` از `arvan/v1` قدیمی جدا است. کلیدهای سابق همچنان از مسیر Supabase/پیوست سابق خوانده می‌شوند. این نسخه نگاشت انتقال دسته‌جمعی فایل‌های تاریخی را تغییر نمی‌دهد؛ حذف یا جایگزینی URL قدیمی ممنوع. MinIO نه سرویس اصلی است و نه مقصد جدید نوشتن. باکت S3 باید HTTPS واقعی، private ACL، IAM جداگانه محدود به باکت و کلیدهای بدون delete داشته باشد.
- **آپلود:** multipart سقف فعلی ۵ MiB تصویر/۱۰ MiB فایل؛ آداپتور S3 بررسی MIME/ساختار + ClamAV خصوصی را fail-closed می‌کند. مستقیم اختیاری برای پروفایل/نمونه‌کار/درخواست: احراز مجوز، SHA-256 و طول امضاشده، PUT شصت‌ثانیه‌ای به قرنطینه، byte/hash/type و scan سمت سرور، سپس ثبت metadata. حالت نامطمئن خودکار بازنشر یا حذف نمی‌شود. CORS محدود به Origin واقعی در پنل باکت (نه `*`) و آزمون مرورگر اجباری. مسیر مستقیم چت/مدارک و ظرفیت بالاتر از سقف فعلی هنوز فعال نشده است.
- **صف:** جداول PostgreSQL، enqueue در transaction، dedupe، قفل `SKIP LOCKED`، retry محدود، dead-letter و requeue دستی. فقط `release_probe` و receipt دیتابیسی به Worker وصل‌اند. چت فعلاً پیام و اعلان صندوق را در همان transaction نگه می‌دارد؛ به عمد پرداخت/پیامک/تسویه یا پاکسازی موجود به Worker آزمایشی منتقل نشده‌اند. برای side effect بیرونی قبل از تغییر، idempotency قراردادی و reconciliation الزامی است. Cron [مستند گردو](https://docs.gerdoo.cloud/config/cron) کوتاه؛ هیچ cleanup مخرب در این کار فعال نشده است.
- **امنیت اتصال:** برای مسیر مدیریت‌شده مورد آزمون، TLS `verify-full`، CA معتبر و marker مستقل لازم است. در صورت پشتیبانی نکردن TLS تأییدشده در پلن خصوصی، قرارداد رسمی و راهکار مورد تأیید لازم است؛ به اینترنت عمومی یا حالت بدون اعتبارسنجی عقب‌نشینی نمی‌کنیم. در حالت گردو DDL ترمیمی auth اجرا نمی‌شود؛ schema و grant را job انتشار کنترل می‌کند.
- **پایش:** `/api/live` لایونس، `/api/health` آمادگی وب و SHA، `/api/health/dependencies` با Bearer فقط برای پایش مجاز شامل DB/S3 و heartbeat Worker همان SHA. HEAD باکت اثبات ACL یا DR نیست. UUID تولیدشده برای درخواست‌های API؛ لاگ Worker/backup ساختاریافته و بدون payload. ارسال Sentry خطا-only با allowlist، بدون Replay/Tracing خروجی و داده کاربر؛ Trace ID فقط اگر SDK مقدار معتبر بدهد. Correlation سرتاسری برای تمام گردش‌های محصول هنوز تأیید نشده است.
- **چت:** Modular Monolith، REST و polling فعلی با حد صفحه و ثبت `readAt` سرور، مالکیت و حذف شخصی روی schema کاندید. قرارداد انتشار همچنان آماده بودن ایندکس/RBAC و chat privacy را می‌سنجد. Redis یا سرویس WebSocket جدید در این معماری نیست.

مرجع عملیاتی: [برنامه مهاجرت](production-migration-plan-fa.md)، [بازیابی](backup-and-disaster-recovery-fa.md)، [امنیت](production-security-checklist-fa.md)، [پذیرش](production-acceptance-tests-fa.md).
