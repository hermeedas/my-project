# چک‌لیست مالک — فقط محیط آزمایشی جداگانه

**دامنه:** فقط متخصص fixture رسمی در allowlist؛ مشتری حتی در صورت درج تصادفی وارد KYC نمی‌شود. قبل از هر اتصال واقعی، Merchant، تعرفه/entitlement API.ir و کنترل توقف فروش/اجرا باید تکمیل شوند. [گیت انتشار](release-handoff-fa.md).

**وضعیت: STAGING BLOCKED / Production NO-GO.** این راهنما دستور اجرا در تولید نیست. این تغییر با secret واقعی و endpointهای پولی آزمایش نشده است. تا وقتی API.ir دادهٔ مصنوعی مجاز برای endpointهای فعال‌شونده فراهم نکرده، پنل روشن نشود و هیچ دادهٔ واقعی جایگزین نشود.

1. **دسترسی کتبی:** از داشبورد و پشتیبانی API.ir مجوز Shahkar و PersonInfo را جداگانه تأیید کنید: Trust Level، صلاحیت ارسال دادهٔ آزمون، مستند کدهای gender در PersonInfo، کدهای خطا، نرخ، قیمت/حالت خطا، هزینه و سقف هر تست، SLA و نگهداری payload. Business Level 2 را به تنهایی ملاک قرار ندهید. approval، هزینه، IP خروجی و سقف آزمون را بدون ارسال credential ثبت کنید.
2. **محیط:** یک محیط staging مستقل (مثلاً سرویس staging جدا روی همان پلتفرم) یا preview خصوصی با DB کاملاً مستقل بدون اطلاعات واقعی، نقش runtime کم‌اختیار، TLS verify-full به DB، Secret Store سرور، limiter پایدار (`RATE_LIMIT_BACKEND=postgres`)، و پیامک آزمون تحت مجوز. از هیچ میزبان preview عمومی با DSN یا secret تولید مشترک استفاده نکنید. روی کلید API.ir فقط IPهای ثابت محیط آزمون را مجاز کنید و تأیید TLS را فعال نگه دارید. از CI یا ISP متغیر با allowlist باز تماس نزنید. proxy/APM را برای عدم ثبت body و headerهای احراز بررسی کنید.
3. **Migration:** DBA هدف را خارج از برنامه کنترل کند؛ `drizzle/pending/0053_identity_pilot.sql` خارج از journal است و خودش تراکنش دارد. روی همان DB خالی پس از baseline عادی به ترتیب `0053` سپس `0054_identity_assurance.sql` را با migration role و توقف روی اولین خطا اعمال کنید. اجرای SQL از داخل همین Agent روی محیط مالک انجام نشده. قبل/بعد از نصب، کاربران/session و schema قبلی را مقایسه کنید. rollback به ترتیب `0054_identity_assurance.down.sql` سپس در صورت خروج کامل `0053_identity_pilot.down.sql`، پس از خاموش کردن پایلوت؛ جداول پایلوت به‌عمد پاک می‌شوند و دادهٔ قبلی محفوظ می‌ماند.
4. **پیکربندی و secretها** (مقادیر secret را نه در چت، نه در `.env` داخل repo و نه در PR وارد کنید):

