# گزارش نهایی ۱۲ بخشی — وضعیت واقعی سکوی کاریکسو (۲۰۲۶-۱۲-۰۲)

**شاخهٔ کاری:** `arena/d011a715-karixo-platform` (مبنای merge: `699b951` از `main`) — وضعیت: active
**آخرین کامیت کدی:** `bc24d75` (CI شاخه: **۶/۶ سبز** — run 46927449188) · **آخرین کامیت کدیِ پیش از آن:** `a1d1e5e` · **این گزارش آخرین‌بار در کامیت `docs(report): refresh for the 0099/SEO completion round` به‌روز شد.**
**مبنای این گزارش:** بررسی مستقیم سورس + اجرای واقعی تست‌ها در این نشست + وضعیت واقعی GitHub Actions؛ هیچ ادعایی بدون شواهد نیست. هر جا شواهد نبوده، صریح «تأیید نشده» نوشته شده است.

> **حکم کلی آمادگی تولید: ❌ NO-GO** — نه به‌خاطر یک باگ فعال، بلکه چون چند الزام بحرانی تولید هنوز با شواهد تأیید نشده (بخش‌های ۹ و ۱۰). معرفی/اعلام آمادگی تولید بدون این شواهد ممنوع است.

---

## بخش ۱ — خلاصهٔ مدیریتی

در این نشست و نشست‌های قبلیِ همین شاخه، «مهاجرت DB-authoritative کاتالوگ و قواعد ریسک/ورکفلو» عمیق‌تر شد و از مسیرهای باقی‌ماندهٔ runtime حذف شد؛ سپس دروازهٔ CI که قرمز مانده بود، ریشه‌یابی و تعمیر شد. خلاصهٔ نتیجه:

1. runtime دیگر به هیچ‌جای seed برای **تصمیم‌های booking/risk/workflow/capabilities** اتکا نمی‌کند (fail-closed).
2. `/api/categories` از دادهٔ زندهٔ دیتابیس سرو می‌شود (نه از ثابت‌های taxonomy).
3. مسیر جستجو و ابزارهای ایجنت برای **سرویس‌های admin-created** (که در seed وجود ندارند) اکنون قابل‌کشف هستند.
4. دو جدول جدید مهاجرت `0098` که runtime در گارانتی/اداپت Runflare از قلم افتاده بود، شناسایی و اصلاح شد — این یک **نقص پنهان production-blocker** در ابزار adoption بود (بخش ۹).
5. مهاجرت skills فقط روی **محیط ایزوله/کپی کنترل‌شده** اجرا و اعتبارسنجی شد؛ **production لمس نشده** (بخش ۷).
6. کل تست‌های محلی: **۷۸/۷۸ سوئیت سبز** (`run-local-acceptance.sh` در هر دو حالت `active` و `candidate`، کلاستر تازهٔ socket-only) + focused contracts **۱۱۲ pass / ۰ fail** + identity pilot **۳۷+۴۱** + integration adoption **۱/۱**.
7. CI شاخه: از `264c7d5` سبز؛ از `72a6f6d` تا `4318474` قرمز با سه علت ریشه‌ای مشترک؛ تعمیرها در `4a64652` و `d8e7cab` اعمال شد و **CI روی `d8e7cab` کاملاً سبز بود** (بخش ۹).
8. **مهاجرت `0099_catalog_groups_and_attributes` (۱۸ گروهِ 4th-level به‌عنوان ردیف‌های سومِ جدول `categories` + مهاجرت attributes) روی کلاستر کاملاً تازه اعمال‌ناپذیر بود** (pg 23503: ردیف‌های group به `parent_id`ای اشاره می‌کردند که هیچ مهاجرت دیگری ساخته نمی‌شد). تعمیر شد: INSERT ها per-row با `WHERE EXISTS` روی parent و UPDATE های re-point با گارد وجودِ group مقصد — روی کلاستر تازه no-op امن، روی دیتابیس seed شده دقیقاً رفتار قبلی. CI ایزوله روی `9460ac2` این مهاجرت را با موفقیت اعمال کرد.
9. **SEO rendered contracts** (گیت CI «Rendered SEO and GEO contracts») با زنجیرهٔ سه علت ریشه‌ای تعمیر شد: (الف) fixture SEO سرویس‌ها را مستقیماً روی ردیف top-level می‌نشاند (جایگاه غیرمجاز برای تخصص) → ماتریکس سرویس خالی؛ (ب) `unstable_cache` نتیجهٔ خالی را cache می‌کرد و برای ۳۶۰۰ ثانیه و حتی پس از restart سرو می‌شد — اصلاح ریشه‌ای: تهی بودن در callback خودِ cache رد می‌شود (throw) پس هرگز cache نمی‌شود؛ (پ) `resolveServiceSlug` فقط snapshot فعالانه می‌دید و سرویس غیرفعال ⇒ 404 سخت — قرارداد soft-404 (200 + noindex) بازیابی شد. نتیجه: **smoke سبز روی کلاستر تازه (۷۶ مسیر، ۴۵ صفحهٔ ایندکس‌پذیر یکتا)** و **CI ۶/۶ سبز روی `bc24d75`** (بخش ۹).

