# ممیزی مجوزدهی API و جداسازی بین کاربران

**دامنهٔ بازبینی کد:** ۱۶۵ فایل route در `src/app/api`، با ۲۱۵ handler صادرشده: ۹۸ `GET`، ۹۰ `POST`، ۱۷ `PATCH`، ۸ `DELETE` و ۲ `PUT`. شمارش به commit این ممیزی مربوط است؛ برای وضعیت جاری دوباره با `find src/app/api -name route.ts` و اسکن exportها محاسبه شود.

## یافتهٔ امنیتی اصلی

مجوزهای دیتابیس، row-level tenant isolation ایجاد نمی‌کنند. `karixo_runtime` یک هویت مشترک backend دارد و روی allowlist ۸۹ جدول برنامه می‌تواند داده‌های تمام کاربران را بخواند؛ در ۸۷ جدول (به‌جز ledger append-only) توان تغییر ردیف نیز دارد. فقط `messages` و `notifications` در PostgreSQL برای نقش `authenticated` policy مالک/participant دارند. بنابراین مرز هر کاربر در API و service layer است، نه در مجوز SQL. افشای `DATABASE_URL` یا اجرای SQL دلخواه با `karixo_runtime` یعنی دور زدن مجوزهای API و دسترسی گسترده به داده‌های بین‌کاربری. credential باید فقط در backend بماند.

## روش و حدود

- اسکن شد همهٔ ۱۶۵ فایل route و ۲۱۵ handler صادرشده. تست `src/tests/api-authorization.test.ts` اکنون census دقیق را enforce می‌کند و هر handler را به یک فراخوانی auth/control شناخته‌شده یا allowlist صریح public/no-state ملزم می‌کند؛ mutationها هم guard یا delegation محدود و استثنای موردی دارند. این تحلیل AST فقط presence/classification را می‌سنجد، نه اینکه guard در تمام control-flowها غالب باشد یا predicate مالکیت query صحیح باشد.
- کد به‌صورت خانواده‌ای بررسی شد: admin/staff و RBAC، session/auth/OTP/passkey، profile و specialist، booking/offer/request، chat/attachment/presence، ticket/support، notifications/favorites، payment/refund/finance، identity/PII/documents، upload/storage، public discovery/search و callback/webhook.
- رفتار ردیف‌محور با تست‌های integration/contract موجود در `src/tests/run-all.ts` پوشش دارد: `production-hardening`, `availability-contract`, `public-profile-privacy`, `public-specialists-search`, `admin-data-access`, `rbac-tamper`, `security-role-boundaries`, `session-management`, `ticket-system`, `financial-payment-hardening`, `step-up`, `realtime` و `api-authorization`. تست disposable `scripts/tests/reports-access-disposable.test.ts` مستقیماً moderator/admin در برابر client/support/finance/anonymous و IDOR به گزارش دیگر را می‌سنجد؛ `scripts/tests/dispute-finance-disposable.test.ts` نیز تصمیم moderator/admin و عدم‌تغییر مالی را روی PostgreSQL آزمون می‌کند.
- این **ممیزی ایستا + مجموعهٔ آزمون موجود** است، نه اجرای جداگانهٔ هر ۲۱۵ handler برای دو حساب واقعی. فایل route به‌تنهایی همهٔ SQLهای serviceها را نشان نمی‌دهد و تست‌های فعلی پوشش رفتاری همهٔ endpointها را ثابت نمی‌کنند. در نتیجه نمی‌توان ادعا کرد برای تک‌تک routeها آزمون pairwise مستقل وجود دارد.

## ماتریس API بر حسب خانواده

