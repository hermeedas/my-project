> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# ماتریس آزمون و شواهد — ۱۸ نوامبر ۲۰۲۶

برای وضعیت جاری گیت انتشار، آزمون‌های تازه و مراحل staging، [راهنمای تحویل](docs/release-handoff-fa.md) را ببینید. نتایج این جدول شواهد فاز بررسی قبل از patch هستند؛ برای نتایج تازه، از جمله رفع L10 و آزمایش PostgreSQL موقت، [ثبت سخت‌سازی محلی](docs/engineering-inventory/LOCAL_HARDENING.md) را ببینید.

وضعیت فقط `PASS`, `FAIL`, `BLOCKED`, `NOT_TESTED`؛ معیار دقیق در هر ردیف. محیط محلی Node 22.22.3 و npm 10.9.8، بدون فایل `.env.local`، DSN ساختگی روی loopback غیرقابل اتصال؛ هیچ اتصال واقعی اپ/provider یا تغییر پایگاه. [فهرست فایل‌های آزمون](docs/engineering-inventory/TEST_FILES.md) برای scope، نه نتیجهٔ خودکار.

| ID / لایه | اجرا و معیار | نتیجه |
|---|---|---|
| L01 ساخت | `npm ci --no-audit --no-fund`، ۵۷۳ بسته؛ `npm run typecheck` و `npm run lint`، خروج صفر | PASS |
| L02 build ایزوله | `NEXT_TELEMETRY_DISABLED=1` با DSN ساختگی loopback؛ `npm run build` Next 16.4.5، compile و TypeScript، ۲۱۸/۲۱۸ صفحات، Proxy. نبود خروجی SEO واقعی را نباید پنهان کرد. | PASS |
| L03 parser TLS | `node --test scripts/tests/managed-postgres.test.mjs`، ۳/۳ درباره صحت TLS config و رد overrideهای تحت آزمون و sanitation؛ آزمون hostname مؤثر تمام گزینه‌ها را پوشش نمی‌دهد | PASS |
| L04 ورود و محدودیت‌ها | تک‌اجرا با `node --import tsx src/tests/<suite>.test.ts`: `staff-password-auth` ۹۲/۹۲؛ `auth-entries` ۱۱۸/۱۱۸؛ `dev-mode-security` ۱۲/۱۲ | PASS |
| L05 قرارداد کد provider و مالی | `external-integrations` ۲۳/۲۳؛ `production-mock-payment` ۱۹/۱۹؛ `financial-payment-hardening` ۱۴/۱۴؛ `provider-truthfulness` خروج صفر؛ fixture/code checks فقط، نه تراکنش | PASS |
| L06 KIV و observability | `kiv-architecture` ۶۸/۶۸، `kiv-migration-runner` ۱۱/۱۱، `kiv-multipart` ۶/۶، `kiv-storage` ۹/۹، `observability` ۲۹/۲۹ و `public-fixture-exclusion` ۳۱/۳۱ | PASS |
| L07 HTTP Start و SIGTERM تازه | بدون فرایند سرور تازه برای این فاز؛ گزارش تاریخی را جایگزین نکنید | NOT_TESTED |
| L08 وابستگی بدون high | `npm audit --omit=dev --json` خروج ۱؛ ۵ high تولید. JSON کامل همه وابستگی‌ها ۱۲ high و ۱۰ moderate، اما فرمان مرکب در timeout متوقف شد و exit فرمان کامل جداگانه ثبت نشد. [امنیت](KARIXO_SECURITY_AUDIT.md) | FAIL |
| L09 رزرو با TZ=UTC | `booking-timezone`، ۸/۸، خروج صفر | PASS |
| L10 رزرو با TZ=Asia/Tehran | همان suite، ۷/۸، خروج ۱. assertion fallback برای TZ سرور UTC نوشته شده؛ در probe جدا zone نامعتبر `Invalid Date` برگرداند و خروجی suite slot گذشته را available نشان داد. zone معتبر Tehran همان تست گذشته را رد کرد. | FAIL |
| S01 API مثبت و منفی | برای هر گروه `API.md`: session واقعی، وظیفه مجاز/غیرمجاز، object owner و سایر نقش‌ها، بررسی تغییر DB و اینکه پاسخ/لاگ داده اضافه ندارد | BLOCKED |
| S02 Race و schema | PG ایزوله: درخواست همزمان رزرو، مصرف OTP، webhook و refund/payout همزمان، job lease و re-run پس از قطع؛ فقط یک ثبت معتبر/تراز و migration drift قابل تشخیص | BLOCKED |
| S03 مرورگر | Playwright ۸ spec در `e2e/`، کنترل ورود staff، سفارش، اعلانات/چت/نسخه قدیمی SW، شبکه واقعی CSP، a11y و موبایل؛ HTTP ۲۰۰ کافی نیست | BLOCKED |
| S04 فایل و چت | MinIO KIV و app جدا؛ چک checksum، clean/quarantine/private، signed URL/expiry، block و revoke/catch-up بعد از restart، صفر افشای بین مشتری‌ها | BLOCKED |
| S05 مالی و قرارداد provider | sandbox مجاز OTP/درگاه/KYC/بانک، mismatch مبلغ/واحد، refund partial/full، payout maker-checker، تطبیق statement؛ بدون پول/PII واقعی | BLOCKED |
| S06 شبکه و provider + egress | مسیر Gerdoo، allowlist و TLS، WSS idle/reconnect، اثر WAF، failover و observed egress مجاز؛ هیچ تماس foreign runtime | BLOCKED |
| S07 backup و ظرفیت | restore مستقل با مانده و اشیای درست و اهداف RPO/RTO؛ k6 سناریوهای ۲–۳× بدون provider واقعی؛ [گزارش بار](KARIXO_LOAD_TEST_REPORT.md) | BLOCKED |