| متغیر | کاربرد |
|---|---|
| `KARIXO_IDENTITY_PILOT=isolated-staging` | پیش‌فرض unset؛ `CONTEXT=deploy-preview` یا یک محیط staging مستقل با کنترل مستقل زیر؛ نه host یا DB تولید. |
| `IDENTITY_HMAC_KEY` | **Secret**، دقیقاً ۳۲ بایت تصادفی در نمایش ۶۴ رقم هگز، مستقل از auth/OTP/هر کلید دیگر. |
| `IDENTITY_STAGING_USER_IDS` | فهرست comma-separated شناسه‌های ثابت اکانت‌های تست متخصص. هیچ شماره یا کد ملی وارد این فهرست نکنید. |
| `IDENTITY_STAGING_REVIEWER_IDS` | فهرست محدود شناسهٔ staff مجاز در محیط تست؛ RBAC و step-up همچنان الزامی‌اند. |
| `APIIR_TOKEN` | **Secret**، توکن اختصاصی این محیط. هرگز `NEXT_PUBLIC_*` نباشد؛ خارج از آزمایش revoke شود. |
| `APIIR_LIVE_CONFIRMATION=owner-approved-staging-only` | **فقط پس از مجوز صریح مالک برای فراخوانی واقعی با fixture رسمی و بودجهٔ اعلام‌شده** تنظیم شود. نبود آن یعنی هیچ تماس live. |
| `APIIR_STAGING_SERVICES=Shahkar,PersonInfo` | تنها پس از تأیید مجوز هر دو. عملیات پیشرفته علاوه بر این فهرست گیت‌های زیر را لازم دارند. |
| `APIIR_PERSONINFO_GENDER_CODES` | فهرست کدهای عددی comma-separated که API.ir برای **PersonInfo** تأیید کرده است؛ مقدار پیش‌فرض ندارد. |
| `OTP_PROVIDER=melipayamak` | مسیر فعلی پیامک، credentialهای فعلی اما جدا از تولید و فقط برای مقصد مصنوعی مجاز. `ALLOW_TEST_AUTH`، `E2E_ALLOW_TEST_AUTH` و mock flags نباید فعال باشند. |

5. **آزمون مرحله‌ای:** ابتدا بدون `APIIR_LIVE_CONFIRMATION`، 404/عدم دسترسی، OTP، noindex/no-store، گزارش صف، log redaction، حفاظت DB و rollback را تست کنید. فقط با مجوز مرحلهٔ ۱–۴ کیس‌های provider-approved را اجرا و نتیجه را جداگانه با سطح `live staging` و بدون محتوا ثبت کنید؛ هیچ تماس تستی در این تحویل انجام نشده است. بررسی کنید که egress/TLS، scope و billing درست‌اند و timestamp و موفقیت واقعی از fixture گواهی شده‌اند.
6. **پس از آزمون:** متغیر فعال‌سازی را unset کنید، کلید آزمایشی را revoke، حساب/DB/backup را طبق مصوبه پاک کنید و شمار درخواست/هزینه و نتیجهٔ آزمون بدون PII را ثبت کنید. rollout برای کاربران واقعی، DNS، مالی و release نیازمند تصمیم مستقل و رفع همهٔ موانع گزارش است.

## گیت‌های جداگانهٔ دور دوم

