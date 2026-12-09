# طرح cutover و rollback برای PostgreSQL موجود در Runflare

این runbook، مسیر adoption همان دیتابیس موجود را پوشش می‌دهد؛ داده‌ها به دیتابیس تازه کپی یا جابه‌جا نمی‌شوند. **وضعیت: آمادهٔ rehearsal محلی، نه تأیید اجرای Production.** مالک DB باید قابلیت snapshot/PITR، restore به clone، TLS، pooler و rollout/rollback سرویس Runflare را در کنترل‌پنل همان پروژه تأیید کند. این ویژگی‌های provider در محیط فعلی قابل مشاهده یا آزمایش نیستند.

## اصول عدم‌فقدان داده و rollback

1. `scripts/adopt-runflare-postgres.mjs` هیچ `INSERT/UPDATE/DELETE` روی ردیف‌های برنامه ندارد؛ ownership و ACL را با تراکنش‌های کوتاه تغییر می‌دهد. تغییر هر object جداگانه commit می‌شود، پس failure وسط کار **ممکن است adoption جزئی** بگذارد؛ rerun مسیر idempotent است و روش پیش‌فرض ادامهٔ کار است، نه برگرداندن دستی چند مالک.
2. پیش از cutover، credential قدیمی و grants/policy پل آن فعال می‌ماند. در صورت مشکل اپلیکیشن، rollback عادی یعنی برگرداندن نسخه/DSN به role قبلی روی **همان دیتابیس فعلی**؛ هیچ دادهٔ بعد از cutover حذف نمی‌شود.
3. Restore از backup، rollback عادی نیست: snapshot قدیمی‌تر هر write بعد از snapshot را حذف می‌کند. Restore فقط با incident فرمانده، توقف writes، تعیین RPO، restore به target جدا، reconcile/replay تغییرات پس از نقطهٔ بازیابی و تأیید business owner مجاز است. «صفر فقدان» با restore بدون WAL/PITR و replay تضمین نمی‌شود.
4. `karixo_runtime` موجود با LOGIN می‌تواند online بماند؛ تغییر ACLهایش در یک تراکنش اتمیک انجام می‌شود. role قدیمی و policy bridge تا پایان bake/rollback window حذف نمی‌شوند. `karixo_migrator` موجود باید NOLOGIN باشد تا صاحب مهاجرت با credential تازه و کنترل‌شده ساخته شود.
5. timeout قفل ۲۵۰ms و timeout statement ده ثانیه fail-fast هستند؛ خطای `55P03`/`57014` یعنی توقف امن آن مرحله، بررسی contention و rerun در زمان مناسب. timeout را در Production برای «سبز کردن» تست افزایش ندهید.

## Go/No-Go پیش از تماس با دیتابیس Production

### مدارک/دسترسی لازم

- [ ] DBA مستقل از app، تأییدیهٔ target شامل hostname/TLS، DB name دقیق، major version، role قدیمی، پورت مستقیم (نه transaction-pooler برای مالکیت) و مسیر قابل بازگشت را ثبت کرده است.
- [ ] snapshot/PITR provider و retention را بررسی کرده و restore همان snapshot را به clone ایزوله انجام داده است؛ login اپ یا migration به clone/Production را قاطی نکنید.
- [ ] قبل از rehearsal از role/global ACL، extensionها، policyها، triggerها، routine/type و جدول‌های public موجود inventory غیرحساس تهیه شود؛ secrets/PII در ticket یا log نرود.
- [ ] پشتیبانی نسخه PostgreSQL و privilegeهای `ALTER ... OWNER` در Runflare به‌طور واقعی تأیید شده است؛ نتیجهٔ embedded PostgreSQL جایگزین آن نیست.
- [ ] traffic/job نویسنده، poolها، long transactionها، maintenance و فضای WAL بررسی شده؛ window و نفر مسئول stop/rollback تعیین شده است.
- [ ] وضعیت اپلیکیشن: کدام DSN فعلاً سرو می‌دهد؟ role قدیمی واقعاً LOGIN و بدون superuser/CREATEROLE/BYPASSRLS و membership است؟ role runtime آنلاین است؟ اگر topology با پیش‌فرض‌های اسکریپت نمی‌خواند **No-Go**.
- [ ] clone از Production با همان migration journal، ۸۹ جدول، policies, functions/triggers, grants و roleها restore شده؛ adoption، release و smoke واقعی روی clone سبز است.
- [ ] معیارهای پس از cutover توافق‌شده‌اند: health, auth, two-user profile/chat/ticket isolation, booking ownership, payment/refund checks, ledger append-only, background worker, error/latency, RPO/RTO.

