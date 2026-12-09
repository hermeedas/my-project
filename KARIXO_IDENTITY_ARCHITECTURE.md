# معماری هویت، ورود و صلاحیت

استقلال statusها: (۱) کنترل فعلی شماره با OTP، (۲) مالکیت شماره با شاهکار برای فرد مشخص، (۳) هویت قانونی/پرونده KIV، (۴) مالکیت حساب بانکی، (۵) qualification نسخه‌دار برای هر سرویس. هیچ‌کدام دیگری را به `approved` تغییر نمی‌دهد. UI نمایش کمینه؛ تصمیم publish/booking/payment/payout سروری و fail-closed درباره status منقضی/مسدود.

### مسیر OTP و کارکنان

- normalize شماره قبل از limiter و ارسال، challenge تصادفی و HMAC مقصد+هدف، expiry، سقف تلاش در چند scope، مصرف یکتا در تراکنش، پاسخ ضد enumeration و بدون secret در log؛ وضعیت ارسال `queued/sent/unknown/failed` جدا از `verified`. برای timeout ابتدا lookup; failover فقط بعد از رد قطعی و با cooldown/idempotency، نه parallel send.
- ادامه password+MFA staff و WebAuthn برای action حساس؛ TOTP جایگزین enrollment ضابطه‌مند، نقش و step-up جدا. مسیر recovery ثبت دلیل، انقضای step-up، تداوم RP ID/Origin و revoke نشست بعد از تغییر حساس. برنامه خروج bootstrap از مسیر عادی؛ migration DB نباید رمز، session token یا عامل دوم را افشا کند.
- `otp-crypto.ts` وابستگی fallback راز به تنظیمات دیگر دارد؛ قبل از تغییر DSN بررسی owner-side که راز موثر پایدار بماند یا نسخه‌بندی کلید/ثبت امن دوباره تصویب شود. `AUTH_PASSWORD_PEPPER`، RP ID، origin و KIV keyring باید جداگانه با آزمون نمونه غیرتولیدی تطبیق داده شوند.

### KIV و متخصصان

DB/نقش/backup و keyring مجزا، رضایت و policy/version، پردازش کمینه و expiry، دسترسی verifiers با grant زمان‌دار و گزارش دسترسی. پرونده خام بیرون از adapter مجاز نرود؛ `mock`/OCR محلی اثبات تأیید هویت نیست. مراجعات انسانی dual-control در override، ثبت دلیل بدون PII، اعتراض/تجدید/ابطال. تغییر شبا: hold و اثبات مجدد، ثبت version حساب برای payout. انتشار حرفه‌ای و رزرو هر تخصص تابع policy قانونی و مدرک معتبر/انقضا؛ مدارک never public. KIV volume فعلی را بدون بررسی storage boundary و restore تغییر ندهید.

**شواهد لازم:** شماره مالک/غیرمالک/مبهم با fixture مجاز، rate/consume race، MFA در دو origin آزمایشی، deny cross-role و cross-tenant، ابطال/expire، کلید قدیم/جدید، export/حذف مطابق retention. sandbox و مجوز واقعی هنوز `BLOCKED`.
