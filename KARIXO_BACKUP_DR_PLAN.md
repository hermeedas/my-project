> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# پشتیبان و بازیابی — اهداف مشروط، بدون مانور گردو

هدف اولیه حوزه‌های حیاتی: **RPO ≤۵ دقیقه و RTO ≤۱ ساعت** فقط اگر WAL/PITR، زنجیره مستقل و بازیابی سرتاسری اثبات شوند. [مستند پشتیبان گردو](https://docs.gerdoo.cloud/data/backups) افزونه PG را روزانه حدود ۰۷:۰۰ تهران با ۷ نسخه روزانه/۴ هفتگی/۶ ماهانه شرح می‌دهد؛ پشتیبان روزانه ممکن است تا یک روز داده از دست بدهد و، به تنهایی، با RPO سازگار نیست. MinIO/RabbitMQ/volume پشتیبان خودکار ندارند و Redis restore پنلی ندارد. پشتیبان‌گیری به معنی قابلیت بازیابی، و restore پنلی به معنی restore ایزوله نیست.

| داده | طرح لایه عملیاتی و مستقل | اعتبارسنجی |
|---|---|---|
| PG اصلی | native snapshots + WAL/PITR تا نقطه مشخص فقط در صورت قرارداد و قابلیت واقعی؛ encrypted base backup/export مستقل، checksum و هشدار lag | آخرین نقطه محفوظ و recoverable، بازگشایی با read-only، constraints/sequence و تراز مالی |
| KIV و رمز | backup جدا، role و کلید مجزا و retention مبتنی بر consent/legal hold؛ کلید recoverable جدا از blob backup | restore کلیدهای نسخه‌دار و decrypt روی fixture بی‌هویت؛ بدون باز کردن دسترسی tenant |
| MinIO و audit | versioning/manifest/immutable copy مستقل داخل ایران، ACL/retention و وضعیت scan؛ صادرات پرونده‌های append-only | snapshot زمانی هماهنگ با metadata PG: checksum/میان‌برهای حذف/دانلود مجاز و نشدن لینک عمومی |
| تنظیمات و artifacts | نسخه release، infra config/flag/DNS zone/IAM و recovery codes سروری؛ رازها فقط با کانال break-glass کنترل‌شده | restore digest، آزمون rotation، امکان عملیات در از دست رفتن حساب اصلی؛ Redis و cache بازسازنده |

پیشنهاد نگهداری مستقل اولیه: ۷ روز روزانه، ۴ هفته، ۶ ماه (سقف برای داده حساس فقط بعد از تصویب حقوقی). storage در failure domain/حساب جدا داخل ایران، immutability و MFA، monitoring از نقطه مستقل، alert برای نرسیدن archive، ظرفیت، checksum و کلید ناکارآمد. اگر گردو WAL/export لازم نمی‌دهد، ابتدا امکان معماری خودمدیریت روی گردو و هزینه/ریسک را بررسی؛ تا اثبات، هدف `BLOCKED`، نه جایگزینی میزبان یا تخفیف هدف بدون مالک.

**مانور پیشنهادی** (فصلی و قبل از cutover): اعلام incident و زمان UTC، freeze همه writerهای مرتبط، بازیابی به مقصد ایزوله با دسترسی حداقلی؛ تست نقطه قبل/بعد، row/ledger/checksum، login و decrypt، اتصال PG/worker، ثبت مغایرت PSP و پایان پنجره replay، قبل از بازگشایی customer signoff. RPO = زمان اختلال منهای آخرین commit قابل بازیابی؛ RTO = اختلال تا خدمت درست و بازگشت نوشتن به‌صورت کنترل‌شده؛ زمان dump/import تنها شاخص نیست. نمونهٔ حذف اشتباه، خرابی volume، lost account و DB corruption را جدا ثبت کنید. هیچ بازیابی روی DB جاری در این فاز انجام نشد.

**شاهد محلی:** cold copy یک PostgreSQL مصنوعی روی Unix socket جدا راه افتاد؛ journal و دادهٔ نمونه تطبیق داشت. snapshot فیزیکی شناسهٔ عملیاتی را هم کپی کرد؛ ثبت شناسهٔ نو و رد شناسهٔ قبلی روی مقصد آزمایش شد. این شاهد RPO/RTO یا PITR گردو نیست. [جزئیات](docs/engineering-inventory/LOCAL_HARDENING.md).

**کنترل پیش از مانور:** [مقایسهٔ آفلاین artifact با manifest ازپیش‌تأییدشده](docs/backup-recovery.md#بررسی-آفلاین-سلامت-artifact-قبل-از-مانور) می‌تواند فایل خراب یا جاافتاده از فهرست را پیش از restore پیدا کند. موفقیت آن نه پوشش کامل را ثابت می‌کند و نه معیار زمان بازیابی یا صحت کارکرد را جایگزین می‌کند.

**شاهد جدید محلی:** [مانور مشترک PostgreSQL و فایل خصوصی ساختگی](docs/synthetic-recovery-drill-fa.md) بازیابی WAL را در دو نقطهٔ مستقل قبل/بعد از حذف اثبات کرد. فایل شبیه‌سازی شده و زمان و پوشش سرویس مدیریت‌شده سنجیده نشده‌اند؛ گیت عملیاتی پابرجاست.