---

## بخش ۲ — روش کار و استاندارد شواهد

- DB منبع انتخاب (selection)، مدیریت تخصص و قواعد ریسک در همهٔ مسیرهاست. «Fallback» به دادهٔ ثابت فقط برای **seed اولیه** یا **سازگاری موقتِ مستند** با مسیر حذف تعریف‌شده مجاز است.
- مسیرهای booking/payment: ابتدا بازرسی وابستگی‌ها، اصلاح تدریجی، تست‌های dedicated/integration؛ **هیچ رفتار معتبر فعلی عمداً تغییر نکرده است**.
- بعد از هر بخش مستقل: تست اجرا شد، سپس commit، سپس ادامه.
- محیط تست محلی: PostgreSQL loopback `127.0.0.1:5433` (embedded-postgres، کاربر postgres) و — معادل دقیق CI — کلاستر تازهٔ socket-only با secret تصادفی از طریق `LD_LIBRARY_PATH=<embedded-pg>/lib bash scripts/tests/run-local-acceptance.sh <pg-bin> <active|candidate|browser|disposable|rls>`. همان کل suite با loopback plain `npm test` ۶۶/۷۸ است چون ۱۲ سوئیت به `DATABASE_RLS_CONTEXT_SECRET` نیاز دارند (CI آن را می‌سازد).

---

## بخش ۳ — تکمیل‌شده: دادهٔ مرجع از دیتابیس (catalog) — مسیرهای runtime

**Commit ها:** `c446746` (پایه: selector DB-authoritative + risk overrides مهاجرت 0098) → `c7474e2` (پنل admin + selector ساختاریافته) → `ee774a8` (client/booking) → `75f3e15` (workflow DB-aware، ۷۶/۷۶) → `949854b` (assurance/review + انقضای مدرک) → `1b0f0da` (de-seed کامل runtime) → `1bc956d` (بستن مسیرهای باقی‌مانده) → `4318474` (`/api/categories`) → `633353a` (dedupe هویت) → `9460ac2` (**مهاجرت 0099 — گروه‌های 4th-level به‌عنوان ردیف‌های سوم `categories` + attributes، تازه‌نصب-امن**) → `a1d1e5e` (تعمیر زنجیرهٔ SEO: fixture/کش sitemap/soft-404/orphan anchor) → `bc24d75` (inventory refresh + assertions کش sitemap) — این نشست.

- `resolveCapabilities` (resolver خالص): بدون هیچ import از seed؛ risk/workflow فقط از context؛ نبود پروفایل ⇒ fail-closed.
- `buildCapabilityContext`: گپ‌فیل `serviceCategoriesByService` از ردیف DB (کلاس `classifyServiceWorkflow`)؛ configs persisted همیشه برنده.
- `service-booking-db.ts`: بدون `WORKFLOW_BY_SLUG`؛ دستهٔ workflow از ردیف DB؛ `reasonFa` از نگاشت دستهٔ پیش‌فرض؛ deposit فقط از `deposit-policy.ts` مشترک (جدول «event/photography/tourism/entertainment» × ریسک ≥ HIGH) — دقیقاً هم‌ارز رفتار قبلی.
- `api/_lib/specialist.ts`: همیشه `getServiceRequirementsWithRisk(serviceId, riskProfile)` با پروفایل DB-resolved.
- SEO: `serviceSeo` ریسک را به‌عنوان پارامتر از `fetchServiceRisk` (resolveRiskProfiles) می‌گیرد.
- `api/_lib/specialist.ts` و داکیومنت‌های اعتماد: هیچ gate runtime از seed نمی‌خواند.
- `verificationPolicy.ts`، `registry.ts`، `workflowPresentation.ts`، `service-requirements.ts`: کامنت/کپی مستند شد (seed-only با تعریف مسیر حذف). `serviceCount` پنل اکنون «کاتالوگ مرجع» نام‌گذاری شده (count seed، نه DB) — محدودیت ثبت‌شده.

**حفظ رفتار معتبر:** تست‌هد (`identity-vocabulary`) semantic های `service-deposit`/`service-workflow` را پین می‌کند و بدون تغییر مانده است.

---

## بخش ۴ — تکمیل‌شده: مسیر رزرو/پرداخت — بدون تغییر رفتار معتبر