### پیش‌شرط‌های صریح مسیر فعلی

اسکریپت با `KARIXO_ADOPTION_DBA_DATABASE_URL`, `KARIXO_ADOPTION_LEGACY_ROLE`, و `KARIXO_ADOPTION_CONFIRM_DATABASE` اجرا می‌شود. در هدف remote، `DATABASE_SSL=verify-full` و CA معتبر لازم است؛ DBA URL فقط در secret store/ماشین job مجاز. نام DB باید دقیقاً با confirmation برابر باشد. schema باید با inventory فعلی یکی باشد، جدول برنامه sequence نداشته باشد، legacy role admin/bypass/membership نداشته باشد و tableهای owned قدیمی RLS اجباری/restrictive نداشته باشند. اختلاف هرکدام: **No-Go و بررسی DBA اختصاصی**؛ allowlist یا تست‌ها را با schema live تطبیق ندهید.

## مراحل اجرا

### A — Baseline و restore proof

1. ترافیک و background workerها را در زمان rehearsal ثبت کنید؛ عملیات مالی در حال پرواز/وب‌هوک‌ها را reconcile کنید.
2. backup/restore point ثبت کنید، snapshot را به دیتابیس ایزوله restore کنید، و checksum/row-countهای منتخب برای users, requests, bookings, payments, transactions, ledger entries, financial audit, identity cases و tickets را با queryهای read-only ذخیره کنید. مقدارها باید private و امن نگه داشته شوند.
3. روی clone تست کنید: `node --test scripts/tests/adopt-runflare.integration.test.mjs`; سپس remote-role migration validation, `scripts/release-runflare.mjs`, دو حساب cross-user واقعی و provider callbacks با sandbox. Production DSN به این تست‌ها داده نشود.

### B — Preflight Production فقط read-only

DBA با SQLهای `SELECT` تأیید کند: database/schema/object ownership، inventory دقیق، memberships/attributes، همهٔ effective table ACLها، policies (از جمله restrictive/force)، routine grants، sequence count، sessions/locks طولانی و schema version. پیش‌فایلی که بخشی از اسکریپت adoption انجام می‌دهد جایگزین تهیهٔ evidence مستقل نیست. در این مرحله هیچ role یا grant را تغییر ندهید.

### C — Adoption

1. زمان‌بندی با DBA و تیم app؛ ثبت نقطهٔ بازیابی و freeze deploymentهای هم‌زمان. اگر می‌توان traffic را بدون از دست رفتن درخواست‌ها drain کرد، این کار ریسک lock را کم می‌کند؛ قرار نیست app را با فرض lock-free بودن تغییر دهید.
2. اجرای یک job، یک target، یک بار در هر لحظه؛ secretها را در command-line/process args/log نگذارید. حفظ خروجی JSON امن، شروع/پایان، DB name, error code و `changedObjects`؛ DSN/PII ممنوع.
3. اگر job با lock/statement timeout متوقف شد: بررسی کنید role قدیمی و runtime هنوز وصل/خوانا هستند؛ stage دستی را rollback نکنید و grants را با دست کپی نکنید؛ علت contention را رفع و همان job را دوباره اجرا کنید. هر مرحله قابل تکرار است.
4. پس از `ownership_ready`, DBA به‌طور مستقل ثابت کند migrator مالک DB/schema/all app objects/types/routines است؛ runtime مالک هیچ objectی نیست؛ effective runtime ACL دقیقاً ۸۹ allowlist است، DDL/role management/ledger UPDATE+DELETE رد می‌شود؛ ACLها به PUBLIC/غیرمجاز نشت نکرده‌اند؛ legacy bridge هنوز موجود است.

