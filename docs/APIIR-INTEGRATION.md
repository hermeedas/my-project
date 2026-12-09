# API.ir — قرارداد عمومی، دسترسی حساب و حالت اجرا

**مرز زندهٔ Basic:** وجود `apiIrGrant` گواه entitlement نیست و مسیر HTTP پایلوت یا بازاستعلام تغییر هویت را باز نمی‌کند. `Shahkar` و `PersonInfo` فقط از Worker فاکتور پرداخت‌شدهٔ متخصص و در حالت billing مصوب خارج می‌شوند. سایر قراردادها مجوز فروش نیستند. [گیت انتشار](release-handoff-fa.md).

## نتیجهٔ بررسی

- منابع: [OpenAPI JSON 3.1.1 / v1.0.0](https://s.api.ir/openapi/v1.json) (نشانی کوتاه [JSON](https://s.api.ir/json))، [Scalar / مثال‌های رسمی](https://s.api.ir/code)، [SDK رسمی TypeScript در commit `90e0fa4`](https://github.com/api-ir/typescript-sdk/tree/90e0fa4c008b059c31d1529fd9be5a7c903d9349)، [کاتالوگ](https://api.ir)، [پنل](https://p.api.ir) و [صفحهٔ وضعیت](https://status.api.ir/status/api-ir). دسترسی به [Postman معرفی‌شده](https://documenter.getpostman.com/view/40733477/2sAYJ7gJsi) در این بررسی ناموفق بود؛ محتوایش مبنا قرار نگرفت. فایل کامل JSON از shell قابل دریافت نبود؛ ماتریس با قرارداد/Scalar وب و کد `src/services` در SDK تطبیق داده شد.
- **Confirmed usable: هیچ سرویس.** برای هر ۱۹ endpoint زیر وضعیت حساب مالک **Unverified Access** است. Business Level 2 گزارش مالک است و حق دسترسی به Trust Level یا سرویس خاص را ثابت نمی‌کند. PersonInfo صریحاً Trust Level می‌خواهد. PersonData صریحاً فقط برای سازمان/شرکت با مجوزهای لازم عرضه می‌شود؛ جزئیات مدارک/قرارداد روشن نیست. برای سایر ردیف‌ها نوع مجوز افزوده، SLA موردی، ظرفیت، قیمت، سقف و کسر هزینه در حالت خطا تا تأیید پنل/پشتیبانی نامعلوم است. برای افزودن خودکار نام کسب‌وکار به SmsOTP، مستند سطح ۱ با اینماد یا تیکت را ذکر می‌کند؛ این شرط را به ارسال پایه تعمیم نمی‌دهیم.
- مدل عمومی SDK پرداخت بر اساس مصرف است؛ تفاوت قیمت Lite در مستند ذکر شده اما عدد قراردادی نداریم. وضعیت سبز عمومی اثبات سلامت همهٔ سرویس‌ها، مجوز حساب، یا SLA آینده نیست. Echo یک قرارداد جداگانه برای sandbox است و هویت/entitlement را تأیید نمی‌کند. **هیچ POST به Provider، از جمله Echo، انجام نشده است.**

## ماتریس قرارداد

شش مسیر بدون egress (`ShahkarLite`, `ShahkarPro`, `PersonData`, `CardMatch`, `CardMobileMatch`, `SmsOTP`) کد قرارداد و آزمون مصنوعی دارند؛ به عنوان fallback یا قابلیت محصول سیم‌کشی نشده‌اند. سایر ۱۳ مسیر از gating تأیید مستقل محیط/حساب/tuple عبور می‌کنند.

همهٔ ردیف‌ها: `POST https://s.api.ir/api/sw1/<endpoint>` با Bearer سرور و JSON. فیلدهای درخواست `string` و الزامی‌اند مگر خلاف آن درج شده باشد. `birthDate` شمسی با نمونهٔ `1370/1/1`، `mobile` شکل `09xxxxxxxxx`، `iban` شامل `IR` و ۲۴ رقم است. کد ملی رشته می‌ماند تا صفرهای ابتدایی از بین نرود. زمان جدول مقدار پیش‌فرض **SDK به ثانیه** است، نه تضمین/سقف Provider. پاسخ‌های ساختاری ممکن است null یا ناقص باشند؛ نمونه‌ها جایگزین validation نیستند.

| endpoint | درخواست | `data` و تفسیر لازم | SDK | مسیر Karixo | دسترسی حساب |
|---|---|---|---:|---|---|
| Shahkar | `nationalCode,mobile,isCompany` (boolean اجباری در OpenAPI؛ SDK پیش‌فرض `false`) | boolean؛ `true` فقط همراه HTTP صحیح و `success:true` | 30 | adapter آزمایشی، خاموش؛ `isCompany:false` | Unverified Access |
| ShahkarLite | `nationalCode,mobile` | boolean؛ تفاوت قیمت/روش استعلام در مستند، نه fallback خودکار | 30 | fixture قراردادی تایپ‌شده؛ بدون live | Unverified Access |
| ShahkarPro | `nationalCode,mobile,isCompany` (boolean اجباری؛ SDK پیش‌فرض `false`) | boolean؛ باز هم شرط صریح پاسخ مثبت | 30 | fixture قراردادی تایپ‌شده؛ بدون live | Unverified Access |
| PersonInfo | `nationalCode,birthDate` | `nationalCode,firstName,lastName,fatherName` رشته/nullable؛ `alive` boolean/nullable؛ `gender` int32/رشتهٔ عددی/nullable؛ تاریخ تولد در پاسخ تکرار نمی‌شود | 30 | adapter آزمایشی، خاموش؛ مشروط به Trust Level | Unverified Access |
| PersonData | `nationalCode,birthDate` | موارد بالا + `imageBase64` nullable؛ OpenAPI برای این endpoint کد `1/2` را توضیح می‌دهد؛ برای PersonInfo mapping را تأیید کنید | 60 | fixture قراردادی تایپ‌شده؛ بدون live؛ مجوز اضافه، بدون دریافت عکس | Unverified Access |
| VideoVerifySpeechText | `{}` | string nullable؛ متن معتبر باید سمت سرور به کیس/جلسه، رضایت و انقضا bind شود | 30 | آداپتور و نشست یک‌بارمصرف؛ مشروط به fixture | Unverified Access |
| VideoVerify | `nationalCode,birthDate,serialNumber` (حداقل ۵)، `speechText` (حداقل ۱۰)، `videoBase64`؛ اختیاری `matchingThreshold,livenessThreshold,speechThreshold` عدد صحیح/رشتهٔ عددی با پیش‌فرض ۸۰/۸۰/۵۰ | `isPassed,isMatch,isLiveness,isSpeechMatched` boolean + `matchingScore,livenessScore,speechScore`؛ تمام verdictها و score معتبر لازم‌اند | 120 | آداپتور و ضبط موقت؛ خاموش تا تأیید قالب/آستانه و fixture | Unverified Access |
| License | `trackingCode` | `title,trackingCode,isuuer` (املای قرارداد)، `fullName,fatherName,nationalCode,phone,issueDate,expireDate,province,city,address,postalCode` رشته/nullable؛ بدون پرچم صریح revoked/active؛ تاریخ و دارنده شرط لازم، نه کافی | 30 | آداپتور؛ فقدان شاهد فعال/دامنه → بررسی انسانی | Unverified Access |
| MedicalLicense | `medicalCode` | `firstName,lastName,medicalCode,degree,city,membershipType` و `licenses[]` با `licenseType,licenseCity,relatedDegree,expireDate,isActive`؛ کد ملی دارنده در مدل عمومی نیست | 60 | آداپتور؛ نام/عضویت برای احراز دارنده کافی نیست | Unverified Access |
| CompanyInfo | `nationalID` | `nationalID` در پاسخ عدد (OpenAPI int64 یا رشتهٔ عددی)، `active` بولی، نام/نوع/ثبت/نشانی/پایان؛ شناسهٔ دقیق + فعال لازم، نه کافی | 30 | آداپتور صف؛ فعال بودن شرط لازم است | Unverified Access |
| CompanyMembers | `nationalID` | `boardMembers[]` با شناسه و سمت و `shareHolders[]` با شناسه و سهم؛ هیچ‌یک به تنهایی حق امضا یا نمایندگی نیست | 30 | آداپتور صف؛ عضویت اختیار نیست | Unverified Access |
| CompanyNewspapers | `nationalID` | آرایهٔ آگهی/nullable، از جمله `newsID,nationalID,publicationDate,description,letterNumber`؛ ترتیب و تغییرات بعدی باید بررسی شوند | 60 | آداپتور صف؛ تفسیر حقوقی لازم | Unverified Access |
| CompanySignatories | `nationalID` | `signholders` گروه‌های الزامی، عادی و هر دو؛ `personID`، `allowedTopics`, `signatureFullText`، تاریخ آگهی و سمت‌های مدت‌دار؛ حضور در فهرست ≠ اختیار منفرد/موضوعی | 60 | آداپتور صف؛ حق امضای فعلی را خودکار صادر نمی‌کند | Unverified Access |
| CardMatch | `nationalCode,birthDate,cardNumber` | boolean؛ کارت جایگزین مالکیت حساب تسویه نیست | 30 | fixture قراردادی تایپ‌شده؛ بدون live | Unverified Access |
| CardMobileMatch | `mobile,cardNumber` | boolean؛ تطبیق موبایل با کارت، نه تطبیق کد ملی با شبا | 30 | fixture قراردادی تایپ‌شده؛ بدون live | Unverified Access |
| IbanMatch | `nationalCode,birthDate,iban` | boolean تطبیق دارنده؛ checksum باید قبل از آن انجام شود | 30 | آداپتور مقید به مقصد؛ آزمون مصنوعی، live فقط با مجوز مستقل | Unverified Access |
| IbanMatchPro | `nationalCode,iban` | boolean؛ بدون تاریخ تولد؛ بدون fallback خودکار | 30 | آداپتور قابل انتخاب؛ بدون fallback | Unverified Access |
| IbanInfo | `iban` | `name,bankName` nullable و `active` boolean؛ نام یا فعال بودن جایگزین تطبیق مالکیت نیست | 30 | آداپتور؛ شاهد فعال بودن، نه مالکیت | Unverified Access |
| SmsOTP | `code,mobile` و `template` اختیاری (int32 یا رشتهٔ عددی؛ پیش‌فرض ۱) | boolean ارسال؛ کد باید توسط کاریکسو تولید، محدود، مصرف و تأیید شود | 30 | fixture قراردادی تایپ‌شده؛ بدون live؛ OTP کاریکسو همچنان Melipayamak | Unverified Access |

## ردگیری فراخوان محصول

وجود تابع در SDK یا adapter به معنای فعال بودن مسیر محصول نیست. نگاشت زیر در کد بازبینی شده؛ تمام مسیرهای متصل فقط در staging ثبت‌شده، پس از کنترل مجوز و tuple رسمی قابل فراخوان‌اند.

| عملیات | فراخوان واقعی در مخزن | وضعیت محلی |
|---|---|---|
| Shahkar | `IdentityBilling.workOne` ← `IdentityPilot.verify` (مرحلهٔ `shahkar`) | فقط Worker فاکتور Basic؛ بازاستعلام اصلاح بسته، نتیجهٔ مصنوعی کافی نیست |
| PersonInfo | همان Worker، مرحلهٔ `person` فقط پس از گام لازمِ قبلی | مجوز Trust و قرارداد کد جنسیت تأیید نشده |
| ShahkarLite | فقط `syntheticApiIrUnconnectedContracts` | بدون فراخوان محصول؛ fallback نیست |
| ShahkarPro | فقط `syntheticApiIrUnconnectedContracts` | بدون فراخوان محصول؛ fallback نیست |
| PersonData | فقط `syntheticApiIrUnconnectedContracts` | بدون فراخوان محصول و ذخیرهٔ عکس |
| VideoVerifySpeechText | `IdentityAssurance.openVideo`، مرحلهٔ `phrase` | نشست و رضایت جدا؛ آزمون دستگاه واقعی انجام نشده |
| VideoVerify | `IdentityAssurance.submitVideo`، مرحلهٔ `video` | شاهد liveness/face/speech؛ هیچ ارسال واقعی در آزمون |
| License | `IdentityAssurance.run`، credential `LICENSE` | برای فعال بودن مجوز و دامنه کافی نیست |
| MedicalLicense | `IdentityAssurance.run`، credential `MEDICAL` | نام/عضویت به‌تنهایی دلیل صلاحیت نیست |
| CompanyInfo | `IdentityAssurance.workOneBusiness` (مسیر worker آزمایشی، مرحلهٔ `company`) | وضعیت شرکت، نه حق امضا |
| CompanySignatories | همان صف، `authority` | نیازمند تفسیر آگهی، مدت و امضای مشترک |
| CompanyNewspapers | همان صف، `notices` | آگهی خام اجازهٔ اقدام یا برداشت نمی‌دهد |
| CompanyMembers | همان صف، `members` | شاهد عضویت، بدون صدور اختیار |
| CardMatch | فقط `syntheticApiIrUnconnectedContracts` | بدون فراخوان محصول و بدون صدور مالکیت شبا |
| CardMobileMatch | فقط `syntheticApiIrUnconnectedContracts` | بدون فراخوان محصول |
| IbanMatch | `IdentityAssurance.run`، شخص حقیقی، مرحلهٔ `iban` | انتخاب صریح مسیر پایه، بدون fallback |
| IbanMatchPro | همان نقطه، انتخاب صریح `IDENTITY_IBAN_METHOD` | قرارداد جدا؛ تأیید حساب نامعلوم |
| IbanInfo | `IdentityAssurance.run`، `iban_info` پس از تطبیق معتبر | فعال بودن، شاهد مستقل از تطبیق مالکیت |
| SmsOTP | فقط `syntheticApiIrUnconnectedContracts` | نه OTP واقعی، نه شاهد هویت؛ Melipayamak مستقل |

## بازاعتبارسنجی PR #39

مسیر هر ۱۹ ردیف از نسخهٔ پین‌شدهٔ SDK دوباره خوانده شد. تست مستقل `All 19 API.ir operations` گیت محیط، توکن، allowlist و مرز contract-only را بدون transport واقعی می‌سنجد. وضعیت اجرایی دقیق:

- **فقط فاکتور پرداخت‌شدهٔ Basic با نقش و نسخهٔ جاری و گیت لحظهٔ شروع ارسال:** `Shahkar` و `PersonInfo`. مالک باید تعرفه، هزینهٔ خطا، Trust، mapping و fixture هرکدام را مستقل تأیید کند.
- **پایلوت gated؛ نه پذیرش و نه مجوز فروش:** `VideoVerifySpeechText`، `VideoVerify`، `License`، `MedicalLicense`، `CompanyInfo`، `CompanyMembers`، `CompanyNewspapers`، `CompanySignatories`، `IbanMatch`، `IbanMatchPro`، `IbanInfo`. این مسیرها جایگزین Basic یا وجه اثبات‌شده نیستند.
- **فقط قرارداد مصنوعی؛ هیچ مسیر اجرا یا fallback محصول:** `ShahkarLite`، `ShahkarPro`، `PersonData`، `CardMatch`، `CardMobileMatch`، `SmsOTP`.

برای تک‌تک این ۱۹ عملیات، **دسترسی حساب، تعرفه، رفتار کسر هزینه، محدودیت و SLA تأیید نشده‌اند**. آزمون گیت صرفاً رفتار کد را اثبات می‌کند؛ هیچ درخواست آزمایشی به Provider ارسال نشد.

## سخت‌گیری Transport

SDK رسمی مسیر و نوع‌ها را روشن می‌کند، اما `data` را cast می‌کند، به جای کنترل مستقیم وضعیت HTTP فقط envelope می‌خواند، پیام خام را برمی‌گرداند و گزینهٔ خاموش کردن بررسی SSL دارد. مسیر جدید از SDK به عنوان مرجع استفاده می‌کند نه مرجع اعتبارسنجی؛ host ثابت، بدون redirect، timeout واقعی ۳۰ ثانیه برای عملیات پایه و سایر عملیات کوتاه، ۶۰ ثانیه برای MedicalLicense/CompanyNewspapers/CompanySignatories و ۱۲۰ ثانیه برای VideoVerify و سقف پاسخ ۶۴ KiB دارد. سقف شکل درخواست ویدئو در validator برابر **۵٬۰۰۰٬۰۰۰ بایت Base64** است (محافظه‌کارانه نسبت به «۵ مگابایت» مستند؛ واحد دقیق، codec، مدت، نوع سریال و محدودیت درگاه باید با Provider تأیید شود). هیچ ویدئوی واقعی در این تحویل ارسال نشده است. آستانه‌ها فقط با تنظیم صریح مالک و در کف قرارداد ۸۰/۸۰/۵۰ پذیرفته می‌شوند؛ این اعداد نشان‌دهندهٔ دقت تأییدشده نیستند.

- HTTP دقیقاً ۲۰۰ + `success` بولی + `data` معتبر شرط است. `success:false` حتی همراه `data:true` → `PROVIDER_REJECTED`. `data:false` فقط با envelope موفق در عمل تطبیقی → `MISMATCH`. فیلد ناقص یا پاسخ غیرقابل‌تفسیر → `INCOMPLETE`.
- `401/403/429/5xx`، قطع ارتباط یا timeout → `PROVIDER_UNAVAILABLE`، نه عدم تطابق. سایر HTTP غیر ۲۰۰ → `PROVIDER_REJECTED`، نه رد هویت. کد عددی و متن خام به دلیل نامشخص بودن mapping و امکان echo کردن ورودی، ذخیره/نمایش نمی‌شوند. هیچ retry خودکار، fallback پولی یا فرض idempotency سمت Provider وجود ندارد.
- API.ir را قبل از فعال‌سازی دربارهٔ نمونه‌های مصنوعی رسمی، semantics پاسخ و کد خطا، قیمت هر سرویس/خطا، daily/second quotas، timeouts، مدت نگهداری و لاگ پنل، محدودیت IP و SLA بپرسید. هیچ مقدار فعلی از این موارد برای حساب تأیید نشده است.

## مجوز خروجی در شاخهٔ فعلی

Allowlist عملیات، توکن و mode کافی نیست. هر فراخوانی live نیازمند `APIIR_STAGING_FIXTURE_HMACS` برای tuple همان عملیات است. قالب از تابع `apiIrFixtureFingerprint` در `src/services/identity/apiir.ts` تولید می‌شود و نوع عملیات، دقیقاً فیلدهای مستند همان تابع و ترتیبشان را شامل می‌شود؛ کلید و دادهٔ خام باید فقط در محیط مالک بمانند. برای عبارت ویدئو tuple خالی و مختص عملیات است؛ ارسال ویدئو علاوه بر ثبت سریال و مشخصات آزمون، نشست، رضایت و fixture آزمون را لازم دارد. Manifest به خودی خود اثبات entitlement یا محتوای مصنوعی کلیپ نیست. فقط اکانت و دستگاه بررسی‌شدهٔ آزمون دسترسی بگیرند. دادهٔ واقعی جایگزین fixture رسمی نشود.
