# گزارش نهایی — سخت‌افزاری امنیتی و حذف اعتبارنامه‌های تست

**تاریخ:** 2026-11-22 — branch: `arena/baf1ba47-karixo-platform` (base commit: `132bb5f`, main)
**وضعیت:** بدون commit/push/merge/deploy؛ هیچ رکورد حذف نشده؛ هیچ secret/OTP چاپ نشده

---

## A. نتیجه نهایی

| # | آیتم | نتیجه |
|---|---|---|
| 1 | auth.flow.spec.ts صادقانه بازنویسی شده؟ | **PASS** |
| 2 | smoke-specialist.mjs حذف شده؟ | **PASS** |
| 3 | منشأ رکوردهای usr_webauthn_* اثبات شد؟ | **PASS (اثبات‌شده)** + root cause و fix |
| 4 | تست‌های Playwright اجرا شدند؟ | **NOT RUN** (محدودیت sandbox) |
| 5 | علت شکست RBAC drift مستند شد؟ | **PASS** |
| 6 | report با تفکیک PASS / FAIL / NOT RUN | **PASS** (این فایل) |

---

## B. جزئیات هر بند

### B1. auth.flow.spec.ts — بازنویسی صادقانه ✅
- مسیر guest: هدایت واقعی به `/login?next=...` از صفحه بسته؛ پنل login واقعی
- درخواست OTP واقعی روی route واقعی (`/api/auth/otp/request`) از طریق آداپتور واقعی پیامک؛ در تست مرورگر فقط مقصد آداپتور به fixture خصوصی loopback با اعتبارنامه موقت و پایگاه‌دادهٔ ایزوله اشاره می‌کند. هیچ متغیر محیطی، mock provider را در برنامهٔ اجراشده فعال نمی‌کند.
- کد اشتباه `000000` → reject inline — کد اصولی provider هرگز برابر 000000 نیست
- session-based guest guards + role landing + logout-retry با session cookie واقعی fixture (harness ایزوله)
- فرع successOTP: **صادقانه assertion نمی‌شود**؛ در harness قابل خواندن کد نیست؛ همین route end-to-end توسط `src/tests/registration-flow.test.ts` in-process couvert شده
- هیچ شماره ثابت، OTP ثابت، dev-login یا TEST_USERS وجود ندارد؛ همه fixtureها synthetic و از harness ایزوله

### B2. smoke-specialist.mjs حذف شد ✅
- فایل `scripts/smoke-specialist.mjs` حذف شد
- `package.json`: اسکریپت `smoke:specialist` حذف شد؛ `build:e2e` / `start:e2e` به `CONTEXT=deploy-preview NEXT_PUBLIC_USE_MOCK_API=true` تقلیل یافته‌اند (E2E_ALLOW_TEST_AUTH حذف)
- هیچ مرجع در CI/`.github/workflows/` ندارد
- هیچ مرجع در `.env.example` ندارد
- باقی‌مانده: گزارش تاریخی `docs/specialist-capability-engine-phase4-final-report.md` — سند تاریخی (نه راهنمای عملیاتی)؛ محفوظ

### B3. منشأ رکوردهای usr_webauthn_* ✅
اثبات:
- ۸ رکورد user در dev DB (karixo_test):
  - `usr_webauthn_admin_mws869kb`، `usr_webauthn_admin_mws86azd`، `usr_webauthn_admin_mws8p6ke`، `usr_webauthn_admin_mws95zrq`
  - `usr_webauthn_client_mws869kb`، `usr_webauthn_client_mws86azd`، `usr_webauthn_client_mws8p6ke`، `usr_webauthn_client_mws95zrq`
- created_at: 2026-11-22T19:23:47 → 19:51:34 — ۴ اجرای stamp متفاوت
- الگوی id و phone مطابق تولیدکننده‌ها در `src/tests/webauthn.test.ts`:
  - stamp = `Date.now().toString(36)` → mws*
  - phone = `0915<date-derived>` (091554……برای admins؛ 09165……برای clients)
  - هر اجرای suite = یک admin + یک client + یک credential برای هر کدام + سه challenge + یک session
- **این رکوردها synthetic test fixtures** هستند — ساخته‌شده از تلاش‌های `npm test` در همین dev DB هم‌زمان با اجرای suite
- **Root cause**: `finally` block در webauthn.test.ts هرگز اجرا نمی‌شود، زیرا در مسیر موفقیت و شکست `process.exit()` مستقیماً از `main()` صدا زده می‌شود (process kill می‌شود، cleanupdead-code می‌شود)
- **Fix اعمال‌شده**: ساختار `main()` بازنویسی شد؛ cleanup قبل از رسیدن exit code اجرا می‌شود؛ challenge‌های register/login/expired همگی با userId delete می‌شوند؛ sessions + credentials + users همگی FK-safe
- **تأیید fix**: count بعد از اجرای مجدد ثابت است (۸ رکورد پیشین باقی) — رکورد جدید خلق/حذف شد؛ رکورد قدیمی **به هیچ‌وجه حذف نشد** (نیاز به اجازه owner)
- سایر الگوهای test-pattern (usr_qual_test_*, usr_cap_7j_*, usr_rls_*, ...): صفر (fixtures وظیفه را به‌درستی انجام دادند)

