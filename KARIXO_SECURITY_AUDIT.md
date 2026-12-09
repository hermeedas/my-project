# مرور دفاعی امنیت — ایستا، نه گواهی ASVS

P0 = مانع انتشار یا مانور حساس. P1 = قبل از پذیرش مسیر مربوطه. مراجع [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/) و [API Security Top 10](https://owasp.org/API-Security/). نتیجه استاتیک، نبود آسیب را ثابت نمی‌کند.

| اولویت | شاهد و اثر | کنترل و شاهد بسته‌شدن |
|---|---|---|
| P0 داده | `scripts/migrate.mjs`, `managed-postgres.mjs`, `src/db/index.ts`: migration چندمرحله‌ای، drift/DSN host مؤثر و TLS runtime باید جدا بررسی شود | migration dirty checkpoint و fingerprint، CA fail-closed در runtime، role بدون DDL، آزمون interruption و restore با حساب ایزوله |
| P0 همزمانی | `scheduler-run.ts`، `autoRelease.ts` و `cleanup-service.ts`: transition ممکن است با تغییر domain race کند؛ event اتمیک نیست؛ status یا شمار cleanup می‌تواند گمراه‌کننده باشد | conditional update و TX/outbox، lease/job heartbeat، لاگ count قابل اعتماد، concurrent worker test؛ تا آن زمان daily scheduler فعال نشود |
| P0 هویت | `otp-crypto.ts`، bootstrap staff، WebAuthn: تغییر مادهٔ مشتق‌سازی و origin/RP ID می‌تواند factor قدیمی را بشکند؛ raw log در بعضی مسیرهای provider/DDL | تداوم کلید/تایید مالک، خروج bootstrap از login، revoke/rotation آزموده، scrub و retention کمینه؛ عدم ارسال لاگ به خارج |
| P0 پول | adapter refund واقعی ندارد؛ verify مبلغ زیبال و صورت‌حساب مستقل تأیید نشده | شرط authoritative evidence، idempotency و limit و journal balance؛ مانور مالی sandbox و مجوز |
| P1 API access | `authorization.ts`, `api/chat`, `api/files`, `api/finance`, `api/admin`, KIV: guard وجود دارد؛ guard page کافی نیست؛ URL پیوست خام | staff permissions/step-up و object ownership در هر action؛ validation file ID، no-store و آزمون عمودی/افقی با حساب ساختگی |
| P1 Browser/infrastructure | CSP خارجی و WS؛ preview subdomain، cache SW، direct origin، proxy trust IP و egress خارجی | headers و CSP محدود، cache فقط public، acceptance در دو نسخه SW و دو مرورگر، allowlist egress و bypass test روی staging مجاز |
| P1 زمان رزرو | `availabilityEngine.ts` برای timezone نامعتبر `Invalid Date` را بدون throw می‌پذیرد؛ مقایسه NaN می‌تواند slot گذشته را available نشان دهد. تنظیمات API نام IANA را بررسی می‌کند، اما داده legacy/import هم باید وارسی شود. | `Number.isFinite` و fail-closed، اعتبارسنجی داده پس از import، تست زمان ثابت با UTC و Tehran؛ تثبیت TZ میزبان به UTC به تنهایی رفع عیب نیست. |
| P1 ظرفیت و حفاظت | limiter fallback DB و fail-closed؛ تنظیم quota/starvation و pool production اثبات نشده | bounded retries/body/timeouts، limiter scope، سنجش backpressure و abuse-resistance با تست دفاعی کنترل‌شده |

### وابستگی و مشاهده‌پذیری

اسکن تازه ۱۸ نوامبر: `npm audit --omit=dev --json` خروج ۱ و ۵ high در گزارش تولید در مسیر Sentry → rollup/commonjs → picomatch. JSON اسکن کامل به‌طور صحیح parse شد (۱۲ high و ۱۰ moderate)، ولی فرمان مرکب به timeout خورد و کد خروج فرمان کامل جدا ثبت نشد. این اعداد با شاهد تاریخی همخوان‌اند. [picomatch GHSA](https://github.com/advisories/GHSA-fc5q-39xc-vjpf)، [minimatch](https://github.com/advisories/GHSA-g3hv-75wg-m249)، [esbuild](https://github.com/advisories/GHSA-67mh-4wv8-2f99). صرف حضور dependency معادل مسیر ورودی قابل سوءاستفاده نیست؛ re-scan و SBOM با نسخه تاریخ‌دار، اولویت حذف Sentry SaaS پس از جایگزین، upgrade آزموده، نه `npm audit fix --force` یا downgrade کور. خروج داده در SDK/browser/build و redaction token/OTP/PII/پارامتر SQL با fixture؛ دسترسی و نگهداری لاگ طبق حقوقی. هیچ exploit، اسکن هدف خارجی یا آزمون روی تولید اجرا نشده است.
