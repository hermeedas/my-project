# گزارش تحویل احراز هویت و اعتماد کاریکسو

**تصمیم: STAGING BLOCKED — Production NO-GO.** پیاده‌سازی و اثبات مصنوعی پیش رفته؛ پذیرش Staging مالک، استعلام مجاز واقعی، استقرار و تراکنش واقعی انجام نشده‌اند. شاخه `arena/7b86d029-karixo-platform` و [PR #37](https://github.com/brainindezak/karixo-platform/pull/37). `425c804dbbc590dbbe52f30d8e3aca61e1bc60ad` نسخهٔ قبلی Basic است، نه مبنای شمارش آزمون‌های دور دوم. `b5e94c8` پیاده‌سازی scoped را اضافه کرد؛ commit بعد آن منشأ SMS شمارهٔ جدید را نیز به قبول ارسال و مصرف یک‌باره مقید می‌کند.

| ماژول | ساخته/آزموده | باز یا مسدود |
|---|---|---|
| شخص/OTP | منشأ قبول ارسال، مصرف وابسته به challenge و نشست، HMAC و تطبیق دقیق نام فارسی؛ adapter جدا، idempotency و سقف و fail-closed | entitlementهای Shahkar و PersonInfo، مسیر خطای واقعی و مشاهدهٔ endpoint در Staging مالک |
| مدرک مستقل | License/MedicalLicense، طبقه‌بندی ریسک موجود و مدرک خصوصی، تصمیم کم‌ریسک بدون grant | مجوز منبع، اثبات وضعیت فعال/دارنده/دامنه و قبول فرایند حقوقی؛ اتصال به صدور صلاحیت بازار انجام نشده است |
| شرکت | چهار adapter، queue رمز‌شده، lease و پاک‌سازی؛ عضویت حق امضا نیست | قرارداد اختیار معتبر فعلی/مشترک و وقایع تغییرات، قرارداد مجوزها، اجرای worker روی هدف مستقل |
| ویدئو | رضایت، عبارت یک‌بارمصرف، لغو/انقضا، چهار verdict و سه امتیاز، ضدبازپخش و بدون ذخیرهٔ فایل خام | دستگاه/codec واقعی، محدودیت گیت‌وی و semantics/دقت/آستانهٔ مصوب تحت آزمون رسمی |
| تسویه | شبا و IbanInfo جدا، نسخه و مقصد، گیت `request/approve/complete` فقط با flag؛ بدون ایجاد مسیر payout | مالکیت حقوقی فقط manual؛ مسیر کامل مالی گیت‌شده به‌صورت سرتاسری و بررسی race/کارایی در Staging اثبات نشده |
| اصلاح | درخواست با دلیل، پیشنهاد AEAD، توقف، دو ناظر، وابستگی و اثبات مجدد؛ نتیجهٔ مثبت مصنوعی apply نمی‌کند | تغییر واقعی مجاز، گردش وابستگی KIV/پرداخت/صلاحیت و بازیابی وابستگی خارج DB نیازمند رویهٔ مالک؛ رد/توقف تایید قدیمی را احیا نمی‌کند |
| کاربر/کارمند | RTL، انتخاب مدرک/کارت موجود، صف نوع/وضعیت/صفحه، سابقه، تصمیم و دسترسی مدرک از ACL موجود | happy pathهای فعال مرورگری و دوربین/وب‌کیت اختصاصی هنوز آزموده نشده‌اند؛ step-up فعلی user-bound است؛ مدیریت SLA/تخصیص و سیاست کامل ارائه نشده |

### شواهد دور دوم

- واحد/قرارداد آفلاین: **۳۳/۳۳**. PostgreSQL مستقل روی Unix socket: **۱۹/۱۹ زیرآزمون** (TAP **۲۰/۲۰** با والد)، شامل مرزبندی نشست، OTP، مقایسهٔ مسیر پرداخت با fixture مثبت SQL و mock بدون grant، worker، مدرک، کنترل‌ دونفره، و بالا/پایین `0053` و `0054`. fixture SQL نتیجهٔ واقعی Provider نیست. رد مرورگر مهمان/کاربر عادی، RTL و پاسخ scoped با Provider خاموش در Chromium **۳۹۰ و ۱۲۸۰** گذشت. تست device/مرحلهٔ پذیرفته‌شدهٔ بیومتریک نیست.
- build آفلاین در mode deploy-preview، TypeScript، ESLint و `git diff --check` موفق. رگرسیون عمومی candidate **۷۴/۷۴**، بدون داده یا وجه واقعی. WebKit شاخهٔ نسخهٔ قبلی روی Cookie Consent در axe شکست داشت (`44901177874`، contrast ۲٫۲ در برابر ۴٫۵؛ `e2e/a11y.spec.ts:45,70`). اصلاح کنتراست بدون کاهش assertion در دور دوم است؛ نتیجهٔ تاریخی از نتیجهٔ CI این commit جداست.
- هر handler در نمونهٔ ۲۰ درخواست ترتیبی PG محلی پس از build: Basic p50/p95 **۵٫۰۳/۷٫۷۱ ms**، scoped **۳٫۴۸/۷٫۴۹**، صف **۴٫۹۶/۷٫۰۸**. در نمونهٔ مستقل بعد از سخت‌گیری SMS، p95 به‌ترتیب ۵٫۶۵، ۹٫۲۶ و ۱۲٫۵۳ ms بود. این مقایسهٔ مسیرها در یک محیط است؛ نه قبل‌و‌بعد با dataset یکسان، نه SLA یا برآورد p95 زیر بار. برآورد RTT و هزینهٔ Provider، بار همزمان، هشدار، و پایش رهاشدگی job برای Staging لازم است.
- CI نسخهٔ قبلی: Chromium، Firefox، قرارداد/build و DB/recovery سبز؛ WebKit و چند check پنل میزبان قرمز بودند؛ ریشهٔ آن checkها تأیید نشد. برای نتیجهٔ commit جاری، Checks همان [PR](https://github.com/brainindezak/karixo-platform/pull/37/checks) ملاک است نه حال نسخهٔ قبلی.
- migrationهای pending بخشی از journal خودکار نیستند. برگشت scoped شاهد/صف را حذف می‌کند؛ rollback اعمال تغییر شماره/هویت در حساب را معکوس نمی‌کند. فقط DB موقت migration شد. بازیابی کلید/backup در میزبان مالک هنوز اثبات نشده است.

### وضعیت دسترسی حساب: ۱۹ از ۱۹ Unverified Access

| عملیات | وضعیت | عملیات | وضعیت |
|---|---|---|---|
| Shahkar | Unverified Access | ShahkarLite | Unverified Access |
| ShahkarPro | Unverified Access | PersonInfo | Unverified Access |
| PersonData | Unverified Access | VideoVerifySpeechText | Unverified Access |
| VideoVerify | Unverified Access | License | Unverified Access |
| MedicalLicense | Unverified Access | CompanyInfo | Unverified Access |
| CompanyMembers | Unverified Access | CompanyNewspapers | Unverified Access |
| CompanySignatories | Unverified Access | CardMatch | Unverified Access |
| CardMobileMatch | Unverified Access | IbanMatch | Unverified Access |
| IbanMatchPro | Unverified Access | IbanInfo | Unverified Access |
| SmsOTP | Unverified Access | — | — |

### مسیر رفع مانع

۱. مجوز کتبی endpointها و fixture رسمی از مالک/Provider، همراه سقف و هزینه، IP خروجی، retention و کدهای قراردادی؛ سطح Business 2 کافی نیست. ۲. Preview خصوصی با DB مجزا، target attestation/TLS، role حداقلی و secrets فقط در Secret Store؛ اعمال بررسی‌شدهٔ schema و ثبت دو ناظر مستقل. ۳. تعیین محدودیت video/host، SLA صف، سیاست حقوقیِ شواهد و تست backup/key recovery. ۴. اجرای مثبت/منفی مجاز، گیت مالی فقط با دفتر کل مصنوعی، مرور UI/امنیت/همزمانی و ثبت نتیجه و امضای مالک. [راهنمای دقیق فعال‌سازی](OWNER-STAGING-SETUP.md)، [قرارداد](APIIR-INTEGRATION.md)، [معماری](IDENTITY-ARCHITECTURE.md)، [امنیت](IDENTITY-SECURITY.md)، [گردش کاربر](IDENTITY-VERIFICATION-FLOWS.md) و [راهنمای ناظر](IDENTITY-ADMIN-GUIDE.md).

## بایگانی: شواهد نسخهٔ Basic در `425c804` (نه وضعیت شاخهٔ فعلی)



| حوزه | نتیجه |
|---|---|
| دامنه و قرارداد Provider | **۲۳ از ۲۳** `src/tests/identity-pilot.test.ts`. Transport کاملاً مصنوعی است؛ هیچ اتصال به `s.api.ir`. fixture مثبت می‌تواند decoder را بسنجد ولی به level یا پروفایل Verified تبدیل نمی‌شود. |
| DB + کنترل HTTP | **۱۱ از ۱۱** زیرآزمون `scripts/tests/identity-pg.ts` روی PostgreSQL 18.4 تازه و Unix socket بدون TCP، پس از migration عادی. شامل فراخوانی مستقیم handlerهای Next؛ داده/نشست و step-up فقط fixture. |
| مرورگر | Chromium روی preview build آفلاین در عرض‌های **۳۹۰ و ۱۲۸۰**: RTL، یک h1، بدون overflow، بازیابی وضعیت پس از refresh، نبود فرم PII وقتی Provider غیرفعال است، 404 برای مهمان/مشتری در مسیر غیرمجاز و noindex. این آزمون دستگاه واقعی، ویدئو، Provider یا staging حساب مالک را پوشش نمی‌دهد. |
| رگرسیون سراسری | **۷۳ از ۷۳** مجموعه در candidate محلی با DB مصنوعی، شامل آزمون جدید؛ build hosted آفلاین، TypeScript، ESLint و بررسی whitespace جداگانه. اجرای CI پس از push مستقل است. |

```sh
B="$PWD/node_modules/@embedded-postgres/linux-x64/native"
LD_LIBRARY_PATH="$B/lib" bash scripts/tests/run-local-identity.sh "$B/bin"
bash scripts/tests/run-local-acceptance.sh "$B/bin" candidate
CONTEXT=deploy-preview NEXT_PUBLIC_SITE_URL=https://fixture.invalid npm run build:hosted
# گزینهٔ مرورگر، پس از build آفلاین و نصب Chromium برای Playwright:
LD_LIBRARY_PATH="$B/lib" bash scripts/tests/run-local-identity.sh "$B/bin" --browser
```

## پوشش سناریوها و محدودیت اعتبار گزارش

| سناریوهای درخواستی | سطح آزمون و نتیجه |
|---|---|
| Shahkar مثبت/منفی/عدم تطابق تلفن | fixture HTTP برای سه حالت، شرط `success:true`، نوع boolean و شمارهٔ سمت سرور؛ هیچ نتیجهٔ mock به پروفایل ارتقا نمی‌دهد. |
| مشخصات نامنطبق/فوت/ناقص | validator PersonInfo برای کد ملی، نام، نام پدر، فوت، gender ناقص/ناشناخته و تاریخ شمسی. Provider واقعی و semantics تاریخ تولد هنوز آزمایش نشده. |
| خطای موقت/timeout/قطع ارتباط | HTTP `401/403/429/503`، abort timeout، قطع stream، JSON نامعتبر و سقف پاسخ؛ بدون retry، بدون تبدیل به mismatch. |
| تکرار و همزمانی | same key، different key concurrent، reuse key با ورودی متفاوت، lease فعال؛ یک dispatch. unique واقعی PostgreSQL برای fingerprint (fixture SQL فقط برای transition). |
| تغییر شماره و کد ملی | هر دو درخواست تغییر سطح را freeze می‌کنند؛ اکانت عوض نمی‌شود. تغییر legacy و رجوع شماره proof را احیا نمی‌کند. بازتأیید بعد از تکمیل اصلاح هنوز ساخته نشده. |
| موفقیت ویدئو/زنده‌سنجی/چهره/گفتار/اندازه | فقط validator و fixture برای verdictهای مثبت/منفی، score و Base64 oversize. هیچ capture، phrase session یا استعلام ویدئو اجرا نشده. |
| پروانه منقضی/دارندهٔ غلط | parser License با fixture؛ وضعیت تداوم اعتبار/دامنه به صورت manual review. MedicalLicense live یا تأیید صلاحیت نهایی وجود ندارد. |
| شرکت غیرفعال/فقدان حق امضا | parser CompanyInfo/CompanySignatories با fixture؛ عضو یا سهامدار/مدیر بودن به عنوان اختیار تلقی نمی‌شود. |
| شبای اشتباه/دارندهٔ غلط | checksum پیش از فراخوانی مصنوعی، پاسخ منفی و نبود retry؛ live و برداشت/تسویه به مسیر وصل نشده. |
| staff غیرمجاز/سطح جعلی | session نقش ناسازگار، عدم allowlist، step-up، بدنهٔ اضافه و Origin متفاوت؛ عدم اعطا، ثبت دسترسی صف. مسیر رضایت تولید یا دور زدن gate واقعی بازار با این پایلوت آزمایش نشده چون به آن وصل نیست. |
| ازسرگیری/مهاجرت غیرمخرب | سرویس تازه progress قبلی را می‌خواند، وضعیت در مرورگر قابل بازیابی؛ دادهٔ خام فرم ذخیره نمی‌شود. up/down با تطابق snapshot جدول کاربر/نشست، soft-delete آزمایشی و نبود backfill. |

**۰ درخواست live، ۰ درخواست پولی، ۰ پروندهٔ واقعی.** این نتایج مجوز استفادهٔ عملیاتی نیستند. هنوز برای تولید: entitlement، هزینه و IP/TLS، آزمون Provider مجاز، امنیت و نگهداری عملیاتی، اجرای کامل متوسط و قوی، کنترل دو نفره و گردش اصلاح، اتصال به سیاست و تسویه، بازیابی و پاک‌سازی backup.