- رفتار booking/deposit/workflow عمداً حفظ شد؛ de-seed فقط **منبع داده** را عوض کرد نه منطق‌ها را (deposit category list عیناً ثابت؛ آستانهٔ ریسک HIGH ثابت ولی از `deposit-policy.ts` مشترک خوانده می‌شود).
- `service-workflow.ts` و `service-deposit.ts` به‌عنوان **seed/mirror-only** مستند شدند (مسیر حذف تعریف نشده ⇒ در runtime نقشی ندارند؛ فقط seed-time و تست‌ها).
- مهاجرت `0098_catalog_admin_and_risk_overrides` در زنجیرهٔ migration ثبت است؛ جدول‌های `service_risk_overrides` و `specialist_skills_unmapped` با GRANT runtime درست در خود مهاجرت ساخته شدند.
- مهاجرت `0099_catalog_groups_and_attributes` در زنجیرهٔ migration ثبت است (journal: ۹۰ entry): ۱۸ گروه به‌عنوان ردیف‌های سوم `categories` (parent = زیرزیردسته)؛ INSERTها per-row با گارد `WHERE EXISTS` روی parent + attributes ستون + backfillها تا از کلاستر تازه (قبل از seed) بدون خطا اعمال شود؛ UPDATE های re-point سرویس‌ها با گارد وجودِ group مقصد. روی کلاستر تازهٔ socket-only (run-local-acceptance حالت‌های active و candidate) اعمال و ۷۸/۷۸ سبز شد.
- تست‌های dedicated: suite 77 (`src/tests/deseed-runtime.test.ts`, ۲۴ چک: drift استاتیک + fail-closed خالص + admin-created service با override → HIGH/approval_required).
- **پرداخت:** هیچ مسیر پرداختی در این نشست تغییر نکرد؛ گیت‌های production برای mock provider در تست‌ها fail-closed باقی‌اند.

---

## بخش ۵ — تکمیل‌شده: API های عمومی و جستجو روی دادهٔ زنده

**Commit:** `4318474` — `feat(api): /api/categories is DB-backed`

- `/api/categories` (+`?category=`، +`?flat=specialties`) اکنون از `fetchCatalogTree(db, { activeOnly: true })` سرو می‌شود: ۲۵ دستهٔ فعال، ۹۰۱ تخصص؛ `stats` اکنون DB-محور با `source:"database"`؛ id کنونی DB  canonical (`svc_ac_repair` و …). دستهٔ ناموجود/غیرفعال ⇒ 404. دیتای 4th-level groups **اکنون از خود DB می‌آید** (ردیف‌های سوم `categories` از مهاجرت `0099`؛ membership فیلتر شده روی ردیف‌های فعال DB؛ سرویس admin-created هرگز تبلیغ نمی‌شود). `nameEn` حذف شد؛ `max-age=60`.
- Smoke واقعی اجرا شد: ۲۵ دسته / ۱۰۰ زیردسته / ۱۸ گروه نمایان / ۹۰۱ تخصص.
- `docs/RUNFLARE-DEPLOY-FA.md`: چک‌لیست deploy اصلاح شد (قبلاً «۱۲۵ دسته از seed» می‌نوشت).
- **Commit:** `1bc956d` — `/api/search`: شاخص taxonomy همچنان matcher اصلیِ فارسی‌محور است ولی **سرویس‌های admin-created فعال** که در seed نیستند اکنون با ILIKE/matches نام روی DB match و با breadcrumb دستهٔ DB نمایش داده می‌شوند (درخت غیرفعال پنهان می‌شود).
- ایجنت (`KarixoAgentCore`, `realAiAgent`): فیلتر متخصصان بر اساس `activeServiceIdsForCategorySlug(db, slug)` (DB) است نه seed — matchmaker دیگر متخصصی را که فقط سرویس admin-created دارد از دست نمی‌دهد؛ `suggestedCategories` از DB. `aiService.ts` با هدر مستند شد (seed فقط «واژگان intent» است، نه کاتالوگ).

**دیگر «باقی‌مانده» نیست (برطرف‌شده در این نشست — `9460ac2`/`a1d1e5e`/`bc24d75`):** سطوح عمومی/SEO هم اکنون DB-authoritative هستند — دایرکتوری خدمات (`ServicesDirectory`)، صفحات قالب دسته (`/services/[slug]` با ISR و `fetchCatalogTree`)، بنتو/featured categories خانه (DB)، نقشهٔ سایت (`/sitemap.xml` + `/sitemaps/[shard]`) — category slug ها از درخت زندهٔ DB (cache کلیدی با `revalidate: 3600`، تهی هرگز cache نمی‌شود) و service matrix از DB؛ JSON-LD/canonical برای فارسی `fa-IR` حفظ شد. نام‌های فارسی و ایкон‌ها از attribute های رکورد DB خوانده می‌شوند؛ محتوای taxonomy فقط seed اولیه است. صفحات قالب سرویس (`/service/*`) از `fetchCatalogSnapshot` می‌خوانند. **محدودیت ثبت‌شده:** pre-render در hosting بدون DB، هیچ static param تولید نمی‌کند و صفحات دسته/سرویس تا اولین ISR (`revalidate`) رندر نمی‌شوند — تست رگرسیون پوشش داده شد (404 تا اولین hit سپس خود-بهبود).

---

## بخش ۶ — تکمیل‌شده: هویت، ریسک، صلاحیت — یک مسیر ریسک

**Commit:** `633353a`

- `services/identity/risk-scope.ts` (جدید): تنها پیاده‌سازی `resolveRiskForSlug` (override → seed → fail-closed null) برای ماژول‌های raw-pool هویت؛ `review.ts` و `assurance.ts` هر دو از آن import می‌کنند؛ دوقلوی inline حذف شد.
- `setStricterPolicy`/`decideAssurance`(ACCEPT_DOCUMENT) همان precedence را اعمال می‌کنند.
- Qualification gate ها در runtime از پروفایل DB-resolved می‌خوانند.
- **نتیجهٔ CI-مرتبط:** همان تغییرات `949854b` (DB-authoritative scope) باعث شده بود fixture هویتِ ایزوله که هیچ ردیف `services` ندارد همیشه `SCOPE_INVALID` بزند؛ fixture اصلاح شد (بخش ۹).

