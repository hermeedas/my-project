# نتایج و گیت پذیرش Production کاریکسو

> **سند تاریخی (فاز تصمیم‌گیری پیش از Runflare):** سکوی نهایی **Runflare** است؛ برای استقرار فعلی [راهنمای Runflare](RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند، دستور فعلی نیستند.



## تصمیم انتشار

**No-Go برای Production و Cutover.** ابزارهای build/release و محیط آزمایش محلی اضافه شده‌اند. هیچ حساب Gerdoo/Arvan/Liara/NetNegar/Hamravesh، اعتبارنامه sandbox پیامک/PSP، DNS یا مقصد واقعی مجاز در دسترس نبود. Sandboxed fixtures صرفاً برای اثبات منطق کدند، نه شاهد SLA یا سرویس واقعی. نه پایگاه تولید تغییر کرده، نه DNS، نه داده یا سرویس قدیمی حذف شده است.

| گیت | شاهد محلی / مخزن | شرط پذیرش واقعی |
|---|---|---|
| Build/Deploy/Rollback | CI GitHub برای Node و build آفلاین، Docker target های سه‌گانه، guard نبود target/credential. Docker در sandbox محلی موجود نبود. | digest واقعی Web/Worker/Release روی همان environment، بازگشت به digest سازگار، احراز TLS و drain دو Web. |
| Migration و دسترسی | ledger فعال با دو migration افزایشی، قفل و marker؛ آزمون منفی cert/target/ledger؛ کاندیداهای schema/RBAC محلی. | دریافت grant/CA واقعی و preflight read-only با نقش Web، RBAC و اثر قفل روی اندازه واقعی، تائید کتبی HA/PITR. |
| ورود/OTP/Recovery/Staff | Chromium روی HTTPS محلی با کاربران و OTP آزمایشی و smoke Staff؛ یک مسیر passkey تحت HTTPS fixture و تست‌های نیازمند flag به‌صورت صریح skip می‌شوند. | گیرنده مجاز SMS، ورود و recovery و Step-up روی دامنه staging واقعی، rate/bounce در edge واقعی. |
| چت و فایل | REST/polling، وضعیت خواندن، مالکیت، رد غیرعضو و isolation account در suite؛ قرارداد امضا/نوع/طول/قرنطینه با داده مصنوعی. | مرورگر→S3 واجد شرایط، ACL و CORS، link expiry با ساعت واقعی، رد دانلود ناشناس و Staff، scanner با امضای به‌روز، hash/manifest و rollback پس از فایل جدید. |
| پرداخت | مسیر sandbox محلی با mock **فقط آزمایش** و سناریوهای idempotency/مالی جدا؛ پول واقعی خرج نشده. | PSP sandbox رسمی، callback تکراری، بررسی قرارداد موجود، گزارش مستقل PSP/بانک و تأیید شبا پیش از تسویه. |
| Worker | تست یک تراکنش enqueue، rollback، دو consumer، dedupe receipt، retry/backoff، dead-letter و دستی؛ صرفاً job نوع `release_probe`. | worker واقعی خصوصی، قطع و restart، heartbeat و هشدار، role مناسب؛ هیچ گردش SMS/پول به این worker وصل نیست. |
| بازیابی | بازیابی WAL/بایت و ACL در فیکسچر خصوصی PostgreSQL و اشیاء مصنوعی؛ با مقصد مستقل واقعی یا زمان بازیابی واقعی برابر نیست. | dump و فایل مستقل رمزگذاری‌شده، restore نقطه‌ای در مقصد ایزوله، حفظ grant و ACL و آزمون time boxes. |
| WAF، پایش و Sentry | allowlist scrub و ID سمت سرور در کد؛ تحویل هشدار واقعی اجرا نشده. | هر WAF ابتدا در حالت مشاهده، سقف body و callback، NetNegar هشدار از داخل/خارج، Sentry با payload مصنوعی و بدون Secret. |
| ۵۰ نشست | ۵۰ jar و سشن جدا برای **۲ حساب مصنوعی**، ۱۵۰ درخواست HTTPS سه مسیر Auth/Chat، **صفر خطا، P95 کل ۵۹۲٫۹ms**، حداکثر **۱۱ اتصال مشاهده‌شده** شامل اتصال نمونه‌بردار. بار chat جدا: ۷۲ درخواست/۲۴ هم‌زمان روی ۲۰٬۰۰۰ پیام، P95=۱۱۶۹٫۳ms. | **هدف کمتر از ۵۰۰ms هنوز محقق نشده.** اندازه‌گیری SLA، ۵۰ کاربر نماینده در Gerdoo، CPU/RAM چند replica، connection saturation، Storage و درخواست‌های بدون سرویس بیرونی جداگانه. نتیجه محلی برای تعیین پلن کافی نیست. |

برای پذیرش واقعی از [برنامه انتقال](production-migration-plan-fa.md)، [چک‌لیست امنیت](production-security-checklist-fa.md) و [طرح بازیابی](backup-and-disaster-recovery-fa.md) پیروی شود. تا رفع بلوکرها، مالک نباید برای DNS یا Cutover تأیید بدهد.

### شاهد اجرای کد `ac39bab`

- **محلی:** Lint و TypeScript موفق؛ قراردادها **۶۲/۶۲**؛ بررسی dependency تولید با `npm audit --omit=dev` بدون مورد گزارش‌شده؛ build آفلاین **۲۱۹ صفحه**. Chromium روی HTTPS **۲۹ موفق، ۳ skip** (دو آزمون بار جدا و یک Passkey در fixture HTTPS). PostgreSQL ایزوله **۱۱/۱۱** در integration و **۷۲/۷۲** suite کاندید؛ بازیابی آزمایشی WAL در دو نقطهٔ زمانی و تطبیق بایت فایل و مجوز چت موفق بود.
- **GitHub Actions:** [اجرای 44530202309 روی SHA کد](https://github.com/brainindezak/karixo-platform/actions/runs/44530202309): build هر سه Docker target و رد شروع بدون تنظیمات، job دیتابیس/بازیابی و Chromium/Firefox در بازبینی اولیه موفق‌اند. وضعیت نهایی هر job، از جمله WebKit، در همان اجرا مشخص است. Docker واقعی در CI ساخته شد، ولی هیچ container با credential در **Gerdoo** اجرا نشد.
- دسترس‌پذیری هدف **۹۹٫۹٪ ماهانه**، هدف عدم از دست رفتن رویداد و RPO/RTO هنوز SLA تأییدشده نیستند؛ آزمون queue فقط receipt داخلی `release_probe` را اثبات می‌کند. آزمون عملکرد، ارقام محیط محلی است و CPU/RAM/Storage گردو اندازه‌گیری نشده‌اند.

### اجرای قابل تکرار محلی

```sh
B="$PWD/node_modules/@embedded-postgres/linux-x64/native"
export LD_LIBRARY_PATH="$B/lib"
npm run lint
npm run typecheck
bash scripts/tests/run-local-hosted-check.sh "$B/bin"
bash scripts/tests/run-local-acceptance.sh "$B/bin" disposable
bash scripts/tests/run-local-acceptance.sh "$B/bin" candidate
bash scripts/tests/run-synthetic-recovery.sh "$B/bin"
KARIXO_E2E_TLS_PROBE=1 bash scripts/tests/run-local-acceptance.sh "$B/bin" browser chromium
KARIXO_E2E_TLS_PROBE=1 KARIXO_CHAT_LOAD_PROBE=1 bash scripts/tests/run-local-acceptance.sh "$B/bin" browser chromium
```

توقف‌های شناخته‌شدهٔ اجرای محلی در حین توسعه: آزمون‌های قدیمی تعداد tag را `43` حدس می‌زدند؛ بعد از migration افزایشی از journal خوانده می‌شود. آزمون dev-auth اتصال fixture را هم‌زمان با تغییر متغیرهای production ایجاد می‌کرد و guard TLS جدید به‌درستی آن را رد کرد؛ اکنون fixture از قبل با Unix socket بالا می‌آید و تست منفی TLS جداست. برای FKهای intent شاخص اضافه شد و مسیر دانلود از قرارداد استاندارد `Headers.get` استفاده می‌کند تا آزمون fixture با runtime هم‌راستا بماند. تاریخ `0028` legacy در journal جابه‌جا نشده است.
