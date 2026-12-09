# ممیزی دسترسی نقش Runtime PostgreSQL

این سند مرز واقعی دسترسی دیتابیس را از مجوزهای API جدا می‌کند؛ **مجوز نقش Runtime به‌تنهایی جداسازی tenant/user نیست.** `karixo_runtime` یک credential سمت سرور است و نباید در مرورگر، موبایل، Realtime یا log قرار گیرد.

## ماتریس مجوز دیتابیس

Migration `0062_realtime_runtime_roles.sql` برای ۸۹ جدول فهرست‌شده grant پایه می‌دهد؛ migrations امنیتی بعدی مجوزهای جدول‌های مشخص را محدودتر می‌کنند. Migration `0096_users_runtime_delete_boundary.sql` hard-delete مستقیم `users` را برای Runtime، backend API و identity job می‌بندد؛ adoption script نیز همین مرز را برای دیتابیس‌های موجود اعمال می‌کند. ledger migration و جدول state مدیریت‌شده خارج از فهرست‌اند. همهٔ جدول‌های عادی برنامه `SELECT/INSERT/UPDATE/DELETE` دارند، به‌جز:

| جدول | مجوز runtime | دلیل |
|---|---|---|
| `ledger_entries` | `SELECT`, `INSERT` | دفتر append-only؛ نوشتن فقط append، تغییر/حذف از DB رد می‌شود. |
| `financial_audit_logs` | `SELECT`, `INSERT` | شواهد مالی append-only؛ حذف/تغییر از DB رد می‌شود. |
| `users` | `SELECT`, `INSERT`, `UPDATE`؛ بدون hard-delete Runtime | migration 0096: حذف حساب محصولی با anonymizing update انجام می‌شود؛ Runtime و jobها اجازهٔ حذف ردیف و cascade ندارند. خواندن و تغییر هنوز در مرحلهٔ سازگاریِ موقت broad است. |
| `notifications` | `SELECT`, `UPDATE(is_read, read_at)`؛ درج فقط از تابع امضاشده؛ بدون حذف مستقیم | migration 0066: RLS مالک گیرنده، Realtime بر اساس JWT subject، و cleanup محدودِ جداگانه. |
| `staff_notifications` | `SELECT`, `UPDATE(is_read)` | migration 0066: RLS بر اساس نقش فعال کارکنان؛ `super_admin` استثنای مشخص دارد. |
| خانوادهٔ جدول‌های chat | ستون‌ها و عملیات محدودشدهٔ migration 0065 | RLS مالک/participant و grants حداقلی چت. |

نقش Runtime `LOGIN` دارد، اما `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOBYPASSRLS`, `NOINHERIT` است؛ عضو role دیگری نیست، مالک DB/schema/table نیست و در schema `public` مجوز `CREATE` ندارد. migration role مالک DB/schema است و همین اختیارات elevated را ندارد. مجوز جدول جدید به‌صورت خودکار صادر نمی‌شود: migration همان جدول باید grant را صریح اضافه کند.

### Inventory فهرست ۸۹ رابطه

فهرست مطابق grant allowlist در migration است؛ دسته‌بندی صرفاً حوزهٔ داده را نشان می‌دهد و جایگزین مجوزهای route/service نیست.

- **هویت، نشست، credential و دسترسی:** `account_deletions`, `auth_step_ups`, `otp_challenges`, `recovery_codes`, `sessions`, `system_users`, `totp_secrets`, `user_roles`, `user_webauthn_credentials`, `users`, `webauthn_challenges`, `permissions`, `role_permissions`, `roles`.
- **پروفایل، مدارک، فایل و دسترس‌پذیری:** `availability_exceptions`, `availability_rules`, `client_profiles`, `direct_upload_intents`, `favorites`, `specialist_bank_cards`, `specialist_portfolio`, `specialist_profiles`, `specialist_service_qualifications`, `specialist_services`, `specialist_trust_badges`, `stored_files`, `user_blocks`, `verification_documents`.
- **درخواست، گفتگو و اعلان:** `conversations`, `messages`, `notifications`, `offers`, `requests`.
- **رزرو و تحویل خدمت:** `booking_events`, `booking_risk_assessments`, `booking_settings`, `bookings`, `cancellation_policies`, `customer_booking_stats`, `service_booking_configs`, `service_contracts`, `slot_reservations`, `specialist_booking_stats`.
- **پرداخت و دفتر مالی:** `escrows`, `fee_policies`, `financial_adjustments`, `financial_audit_logs`, `identity_billing_control`, `identity_invoice_items`, `identity_invoices`, `identity_tariffs`, `ledger_entries`, `payment_attempts`, `payment_methods`, `payment_milestones`, `payment_plans`, `payment_policies`, `payments`, `reconciliation_records`, `refunds`, `settlements`, `transactions`, `wallets`.
- **پشتیبانی، moderation و رویدادهای ممیزی:** `admin_activity_logs`, `appeals`, `audit_logs`, `chat_security_logs`, `disputes`, `reports`, `reputation_events`, `reviews`, `risk_events`, `staff_notifications`, `ticket_events`, `ticket_messages`, `tickets`, `user_activity_logs`, `verification_events`.
- **کاتالوگ و پیکربندی:** `categories`, `cities`, `feature_flags`, `provinces`, `services`, `system_settings`.
- **صف و زمان‌بندی کارها:** `rate_limit_buckets`, `release_job_receipts`, `release_jobs`, `release_worker_heartbeat`, `scheduled_runs`.

## جداسازی کاربر و دادهٔ حساس