---

## بخش ۷ — مهاجرت skills (`--apply`): فقط ایزوله، اجرا شد و اعتبارسنجی شد

**Target دقیق:** هیچ محیط staging/ریموتی از این sandbox در دسترس نیست؛ اسکریپت هم برای hostهای غیر-loopback refuse می‌کند (`MIGRATION_ALLOW_REMOTE` لازم است که set نشده). **production مطلقاً لمس نشد.**

اجرا روی:

**الف) کپی کنترل‌شدهٔ ایزوله** `karixo_skills_migration_check` (CREATE DATABASE … TEMPLATE از loopback seed DB، فقط از طریق loopback). داده مصنوعی کنترل‌شدهٔ تست: ۳ متخصص + ۱ سرویس admin-created جدید با نام تکراری «نصب کولر گازی» برای شبیه‌سازی تداخل seed/DB.

| مرحله | نتیجه |
|---|---|
| Dry-run | ۳ تخصص؛ mapped=5، ambiguous=1، unmatched=1 |
| `--apply` | claims ساخته شد؛ ردیف unmapped برای ambiguous (نامزدها: `svc_ac_install,svc_admin_ac_install_copy`) و unmatched با status=`unmapped` ثبت شد؛ qualification rows برای claims فعال (همه `pending` — سرویس‌ها HIGH-ریسک بودند؛ auto-approve فقط برای LOW+identity-approved است — **نه باگ**) |
| claim از قبل موجود و `is_active=false` | **دست‌نخورده ماند** (ON CONFLICT DO NOTHING) ✓ |
| Re-derive `profile.skills` | از claims **فعال** ساخته شد |
| اجرای مجدد `--apply` (بار ۲ و ۳) | بدون claim تکراری؛ unmapped dedup از unique index؛ **نقطه ثابت پایدار** (۵ claim / ۳ unmapped / ۴ qualification) ✓ |

**یافته‌ها و هشدارهای صادقانه برای production:**
1. نام‌های نمایشی re-derived دوباره وارد matcher می‌شوند → روی re-runهای بعدی، نام‌های ambiguous دوباره flag می‌شوند (dedup می‌شود؛ ثابت می‌شود) — اجرای متعدد بی‌خطر است.
2. claim غیرفعال از cache نمایشی `profile.skills` **حذف می‌شود** (قانون «از claims فعال») — قبل از apply روی production، تخصص‌هایی که claim غیرفعال دارند بررسی شوند؛ این رفتار مستندِ اسکریپت است.
3. qualifications خودکار approve نمی‌شوند برای HIGH/CRITICAL — درست است (fail-closed).
4. **شرط prior:** قبل از production، dry-run روی snapshot تولید + تأیید ادمین + تأیید نهایی مالک لازم است؛ production تا آن زمان ممنوع.

**ب) روی خود `postgres` loopback** (seed-only، ۰ متخصص): dry-run/apply هر دو **no-op** (۰ متخصص) — ۰ تغییر verify شد. سپس هر دو دیتابیس بررسی و `karixo_skills_migration_check` **حذف شد**.

---

## بخش ۸ — کیفیت و تست: چه چیزی اجرا شد و چه نتیجه‌ای داد

| سطح | دستور/فایل | نتیجه |
|---|---|---|
| کل سوئیت (CI-harness) | `DATABASE_URL=… RATE_LIMIT_BACKEND=postgres bash scripts/tests/run-local-acceptance.sh <embedded-pg>/bin active` و `… candidate` | **۷۸/۷۸ سوئیت سبز** در هر دو حالت؛ کلاستر تازهٔ socket-only با secret تصادفی `DATABASE_RLS_CONTEXT_SECRET` (همان هارنس CI) — حالت `candidate` شامل replay دروازهٔ RBAC/managed grants هم هست |
| کل سوئیت (loopback plain) | `npm test` با loopback DSN | ۶۶/۷۸ — ۱۲ سوئیت به‌دلیل نبود `DATABASE_RLS_CONTEXT_SECRET` در این invوکation شکست می‌خورند (نه رگرسیون کد)؛ CI این secret را می‌سازد |
| SEO rendered contracts | `LD_LIBRARY_PATH=… bash scripts/tests/run-local-seo.sh <embedded-pg>/bin` | **exit 0 — ۷۶ مسیر، ۴۵ صفحهٔ ایندکس‌پذیر یکتا** (قبلاً روی fixture هر دو نوع fail بود؛ بخش ۹) |
| Suite 77 | `src/tests/deseed-runtime.test.ts` (DB-backed, ۲۴ چک) | ۲۴/۲۴ ✅ |
| Suite 37 (Taxonomy Integrity) | contract `/api/categories` DB-محور + 4th-level groups | ✅ (در ۷۸/۷۸) |
| Focused contracts (CI) | `find scripts/tests … && node --import tsx --test` | **۱۱۲ pass / ۰ fail / ۱ skipped** ✅ (پس از `bc24d75` دوباره روی همین درخت تأیید شد) |
| Identity pilot (isolated embedded PG) | `run-local-identity.sh` | قبل: fail (SCOPE_INVALID fixture) → اکنون **exit 0** (identity-pg ۳۷/۳۷ + assurance ۴۱/۴۱) ✅ |
| Adoption integration (isolated embedded PG) | `adopt-runflare.integration.test.mjs` | قبلاً fail (SCHEMA_INVENTORY_DRIFT) → اکنون **۱/۱ pass** ✅ |
| Browser fixture (`--browser`) | `run-local-identity.sh --browser` | **تأیید نشده لوکال** — دانلود Playwright binary به دلیل محدودیت egress fail شد؛ تا CI روشن نشود، روی همان نصب اولیهٔ بدون اصلاح fixture است |
| Type check | `tsc --noEmit` | clean ✅ |
| Lint | `eslint .` | clean ✅ |

