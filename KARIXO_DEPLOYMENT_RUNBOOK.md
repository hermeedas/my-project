> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# Runbook پیشنهادی استقرار گردو — اجرا نشده

**تغییر DNS، انتشار، migration و اتصال واقعی به تأیید جداگانه نیاز دارند.** میزبان فقط گردو. مستند [Next.js گردو](https://gerdoo.cloud/guides/deploy-nextjs)، [شبکه](https://docs.gerdoo.cloud/networking)، [Cron](https://docs.gerdoo.cloud/config/cron).

| گام | مسئول | اجرای پیشنهادی / توقف |
|---|---|---|
| ۰. Change ticket | مالک، مهندسی، DB و مالی | commit/diff و artifact digest، محیط و مقصد، flagها، review مالک داده، زمان/rollback و کانال incident؛ بدون تایید توقف. |
| ۱. محیط ایزوله | SRE | محیط staging و dataset synthetic، DB/KIV/MinIO مجزا؛ بررسی private DNS، TLS/egress ثابت، resource limit/credit، audit role. به default domain و امکان bypass لبه توجه؛ preview بدون secret. |
| ۲. Build | CI خصوصی | Node 22 با patch و glibc آزموده، `npm ci` و `npm run build`; test/sbom/scan/reproducibility. هیچ migration یا Provider key در build؛ اگر SEO وابسته به DB است strategy قابل‌تکرار و کم‌اختیار جدا تصویب شود. |
| ۳. DB change | DBA | [پلن migration](KARIXO_DATABASE_MIGRATION_PLAN.md) جدا؛ backup مستقل، lock و rehearsal. کنسول ≤۶۰s، cron ≤۵m؛ کار طولانی خصوصی و کنترل‌شده؛ `npm run migrate:gerdoo:check` فعلی به تنهایی gate نیست. |
| ۴. Start و probe | SRE | `npm start -- -H 0.0.0.0 -p "$PORT"`; `/api/live` بی‌وابستگی، `/api/health` readiness سطح schema، smoke کاربردی جدا. تأیید drain/SIGTERM، HTTPS, CSP, rate-limit و rollback artifact قبل از canary. |
| ۵. Worker/cron | SRE و مالک دامنه | محیط خصوصی؛ در پنجره تعویض فقط یک scheduler مجاز؛ hourly/daily با `npm run maintenance -- <kind>` فقط پس از پذیرش staging؛ در مسیر managed هم‌پوشانی و قفل migration با `busy` مشخص می‌شوند و schema ناقص با `schema_missing` مانع تغییر است. مسیر legacy در این قفل نیست. صف backpressure، UTC و heartbeat؛ Cron بدون retry خودکار، درج نتیجه/alert الزامی. |
| ۶. پذیرش | QA/امنیت/حقوقی/مالی | HTTP، browser، backup/restore، k6، egress، سند قرارداد/مجوز و آزمایش مالی sandbox. تداوم WebAuthn/cookie/SW با دامنه canonical تایید شود. |
| ۷. Cutover و پایش | مالک + SRE/DBA | تنها بعد از مجوز Production جداگانه. حد و مدت canary و rollback قبل از شروع، pause روی mismatch مالی یا افشای داده یا readiness نامعتبر. اول freeze/validate تک writer سپس route. |

**Rollback:** stop feature/worker/traffic؛ N−1 فقط روی schema سازگار؛ پس از نوشتن هدف، طبق runbook DB و تطبیق مالی تسویه نشده از مبدأ با write دوباره سرویس ندهید. وضعیت rollback شامل artifact، DNS/TTL، داده و job جدا است. Netlify، Supabase و تنظیمات سابق تا انقضای دوره rollback دست‌نخورده بمانند؛ نگه‌داشت موقعیت قبلی به معنی اجازهٔ نویسندگی همزمان یا ماندن وابستگی در معماری نهایی نیست.
