# معماری و وضعیت پیاده‌سازی Karixo Identity Verification (KIV)

## تصمیم معماری

KIV به‌صورت یک زیرسامانهٔ افزایشی و جدا از موتورهای فعلی هویت/صلاحیت Karixo طراحی می‌شود. مدل‌ها فقط «سیگنال» تولید می‌کنند؛ هیچ خروجی مدل نمی‌تواند وضعیت هویت متخصص را تأیید یا رد کند. تنها بازبین مجاز می‌تواند تصمیم نهایی ثبت کند و تصمیم نهایی، پس از کنترل مدارک لازم، از مسیر رسمی Karixo به projection هویت موجود منتقل می‌شود.

**هدف محرمانگی:** فایل مدرک، ویدئو، OCR خام، embedding و خروجی مدل نباید به Netlify Functions، Supabase Storage، API مدل خارجی، analytics یا error tracker بیرونی فرستاده شود. این هدف با deployment فعلی خودبه‌خود برقرار نیست؛ مسیر ورود KIV باید مستقیماً به endpoint تحت کنترل Karixo برسد.

## معماری هدف

```text
مرورگر متخصص / بازبین
        │ TLS، توکن یک‌بارمصرف و scoped؛ بدون URL عمومی فایل
        ▼
KIV ingress + API (زیرساخت تحت کنترل Karixo)
        ├── پرونده، رضایت، challenge، state machine و RBAC
        ├── private object storage (رمزشده؛ فقط object key داخلی)
        ├── صف job خصوصی
        ├── workerهای ایزوله و بدون egress اینترنت
        │      ├── کنترل کیفیت/جهت/خوانایی سند
        │      ├── OCR و consistency checks
        │      ├── مقایسهٔ چهره فقط 1:1
        │      ├── PAD/liveness و challenge حرکتی
        │      └── سیاست ریسک نسخه‌بندی‌شده → review/retry، نه auto-approve
        ├── PostgreSQL اختصاصی KIV روی شبکهٔ خصوصی (جدا از DB برنامه) و audit trail
        └── پنل بازبینی با دسترسی تفکیک‌شده و ثبت مشاهدهٔ فایل
                 │ فقط پس از تصمیم نهایی انسانی
                 ▼
Karixo applyIdentityReviewOutcome → وضعیت هویت فعلی
```

برای الزام سخت «تمام مسیر تحت کنترل Karixo»، سرویس‌دهی صفحه و احراز نشست هم باید از مسیر میزبانی/زیرساخت تحت کنترل Karixo باشد. راه‌حل انتقالی می‌تواند صفحهٔ فعلی را نگه دارد، اما دادهٔ capture باید مستقیماً به KIV ingress خودمیزبان ارسال شود، نه از body یک Netlify Function یا Supabase عبور کند. این راه‌حل فقط بعد از طراحی امن توکن یک‌بارمصرف، CORS/CSRF و جداسازی telemetry قابل قبول است.

## مرزهای داده و اعتماد

- `users`, `specialist_profiles`, session و RBAC فعلی، منبع هویت حساب باقی می‌مانند؛ KIV حساب/رمز یا جدول کاربر موازی ندارد.
- همهٔ پرونده/رضایت/challenge/artifact/مدل/تصمیم/audit و rate-limit KIV فقط در PostgreSQL اختصاصی KIV روی شبکهٔ خصوصی نوشته می‌شوند؛ repository KIV به pool برنامه (`DATABASE_URL`) دسترسی ندارد. شناسه‌های کاربر/متخصص در DB KIV فقط رشته‌های opaque و بدون FK به DB برنامه هستند.
- DB KIV فقط با TLS صریح و runtime خودمیزبان Node فعال می‌شود؛ host عمومی، Netlify/Vercel/Lambda، نبود secret HMAC یا نبود DB خصوصی باعث fail-closed است. کلیدها و stateهای rate-limit با HMAC در همان DB خصوصی‌اند؛ نه PostgreSQL/Redis اصلی یا hosted rate-limiter.
- فایل فقط با object key داخلی، SHA-256، نسخهٔ کلید، نوع و اندازه ثبت می‌شود؛ URL عمومی یا signed URL خارجی ذخیره/نمایش داده نمی‌شود.
- OCR خام، تصویر مشتق‌شده، ویدئو و embedding در `users`، `specialist_profiles`، logها یا analytics ثبت نمی‌شوند. خروجی مدل باید به کدهای علت/باندهای لازم محدود شود.
- برای challenge حرکتی، nonce یک‌بارمصرف، عمر کوتاه، مصرف اتمیک و اتصال به همان پرونده لازم است. challenge زنده به‌تنهایی اثبات زنده‌بودن واقعی نیست؛ مقاومت در برابر replay/injection باید مستقل آزموده شود.
- رخداد مشاهده یا دانلود تصویر، یک رویداد امنیتی مستقل است و حتی اگر وضعیت پرونده عوض نشود audit می‌شود.
- تشخیص چهره فقط 1:1 است؛ هیچ index یا جست‌وجوی 1:N در طرح وجود ندارد.