تغییرات تستی انجام‌شده (نه برای سبز کردن مصنوعی، بلکه اصلاح fixture/پی‌گیری قرارداد):
- `identity-assurance-pg.ts`: seed درخت کاتالوگ fixture (`svc_home_cleaning`) — مسیر واقعی DB-authoritative تست می‌شود.
- `managed-production-contract.test.ts`: پین journal-tail به ۱۰ تگ شامل `0098` (تمدید آگاهانه؛ Semantics guard حفظ شد).
- `users-access-inventory.test.mjs` + `docs/users-access-inventory-2026-11.json`: یک access-site جدید **reviewed** شد (`admin/catalog/unmapped` — staff-gated، projection حداقلی firstName/lastName، limit ۳۰۰) و شمارنده `innerJoin` از ۲۵ به ۲۶ پین شد.

---

## بخش ۹ — CI شاخه: وضعیت واقعی و تعمیر gating

**خط زمانی واقعی (GitHub Actions):**

| کامیت | run | نتیجه |
|---|---|---|
| `264c7d5` / پیش‌از آن | — | ✅ سبز |
| `72a6f6d` | 46890638920 | ❌ failure (۳ استپ) |
| `1b0f0da` | 46896120044 | ❌ failure (contracts + identity + ۳ browser) |
| `4318474` | 46897416666 | ❌ failure (همان) |
| `1bc956d` | 46899372189 | cancelled (concurrency) |
| `633353a` | 46900672519 | ❌ failure (همان ۳ علت؛ این کامیت پیش از تعمیرها push شد) |
| `4a64652` | 46903508717 | ❌ failure فقط در «Contracts» (inventory کهنه)؛ **بقیهٔ jobها سبز: image build ✅ · isolated DB/recovery ✅ · Browser chromium ✅ · firefox ✅** ؛ WebKit cancelled (concurrency) |
| **`d8e7cab`** | **46904763306** | ✅ **COMPLETED — هر ۶ job سبز**: Contracts ✅ · Isolated DB/recovery ✅ · Browser chromium/firefox/webkit ✅ · Runflare image boot guard ✅ |
| `9460ac2` | 46920287125 | ❌ Contracts (استپ **Rendered SEO and GEO contracts**) — Isolated DB/recovery ✅ (مهاجرت 0099 روی کلاستر تازه اعمال شد) · Browser ×3 ✅ |
| `a1d1e5e` | 46926158371 | ❌ **Focused contracts** (inventory کهنه پس از جابجایی lineهای fixture) + ❌ **Isolated DB/recovery** (۱ سوئیت: `seo-surface` به assertions قدیمی کش تکیه داشت) — سایر jobها ✅؛ هر دو ریشه‌ای در همین نشست پیدا و در `bc24d75` تعمیر شد |
| **`bc24d75`** | **46927449188** | ✅ **COMPLETED — هر ۶ job سبز**: Contracts ✅ (شامل استپ SEO contracts) · Isolated DB/recovery ✅ · Browser chromium/firefox/webkit ✅ · Runflare image boot guard ✅ |

**سه علت ریشه‌ای مشترک (نهیدقهٔ مشترکِ هر سه run):**
1. **`adopt-runflare-postgres.mjs`**: allowlist آیلند از GRANT مهاجرت `0062` ثابت مشتق می‌شد و از دو جدول جدید پس از آن (`0098`: `service_risk_overrides`, `specialist_skills_unmapped`) بی‌خبر بود → `SCHEMA_INVENTORY_DRIFT:unexpected=2` و مهم‌تر: **در production، re-apply ACLها بعد از REVOKE ALL آن دو جدول را re-grant نمی‌کرد** → همهٔ کوئری‌های resolveRisk fail-closed می‌شدند. اصلاح: `postBaselineAppTables` با همان privilege های مهاجرت (overrides: SEL/INS/UPD/DEL؛ skills_unmapped: SEL/INS/UPD)، دخیل در expected set، re-grant و effective-ACL verification. تست integration: **۱/۱ سبز**.
2. **`users-access-inventory`**: pin عقده‌ای snapshot با یک access-site جدیدِ devloc نشده می‌شکست. resolve شد (refresh + review — بخش ۸).
3. **`managed-production-contract`**: پین journal قبل از وجود `0098` نوشته شده بود. resolve شد.
4. **Identity fixture (استپ «Identity pilot migration…»)**: `949854b` scope check را DB-authoritative کرد؛ fixture ایزوله services ندارد → `SCOPE_INVALID` به‌جای `NOT_FOUND`. resolve شد (seed fixture catalog؛ بخش ۸).