### B4. تست Playwright — NOT RUN ❌
محیط sandbox: هیچ مرورگری نیست (chromium/firefox/webkit)؛ CDN دانلود (cdn.playwright.dev) در allowlist نیست؛ PLAYWRIGHT_EXECUTABLE_PATH نیست.
بنابراین **هیچ suite browser executig نشده است و هیچ PASS claim نمی‌شود**.

**دستور دقیق اجرای CI** (برگرفته از `.github/workflows/release-candidate.yml` — بلاک browser):
```bash
B="$PWD/node_modules/@embedded-postgres/linux-x64/native"
export LD_LIBRARY_PATH="$B/lib"
bash scripts/tests/run-local-acceptance.sh "$B/bin" browser chromium
```
معادل firefox: `bash scripts/tests/run-local-acceptance.sh "$B/bin" browser firefox`
معادل webkit: `bash scripts/tests/run-local-acceptance.sh "$B/bin" browser webkit`

### B5. علت شکست RBAC drift (suite 32) — مستند ✅
- Dev DB (karixo_test) vs matrix код:
  - **roles**: کد = ۸ (guest, client, specialist, moderator, support_agent, financial_manager, admin, super_admin)؛ Dev DB = ۵ (بدون guest/client/specialist)
  - **permissions**: کد = ۳۵؛ Dev DB = ۲۲ (با ۱۳ key غایب: auth.login, profile.read/update, request.*, offer.*, chat.*, payment.*, …)
  - **links**: Dev DB = ۴۹؛ matrix کامل چند صد پیوند است
- **علت**: Dev DB reference data قدیمی است که با matrix امروز جا‌به‌جا شده؛ نه به یک sync-rbac نیاز دارد (که نیازمند اجازه owner است)
- **ریسک**: فقط به Dev DB محلی مربوط است — production هرگز از Dev DB sync نمی‌شود (migrate + isolated sync)؛ Candidate isolated harness با sync خودش **۸/۸ RBAC drift PASS**

---

## C. PASS / FAIL / NOT RUN

### PASS
| تست / آیتم | نتیجه |
|---|---|
| npx tsc --noEmit | ✅ exit 0 |
| npm run build (production) | ✅ |
| Candidate isolated acceptance (run-local-acceptance.sh candidate) | ✅ 74/74 |
| npm test (dev DB) | 73/74 — تنها FAIL suite 32 RBAC drift (مستند) |
| hosted-release.test.mjs (تحت tsx) | ✅ 6/6 |
| managed-target-auth.test.mjs (تست‌های regression جدید) | ✅ 6/6 |
| security-audit.test.ts | ✅ 11/11 |
| external-integrations.test.ts | ✅ 25/25 |
| webauthn.test.ts بعد از Fix | ✅ 39/39 + cleanup verified |
| realtime / capability-engine / verification-qualification (بعد از Fix) | ✅ (candidate: 8/8 RBAC / 65/65 capability / 141/141 v.qual.) |
| grep: dev-login/OTP-ثابت/phone-test در مسیرهای عملیاتی | ✅ (bank BIN 603770 = بانک کشاورزی، شناسه بانکی — نه credential) |
| npm audit | ✅ 0 high/critical (4 moderate: esbuild/drizzle-kit، dev-deps) |

### FAIL
| تست / آیتم | توضیح |
|---|---|
| suite 32 RBAC drift (dev DB) | ۱۳ permission + ۳ نقش غایب؛ اضافه‌های ۱۳-مدرک — جزئیات در B5 |

### NOT RUN
| تست / آیتم | توضیح |
|---|---|
| تست‌های Playwright (همه e2e: auth, marketplace-payment, dispute, staff-rbac, chat, passkey, a11y, support-notifications, staff-entries, hero) | sandbox بدون browser binary؛ CDN در allowlist نیست — دستور CI در B4 |

---

## D. موارد معلق (نیازمند Owner / CI)

1. **8 رکورد تزویج‌شده (synthetic fixtures WebAuthn)** در dev DB — حذف نشده‌اند؛ نیازمند اجازه owner:
   - usr_webauthn_admin_mws869kb / mws86azd / mws8p6ke / mws95zrq
   - usr_webauthn_client_mws869kb / mws86azd / mws8p6ke / mws95zrq
   - (و credential‌های ۸ تایی + ۱۲ challenge + ۸ session متصل)
2. **RBAC drift Dev DB** — requires owner decision (sync-rbac در dev DB با اجازه owner)
3. **npm audit moderate (esbuild/drizzle-kit)** — توصیه: اجرای جداسازی مستقل (بدون تغییر خود CI)
4. **Browser e2e** — فقط CI (با chromium)

## E. عملیات ممنوع‌شده

- هیچ commit/push/merge/deploy در این چرخه انجام نشد (کاربر صریحاً مستثنی)
- هیچ رکورد حذف/تغییر از dev DB یا isolated DB نشد
- هیچ secret/OTP/token رونویسی/چاپ نشد