| Prefix | route files | handlers | مرز بازبینی‌شده |
|---|---:|---:|---|
| `admin` | 28 | 38 | `requireStaffAccess` با permission مشخص؛ فهرست/جزئیات کاربران و تحلیل سراسری به `requirePlatformAdminAccess` محدود است؛ عملیات staff و نقش دارای تست‌های مرزی. |
| `agent` | 5 | 5 | گزارش و review اکنون فقط platform admin؛ search/support عمومی محدودشده با rate limit؛ matchmake caller-authenticated. |
| `ai` | 2 | 2 | caller auth و دادهٔ ورودی validate شده. |
| `appeals` | 1 | 2 | session کاربر و ownership روی appeal. |
| `auth` | 22 | 25 | ورود/OTP عمومی ولی محدود، challengeهای مصرف‌شونده، session از سمت سرور؛ مدیریت credential با مالکیت کاربر. logout فقط cookie را پاک می‌کند؛ bootstrap بازنشسته پاسخ 410 می‌دهد. |
| `bookings` | 6 | 9 | caller-authenticated؛ booking و preview با شناسهٔ caller؛ slot operation مالکیت lease در شرط DB؛ آزمون timezone/availability/IDOR. |
| `chat` | 8 | 11 | helper مرکزی membership/participant؛ attachment با authorization؛ بلاک/رفع بلاک و personal state به user جاری bind می‌شوند؛ presence session-bound. |
| `explore`, `categories`, `locations`, `search`, `specialists` | 31 | 41 | endpointهای کشف عمومی فقط دادهٔ public/published؛ پروفایل خصوصی و فیلدهای داخلی باید از serializers/queries عمومی حذف بمانند؛ تست‌های privacy و verified-only search. |
| `files` | 3 | 3 | upload intent، مالکیت file metadata و دسترسی دانلود؛ نباید مسیر ذخیره‌سازی از ورودی کاربر ساخته شود. |
| `finance`, `payments`, `refunds`, `reports` | 17 | 17 | دادهٔ مالی متعلق به caller یا staff permission؛ callback/webhook بدون session اما با تأیید سمت سرور/امضای provider و idempotency؛ ledger در DB append-only. |
| `identity` | 8 | 14 | مسیرهای `me` و change به هویت جاری؛ admin و billing admin جداگانه guard شده؛ callback اعتبارسنجی service/provider. دادهٔ هویتی بسیار حساس. |
| `notifications`, `favorites`, `users`, `requests`, `offers`, `reviews`, `workflows` | 16 | 25 | session جاری؛ شناسهٔ target با ownership/participant یا role policy محدود می‌شود؛ mutationهای حساس با role/step-up. |
| `staff`, `tickets` | 9 | 13 | صف کارکنان با permission؛ تیکت مشتری با `requireChatCaller` و viewer شناسه‌دار؛ یادداشت داخلی برای مسیر staff. |
| `health`, `live`, `system`, `debug`, `seed`, `feature-flags`, `realtime`, `client` | 9 | 10 | health/debug/seed هرکدام قرارداد عمومی/عملیاتی جدا دارند؛ endpoint خصوصی realtime token باید session-bound باشد؛ deployment باید seed/debug را غیرفعال نگه دارد. |

جمع prefixها با ۱۶۵ route/۲۱۵ handler برابر است؛ طبقه‌بندی «عمومی» به معنی مجاز بودن خواندن PII یا تغییر state نیست.

## مسیرهای ویژهٔ mutation بدون guard معمول

اسکن فایل‌ها دو mutation بدون فراخوانی guard در خود route پیدا می‌کند:

- `POST /api/auth/logout`: پاک‌کردن cookie مجاز است حتی اگر session منقضی یا نامعتبر باشد؛ نباید state کاربر دیگری را تغییر دهد.
- `POST /api/auth/super-admin/bootstrap`: endpoint بازنشسته است و باید بدون ایجاد user/session، `410` بدهد.

`chat/block` و `chat/unblock` mutation را به `changeChatBlock` می‌سپارند؛ `agent/logs/[id]/review` از `requireAdmin` استفاده می‌کند. `auth/otp/*` و login عمومی‌اند، اما باید rate limit/origin policy و اثبات challenge را حفظ کنند. `payments/webhook` عمومی از نظر session است، اما در Production بدون secret/signature رد می‌شود؛ callback موفق فقط پس از server-to-server verification مجاز به تغییر وضعیت مالی است.

## کنترل‌های بررسی‌شده برای مالکیت/نقش

