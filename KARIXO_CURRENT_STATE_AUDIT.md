> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# ممیزی وضع موجود Karixo — فاز صفر

**۱۸ نوامبر ۲۰۲۶** · شاخه `arena/7b86d029-karixo-platform` · HEAD `ab97fd7aa1c579a7511f0fdf64c60fbf7946adf4` به‌علاوه ۱۸ فایل آماده‌سازی قبلی گردو. این گزارش وضعیت checkout است، نه اثبات وضعیت تولید. هیچ دسترسی عملیاتی برای مقایسه با پنل یا catalog واقعی استفاده نشد.

- [تمام مسیرها و متدهای صریح](docs/engineering-inventory/API.md): ۱۵۳ فایل، ۱۹۶ متد. guardهای ستون سوم سرنخ کدند، نه ماتریس مجوز اثبات‌شده؛ `src/proxy.ts` محافظ صفحه است، نه جایگزین مجوز شیء داخل API.
- [جداول، ستون‌ها، FK و شواهد DDL](docs/engineering-inventory/SCHEMA.md): ۸۲ تعریف `pgTable` و ۱۵۷ ارجاع شناسایی‌شده در Drizzle؛ DDL زمان اجرا و migration/pending جداگانه آمده‌اند. تعداد جداول نصب‌شده، drift و FKهای واقعی از این اعداد نتیجه نمی‌شوند.
- [نام متغیرها](docs/engineering-inventory/ENV_NAMES.md) · [میزبان‌های لفظی](docs/engineering-inventory/STATIC_HOSTS.md) · [ماتریس آزمون](KARIXO_TEST_MATRIX.md) · [یافته‌های امنیت](KARIXO_SECURITY_AUDIT.md).

| دامنه | مسیر/مرجع قابل ردیابی | وضعیت واقعی در کد و خلأ |
|---|---|---|
| ورود کاربران و کارکنان | `api/auth`, `_lib/session-manager.ts`, `_lib/authorization.ts`, `services/auth`, `core/auth`, `services/webauthn` | نشست هش‌شده در PostgreSQL و cookie محافظت‌شده در مسیر تولید؛ ورود کارکنان با verifier رمز، TOTP و WebAuthn/step-up بسته به عملیات؛ Supabase Auth نیست. Bootstrap هنگام درخواست ورود ممکن است دوباره وضعیت ادمین را اعمال کند؛ ابطال همه نشست‌ها و حفظ عوامل هنگام انتقال اثبات نشده‌اند. |
| OTP و بازیابی | `services/otp/{otp-service,otp-crypto,melipayamak-provider,totp}.ts`, `db/otp-schema.ts` | adapter پیامک ملی‌پیامک؛ وضعیت واقعی ارسال/delivery، کنترل چند replica و حفظ راز میان انتقال نیازمند آزمون. |
| مجوز کارکنان و مالکیت | `roles`, `permissions`, `rolePermissions`, `userRoles`, `systemUsers`, `adminActivityLogs`; `_lib/authorization.ts`, `api/staff`, `api/admin` | نقش و permission موجود؛ dashboard یا proxy اثبات tenant/object-level نیست؛ نقش‌های همپوشان و step-up هر action باید آزموده شوند. |
| هویت، KIV، بانک و تخصص | `core/kiv`, `scripts/migrate-kiv.ts`, `services/bank/bank-service.ts`, `core/trust/qualification-db.ts`, `api/specialists/me/qualifications` | KIV مرز DB و storage/keyring جدا دارد. بانک adapter واقعی مالکیت ندارد؛ mock غیرتولیدی یا fail-closed. qualification مستقل از اثبات مالکیت موبایل و هویت است؛ مجوز واقعی هر رشته نیازمند تأیید حقوقی است. |
| کاتالوگ و جغرافیا | `db/service-workflow.ts`, `db/geography.ts`, `api/services`, `services/search`, `app/sitemap.ts` | جغرافیا دادهٔ کد است و شناسه شهر از ترتیب آرایه (`slug-index`) ساخته می‌شود. صفحات ایستا ممکن است حین build DB بخوانند و در خطا داده کمتر تولید کنند. آزمون رزرو تهران در مسیر timezone نامعتبر شکست خورد؛ داده legacy با zone نامعتبر باید در مهاجرت کنترل شود. |
| Marketplace | مسیرهای درخواست/پیشنهاد، `api/workflows/request-transition`, `services/finance/contract-service.ts` | قرارداد موجود `serviceContracts` از پذیرش پیشنهاد با snapshot سیاست و کلید درخواست؛ مسیر مبنا برای بازاستفاده، نه حذف و بازنویسی. FK حذف درخواست به قرارداد و اثر بر retention باید بازبینی شود. |
| رزرو مستقیم | `api/bookings`, `core/booking`, `bookings`, `slotReservations`, `bookingEvents` | مسیر ظرفیت، صلاحیت و بیعانه مستقل؛ اشتراک سراسری intent/contract/ledger اثبات نشده. Auto-release فعلی معادل تسویه نیست؛ تغییر و ثبت event اتمیک نیستند. |
| پرداخت، برگشت و برداشت | `api/payments`, `api/refunds`, `api/finance/withdrawals`, `services/payment`, `services/finance` | Zibal/Zarinpal adapter ایجاد و verify دارند؛ verify زیبال در نسخه موجود مبلغ مؤید برنمی‌گرداند؛ هر دو refund adapter بسته‌اند. برداشت موجود workflow دستی با تأییدکننده و ثبت‌کننده جداست؛ endpoint حواله نمی‌فرستد. reconciliation فعلی عمدتاً تشخیص اختلاف داخلی است، نه تطبیق مستقل صورت‌حساب بانکی. |
| چت، تیکت، اعلان | `api/chat`, `api/realtime/token`, `core/services/wsService.ts`, `services/{notification,tickets}`, `0029_realtime_rls.sql` | پیام PostgreSQL و انتشار Supabase وابسته به publication/RLS/JWT همان DB نویسنده؛ CSP فعلی برای WS خارجی نیاز به رفع ناسازگاری دارد. REST و polling اعلان معادل بازیابی کامل پیام نیست. attachment از URL درخواست پذیرفته می‌شود و باید به شناسه فایل مجاز محدود شود. ایمیل واقعی فعال در کد تأیید نشد. |
| فایل، نگهداری و حریم خصوصی | `api/files`, `services/storage`, `storedFiles`, `core/kiv/storage.ts`, `api` حذف حساب/گزارش, `services/maintenance` | Supabase تنها adapter واقعی storage عمومی برنامه در این checkout؛ KIV جداست. local/mock جایگزین عملیاتی نیست. حذف حساب و cleanup باید retention قانونی و مدارک فعال/مورد اختلاف را رعایت کنند. |