`npm test` کامل با runner دارای seed/تغییر DB و نیاز `.env.local` اجرا نشد؛ فقط روی DB disposable با manifest و نگهبان هدف مجاز پس از تصویب. برای evidence هر اجرا: checksum artifact، شاخه/diff، timestamp UTC، محیط، اندازه داده ساختگی، command بدون راز، exit code و assertion/metric پالایش‌شده؛ output حضور یک فایل یا پاسخ ۲۰۰ به‌تنهایی acceptance نیست.

## به‌روزرسانی پذیرش محلی — ۱۸ نوامبر ۲۰۲۶

این نتایج ستون‌های تاریخی را جایگزین نمی‌کنند. دستورها و حدود آزمون در [گزارش پذیرش فنی محلی](docs/local-acceptance-fa.md) آمده‌اند.

| محیط/سناریو | نتیجه |
|---|---|
| PostgreSQL 17.11 با journal فعال | **۷۰/۷۲**؛ صحت ایندکس‌های FK و آینهٔ RBAC بازند. |
| PostgreSQL 17.11 با candidate و RBAC محلی | **۷۲/۷۲**؛ بدون ارتقای journal فعال. |
| سناریوهای یکپارچهٔ disposable و آزمون‌های مستقل | **۱۰/۱۰** و **۳۸/۳۸**. |
| Chromium روی نسخهٔ ساخته‌شده | **۲۸/۲۸**؛ شامل WebAuthn با عامل مجازی، TOTP، چت REST، پرداخت آزمایشی و دسترس‌پذیری. |
| بازیابی و بار | بازپخش WAL قبل و بعد از حذف فایل در مخزن شبیه‌ساز؛ ۴۰۰/۴۰۰ خواندن HTTP روی loopback، نه آزمون ظرفیت staging. |
| ممیزی وابستگی | صفر یافتهٔ production در اجرای جدید؛ ۴ یافتهٔ متوسط در ابزار توسعه. |

ستون‌های S01–S07 برای **محیط هدف** همچنان بازند؛ به‌ویژه staging مصوب، MinIO و WSS واقعی، Firefox/WebKit، RPO/RTO، ظرفیت و قراردادهای عملیاتی. از آزمون محلی آمادگی تولید استنباط نمی‌شود.

**پذیرش اختصاصی چت:** [ممیزی و نتیجهٔ آزمون چت](docs/chat-audit-fa.md) شامل ارسال اتمیک، رسید خواندن، صفحه‌بندی، جلوگیری از حذف تاریخچهٔ مشترک، تیکت پشتیبانی و مانور بازیابی در محیط محلی است. برای تغییرات پس از این ممیزی و گیت انتشار، [پذیرش توسعهٔ چت](docs/chat-release-verification-fa.md) را ببینید.