- Session از cookie HttpOnly به hash در جدول sessions و user فعال resolve می‌شود؛ user id/role/permission از body درخواست trusted نیست.
- Queryهای حساس با `callerUser.user.id`, شناسهٔ participant یا شناسهٔ resource همراه می‌شوند؛ ticket/chat/file/booking/withdrawal/identity موارد پرریسک بررسی‌شده‌اند.
- role escalation در editor عمومی کاربران ممنوع، تغییر هویت staff از مسیر کاربران عادی مسدود، mutationهای مدیریتی step-up-bound و user-role/session تغییرات invalidate می‌شوند.
- نقش staff از enum server-side و ماتریس مجوزهای RBAC استفاده می‌کند؛ تحلیل cross-user/financial فقط platform admin. ممیزی مشخص کرد `agent/logs` و review آن با مجوز کم‌حساسیت‌تر `system.status.view` قابل دسترسی به support/moderator/finance بود؛ هر دو endpoint به platform-admin guard محدود شدند. خطای خواندن جدول‌های RBAC اکنون **deny** می‌کند و دیگر به مجوزهای built-in برنمی‌گردد.
- فهرست و جزئیات `/api/admin/reports` شامل reporter PII و evidence بین‌کاربری است؛ قبلاً از `admin.users.view` استفاده می‌کرد که به support هم داده می‌شد. اکنون همهٔ read/action handlers نیازمند `reports.manage` اختصاصی‌اند؛ آن را نقش moderator و مدیر دریافت می‌کنند، نه support یا financial manager. فهرست گزارش‌ها فقط فیلدهای خلاصهٔ UI را select می‌کند و phone/evidence/review metadata را برنمی‌گرداند؛ جزئیات پرونده همچنان از endpoint جداگانه و تحت همین مجوز خوانده می‌شود. تغییر مجوز در کاتالوگ قدیمی، ماتریس برنامه و fallbackهای built-in همگام شده و regression checks آن را می‌سنجند؛ `scripts/tests/reports-access-disposable.test.ts` نیز روی PostgreSQL محلی دسترسی anon/client/support/finance را رد و moderator/admin را قبول می‌کند، cross-user ID را می‌آزماید و تفاوت فهرست خلاصه با جزئیات حاوی PII/evidence را کنترل می‌کند. `/api/admin/disputes/[id]` و فهرست/تصمیم اختلاف نیز به‌طور جداگانه `disputes.manage` می‌خواهند. کشف شد fallback moderator از قبل `disputes.manage` می‌داد، ولی نقش moderator در seed این permission را نداشت. برای حفظ رفتار مورد انتظار و هم‌ترازی کاتالوگ، grant در seed اضافه شد. دسترسی moderator برای داوری اختلاف عمدی است؛ با این حال اجرای آزادسازی/بازپرداخت مالی مسیر جداگانه دارد و POST تصمیم با step-up، فقط بستن غیرمالی را قبول می‌کند و در حضور هر footprint مالی fail-closed می‌شود. نقش‌های پیش‌فرض support و finance این مجوز را ندارند؛ administrator دارای wildcard است و هر grant سفارشی در RBAC همچنان باید با سیاست مالک بررسی شود. query فهرست اختلاف و خواندنِ request/escrow در جزئیات نیز به allowlist فیلدهای مصرف‌شده محدود شده‌اند. برای POST تصمیم، `scripts/tests/dispute-finance-disposable.test.ts` نقش moderator/admin، step-up و عدم‌تغییر جداول مالی را روی PostgreSQL بررسی می‌کند؛ GET فهرست/جزئیات اختلاف هنوز پوشش چندنقشی live ندارد.
- پیام و اعلان Realtime در PostgreSQL owner/participant-filtered هستند؛ `authenticated` به جدول‌های lookup مستقیم دسترسی ندارد.

## ریسک‌ها و blockerهای باقیمانده

1. **DB tenant isolation وجود ندارد.** برای ۸۷ جدول RLS کاربرمحور فعال نیست؛ این تصمیم عمداً با GUC قابل‌جعل یا policy ناتمام جایگزین نشده است. برای DB-level defense باید هویت کاربر در هر transaction به‌صورت معتبر set شود و role/RLS design جداگانه با connection pool آزموده شود.
2. **آزمون endpoint-pairwise کامل نیست.** ۷۶ suite جامع application، static authorization regression و تست‌های targeted مثبت/منفی موجودند، اما هر ۲۱۵ handler در جدول cross-principal به‌صورت live آزمون نمی‌شود. این مورد به‌عنوان residual coverage ثبت می‌شود، نه تأیید کامل runtime behavior.
3. **مجوزهای column/action** در بیشتر جدول‌های برنامه از سطح table-CRUD دقیق‌تر نیستند؛ API/service محدودیت‌های حساس را اعمال می‌کند. `ledger_entries` و `financial_audit_logs` تنها append-onlyهای explicit در نقش DB هستند.
4. Public profile/search، payment callbacks، OTP و health endpoints ذاتاً session-free هستند؛ امنیت آن‌ها به serializer، rate limiting، anti-enumeration، signature/server verification و فقط-public data وابسته است و باید با هر تغییر قرارداد بازبینی شوند.

## شاهدهای اجرا

روی PostgreSQL disposable: `scripts/tests/run-local-acceptance.sh <postgres-bin> active` و `... candidate` هرکدام ۷۶/۷۶ suite را گذراندند؛ حالت `disposable` اکنون ۱۳/۱۳ integration test و حالت `rls`، با DB جدا و نقش migration/runtime/authenticated، ۱/۱ RLS/grants test را بدون skip گذراندند. `node --test scripts/tests/adopt-runflare.integration.test.mjs scripts/tests/runflare-deployment.test.mjs` نیز rehearsal adoption و ۱۷ آزمون release/deployment را گذراند. این شواهد محلی از Runflare یا از نبودن آسیب‌پذیری ناشناخته در تمام production traffic اثبات نمی‌سازند.
