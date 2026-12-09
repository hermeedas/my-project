> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# برنامه انتقال داده و migration — اجرا نشده

### شرط‌های قبل از اجرا

- DB مبدأ ← catalog نسخه، collation/timezone، امتدادها، extensions، schema/owners/ACL/RLS، publication/triggers/sequences، journal ۴۳تایی و checksum همه SQLها؛ FKهای نامعتبر، orphan، اندازۀ WAL/دیسک، خط مبنا مالی و manifest اشیا. این فهرست از محیط مجاز و با گزارش بی‌داده حساس جمع شود. KIV منبع جدا با `scripts/migrate-kiv.ts` و role/DSN جدا. `0043_platform_schema_health` و `0043_kiv_foundation` به یک ledger نروند؛ فایل down مجوز اجرای حذف نیست.
- runner managed اکنون overrideهای DSN را رد می‌کند و marker/checksum برای اجرای تازه دارد؛ precheck با قفل اشتراکی انجام می‌شود. این کنترل سوابق legacy را retroactive تأیید نمی‌کند؛ ثبت مستقل نام/پورت و شناسهٔ DB طبق [راه‌اندازی staging مالک](docs/OWNER-STAGING-SETUP.md)، catalog diff و تأیید عملی workflow روی مقصد هدف همچنان لازم‌اند. پس از current شدن schema، precheck وضع workflow و شمار انحراف را read-only گزارش می‌کند؛ exit صفر به‌تنهایی gate نیست. TLS با CA و hostname و connect روی direct/session؛ transaction pool برای lock سراسری و `SET` مناسب نیست. role web بدون DDL؛ اجرای lazy DDL و legacy migration در window غیرفعال/مهار شود. [ثبت و محدودیت آزمون محلی](docs/engineering-inventory/LOCAL_HARDENING.md).
- [مستندات DB](https://docs.gerdoo.cloud/data/databases): اجرای دستور پنل تا ۶۰ ثانیه؛ cron تا ۵ دقیقه. migration/restore بلند با job خصوصی کنترل‌شده و زمان/وقفه/هشدار روشن بعد از تصویب. **هرگز در build/start**. روش rollback قبل از هر release تعیین شود.

### rehearsal → انتقال مجاز

| گام | اجرا پس از تصویب | Gate و برگشت |
|---|---|---|
| ۱ خط مبنا | پروژه staging ایزوله، dummy/sandbox، backup مستقل و restore قابل تکرار؛ مقایسه schema diff با محیط مرجع | اختلاف نسخه یا privilege → توقف؛ هیچ اتصال تولید بدون مجوز. |
| ۲ Expand | add-only: جداول/ستون nullable/قید NOT VALID مناسب، indexes با کنترل lock، alias شهرهای قدیم؛ schema سازگار با N/N−1. migration اتمیک در صورت امکان؛ DDL غیراتمیک step ledger و recovery قابل تست | خالی/نیمه‌تمام/پیش‌رفته/نسخه تکراری باید رفتار ثابت داشته باشند. از reapply کور یا `down` به‌عنوان rollback خودکار استفاده نشود. |
| ۳ Backfill | batch checkpoint، bounded locks، progress و idempotency، compare-and-set؛ در حالت managed، workflow روی همان اتصال قفل‌شده، اتمیک است و اجرای بدون تغییر timestamp را دست نمی‌زند؛ handler قدیمی خارج از این قفل است. ارزیابی logical replication فقط با صلاحیت و نسخه/permission/WAL؛ در غیر این صورت انتقال یک‌مرحله‌ای با freeze و اندازه‌گیری زمان | row count/hash نمونه per table، قیدها/مانده/sequence/time، orphan صفر و pagination/SEO درست. |
| ۴ فایل و KIV | copy idempotent از فهرست `storedFiles`/منبع و reconcile اختلاف؛ manifest `file_id/key/version/size/hash/mime/visibility`، metadata/ACL/retention و scan؛ KIV الگوریتم/کلید و مسیر مستقل | شمارش کامل، hash و اندازه به ازای شیء، checksum multipart با مقایسه محتوای واقعی نه ETag، تست private/forbidden/expired و rollback manifest. |
| ۵ Freeze و cutover | فقط با مجوز؛ quiesce writers/jobهای قدیم، snapshot/watermark، انتقال delta، validate read-only، سپس فعال کردن **یک نویسنده**. rollback artifact اگر schema سازگار؛ DB مبدأ read-only و retention حفاظت‌شده | قبل از نوشتن مقصد بازگشت مسیریابی ممکن؛ بعد از نوشتن مقصد بازگشت فقط با freeze، replay/tail تأییدشده و تراز مالی؛ در غیر این صورت forward fix، نه بازکردن دو writer. |
| ۶ Contract | پس از دوره rollback مصوب، گزارش egress و restore، نظارت، قرارداد و اجازه مالک؛ حذف SQLهای موقت، سپس قطع legacy جداگانه | بدون شواهد و تایید نگهداری/حذف هیچ Supabase/Netlify/داده‌ای حذف نشود. |

جزئیات [DR](KARIXO_BACKUP_DR_PLAN.md) و [runbook](KARIXO_DEPLOYMENT_RUNBOOK.md). وضعیت اجرای PG واقعی `BLOCKED`؛ unit tests parser/runner معادل migration عملیاتی نیستند.