## وضعیت کد افزوده‌شده

### فعال و قابل آزمون

- `src/core/kiv/domain.ts`: واژگان وضعیت و transitionهای مجاز، اعتبارسنجی رضایت، تصمیم انسانی با actor/rationale/evidence و قرارداد صریح اینکه نتیجهٔ مدل فقط `review_required` یا `retry_required` است.
- `src/core/kiv/config.ts`: فعال‌سازی intake/capture به‌صورت opt-in و فقط با نسخهٔ policy، consent و retention.
- `src/core/kiv/database.ts`: pool مستقل KIV؛ فقط runtime Node خودمیزبان، URL PostgreSQL با host خصوصی/internal، TLS صریح، secretهای لازم و نام دیتابیسی متفاوت از `DATABASE_URL` را می‌پذیرد. هیچ fallback به DB اصلی وجود ندارد.
- `src/core/kiv/rate-limit.ts`: limiter پایدار فقط در DB خصوصی KIV؛ subject پیش از ذخیره با HMAC-256 پوشانده می‌شود و در خرابی DB fail-closed است، بدون fallback به Redis/DB اصلی.
- `src/core/kiv/request-security.ts`: mutationهای KIV فقط Origin دقیق same-origin و Fetch-Site سازگار می‌پذیرند تا cookie session به‌تنهایی برای CSRF کافی نباشد.
- `src/core/kiv/model-artifact.ts`: بررسی مدل‌های محلی فقط از مسیر فایل، با SHA-256 قفل‌شده، منع symlink/path escape و رد بارگذاری تا تأیید مجوز. این کد هیچ download یا اتصال شبکه‌ای ندارد.
- `src/core/kiv/storage.ts`: هنگام خواندن artifact، `O_NOFOLLOW`، regular-file check، permissionهای فایل و سقف اندازهٔ envelope اعمال می‌شود تا symlink و فایل محلی جایگزین‌شده خوانده نشود.
- `src/core/kiv/challenge.ts`: تولید nonce تصادفی ۲۵۶بیتی، digest قابل ذخیره، ترتیب غیرقابل پیش‌بینی gesture و انقضای ۳۰ تا ۱۲۰ ثانیه؛ این فقط replay-control primitive است و اثبات PAD/liveness یا سلامت دوربین نیست.
- `consumeKivChallenge` در repository به‌صورت یک UPDATE اتمیک، مصرف اول را به مالک پرونده، وضعیت capture و عمر challenge محدود می‌کند؛ عمداً API مستقل ندارد تا مصرف و enqueue پردازش بعداً در یک transaction/outbox انجام شوند.
- `src/core/kiv/national-code.ts`: تبدیل ارقام فارسی/عربی، کنترل checksum کد ملی و مقایسهٔ کاندیداهای OCR به خروجی دسته‌ای. mismatch/ambiguous فقط سیگنال بررسی است؛ تابع صراحتاً اصالت مدرک یا هویت را اثبات نمی‌کند.
- `src/core/kiv/repository.ts`: ثبت پرونده، رضایت و رویداد اولیه در یک transaction PostgreSQL؛ advisory lock و قید یکتای migration برای جلوگیری از پرونده‌های فعال هم‌زمان.
- `POST /api/specialists/me/identity-cases`: ثبت پروندهٔ حداقلی پس از احراز حساب، capability، رضایت و feature flag. endpoint هیچ فایل، تصویر، ویدئو یا دادهٔ مدل نمی‌پذیرد.
- `GET /api/specialists/me/identity-cases/[caseId]`: فقط وضعیت امن پروندهٔ خود متخصص را برمی‌گرداند؛ object key یا artifact افشا نمی‌کند.
- `POST /api/specialists/me/identity-cases/[caseId]/challenge`: challenge کوتاه‌عمر و غیرقابل‌پیش‌بینی را فقط برای پروندهٔ فعال و دارای رضایت صادر می‌کند؛ جایگزینی challenge قبلی در همان transaction آن را مصرف‌شده علامت می‌زند.
- `POST /api/specialists/me/identity-cases/[caseId]/artifacts`: پس از preflight مالکیت/رضایت، فقط در runtime خودمیزبانِ دارای disk پایدار، فایل مجاز را با AES-256-GCM و keyring نسخه‌دار ذخیره می‌کند؛ `src/core/kiv/multipart.ts` با Busboy و stream محدودشونده، سقف aggregate برابر ۲۰ MiB + overhead، سقف فایل ۲۰ MiB و حداکثر ۳ parser هم‌زمان را اعمال می‌کند، فقط فیلدهای allowlist را می‌پذیرد و از `req.formData()` استفاده نمی‌کند. نوع از magic bytes تشخیص داده می‌شود، تصویر decode و از نظر ابعاد محدود می‌شود، ویدئو به challenge مصرف‌نشده متصل می‌شود و URL/object key به client داده نمی‌شود. وقتی چهار artifact الزامی از همان attempt کامل شوند، outbox محلی برای پردازش ساخته می‌شود. این مسیر همچنان flag-gated و غیرفعال است.
- `DELETE /api/specialists/me/identity-cases/[caseId]`: پس‌گرفتن رضایت را ثبت می‌کند، کار فعال را لغو می‌کند و درخواست پاک‌سازی artifact را در outbox همان transaction قرار می‌دهد. حذف فایل فقط پس از worker خودمیزبان و سیاست retention نهایی ممکن است.
- تست‌های `src/tests/kiv-architecture.test.ts` به harness اصلی افزوده شده‌اند.