**وضعیت استپ «Isolated browser reviewer MFA and evidence»:** روی `4a64652`، **Browser chromium و firefox با همان fixture seed شده سبز شدند** — یعنی شکست browser همان خانوادهٔ fixture (cluster ایزولهٔ بدون ردیف catalog) بود و با `4a64652` برطرف شد. WebKit روی همان run توسط concurrency cancel شده بود؛ روی `d8e7cab` اجرا شد و **سبز** بود. بازتولید محلی browser ممکن نبود (دانلود binary Playwright به‌خاطر محدودیت egress مسدود است)؛ این قضاوت بر شواهد CI استوار است، نه بازتولید محلی.

**آخرین نقص کشف‌شده و رفع‌شده:** `docs/users-access-inventory-2026-11.json` در `4a64652` هنوز line-numberهای pre-fixture داشت → استپ «the checked-in JSON inventory matches the current source scan» می‌شکست (در worktree تمیز بازتولید شد: ۱ fail از ۱۱۳). در `d8e7cab` دوباره تولید و **بازبینی کامل دلتای خام‌sql شد** (فقط lineهای raw-sql-candidate در `identity-assurance-pg.ts`؛ counts/drizzle/caveat بایت‌بایت یکسان؛ هیچ access-site جدیدی) و سپس روی worktree تمیز دوباره **۱۱۲ pass / ۰ fail** تأیید شد.

**زنجیرهٔ SEO contracts (چرا `9460ac2` قرمز شد و چطور ریشه‌ای تعمیر شد):** CI نشان می‌داد همهٔ صفحات `/service/*` در sitemap نیستند. ریشهٔ اول: fixture SEO تخصص‌ها را مستقیماً روی ردیف top-level می‌نشاند — درخت DB-authoritative چنین تخصص‌هایی را به‌درستی پنهان می‌کند ⇒ ماتریکس سرویس خالی. ریشهٔ دوم: `unstable_cache` نتیجهٔ خالی را cache می‌کرد؛ روی سرور با cache گرم، `[]` تا ۳۶۰۰ ثانیه سرو می‌شد (در `.next/cache/fetch-cache` به‌صورت entry مجزا مشاهده و با بازخوانی حذف شد) — اصلاح ریشه‌ای: تهی بودن داخل callback خودِ cache رد می‌شود (throw → هرگز cache نمی‌شود) + bump کلیدها + لاگ خطا (رفتار مستند قبلی «never cache an empty result» اکنون واقعاً اعمال می‌شود). ریشهٔ سوم: `resolveServiceSlug` فقط snapshot فعالانه می‌دید و سرویس غیرفعال ⇒ 404 سخت — قرارداد soft-404 (200 + noindex برای موجود-اما-نامعتبر) بازیابی شد. علاوه بر این: تخصص متصل مستقیم به top-level دیگر silent نیست (در نمای admin، orphan bucket با نام «خدمات بدون مسیر معتبر»).

**نتیجهٔ نهایی (۲۰۲۶-۱۲-۰۲، ساعت نگارش گزارش):** CI روی `bc24d75` **کاملاً سبز است** (run 46927449188 — شش job، از جمله کل matrix مرورگر، boot guard ایمیج Runflare و استپ Rendered SEO and GEO contracts). این سومین سبزِ کامل شاخه از پس از `264c7d5` است (پیشین‌ها: `d8e7cab`, `c490647`). **توجه:** سبز شدن CI شرط لازم است نه کافی؛ حکم تولید همچنان NO-GO است (بخش ۱۰).

---

## بخش ۱۰ — آمادگی تولید: بازبینی مستقل چک‌لیست (قانون: حتی یک مورد بحرانی unverified ⇒ NO-GO)