## خروج شبکه و وابستگی اجرا

| مسیر | صادرکننده و وضعیت | کنترل مقصد |
|---|---|---|
| PG، Supabase Storage، Realtime | Node به PG و SDK storage با URL محیط؛ مرورگر به Realtime/مدیای عمومی یا لینک امضاشده؛ نقش‌های privileged سروری | نویسنده/منطقه/مقصد واقعی در پنل نامعلوم؛ جایگزین با PG/MinIO/Centrifugo و تأیید عدم تماس پیش از حذف. |
| SMS و پرداخت | Node → REST/SOAP ملی‌پیامک؛ Node → ایجاد/verify زیبال/زرین‌پال؛ مرورگر → redirect درگاه؛ provider → webhook فقط در قرارداد پشتیبانی‌شده | ثابت بودن egress، allowlist، واحد مبلغ، برگشت و تحویل نامعلوم. |
| Upstash، Sentry، Netlify، Cloudflare | runtime limiter مشروط به URL محیط Upstash و fallback PostgreSQL؛ SDK/config و DSN مشروط Sentry؛ CSP اجازهٔ بعضی میزبان‌ها می‌دهد که معادل درخواست واقعی نیست؛ Netlify میزبان/runner فعلی محتمل، نه مشاهده‌شده | قطع عملیاتی بعد از جایگزینی؛ CSP، bundle، HAR، SW و allowlist سرور بررسی شود. |
| AI، ipify و منابع مرورگر | `core/agent` مسیرهای خارجی فعال‌شونده با تنظیمات؛ `api/debug/egress-ip` به ipify؛ Enamad seal و تصاویر/لینک‌های پویا؛ SW/cache سمت مرورگر | AI خارجی و ipify در هدف مسدود؛ شبکه/asset فونت، تصویر، ثبت SW و درخواست‌های مسیر لاگین با پروفایل پاک و قدیمی بازبینی شود. |
| build / ابزار توسعه | npm/Git، Next telemetry، build صفحات SEO، تنظیمات Sentry/CI | از runtime متمایز؛ mirror/رجیستری و build روی گردو بدون راز تولید؛ نصب محلی از registry نتایج شبکه گردو را ثابت نمی‌کند. |

## migration، Netlify و اختلاف مستندات

- `netlify.toml` و توابع `netlify/functions/karixo-*` مسیر build/migration و scheduler/worker میراثی؛ `npm run maintenance` مسیر CLI آماده‌سازی است، بدون تضمین انحصار یا اجرای عملیاتی. از موازی‌شدن زمان‌بندها جلوگیری شود.
- Journal شامل ۴۳ tag تا `0042_refund_processing_unique`؛ فایل‌های `0043_platform_schema_health` و `0043_kiv_foundation` هرگز یک migration نیستند. DDL کمکی `db/{ensure-auth-schema,ensure-ticket-schema,otp-schema,stepup-schema,webauthn-schema}.ts` ممکن است از زمان‌بندی runner مستقل فعال شود.
- CI تحت `ci/` الگوست؛ workflow فعال در `.github/workflows` مشاهده نشد. `docs/backup-recovery.md` هدف قبلی ۱۵ دقیقه/۱ ساعت است، نه شواهد یا هدف ۵ دقیقهٔ جدید. build با DSN غیرقابل اتصال، تضمین نبودن وابستگی DB در SEO نیست.
- README، گزارش‌های قبلی Go/No-Go و مالی و نتایج تاریخی را به‌عنوان زمینه بخوانید؛ اولویت با مسیر کد، migration و شواهد جدید است. وضعیت مجوز، قیمت قراردادی، dashboard و drift داده هنوز نامعلوم‌اند.