### مهاجرت پایگاه‌دادهٔ آمادهٔ بازبینی، اما عمداً اجرا/فعال نشده

- `drizzle/pending/0050_kiv_foundation.sql`: جداول افزایشی پرونده، رضایت، artifact، challenge، اجرای engine، transactional outbox، تصمیم انسانی، رخدادهای پرونده و دسترسی. outbox فقط ID و reason code می‌پذیرد و برای worker خصوصی با retry/lease طراحی شده است.
- `drizzle/pending/0050_kiv_foundation.down.sql`: rollback ایمن؛ اگر داده‌ای ثبت شده باشد عمداً متوقف می‌شود تا audit/evidence ناخواسته حذف نشود.
- Migration داخل `_journal.json` ثبت نشده است و باید فقط روی PostgreSQL اختصاصی KIV اعمال شود؛ هرگز روی DB برنامه/`karixo` اجرا نشود. هیچ FK بین DBهای جدا وجود ندارد. migration هنوز اجرا نشده؛ تا اخذ مجوز جداگانه، DB تست مجاز `karixo_arena_test_613ca157_20261025` نیز دست‌نخورده می‌ماند.

### عمداً پیاده‌سازی/فعال نشده

- UI capture و دوربین هنوز ساخته نشده؛ API دریافت فایل فقط در self-hosted durable disk و با encryption فعال می‌شود و روی Netlify/Vercel/Lambda fail-closed است. تا آماده‌شدن worker محلی و پنل artifact، `KIV_CAPTURE_ENABLED` نباید فعال شود.
- موتور OCR، face match و PAD/liveness هنوز پیاده‌سازی نشده‌اند؛ مجوز/وزن و معیار آزمون انتخاب/تأیید نشده است. فقط تولید challenge و primitive checksum مدل محلی وجود دارد؛ gesture sequence به‌تنهایی liveness نیست.
- رابط کاربری نمایش متن رضایت و ثبت اقدام کاربر هنوز ساخته نشده است؛ API فقط primitive سمت سرور دارد و تا زمان UI رضایتِ قابل مشاهده/نسخه‌دار، نباید `KIV_CASES_ENABLED` فعال شود.
- تصمیم انسانی نهایی از پنل KIV و اتصال آن به `applyIdentityReviewOutcome`؛ این مرحله تا زمانی که capture خصوصی، مشاهدهٔ artifact با مجوز حداقلی و پنل بازبینی امن وجود نداشته باشد، عمداً باز نمی‌شود.
- مهاجرت schema به `src/db/schema.ts` یا journal؛ migration فعلی SQL افزایشی است و تا تصمیم deployment ثبت نشده است.