| آیتم چک‌لیست | وضعیت | شواهد/دلیل |
|---|---|---|
| امنیت — rate-limit، auth، step-up، origin | ✅ تأییدشده با شواهد کد+تست | `RATE_LIMITS` سخت‌گیرانه، `enforceRateLimit` همه‌گیر، `api-robustness`، `observability`، fail-closed mock provider در production (تست)، CI Contracts |
| نقش/سطح دسترسی + سطح مدارک | ✅ تأییدشده با شواهد کد+تست | guardهای `requireStaffAccess`/`requireAdmin`، RBAC سراسری، تست‌های identity-pilot/assurance/vocabulary، MFA reviewer |
| DB schema + RLS runtime | ⚠️ ناقص/مشروط | RLS migrations موجود (0029, 0065–0097)؛ `karixo_rls_*` boundary‌ها و تست‌های context؛ **اما اجرای RLS روی production هرگز تأیید نشده** |
| Migrations (آخرین: `0099`) | ✅ تأییدشده (ثبت+اعمال روی کلاستر تازهٔ ایزوله) / ⚠️ روی production unverified | journal `_journal.json` ۹۰ entry، `0099` ثبت‌شده؛ اعمال روی کلاستر تازه (مهاجرت قبل از seed) + seed بعد از آن سبز؛ **اعمال روی production هرگز انجام/تأیید نشده** |
| booking/payment | ⚠️ مشروط | رفتار معتبر حفظ شد؛ تست‌های booking/escrow/payment سبز؛ **گیت mock در production fail-closed در تست تأیید شد — اما اجرای واقعی پرداخت هرگز تأیید نشده** |
| DB-authoritative paths | ✅ تکمیل و اثبات‌شده در این شاخه | بخش‌های ۳–۶؛ suite 77 |
| Workers (image) | ⚠️ مشروط | Dockerfile target `worker`؛ CI boot guard («Runflare image build and boot guard» — در runهای قبلی این شاخه ✅ success؛ روی `4a64652` pending) |
| Runflare infra (deploy) | ⚠️ unverified | `RUNFLARE-DEPLOY-FA.md` بازنویس شده؛ smoke با نام صحیح سرویس‌ها؛ **هیچ دیپلویی انجام نشده؛ دامنه/TLS/env واقعاً تست نشده** |
| Backup/restore | ⚠️ unverified | داک‌های `backup-and-disaster-recovery-fa.md`, `KARIXO_BACKUP_DR_PLAN.md`؛ CI synthetic WAL/restore fixture (synthetic ✅ در runهای سبز قبلی این شاخه)؛ **restore واقعی production هرگز تست نشده** |
| Monitoring/observability | ⚠️ ناقص | suite `observability` سبز؛ sink مرده `/api/logs` حذف شد؛ **داشبورد/هشدار/alerting عملیاتی production وجود ندارد/تأیید نشده** |
| Adoption/cutover Runflare | ❌ اصلاح شد ولی production اجرا نشده | بخش ۹ — defect واقعی پیدا و بسته شد؛ **اجرای واقعی adoption یک‌بار قبل از cutover لازم است** |
| Docs deploy/handoff | ✅ به‌روزرسانی شد | `RUNFLARE-DEPLOY-FA.md`، `users-access-inventory-2026-11.json` |
| CI شاخه | ✅ تأییدشده (سبز ۶/۶ روی `bc24d75`, run 46927449188؛ همچنین `c490647`, `d8e7cab`) | بخش ۹ |

**نتیجهٔ بازبینی مستقل: چند الزام critical (deploy واقعی، RLS/migrations روی production، restore واقعی، monitoring عملیاتی، نتیجهٔ نهایی CI) هنوز unverified است ⇒ حکم نهایی: ❌ NO-GO.** این حکم تا وقتی همهٔ این موارد با شاهد تأیید نشوند پابرجاست؛ تناقض/هدف این گزارش «اعلام آمادگی تولید» نیست.

---

## بخش ۱۱ — آنچه باقی مانده + ریسک‌های شناخته‌شده

**باقی‌مانده (به ترتیب اولویت):**
1. ~~منتظر نتیجهٔ CI~~ — **انجام شد: ۶/۶ سبز روی `bc24d75`** (run 46927449188؛ شامل استپ‌های Rendered SEO و Candidate suite). گام بعدی: اجرای چک‌لیست production بخش ۱۰ با شواهد واقعی.
2. ~~صفحات SEO/دایرکتوری عمومی از taxonomy ثابت import می‌کنند~~ — **برطرف شد**: دایرکتوری خدمات/صفحات دسته/بنتو خانه/sitemap همگی از DB زنده می‌خوانند (§۵)؛ تخصص‌های admin-created بدون deploy در نقشهٔ سایت و صفحات ظاهر می‌شوند. **باقی‌مانده مرتبط:** `/api/categories` 4th-level groups هنوز از seed (برچسب×DB membership) — مسیر حذف مستند است؛ صفحهٔ `/service/*` برای تخصص‌های غیرفعال عمداً 200+noindex است (soft-404).
3. **حذف مسیرهای seed-only باقی‌مانده** با مسیر حذف تعریف‌شده: `service-deposit.ts`/`service-workflow.ts` (seed/mirror-only)، `getServiceRequirements` (sync؛ فقط سازگاری seed/تست)، `workflowPresentation.serviceCount` (نمایش seed).
4. **Apply مهاجرت skills روی staging واقعی** (در دسترس نیست) و سپس با تأیید مالک روی production — فقط بعد از dry-run snapshot + review صف unmapped.
5. **اجرای کامل production checklist**: اعمال migrations + RLS روی staging/production با evidence؛ restore drill واقعی؛ monitoring/alerting؛ deploy نهایی طبق `docs/RUNFLARE-DEPLOY-FA.md`؛ سپس re-verify مستقل و فقط آن‌وقت GO.

