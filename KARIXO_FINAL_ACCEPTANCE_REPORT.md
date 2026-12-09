# گزارش نهایی پذیرش Karixo — انتشار روی Runflare

**تاریخ:** ۲۰۲۶-۱۲-۰۲ · **شاخه:** `arena/d011a715-karixo-platform` · **HEAD کد:** `2f35734` (CI run `47074445088`) · این گزارش در commit «docs(report)» روی همین SHA پین می‌شود.
کار مبنا: گزارش قبلی (NO-GO، پین‌شده روی `264c7d5`، ۶/۶ سبز) نقطه شروع بود. این بازخوانی، ممیزی را با شواهد واقعی تازه می‌کند: دو defect تأییدشدهٔ جدید بسته شد (اسکن بدافزار برای همهٔ مسیرهای آپلود؛ append-only برای `reconciliation_records`)، گیت راه‌اندازی fail-closed برای نقش DB اجرا، استخراج IP مشتری با مدل proxy-hop معتمد، و مانور بازیابی ایزولهٔ واقعی اجرا شد. **هیچ چنین اصلاحی روی شاخهٔ قبل تضمین نمی‌شد؛ این گزارش با نتایج همین اجراها ثبت می‌شود.**

## ۱. حکم نهایی: **NO-GO برای انتشار عمومی Production** ⚠️ مشروط

شاخه اکنون خودسازگار، تست‌شده و متمرکز بر **Runflare** است؛ اما GO فقط با شواهد زیر مجاز است که هنوز در دسترس نیستند:

1. staging واقعی روی Runflare (DB/secrets/DNS/TLS) و پذیرش مالک.
2. مانور backup/restore واقعی روی مقصد مستقل + اندازه‌گیری RPO/RTO. (این نوبت مانور **ایزولهٔ منطقی** اجرا و ثبت شد — §۱۰؛ جایگزین مقصد مستقل نیست.)
3. اثبات ظرفیت/SLA در staging (ارقام محلی ≠ SLA تولید).
4. تصمیم RLS در سطح برنامه (کلید `DATABASE_RLS_CONTEXT_*` در هیچ محیطی provision نشده؛ جداسازی چند-کاربرهٔ کل برنامه ادعا نمی‌شود).
5. merge با تأیید مالک (CI روی SHA نهایی سبز است؛ ادغام این PR بدون تأیید انجام نشده؛ PR #50 باز است).
6. قطع اتصال یکپارچی **Netlify** از مخزن در سمت مالک (failهای karixosite پیش‌موجود و منسوخ‌اند).
7. **فعال‌سازی هیچ درگاه پرداخت واقعی پیش از اثبات sandbox مجاز نیست** (تصمیم مستقل مالک + دسترسی PSP).

تا آن زمان: **NO-GO**. نتیجهٔ سبز دروغین پذیرفتنی نیست.

## ۲. هش‌ها، CI و وضعیت worktree
- Commitهای این تحویل روی شاخهٔ delivery (مبنا `699b951`/`8f0b854`):
  - `59561d8` fix(startup): گیت fail-closed نقش DB اجرا (SUPERUSER/BYPASSRLS/REPLICATION/CREATEROLE/CREATEDB → توقف بوت در production؛ `KARIXO_STARTUP_ROLE_CHECK=0` در production رد می‌شود؛ کدهای fail-closed داخلی قبل از `safeCode()` از raw `error.code` حل می‌شوند).
  - `c256b2b` fix(security): استخراج IP مشتری با مدل proxy-hop معتمد (+۳۵۳)؛ رد spoofing، اعتبارسنجی IPv4/IPv6، bucket مشترک `'unknown'` در rate limiter، audit بدون placeholder.
  - `99fa6e0` docs: حذف OTP نمایشی ۱۲۳۴۵۶ از README؛ سند canonical وضعیت معماری (`docs/ARCHITECTURE-STATUS-FA.md`).
  - `a2ac5d0` chore(inventory): بازتولید snapshot دسترسی کاربران (صفر تغییر access site؛ فقط drift خط).
  - `2f35734` fix(storage): اسکن بدافزار برای **همهٔ** مسیرهای آپلود + `reconciliation_records` append-only (migration فعال `0100`).
- **CI روی `a2ac5d0` (run `47070126107`): هر ۶ job سبز** (Contracts/hosted build · Isolated DB and recovery · Runflare image boot guard · Browser chromium/firefox/webkit).
- **CI روی `2f35734` (run `47074445088`): ✅ همهٔ ۶ job سبز (run `47074445088` — pull_request؛ و push-run `47074438749`؛ Netlify failهای karixosite پیش‌موجود و منسوخ)** — جزئیات §۶.
- Failهای «Header rules / Pages changed / Redirect rules / netlify/karixosite/deploy-preview» **پیش‌موجود و مستقل از این تغییرات** هستند (همان fail روی PR #48 که merge شد هم بود). هیچ `netlify.toml` در مخزن نیست؛ مقصد Runflare است؛ رفع واقعی = قطع اتصال اپ Netlify در تنظیمات مخزن (مالک) — عمداً احیای Netlify در این PR انجام نشد.
- `git status`: تمیز. شاخهٔ worktree `/tmp/pr49-check` فقط برای بازبینی PR #49 بود؛ با این شاخه merge نشده است.

## ۳. اصلاحات کلیدی این تحویل (بر پایهٔ Runflare)

**(الف) امنیت استارتاپ — نقش DB اجرا [A2]:**
`scripts/startup-check.mjs` اکنون در production اگر نقش اجرا هرکدام از `SUPERUSER | BYPASSRLS | REPLICATION | CREATEROLE | CREATEDB` را داشته باشد با `runtime_role_privileged` (exit 3) متوقف می‌کند؛ در non-production هشدار می‌دهد. `KARIXO_STARTUP_ROLE_CHECK=0` در production با `runtime_role_check_disabled_in_production` رد می‌شود. باگ پنهان شدگی کدهای fail-closed طولانی‌تر از ۲۴ کاراکتری که `safeCode()` نمی‌گرفت پیدا و رفع شد (پیش‌نگاشت از raw `error.code`). روی embedded-postgres تأیید شد: prod+superuser ⇒ exit 3؛ prod+runtime ⇒ `database_ready` exit 0؛ prod+`ROLE_CHECK=0` ⇒ exit 3.

**(ب) اعتماد به IP مشتری [A4]:**
`src/core/utils/clientIp.ts` مدل proxy-hop معتمد را پیاده می‌کند: اعتبارسنجی کامل IPv4/IPv6، رد مقادیر تزریقی نامعتبر، hop-شماری از انتهای لیست نسبت به تعداد proxy معتمد تنظیم‌شده. ۱۴ نمونهٔ scattered در routeها به آن مهاجرت کردند؛ rate limiter روی bucket مشترک `'unknown'` fail-closed می‌شود؛ audit/auditService مقادیر نامعتبر را NULL ذخیره می‌کنند. Suite جدید `src/tests/client-ip.test.ts` (۳۹/۳۹) در run-all ثبت شد.

**(ج) اسکن فایل برای همهٔ مسیرهای آپلود [B5]:**
قبلاً `scanUpload` فقط روی شاخهٔ signed-S3 اجرا می‌شد؛ مسیر legacy «supabase» (که disposable suite آن را می‌زد) بدون هیچ اسکن و بدون `validateFileFormat` ذخیره می‌کرد. اکنون اسکن **برای همهٔ providerها** اجباری است: verdict `infected` همیشه ۴۰۰؛ scanner در دسترس نبودن ⇒ در production و هر محیطی با `KARIXO_CLAMD_HOST` تنظیم‌شده ۵۰۳ (fail-closed)؛ غیر از آن (local non-prod بدون scanner) با هشدار صریح عبور — همانند الگوی fail-closed موجود (`verifyRuntimeRole`, mock providers). رگرسیون در `private-chat-payment-disposable.test.ts` با loopback-clamd پوشش داده شد (آلوده⇒۴۰۰، دردسترس‌نبودن⇒۵۰۳، بدون scanner⇒۲۰۰).

**(د) `reconciliation_records` append-only [B3]:**
جدول هشدار مغایرت مالی که توسط انسان بازبینی می‌شود در 0062 به karixo_runtime با UPDATE/DELETE اعطا شده بود و هیچ مرزی نداشت (همترازهایش `ledger_entries` و `financial_audit_logs` آن را از دست داده بودند). migration فعال جدید `0100_reconciliation_records_append_only.sql` آن‌ها را می‌گیرد (الگوی دقیق 0062). روی DB تازهٔ replayشده ۹۱ migration تأیید شد: UPDATE/DELETE ⇒ `42501`؛ SELECT/INSERT مجاز. journal با entry `idx=90` به‌روز شد؛ پین «active tags» در `managed-production-contract.test.ts` به‌صورت consciously-extended به 0100 رسید.

**(هـ) اسناد حقیقت‌گو [B6]:**
بخش OTP/demo در README جایگزین شد (per-request HMAC challenge واقعی؛ هیچ کد ثابت ۱۲۳۴۵۶ در production نیست). سند canonical جدید `docs/ARCHITECTURE-STATUS-FA.md`: وضعیت واقعی منابع (Runflare نهایی؛ Gerdoo رهاشده و PR #44/#45 منسوخ؛ Netlify فقط تاریخی؛ Supabase فقط realtime JWT/RLS چت). README به آن لینک می‌کند.

## ۴. احراز هویت، نشست و isolation
- نشست‌ها: فقط hash SHA-256 در DB؛ کوکی HttpOnly/SameSite=Lax/Secure در production؛ TTL هفت‌روزه؛ rotation؛ last-used throttled؛ bootstrap نسخه RLS با `karixo_authenticate_session`؛ هیچ کانال Bearer fallback در مسیر هویت باقی نیست (بازخوانش کامل این نوبت: بدون نیاز به تغییر).
- OTP [A5]: مسیر production فقط `MelipayamakProvider` (env MELIPAYAMAK_USERNAME/PASSWORD/PATTERN_ID) است؛ هر مقدار نامعتبر `OTP_PROVIDER` هشدار داده و همان provider است؛ بدون credential ⇒ `provider_unavailable` (هرگز ارسال جعلی). `MockOtpProvider` فقط test double است و فقط با `setProviderForTesting` تزریق می‌شود؛ هیچ‌جا از env فعال نمی‌شود؛ کد ثابت ندارد. اجرای دو grep این نوبت: هیچ `123456` فعال در production path نیست؛ تنها رخدادها employee-denylist (qwerty123456)، تست‌های digest، رقم‌های card/national و docs تاریخی‌اند. مسیر pilot ورود identity فقط با `CONTEXT=deploy-preview` + `IDENTITY_STAGING_OTP_*` owner-approved + attestation و HMAC-phone allowlist و production runtime فعال می‌شود (این یک fixture gate مالک‌تأییدشده است، نه بک‌دور).
- Preview isolation [B2]: `isProductionRuntime()` fail-closed (فقط `NODE_ENV=production` و عدم `CONTEXT=deploy-preview|branch-deploy`). پرداخت/بانک/استوریج mock فقط در preview و فقط با opt-in صریح `NEXT_PUBLIC_USE_MOCK_API=true` (در production حتی با flag هم fail-closed). بانک در production دائماً FailClosed (provider واقعی بانکی وجود ندارد). OTP در preview بدون credential به‌سادگی ارسال نمی‌شود. HTTP image به‌جای هر env secret فقط مقادیر public (`NEXT_PUBLIC_*`) تعریف می‌کند. جداسازی DB/secrets بین preview و production فقط با تفکیک env deployment ممکن است — مستند شده.
- RLS کاربران deliberately selective می‌ماند؛ هیچ ادعای «users کاملاً ایزوله است» نداریم.

## ۵. پایگاه داده، migration و وضعیت journal
- **۹۱ migration فعال** (آخرین: `0100_reconciliation_records_append_only`). replay روی DB تازهٔ ایزوله موفق بود؛ ledger=91؛ فایل جدید idempotent (REVOKE بدون error روی DB ارتقاییافته).
- pending (`0043`…`0054`) خارج از journal می‌مانند؛ فقط با تأیید مالک جداگانه اعمال می‌شوند؛ این تحویل آن‌ها را وارد نکرد.
- گیت راه‌اندازی production اکنون هر نقش دارای privilege را رد می‌کند (§۳-الف) و probe `verifyPaymentRls` عملاً نقش over-privileged را هم شکست می‌دهد (assertion کم‌اختیار) — مشاهدهٔ قبلی «non-prod + superuser ⇒ payment_rls_migration_missing» ریشه‌یابی شد: خطای probe کلونی از assertionهای `has_column_privilege/has_table_privilege` است، نه migration ناقص؛ probe ضعیف نشده است (§ A2 بسته شد؛ رفتار مورد انتظار ثبت شد).

## ۶. نتایج واقعی تست‌ها (آنچه اجرا شد، نه آنچه آرزو می‌کنیم)
| اجرا | نتیجه |
|---|---|
| `npx tsc --noEmit` | ✅ ۰ خطا |
| `npm run lint` | ✅ ۰ خطا (هشدار تازه از `eslint-config-next@16.4.6` فقط روی PR #49، نه این شاخه) |
| focused non-disposable (`scripts/tests`) | ✅ **112/113** (۱ skip عمدی) |
| candidate suite (`run-local-acceptance.sh … candidate`) | ✅ **79/79 suite — سه بار متوالی (log: acceptance-candidate3/4/5)** |
| disposable suite (`… disposable`) | ✅ **13/13 top-level**؛ شامل رگرسیون جدید اسکن (infected⇒۴۰۰، unavailable⇒۵۰۳، unenrolled⇒۲۰۰) |
| client-ip suite | ✅ 39/39 |
| migration replay روی DB تازهٔ ایزوله | ✅ ۹۱ migration موفق؛ REVOKE روی reconciliation_records verified (42501) |
| build hosted (`CONTEXT=deploy-preview`) | ✅ exit 0 (PR #49 هم به‌صورت مستقل؛ §۱۳) |
| CI روی `a2ac5d0` (run `47070126107`) | ✅ ۶/۶ (netlify failها پیش‌موجود و منسوخ) |
| CI روی `2f35734` (run `47074445088`) | **✅ همهٔ ۶ job سبز (run `47074445088` — pull_request؛ و push-run `47074438749`؛ Netlify failهای karixosite پیش‌موجود و منسوخ)** |
| restore drill ایزولهٔ این نوبت (§۱۰) | ✅ اجرا و ثبت شد؛ مقصد مستقل ❌ |
| real payment sandbox (PSP) | ❌ هرگز فراخوانی نشد (ممنوع تا sandbox مالک) |
| Playwright خارج از CI | ❌ (همان‌جا پوشش داده می‌شود) |

## ۶-ب) ممیزی ۱۵ دامنه (خلاصهٔ شواهد این نوبت)
| # | دامنه | حکم | شواهد کوتاه |
|---|---|---|---|
| 1 | احراز هویت/OTP | ✅ سالم | §۴؛ Melipayamak fail-closed؛ بدون کد ثابت production؛ گیت‌های identity owner-approved |
| 2 | نشست/کوکی | ✅ سالم | hash-only ذخیره؛ HttpOnly+Lax+Secure؛ rotation؛ RLS bootstrap |
| 3 | CSRF/Origin/CSP/headers | ✅ سالم | CSP سخت‌گیر در next.config.ts؛ origin gate روی APIها؛ frame-ancestors none |
| 4 | RBAC/مجوزدهی | ✅ سالم | fail-closed `[]` روی خطای DB؛ staff-enum + permission/wildcard؛ step-up برای اعمال حساس |
| 5 | RLS و نقش‌های DB | 🔧 اصلاح شد | §۳-الف/§۵؛ 0062 + REVOKE جدید 0100؛ startup gate |
| 6 | پرداخت (capture) | ✅ سالم | هیچ «paid» بدون تأیید S2S provider (verify/webhook/callback)؛ webhook secret fail-closed در production؛ exact-match TOMAN minor |
| 7 | Ledger/wallet | ✅ سالم | append-only؛ cache = SUM(ledger)؛ TOMAN bigint؛ audit HMAC؛ mixed-currency/invalid ⇒ IntegrityError |
| 8 | تسویه/برداشت | ✅ سالم | four-eyes؛ reference بانکی الزامی؛ destination revalidation؛ RLS-bound |
| 9 | Reconciliation | 🔧 اصلاح شد | 0100؛ اداپتر گزارش provider/bank وجود ندارد (نقص باز، §۱۲) |
| 10 | چت | ✅ سالم | RLS + participant checks؛ attachment signed-GET ۶۰ثانیه؛ quota race-safe؛ suites سبز |
| 11 | فایل‌ها | 🔧 اصلاح شد | §۳-ج؛ visibility private+ACL؛ اسکن سراسری؛ chat quota reservations |
| 12 | Notifications | ✅ سالم | in_app DB؛ channels با env-check؛ email بدون provider هرگز delivery ادعا نمی‌کند |
| 13 | Identity/KYC | ✅ سالم (مشروط) | pilot فقط با owner-approved fixtures + attestation؛ readiness/billing RLS-bound |
| 14 | Rate limiting/IP/abuse | 🔧 اصلاح شد | §۳-ب؛ bucket مشترک `'unknown'`؛ محدودیت persisted در Postgres |
| 15 | زیرساخت/CI/CD/docs | 🔧 اصلاح شد | §۲/§۸/§۹؛ Netlify منسوخ (fail پیش‌موجود)؛ PR #44/#45 بسته؛ PR #49 مستقل review؛ PR #50 باز |

آنچه «✅ سالم» یعنی: این نوبت مسیر را بازبینی کردم و تست‌های موجود/اجراشدهٔ آن سبز بودند — نه اثبات جامع همهٔ مسیرهای ممکن. «🔧 اصلاح شد» یعنی defect تأییدشده در همین تحویل رفع شد.

## ۷. وضعیت cleanup و بهداشت کد
- فقط دو مسیر کد تولیدی تغییر کرد (خروجی §۳-ب و §۳-ج)؛ هیچ semantic دیگری شل نشده؛ هیچ assertion حذف/تضعیف نشده (پین active-tags آگاهانه extended شد، نه حذف).
- snapshot دسترسی کاربران بازتولید شد (۰۰ تغییر access site؛ فقط drift خط در دو فایل).
- هیچ debug/temp file؛ هیچ secret؛ tree تمیز.

## ۸. مهاجرت Netlify/Gerdoo → Runflare: وضعیت حذف
- هیچ وابستگی اجرایی/بیلد/CI به Netlify یا Gerdoo نیست؛ **PR #44 و #45 توسط مالک؟ خیر — توسط همین تحویل و با توضیح مکتوب بسته شدند** (نه merge): #44 منسوخ (معادل‌ها در `main`، deploy/gerdoo حذف شده)؛ #45 منسوخ برای مقصد فعلی S3 عمومی، با ثبت صریح اینکه اگر endpoint آینده خصوصی/کلاستری شود باید با بازبینی امنیتی مستقل و env-gate صریح پیاده شود — ادغام مستقیم آن PR توصیه نشد.
- **PR #49** (dependabot patch-and-minor؛ ۳۴ آپدیت از جمله next 16.4.6 / react 19.3.1 / pg 8.23.1 / drizzle-orm 0.45.4 / esbuild 0.28.2) به‌صورت مستقل بازبینی شد، **از fixهای امنیتی این شاخه جدا ماند**: `npm ci` ✅، `tsc` ✅، lint ✅ (۰ خطا؛ ۱ هشدار تازهٔ `no-location-assign-relative-destination` از eslint-config-next جدید در `src/app/finance/(panel)/page.tsx` — کد pre-existing، warning نه error)، focused contracts ✅ 112/112، candidate suite pR #49 ✅ 78/78 (شاخه مقدم بر fixهای این شاخه است؛ 79مین suite همین‌جا اضافه شد)، `npm run build:hosted` ✅، `npm audit --omit=dev --audit-level=high` ⇒ ۰ آسیب‌پذیری. **توصیه: فقط پس از سبز بودن CI خودش merge شود؛ این تحویل آن را ترکیب نکرد.**
- **PR #50** از این شاخه به `main` باز شد (merge نشد). comment ثبت شد: failهای Netlify پیش‌موجود و منسوخ‌اند.

## ۹. آمادگی Runflare
عین گزارش قبل حفظ می‌شود؛ §۳ این نوبت دو لایهٔ سخت‌گیرانهٔ جدید اضافه کرد (نقش DB fail-closed در boot؛ اسکن فایل سراسری). نیازمند تأیید مالک: پذیرش Dockerfile target توسط Runflare؛ worker بدون ingress (cron خصوصی با همان SHA)؛ preflight با رفتار جدید روی image تازه بازبینی شود (CI `Runflare image build and boot guard` همین را اجرا می‌کند).

## ۱۰. بکاپ/بازیابی، ظرفیت و پایداری
- **مانور بازیابی ایزولهٔ این نوبت (اجرا شد):** روی embedded-postgres socket-only تازه (`/tmp/restoredrill`، بدون شبکه، کاربر socket) طرح کامل: ۹۱ migration از journal replay → verification ledger → provision نقش runtime → seed مرجع (۹۰۱ سرویس، ۵ نقش، ۲۳ مجوز) ⇒ ۹۵ جدول، ۲۳۱۸ ردیف. سپس `COPY … TO csv` سرور-side برای هر ۹۵ جدول + manifest SHA256SUMS (همهٔ ۹۵ hash درست) ⇒ `TRUNCATE … RESTART IDENTITY CASCADE` ⇒ شمارش صفر ⇒ re-COPY ⇒ **count تطابق کامل برای هر ۹۵ جدول**؛ ثابت‌ماندن نقش‌ها/مجوزها/سرویس‌ها تأیید شد؛ کلاستر بعد از مانور متوقف و پاک شد. این مانور **schema-replay + data-roundtrip** را ثابت می‌کند؛ بازتولید dump واقعی `pg_dump|pg_restore` روی مقصد مستقل و تأیید ACL هنوز انجام نشده.
- **بکاپ:** `capture-postgres-backup.mjs` (pg_dump custom، repeatable-read، RLS-aware) و `deploy/backup/capture-object-backup.sh` (approval gate + content `rclone check --download` + manifest قطعی) و `publish-backup.sh` (age → immutable `copyto` → SHA read-back) از نظر استاتیک **sound** ارزیابی شدند: بدون delete، مقصد independent-backup، رد `..` و regex مقصد/âage. **هیچ‌یک روی مقصد مستقل اجرا نشدند** (نه age/rclone/pg_dump در این محیط و نه مقصد Runflare). **RPO≤۵min/RTO≤۱h اندازه‌گیری نشده‌اند.**
- **ظرفیت/پایداری:** ارقام محلی تاریخی‌اند؛ هیچ load test staging انجام نشد؛ P95 چت تاریخی >۵۰۰ms.

## ۱۱. محدودیت‌های واقعی این محیط (آنچه من نمی‌توانم اثبات کنم)
۱) Docker daemon در دسترس نیست → imageها فقط در CI build شدند. ۲) مقصد مستقل/PG تولیدی/secrets/DNS/S3/Runflare در دسترس نبود. ۳) pg_dump/age/rclone در sandbox نبودند → بکاپ رمز‌شده end-to-end اجرا نشد؛ مانور §۱۰ جایگزین آن نیست، فقط schema/data liveness را نشان می‌دهد. ۴) Playwright فقط در CI. ۵) هیچ PSP واقعی/sandbox فراخوانی نشد. ۶) LLM فراخوانی نشد. ۷) Netlify external app disconnect فقط از سمت مالک مخزن ممکن است.