| تنظیم سرور | پیش‌شرط فعال‌سازی |
|---|---|
| `APIIR_STAGING_FIXTURE_HMACS` | manifest خصوصی HMAC از tupleهای مصوب، مطابق [قرارداد](APIIR-INTEGRATION.md). هیچ‌وقت کد ملی، شماره، سریال یا شبا را در manifest متنی و لاگ قرار ندهید. |
| `IDENTITY_STAGING_OTP_CONFIRMATION=owner-approved-fixtures-only` و `IDENTITY_STAGING_OTP_PHONE_HMACS` | مجوز جداگانهٔ ملی‌پیامک و شماره‌های رسمی fixture؛ runtime تولیدی در deploy-preview، سه secret پیامک، TLS، و عدم fallback. وضعیت قبول ارسال به‌تنهایی proof نیست؛ مصرف موفق challenge در همان نشست نیز لازم است. |
| `IDENTITY_EXTENDED_PROVIDER_CONFIRMATION=owner-approved-fixtures-only` | بعد از اثبات مجوز هر عملیات در `APIIR_STAGING_SERVICES`؛ فقط گزینه‌هایی که آزمون خواهند شد. |
| `IDENTITY_VIDEO_MIME` و `IDENTITY_VIDEO_THRESHOLDS` | فقط `video/webm` یا `video/mp4` طبق قرارداد واقعی، و سه عدد صحیح face/liveness/speech در بازهٔ کف مستند تا ۱۰۰؛ حد واقعی codec/بایت/timeout با Provider و host تأیید شود. |
| `IDENTITY_STAGING_DECISION_IDS` | allowlist تصمیم، مستقل از allowlist خواندن و RBAC؛ دو کارمند متمایز با نشست مستقل و step-up، super_admin برای سخت‌تر کردن policy. |
| `IDENTITY_CHANGE_ENCRYPTION_KEY` | secret ۳۲ بایت هگز، مستقل از HMAC؛ برای پیشنهاد ساختاریافته و صف شرکت. مالک کلید، retention و ترتیب پاک‌سازی/بازیابی را پیش از روشن کردن تصویب کند. |
| بازاستعلام و SMS تغییر هویت | بسته است؛ هیچ flag قدیمی آن را فعال نمی‌کند. نیازمند طراحی، رضایت، فاکتور و پذیرش مستقل. |
| `IDENTITY_BUSINESS_WORKER=staging-only` | job خصوصی با `npm run identity:worker -- deliver` و `-- cleanup`؛ DB مستقلِ دارای نام staging، `KARIXO_MANAGED_TARGET_ID`، `KARIXO_MANAGED_TARGET_ENDPOINT` و `DATABASE_SSL=verify-full`، نقش بدون superuser. اجرای هر tick یک job، زمان‌بندی/هشدار backlog و cleanup جدا؛ delivery قبل از مجوز API فعال نشود. |
| `IDENTITY_IBAN_METHOD=IbanMatchPro` (اختیاری) | بدون آن IbanMatch؛ تغییر روش فقط با scope و entitlement آزموده؛ هر دو همراه IbanInfo. هیچ fallback. |
| `IDENTITY_ENFORCE_STAGING_SETTLEMENT=true` | فقط DB و دفتر کل مصنوعی بدون امکان برداشت واقعی، پس از گواهی کارت/شبا؛ اثر بر request، approve، complete و مسیر رد/برگشت وجه بسنجید. در Production فعال نکنید. |

قبل از پذیرش: baseline، تست واقعی مجاز مثبت و خطا برای هر سرویس لازم، صف/بازیابی/قطع worker و پاک‌شدن ciphertext، قرارداد امضای منفرد/مشترک و مالکیت حقوقی، دسترسی به فایل خصوصی پس از revocation، عدم درج اطلاعات حساس در لاگ Provider/host/APM، بررسی همزمانی مالی، بودجهٔ قابل توقف، زمان نگهداری و بازیابی از backup را با شواهد و امضای مالک ثبت کنید. چرخش کلید HMAC مستلزم invalidate و re-enroll است؛ تغییر کلید رمز پیش از تعیین تکلیف job/درخواست‌ موجود داده را غیرقابل‌بازیابی می‌کند. rollback کد/DDL **اعمال اصلاح حساب را برنمی‌گرداند** و دادهٔ scoped را حذف می‌کند؛ قبل از اجرا snapshot رمزدار و برنامهٔ تطبیق داشته باشید. هیچ فرایند تاییدشده برای تولید در این تحویل وجود ندارد.


### انشعاب خصوصی staging روی Runflare

از [راهنمای Runflare](RUNFLARE-DEPLOY-FA.md) استفاده کنید. در imageهای production، `CONTEXT=production`، `NODE_ENV=production` و `KARIXO_MANAGED_RUNTIME=true` نشان‌دهندهٔ حالت اجرایی سخت‌گیرانه‌اند؛ فقط `KARIXO_DEPLOYMENT_ENV=staging`، marker مستقل `IDENTITY_MANAGED_TARGET_ID` مطابق endpoint ثبت‌شده و DB در بخش نام `staging` و TLS verify-full اجازهٔ مسیر fixture را می‌دهند. وب و Worker قبل از egress نتیجهٔ attestation را از DB خود می‌گیرند. `IDENTITY_STAGING_VIDEO_CAPTURE=true` فقط برای Staging و فقط در مسیر ضبط احراز، دوربین/میکروفن same-origin را از policy عمومی deny جدا می‌کند؛ API هم جداگانه اجازه، هدف و رضایت را کنترل می‌کند. در حالت Production هیچ override مجاز نیست. هیچ Secret یا فراخوانی در CI قرار نمی‌گیرد.