### D — Release، canary و cutover

1. `karixo_runtime` برای target تازه ممکن است NOLOGIN باشد؛ password را خارج از command-line تنظیم و فقط پس از adoption verified فعال کنید. `karixo_migrator` نیز secret جدا بگیرد و LOGIN تنها برای release window فعال شود. role قدیمی را نگه دارید.
2. `DATABASE_URL` به runtime و `MIGRATION_DATABASE_URL` به migrator تنظیم شود؛ هر دو TLS `verify-full`. `node scripts/release-runflare.mjs` باید migration → reference-data → workflow-mirror را کامل کند. migration runner خودش hویت `karixo_migrator` و مالکیت DB/schema را رد/قبول می‌کند.
3. با role Runtime روی همان live DB smoke کنید: login و session rotation؛ دو حساب مستقل که به profile/private documents/payment methods/tickets/notifications/chat messages یکدیگر دسترسی ندارند؛ permitted participant behavior؛ booking/offer ownership; signed payment callback idempotency; normal app write; denial of DDL, role creation, migration ledger, ledger UPDATE/DELETE. هیچ تستی که fixture بنویسد روی Production اجرا نشود.
4. اگر deployment اجازه می‌دهد، canary replica/worker را با runtime DSN فعال و metrics/error budget را در حد توافق‌شده مشاهده کنید؛ در غیر این صورت cutover واحد فقط در window تاییدشده انجام شود. `DATABASE_URL` سرویس وب را تغییر دهید، worker/maintenance DSNها را جداگانه و کنترل‌شده تعویض کنید، healthcheck و تراکنش‌های واقعی کم‌ریسک را بررسی کنید.
5. هیچ‌وقت هم‌زمان Release دیگری، migration جدید یا پاک‌سازی legacy اجرا نشود. همهٔ writers (web, worker, cron, background release jobs) باید از یک تصمیم credential پیروی کنند.

### E — Rollback و cleanup

- **در صورت خطای کد/پیکربندی، بدون فساد داده:** deployment/DSN را به credential قبلی برگردانید؛ legacy credential/policy bridge را فعال نگه دارید. مالکیت و schema را در لحظه برنگردانید. ثبت کنید چه writes بعد از cutover رخ داده‌اند؛ چون همان DB است داده‌ها باقی‌اند.
- **در صورت ACL drift یا lock timeout:** توقف rollout؛ leave partial ownership and rerun after diagnosis. اجرای دستی `ALTER OWNER` یا cleanup عجولانه ممنوع.
- **در صورت شک به corruption:** توقف writers، تهیهٔ snapshot تازه از وضع خراب برای forensic، restore به target جدا از نقطهٔ تأییدشده و اندازه‌گیری داده‌های بعد از snapshot؛ cutover به restored DB فقط بعد از reconcile و امضای DBA/data owner. backup را مستقیم روی Production overwrite نکنید.
- پس از bake و پایان رسمی rollback window، sessionهای legacy را drain کنید؛ سپس در تغییر جدا و reviewed bridge ACLها و policy `karixo_adopt_*` را حذف، old LOGIN را disable و نتیجهٔ privilege inventory را دوباره ذخیره کنید. این cleanup در adoption خودکار نیست.

## شواهد آزمایش موجود و خلأهای Production

`node --test scripts/tests/adopt-runflare.integration.test.mjs` روی PostgreSQL disposable یک DB موجود تک‌مالکی می‌سازد، دادهٔ واقعی fixture و نقش Runtime LOGIN را پیش/پس از lock-contention و adoption بررسی می‌کند، adoption را resume و دوباره اجرا می‌کند، role migrator را می‌سنجد، release migration را idempotent اجرا می‌کند، DDL/ledger-denials، Runtime DML و RLS participant/owner را بررسی می‌کند. این **rehearsal محلی** است؛ restore provider-native، Runflare lock behavior، pooler، replica failover، real web canary و «صفر downtime» هنوز اثبات نشده‌اند. بدون این شواهد و تأیید DBA، production execution blocker است.