## Feature flags

تمام flagها سمت سرور هستند و هیچ‌کدام در `NEXT_PUBLIC_*` قرار نمی‌گیرند:

- `KIV_CASES_ENABLED=true` فقط endpointهای مدیریت پرونده را آشکار می‌کند و تنها با `KIV_APP_SELF_HOSTED=true`, `KIV_DATABASE_SELF_HOSTED=true`, `KIV_DATABASE_URL` روی host خصوصی با `sslmode=require|verify-ca|verify-full` و secretهای معتبر فعال می‌شود. host عمومی، app serverless یا DB تنظیم‌نشده رد می‌شود.
- `KIV_POLICY_VERSION=<نسخه>`, `KIV_CONSENT_VERSION=<نسخه>` و `KIV_RATE_LIMIT_HMAC_SECRET=<۶۴ رقم hex>` الزامی‌اند؛ نبود هرکدام باعث غیرفعال‌ماندن endpointها می‌شود. Pool KIV جداست و هیچ KIV record به DB برنامه نوشته نمی‌شود.
- دریافت artifact علاوه بر آن نیازمند `KIV_CAPTURE_ENABLED=true`، نسخه/مدت retention (`KIV_RETENTION_POLICY_VERSION`, `KIV_ARTIFACT_RETENTION_DAYS`)، `KIV_STORAGE_MODE=local_encrypted`، مسیر absolute پایدار (`KIV_STORAGE_ROOT`) و keyring نسخه‌دار (`KIV_KEYRING_JSON`, `KIV_ACTIVE_KEY_VERSION`) است. handler روی Netlify/Vercel/Lambda صریحاً fail-closed می‌شود.
- کلید keyring فقط در secret manager محیط self-hosted تنظیم شود، نه در repo یا `NEXT_PUBLIC_*`. قبل از فعال‌سازی، طرح backup/rotation/recovery کلید و permissionهای 0700/0600 باید آزموده شوند.
- هیچ‌یک از flagها را تا پیش از آماده‌شدن UI رضایت، migration روی DB ایزوله، زیرساخت self-hosted، worker آفلاین، پنل بازبینی و مدل‌های تأییدشده فعال نکنید. فعال‌سازی flag به‌تنهایی به معنای آماده‌بودن احراز KIV نیست.

## ارزیابی مدل‌ها و تصمیم‌های فعلی

این بررسی منابع، انتخاب نهایی مدل یا ادعای دقت نیست؛ فقط baselineهای قابل بررسی را مشخص می‌کند:

- **OCR فارسی — candidate برای benchmark:** Tesseract و `fas.traineddata` در مخزن رسمی tessdata موجودند و مخزن دادهٔ مدل مجوز Apache-2.0 را اعلام می‌کند. کیفیت روی عکس کارت ملی ایرانی، اعداد فارسی/عربی، فونت/چاپ و شرایط capture پروژه هنوز سنجیده نشده؛ پس فقط کمک به بازبین و consistency check، نه اثبات اصالت. مدل باید هنگام build/provision از منبع کنترل‌شده وارد شود؛ runtime حق download ندارد. [مخزن رسمی tessdata](https://github.com/tesseract-ocr/tessdata) · [tessdata_best](https://github.com/tesseract-ocr/tessdata_best) · [مستندات Tesseract](https://tesseract-ocr.github.io/tessdoc/)
- **Face matching — هیچ وزن production فعلاً تأیید نشده:** مستند رسمی InsightFace مدل‌های ازپیش‌آموزش‌دیدهٔ عمومی را برای پژوهش غیرتجاری محدود می‌داند؛ بنابراین `buffalo_*` بدون مجوز کتبی استفاده نمی‌شود. OpenCV Zoo برای SFace مجوز Apache-2.0 در README ذکر می‌کند، اما provenance دادهٔ آموزش/حقوق وزن‌ها باید مستقل بررسی شود؛ صرف مجوز کد یا فایل کافی نیست. تا تکمیل بررسی حقوقی و ارزیابی مستقل، هیچ provider تطبیق چهره‌ای در runtime پیاده‌سازی یا فعال نشده است؛ verifier محلی فقط قالب امن provision آینده را فراهم می‌کند. [InsightFace licensing](https://github.com/deepinsight/insightface) · [OpenCV SFace README](https://github.com/opencv/opencv_zoo/blob/main/models/face_recognition_sface/README.md) · [پرسش provenance وزن‌ها در OpenCV Zoo](https://github.com/opencv/opencv_zoo/issues/313)
- **PAD/liveness:** پروژهٔ MiniVision Silent-Face-Anti-Spoofing کد و وزن‌های منتشرشده دارد، اما نتایج داخل README ادعای سازنده‌اند و برای Karixo ارزیابی مستقل یا پوشش device/attack لازم را اثبات نمی‌کنند. بنابراین فعلاً production candidate نیست. ISO/IEC 30107-3:2023 روش ارزیابی و گزارش PAD را تعریف می‌کند؛ خودش الگوریتم، امنیت کل سامانه یا حملات بیرون از capture device را تضمین نمی‌کند. [مخزن MiniVision](https://github.com/minivision-ai/Silent-Face-Anti-Spoofing) · [صفحهٔ رسمی IEC برای ISO/IEC 30107-3:2023](https://webstore.iec.ch/en/publication/81714)
- **ریسک تفاوت عملکرد:** NIST در ارزیابی الگوریتم‌های متعدد تفاوت عملکرد بین جمعیت‌ها و دامنهٔ خطای متفاوت بین الگوریتم‌ها را گزارش کرده است؛ حتی گزارش الگوریتم به‌تنهایی نتیجهٔ محصول KIV را پیش‌بینی نمی‌کند. مجموعه‌دادهٔ مجاز، نماینده و مستقل Karixo لازم است. [گزارش NIST دربارهٔ demographic effects](https://www.nist.gov/news-events/news/2019/12/nist-study-evaluates-effects-race-age-sex-face-recognition-software)

## rollout و معیار عبور

1. انتخاب و کنترل زیرساخت تحت مالکیت Karixo: ingress، DB، object storage، backup، مدیریت/چرخش کلید، شبکهٔ بدون egress برای worker و monitor داخلی.
2. ارزیابی threat model، متن رضایت و مهلت حذف؛ تعیین اینکه آیا دادهٔ خام برای بازبینی نگه داشته می‌شود و چه مدت.
3. آزمون migration 0043 روی DB ایزولهٔ مجاز، بررسی rollback خالی و snapshot؛ عدم اتصال این مرحله به `karixo`.
4. تکمیل storage/capture با scan فایل، محدودیت frame ویدئو، checksum و حذف خودکار. endpoint اکنون multipart را streaming و با سقف سخت فایل/بدنه parse می‌کند؛ reverse proxy نیز باید سقف سازگار را **پیش از bufferکردن** اعمال کند تا مصرف منابع در لایهٔ ingress محدود بماند. با وجود رفع ریسک parse-unbounded، upload هنوز خاموش بماند تا worker آفلاین، review console، مجوزها و عملیاتی‌بودن retention آماده شوند.
5. تأیید جداگانهٔ مجوز مدل و وزن‌ها، checksum امضاشده، نسخهٔ runtime، مجموعه‌دادهٔ مجاز، معیار false accept/reject و ارزیابی مستقل؛ هیچ ادعای دقت پیش از آن.
6. ابتدا حالت shadow و بازبینی انسانی اجباری. هر ابهام، شکست مدل، کیفیت نامناسب یا ناسازگاری → retry/review؛ عدم قطعیت هرگز تأیید خودکار نمی‌شود.
7. مرحلهٔ نهایی: پنل بازبینی با مجوز دیدن artifact جدا از مجوز دیدن metadata، step-up برای مشاهدهٔ دادهٔ بیومتریک، ثبت audit اجباری، و transaction واحد برای تصمیم KIV و projection هویت Karixo.

## عملیات و rollback

- migration 0043 در وضعیت pending است و هیچ پایگاه‌داده‌ای را تغییر نداده.
- down migration فقط وقتی جداول KIV خالی باشند اجراپذیر است. برای rollback سامانهٔ دارای پرونده، ابتدا فرآیند حقوقی/retention و export ممیزی لازم است؛ حذف کورکورانهٔ audit یا consent پذیرفته نیست.
- اگر feature خاموش شود، stateهای فعلی هویت Karixo دست‌نخورده می‌مانند. تا زمان فعال‌شدن مسیر کامل، مدارک موجود و جریان بازبینی فعلی ادامه دارند.
- هیچ commit، push، deployment یا اجرای migration production در این تغییر انجام نشده است.