**ریسک‌های شناخته‌شده:**
- تغییر ترتیب fail-closed: نبود طبقهٔ ریسک برای سرویس admin-created بدون override ⇒ رد کامل (عمدی، مستند)؛ ادمین باید override/تصمیم صریح ثبت کند.
- `profile.skills` پس از apply فقط از claims فعال می‌آید (ادمین باید قبل از apply صف بررسی کند).
- re-flag شدن نام‌های ambiguous در re-runهای skills (dedup می‌شود؛ ثابت می‌شود).
- `/api/categories` 4th-level groups هنوز از seed (برچسب×DB membership) — مسیر حذف مستند است.
- Browser fixture محلی تأیید نشده (بخش ۸/۹).
- sitemap/SEO: تهی بودن ماتریکس/دسته هرگز cache نمی‌شود (fail-closed + لاگ)، ولی در hosting بدون DB پاسخ sitemap خالی است تا اولین ISR — عمدی و مستند (بخش ۵).
- fixture SEO به ۲۵ slug قراردادی + `seo-fixture` محدود است؛ slugهای admin-created دیگر که در production ساخته شوند فقط پس از seed شدن نمونه‌ها در smoke بعدی پوشش داده می‌شوند.

---

## بخش ۱۲ — حکم نهایی، جدول کامیت‌ها و مسیر بازگشایی

**حکم نهایی: ❌ آمادگی تولید تأیید نمی‌شود (NO-GO).** کارهای این شاخه کیفیت کد را بالا بردند، CI را از قرمز به سبزِ کامل رساندند و یک defect واقعی adoption را بستند، اما «اعلام آمادگی تولید» بدون شواهد production معنا ندارد؛ تنها گام ممکنِ بعدی اجرای چک‌لیست با شواهد واقعی است.

**گام‌های بازگشایی GO (به ترتیب):**
1. ~~CI شاخه~~ — **انجام شد** (سبز کامل روی `bc24d75`، بخش ۹).
2. staging واقعی: apply migrations `0065–0099` + verify RLS + seed دیتابیس واقعی + smoke end-to-end (catalog/search/booking/payment test-mode).
3. Runbook adoption Runflare یک‌بار روی کپی production اجرا شود (الان defect آن بسته شد) + restore drill واقعی.
4. Monitoring/alerting و rollback plan مستند و تست‌شده.
5. بازبینی مستقل نهایی چک‌لیست بخش ۱۰ با شاهد — فقط آن وقت GO.

**جدول کامیت‌های این شاخه (مبنای تمام بخش‌ها):**

| # | Commit | محتوا |
|---|---|---|
| 1 | `c446746` | catalog DB-authoritative + migration 0098 + risk overrides |
| 2 | `c7474e2` | selector ساختاریافته + پنل admin کاتالوگ |
| 3 | `ee774a8` | client/booking paths DB-authoritative |
| 4 | `75f3e15` | workflow DB-aware + سبز ۷۶/۷۶ |
| 5 | `949854b` | assurance/review + انقضای مدرک |
| 6 | `72a6f6d` | داشبوردها: شمارندهٔ مدارک تأییدشده-منقضی |
| 7 | `1b0f0da` | de-seed کامل runtime (resolver خالص fail-closed) |
| 8 | `4318474` | `/api/categories` DB-backed |
| 9 | `1bc956d` | جستجو/ایجنت admin-created؛ `deposit-policy.ts`؛ مستندسازی seed-only |
| 10 | `633353a` | dedupe ریسک هویت (`risk-scope.ts`) |
| 11 | `4a64652` | **تعمیر CI**: adopt script + pins + inventory refresh + identity fixture (این نشست) |
| 12 | `d8e7cab` | refresh نهایی inventory بعد از جابجایی lineهای fixture (این نشست) — **CI ۶/۶ سبز روی همین کامیت** |
| 13 | `9460ac2` | مهاجرت **0099** (گروه‌های 4th-level + attributes، تازه‌نصب-امن) + گروه‌بندی درخت کاتالوگ + نکات CI (isolated DB/recovery ✅؛ Contracts/SEO red → `a1d1e5e`) |
| 14 | `a1d1e5e` | تعمیر ریشه‌ای SEO rendered: fixture سلسله‌مراتبی + ۲۵ slug قراردادی + `seo-fixture`؛ `unstable_cache` تهی هرگز cache نمی‌شود؛ soft-404 برای تخصص غیرفعال؛ قسم orphan top-attach؛ smoke محلی exit 0 (۷۶ مسیر / ۴۵ صفحهٔ ایندکس‌پذیر) |
| 15 | `bc24d75` | refresh inventory (drift خالص line؛ counts ثابت) + assertions کش sitemap در `seo-surface` — **CI ۶/۶ سبز روی همین کامیت** (run 46927449188) |

**تست‌های اجراشده (همه در این نشست یا همراه آن):** کل suite (**۷۸/۷۸**، دو حالت `active`/`candidate` هارنس CI + ۳/۳ روی `d8e7cab`) · focused contracts **۱۱۲/۱۱۲** · identity pilot ۳۷+۴۱ ✅ · adoption integration ۱/۱ ✅ · skills migration اعتبارسنجی ایزوله (dry-run/apply×۳ + no-op loopback) · smoke مستقیم `/api/categories` · SEO rendered smoke **exit 0** · skills غیر-production. **هیچ تأییدی روی production داده نمی‌شود.**

---

*پایان گزارش. هیچ تغییری در production اعمال نشده؛ هیچ اعلانی از آمادگی تولید داده نمی‌شود.*