## ۱۲. ریسک‌های باقی‌مانده
- **بالا:** عدم restore drill روی staging/مقصد مستقل (مانور منطقی جایگزین نیست)؛ عدم staging واقعی Runflare؛ RLS سراسری اثبات‌نشده؛ merge بدون تأیید مالک؛ ادغام PR #49 فقط پس از CI خودش.
- **متوسط:** failهای Netlify (environment debt، نه کد)؛ provider بانکی/ownership تأیید حساب واقعی وجود ندارد (FailClosed)؛ نبود adapter برای تطبیق گزارش provider/bank (recon داخلی-محور است؛ `compareCaptureEvidence` فقط comparator خالص است)؛ pending migrations (0043+) بیرون journal هستند (نیازمند تأیید مالک)؛ P95 چت؛ flakiness ECONNRESET در CI مرورگر (این نوبت سبز بود؛ ریشه‌یابی نشده).
- **پایین:** bannerهای تاریخی؛ README تاریخی؛ آمار ظرفیت محلی.

## ۱۳. آنچه برای GO لازم است (به ترتیب)
۱. تأیید و merge PR #50 توسط مالک (فقط وقتی CI این SHA کاملاً سبز باشد — ✅ همهٔ ۶ job سبز (run `47074445088` — pull_request؛ و push-run `47074438749`؛ Netlify failهای karixosite پیش‌موجود و منسوخ)).
۲. staging Runflare (release-runflare.mjs --check → migrate → web/worker → smoke /api/live + read-only).
۳. restore drill واقعی روی مقصد مستقل + RPO/RTO اندازه‌گیری‌شده + verify ACL/ledger.
۴. load test staging (چند حساب مستقل؛ هدف P95<۵۰۰ms یا ثبت ریسک رسمی).
۵. تصمیم مالک دربارهٔ RLS سراسری (provision کلید + FORCE + پوشش) یا سند ریسک امضاشده.
۶. تأیید TLS/DNS/CDN/WAF + monitoring بیرونی؛ سپس cutover طبق `docs/FINAL-PRODUCTION-HANDOFF-FA.md` §۱۳.
۷. تصمیم مالک دربارهٔ PR #49 (merge پس از CI سبز خودش) و قطع Netlify integration.
۸. sandbox مالک برای هر درگاه پرداخت واقعی (A1).

## ۱۴. جمع‌بندی
این تحویل: fail-closed نقش DB اجرا را در boot پیاده کرد؛ اعتماد به IP مشتری را با مدل proxy-hop معتمد ساخت؛ اسکن بدافزار را به همهٔ مسیرهای آپلود برد (یافتهٔ B5)؛ `reconciliation_records` را append-only کرد (یافتهٔ B3، کد معامله‌ای دست‌نخورده)؛ OTP را اثبات-شده ایزوله کرد؛ مانور بازیابی ایزولهٔ منطقی را واقعاً اجرا کرد (۹۵ جدول/۲۳۱۸ ردیف، hash-manifest، round-trip عددی دقیق)؛ اسناد را حقیقت‌گو کرد (B6)؛ PRهای #44/#45 را مستند و با توجیه بست؛ PR #49 را مستقل review کرد؛ PR #50 را باز کرد (بدون merge). آنچه هنوز ثابت نشده: staging واقعی، restore/مقصد مستقل و اندازه‌گیری RPO/RTO، SLA، RLS سراسری، Netlify disconnect، و merge/release مالک. تا تکمیل §۱۳: **NO-GO**.