در migrationهای فعال، `messages`, `conversations`, جدول‌های state/upload چت، `notifications` و `staff_notifications` دارای RLS و grants محدود هستند. نقش `authenticated` پیام‌های participant و اعلان متعلق به `request.jwt.claims.sub` را فقط می‌خواند؛ Runtime کاربر پس از session verification از هویت امضاشده و transaction-bound استفاده می‌کند. درج اعلان فقط از تابع امضاشدهٔ محدود انجام می‌شود؛ worker اعلان فقط تابع پاکسازی قدیمی‌های خوانده‌شده را اجرا می‌کند. این خانواده‌ها پوشش کل جداول نیستند.

برای سایر رابطه‌های allowlist، Runtime همچنان credential مورداعتماد backend است: چون routeها/workerهای فعلی با همین DB identity به داده‌ها دسترسی دارند، نقش قادر است در SQL مستقیم ردیف‌های کاربران دیگر را بخواند و روی اغلب جدول‌ها تغییر دهد. بنابراین:

- این credential **مرز tenant isolation نیست**؛ افشای آن به معنای افشای گستردهٔ داده است.
- جداسازی بین کاربران در سطح HTTP/API باید با session ownership، authorization و IDOR guardهای سرویس برقرار شود؛ تست‌های API authorization، private-profile، admin-data-access، role boundaries و financial hardening بخشی از این کنترل‌اند.
- روی بیشتر جداول باقی‌مانده RLS عمومی اضافه نشده است؛ app pool برای همهٔ routeها/workerها به‌طور سراسری هویت معتبر per-request را در transaction منتقل نمی‌کند. افزودن RLS بدون پوشش مسیرهای واقعی، یا درخواست‌ها را می‌شکند یا با GUC قابل‌جعل، جداسازی کاذب ایجاد می‌کند.
- عملیات حساس مالی، credential و PII همچنان از مسیرهای سرویس سمت سرور و کنترل‌های RBAC/step-up محافظت می‌شوند؛ مجوز SQL کنونی برای سایر جدول‌ها CRUD است و جداسازی column/action به‌صورت کامل پیاده نشده.

**نتیجه ممیزی:** runtime از DDL، role/database creation، مالکیت schema، migration ledger و دستکاری/حذف ledger مالی محروم است و تنها روی allowlist برنامه DML دارد؛ اما `karixo_runtime` هنوز یک نقش قدرتمندِ backend با دید بین‌کاربری است. آن را least-privilege نهایی یا tenant-safe تلقی نکنید. جداسازی DB در سطح هر کاربر نیازمند refactor transaction/context و policies یا role-boundaryهای مستقل است؛ تا آن زمان credential فقط در سرور مورداعتماد و با محافظت secret قوی بماند.

## چک‌های release و adoption

- برای اجرای واقعی تست PostgreSQL RLS و grants در یک cluster disposable و Unix socket-only (بدون اتکا به DSN اپراتور): `bash scripts/tests/run-local-acceptance.sh node_modules/@embedded-postgres/linux-x64/native/bin rls`. این runner DB موقت `karixo_security_test` را با roleهای مقید می‌سازد، همه migrationها را با `karixo_migrator` اجرا می‌کند، و تستی را که در اجرای عمومی opt-in است بدون skip اجرا می‌کند.
- `scripts/migrate.mjs --remote` هویت role migration را کنترل می‌کند: نام دقیق `karixo_migrator`، بدون superuser/CREATEDB/CREATEROLE/BYPASSRLS/inheritance/membership و مالک DB و schema عمومی.
- `scripts/adopt-runflare-postgres.mjs` برای دیتابیس موجود فقط با DBA superuser، تطبیق دقیق DB name، legacy role غیراداری و schema inventory دقیق اجرا می‌شود. پیش‌نیاز: `karixo_migrator` اگر از قبل وجود دارد باید `NOLOGIN` باشد؛ وضعیت `LOGIN` نقش موجود `karixo_runtime` حفظ می‌شود تا اتصال فعال قطع نشود، اما نقش باید فاقد عضویت و اختیارات مدیریتی باشد. هیچ ردیفی را تغییر/حذف نمی‌کند؛ ownership را object-by-object با lock و statement timeout کوتاه منتقل می‌کند، ACL پل legacy و policy موقت RLS برای role قدیمی را نگه می‌دارد، مجوز runtime را از allowlist دوباره می‌سازد، hard-delete `users` و تغییر ledgerهای مالی را می‌بندد. در صورت contention می‌ایستد و قابل تکرار است؛ legacy credential تا cutover کار می‌کند.
- پیش از cutover: passwordها را بیرون از command-line تنظیم کنید؛ پس از adoption موفق، `LOGIN` را برای migrator و runtime فعال کنید، migration/release را اجرا کنید، نقش Runtime را با smoke/API suite بررسی کنید و فقط سپس `DATABASE_URL` را تغییر دهید. اگر این توالی در topology فعلی باعث قطعی می‌شود، متوقف شوید و برنامهٔ cutover/rollback هماهنگ با provider بسازید. legacy login و policy موقت را پس از دورهٔ rollback جداگانه و با تأیید DBA غیرفعال/پاک کنید.
- adoption برای دیتابیسی که نقش app قدیمی آن superuser/CREATEROLE/BYPASSRLS است، schema inventory متفاوت دارد، RLS اجباری یا restrictive روی جدول‌های owned قدیمی دارد، یا مجوز DBA کافی برای مالکیت ندارد عمداً fail-closed است؛ ابتدا باید مسیر اختصاصی DBA بازبینی شود.
