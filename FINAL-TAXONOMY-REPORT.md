# Karixo Global Taxonomy Expansion — Final Report

**Phase:** Global Taxonomy Expansion (لیست خدمات مجاز → کاملترین ساختار ممکن)
**Date:** 2026-09-01 · Branch: `arena/01a056e2-karixo-platform`
**Status:** ✅ Complete — all gates green, taxonomy integrated across every system point.

---

## 1. Result at a glance

| Metric | Value |
|---|---|
| Main categories (دسته اصلی) | **25** |
| Subcategories (زیردسته) | **100** (parent_id → category) |
| 4th-level service groups (زیرزیردسته) | **18** |
| Services / specialties (خدمت) | **901** |
| Unique slugs (categories + services) | **1044** — 0 duplicates, 0 duplicate names |
| DB mirror (categories / services) | 125 rows / 901 rows — **0 orphans, 0 duplicates** |

Single source of truth: **`src/db/taxonomy.ts`**. Everything else (DB seed, APIs, search, filters, forms, dashboards, admin, booking, agent, verification, sitemap) is **derived** from it.

---

## 2. Full audit (pre-change)

Reviewed before touching anything: schema (`src/db/schema.ts`), seeds (`seed-db.ts`, `seed.ts`, `specialist-seed-data.ts`), every API touching categories/services (`categories`, `search`, `specialists`, `specialists/me`, `requests`, `explore/categories`, `seed`, `reports`, `bookings`, `offers`, `reviews`, `chat`, `tickets`, `staff/dashboard`), every page/picker (`services`, `services/[slug]`, `specialists`, `explore`, `client/create-request`, `specialist/profile`, `specialist/opportunities`, `admin/services`, landing components, `InstantPriceEstimator`, `InteractiveBentoShowcase`, `CommandPalette`, `KarixoAssistantWidget`), core logic (`aiService`, `KarixoAgentCore`, `realAiAgent`, `verificationSystem`, `depositSystem`, `persianSearch`), sitemap, tests.

### Found and fixed (this phase)

1. **Specialists category filter was broken by a raw-SQL typo** (`/api/specialists?category=…` → 500).
   Root cause: the hierarchy-aware EXISTS clause used `c2.parentId` inside a `sql\`…\`` template — drizzle renders the JS property name literally, so PostgreSQL saw `column c2.parentid does not exist`. Fixed to `c2.parent_id`. Also made the category branch hierarchy-aware (matches services in any descendant subcategory), and the subcategory branch uses taxonomy slugs (leaf-level), verified live.
2. **Booking-configs POST only accepted the canonical `svc_` id, not the taxonomy slug.** `/api/specialists/me/service-booking-configs` → `POST {serviceId:"fridge-repair"}` returned 404 while `svc_fridge_repair` worked. Fixed with the same contract as `/api/requests`: `serviceIdFromSlug()` resolves slug → canonical id (canonical ids pass through untouched). Live-verified both forms.
3. **Admin services page type gap:** the grouped-specialty tag used `specialty.serviceName`, which exists only on `FlatSpecialty`. The flat list is now built from `ALL_SPECIALTIES.filter(categorySlug)` and the group tag is resolved through `SPECIALTY_BY_SLUG` (still the taxonomy map — no parallel list). tsc-clean.
4. **Create-request deep link lost the exact service (name-encoded mapping bug).** Public service cards on `/services/<cat>` link to `/client/create-request?category=…&subcategory=…&service=<نام خدمت>`, but the form only put the name into `title` — the request was created **without** a `specialtyId`, so the exact service never reached the DB. Fixed: `service`/`q` params are resolved through `ALL_SPECIALTIES` (name match, then slug match) into `specialtyId` **and** `groupId` (when the subcategory is grouped). Free text that matches nothing safely falls back to title-only.
   Verified against real taxonomy: «تعمیر یخچال ساید بای ساید» → `side-by-side-repair`/`large-cooling-appliances`; «تعمیر مایکروویو و اجاق گاز» → `microwave-repair`/`cooking-appliances`; «تعمیر کولر گازی» → `ac-repair`/`cooling-systems`; slug form also works; unmatched text → empty.
5. **Stale `groupId` on category switch** in create-request: changing the category cleared `subcategoryId`/`specialtyId` but not `groupId`, which could flash the previous category's group. Fixed (`groupId: ""` added to the category-change reset).
6. **RBAC DB drift after fresh environment:** `sync-rbac.mjs` reconciled `roles`/`permissions`/`role_permissions` with the matrix (this was an environment-restore artifact, not a taxonomy change; the drift suite now passes 8/8).
7. **Legacy service rows pointing at top-level categories** (pre-expansion mapping) were corrected by making the seed an **upsert** mirror of taxonomy.ts (`onConflictDoUpdate`), not `onConflictDoNothing`. DB now has 0 services pointing at a top-level category.

### Audit findings: intentionally NOT changed (documented)

- **`depositSystem.ts` `DEPOSIT_REQUIRED_CATEGORIES`** (`wedding`, `photography`, `bridal`, `consultation`, `catering`, `events`): this is a **financial deposit-policy heuristic** over free-form `serviceCategory` text + Persian keywords, not a taxonomy display/selection surface. Slugs `wedding`/`consultation` never match any taxonomy slug; `bridal` only matches `bridal-services` by substring; the keyword branch (عروس، عکاسی، مراسم، مشاوره، کترینگ، تالار) does the real work. Per the scope guard (don't alter financial/deposit behavior without reason), left as-is and documented.
- **`/api/reports` `VALID_CATEGORIES`** (fraud/inappropriate_content/…): report ticket categories, not service taxonomy. Correctly not derived from taxonomy.
- **`/support` ticket `CATEGORIES`** (technical/financial/dispute/…): support-ticket categories, not service taxonomy.
- **`search-consistency.test.ts` deletes the 16 curated specialists** from the DB during its cleanup — by design (the suite manages its own fixtures). Consequence: **always re-run `npm run seed` after `npm test`** before live smoke (documented in the gate chain below; not a bug).

---

## 3. The taxonomy itself (exact tree)

### 25 main categories (slug — name — #subcat — #specialties)

| # | Slug | Name | Subs | Svc |
|---|---|---|---|---|
| 1 | `facilities` | تاسیسات | 4 | 51 |
| 2 | `building-repair` | تعمیرات و بازسازی ساختمان | 6 | 74 |
| 3 | `home-electronics` | برق و لوازم خانگی | 3 | 60 |
| 4 | `cleaning` | نظافت و خدمات منزل | 5 | 43 |
| 5 | `transport` | حمل و نقل و باربری | 2 | 24 |
| 6 | `auto` | خودرو و موتورسیکلت | 6 | 58 |
| 7 | `digital` | دیجیتال و فناوری اطلاعات | 6 | 60 |
| 8 | `beauty` | زیبایی و آرایش | 5 | 44 |
| 9 | `education` | آموزش و تدریس | 5 | 51 |
| 10 | `health-care` | سلامت و مراقبت | 5 | 53 |
| 11 | `professional-services` | خدمات تخصصی و مشاوره | 8 | 75 |
| 12 | `events` | مجالس و تشریفات | 4 | 25 |
| 13 | `photography` | عکاسی و فیلمبرداری | 4 | 20 |
| 14 | `carpentry` | نجاری و دکوراسیون | 4 | 32 |
| 15 | `gardening` | باغبانی و فضای سبز | 3 | 21 |
| 16 | `security` | امنیت و حفاظت | 4 | 23 |
| 17 | `design-art` | طراحی و هنرهای تجسمی | 3 | 23 |
| 18 | `fitness` | ورزش و تناسب اندام | 2 | 19 |
| 19 | `pet-care` | حیوانات خانگی | 2 | 14 |
| 20 | `tailoring` | خیاطی و پوشاک | 2 | 15 |
| 21 | `industrial` | صنعتی و کشاورزی | 2 | 25 |
| 22 | `real-estate` | املاک | 4 | 25 |
| 23 | `tourism` | گردشگری و سفر | 4 | 28 |
| 24 | `food` | غذا و نوشیدنی | 4 | 23 |
| 25 | `entertainment` | سرگرمی و هنر | 3 | 15 |

**Sum: 100 subcategories / 901 specialties.**

### 18 service groups (4th level — زیرزیردسته)

- تاسیسات: `cooling-systems`، `heating-systems`، `water-air-other`
- ساختمان: `wall-coating`، `floor-coating`، `ceiling-structures`
- لوازم خانگی: `large-cooling-appliances`، `cooking-appliances`، `food-preparation-appliances`، `cleaning-and-comfort-appliances`، `personal-and-entertainment-appliances`
- خودرو: `engine-drivetrain`، `suspension-brakes`، `general-maintenance`، `accessories-repair`
- سلامت: `home-doctor-visit`، `nursing-medical-care`، `home-diagnostics`

### All 100 subcategories (category/sub — name)

`facilities`: cooling-heating (سرمایش و گرمایش) · plumbing (لولهکشی و فاضلاب) · ventilation (تهویه) · water-treatment (تصفیه و منابع آب)
`building-repair`: masonry (بنایی و سفتکاری) · finishing (نازککاری) · waterproofing (عایقکاری و ایزولاسیون) · facade (نما و محوطه) · renovation (بازسازی) · construction-management (مدیریت و نظارت ساختمان)
`home-electronics`: electrical (برقکاری ساختمان) · appliance-repair (تعمیر لوازم خانگی) · audio-visual (صوتی و تصویری)
`cleaning`: general-cleaning (نظافت عمومی) · deep-cleaning (شستشوی تخصصی) · pest-control (سمپاشی و ضدعفونی) · household-staff (نیروی خدماتی) · specialized-cleaning (نظافت تخصصی)
`transport`: moving (اسبابکشی) · freight (حمل بار)
`auto`: mechanical (مکانیکی) · body-paint (صافکاری و رنگ) · auto-electrical (برق و باتری) · auto-services (خدمات جانبی خودرو) · motorcycle (موتورسیکلت) · car-accessories (لوازم جانبی و آپشن)
`digital`: device-repair (تعمیر دستگاه) · software-dev (توسعه نرمافزار) · digital-marketing (دیجیتال مارکتینگ) · it-support (پشتیبانی شبکه) · emerging-tech (فناوریهای نوظهور) · tech-support (پشتیبانی فنی)
`beauty`: hair (خدمات مو) · skin (پوست و مراقبت) · makeup-nails (میکاپ و ناخن) · massage (ماساژ) · bridal-services (خدمات عروس)
`education`: academic (دروس مدرسه و کنکور) · languages (زبانهای خارجی) · arts-skills (هنر و مهارت) · professional-training (آموزش تخصصی و شغلی) · online-education (آموزش آنلاین)
`health-care`: home-nursing (پرستاری در منزل) · medical-home (خدمات پزشکی در منزل) · rehabilitation (توانبخشی) · lab-services (آزمایشگاه در منزل) · elderly-specialized (خدمات تخصصی سالمندان)
`professional-services`: legal (حقوقی و وکالت) · financial (مالی و حسابداری) · business (کسبوکار و بازاریابی) · insurance-realestate (بیمه و املاک) · translation-admin (ترجمه و امور اداری) · investment (سرمایهگذاری) · admin-support (خدمات اداری و پشتیبانی) · family-services (خدمات خانواده و کودک)
`events`: event-planning (برگزاری مراسم) · catering (پذیرایی و غذا) · event-music-entertainment (موسیقی و سرگرمی) · venue (تالار و مکان مراسم)
`photography`: event-photography (عکاسی مراسم) · studio-photography (عکاسی استودیویی) · commercial-photography (عکاسی تجاری) · editing-retouch (تدوین و رتوش)
`carpentry`: woodwork (نجاری) · interior-decor (دکوراسیون داخلی) · metalwork (فلزکاری و جوشکاری) · glass-aluminum (شیشه و آلومینیوم)
`gardening`: landscaping (طراحی و اجرای فضای سبز) · plant-care (نگهداری گیاهان) · garden-supply (تامین گل و گیاه)
`security`: surveillance (نظارت تصویری) · locksmith (قفل و کلید) · guard (نگهبانی) · fire-safety (ایمنی و آتشنشانی)
`design-art`: graphic-design (طراحی گرافیک) · fine-arts (هنرهای دستی) · 3d-arch (طراحی سهبعدی و معماری)
`fitness`: personal-training (مربی شخصی) · nutrition (تغذیه ورزشی)
`pet-care`: veterinary (دامپزشکی) · pet-services (خدمات نگهداری)
`tailoring`: clothing (دوخت و تعمیر لباس) · home-textile (منسوجات خانگی)
`industrial`: industrial-services (خدمات صنعتی) · agriculture (کشاورزی و دامداری)
`real-estate`: buy-sell (خرید و فروش) · rent (رهن و اجاره) · real-estate-consulting (مشاوره املاک) · pre-sale (پیشفروش و مشارکت)
`tourism`: domestic-tours (تور داخلی) · international-tours (تور خارجی) · travel-services (خدمات سفر) · eco-tourism (بومگردی و طبیعت)
`food`: private-chef (آشپز خصوصی) · catering-food (کترینگ و تهیه غذا) · bakery (شیرینی و نان) · cafe (کافیشاپ و نوشیدنی)
`entertainment`: music-performance (اجرای موسیقی و سرگرمی) · art-workshops (کارگاه هنری) · games-rental (بازی و تفریح)

> Note: `events/event-music-entertainment` deliberately avoids the top-level `entertainment` slug collision (validated: 1044 unique slugs, 0 duplicates).

---

## 4. Integration map — one source of truth everywhere

| Consumer | How it uses the taxonomy | Live-verified |
|---|---|---|
| `src/db/taxonomy-seed.ts` → `seed-db.ts` + `/api/seed` | Single builder `buildTaxonomySeedRows()` → 125 category rows + 901 service rows (`id=svc_<slug>`, `category_id=subcat slug`) | ✅ seed counts match DB |
| `/api/categories` (+`?category=`, `?flat=specialties`) | Full tree, 4th-level groups (`services[]`), flattened specialties, `TAXONOMY_STATS` | ✅ 25/100/18/901 |
| `/api/search` | Categories, subcategories (+ group names), 901 specialties, colloquial terms, breadcrumbs, dedupe | ✅ all 4 levels + «کولرم خراب شده» |
| `/api/specialists` | Category filter (hierarchy-aware EXISTS over `specialist_services`), subcategory → specialty slugs, specialty slug | ✅ facilities→2, digital→2, device-repair→1, ac-repair→1 … |
| `/api/specialists/me` | Skills → `ALL_SPECIALTIES` name match → `specialist_services` sync (canonical `svc_` ids, add-only) | ✅ PATCH persisted 7 rows |
| `/api/specialists/me/service-booking-configs` | Catalog = 901 DB rows; POST accepts slug or `svc_` id (fixed) | ✅ slug `fridge-repair` → `svc_fridge_repair` |
| `/api/requests` | Accepts slug / `svc_` id / `specialtyId`; validates category + subcategory membership; persists canonical id | ✅ 4 cases + 2 rejections |
| `/api/explore/categories` | DB `categories` table (taxonomy mirror) + live open-request counts | ✅ 125 items, counts live |
| `/services` + `/services/[slug]` | SSR tree with subcategory anchors (`#appliance-repair`) and service cards deep-linking to create-request | ✅ SSR 200, anchors present |
| `/specialists` marketplace | Category/subcategory/specialty pickers from `CATEGORIES` + `getSubcategorySpecialties` | ✅ API contract matches |
| `/client/create-request` | Category → subcategory → group → specialty drill; deep-link `service` param → specialtyId+groupId (fixed) | ✅ resolution verified |
| `/specialist/profile`, `/specialist/opportunities` | Category/subcategory pickers from taxonomy | ✅ SSR 200 (auth) |
| `/admin/services` | 25 categories sidebar, flat 901 specialties, 4th-level group tag via `SPECIALTY_BY_SLUG` | ✅ SSR 200 (auth), client-rendered |
| Landing (`InstantPriceEstimator`, `InteractiveBentoShowcase` via `SEED_CATEGORIES`) | Derived from `CATEGORIES`/`getSubcategorySpecialties` | ✅ SSR contains content |
| `aiService` / `KarixoAgentCore` / `realAiAgent` | Intent rules checked against `CATEGORY_BY_SLUG`; agent category list | ✅ no unknown-slug warnings |
| `verificationSystem` | License requirements resolved via `ALL_SPECIALTIES` | ✅ (unchanged) |
| `sitemap.ts` | 25 `/services/<cat>` URLs + DB-backed specialist profiles | ✅ 49 URLs (9+25+15) |
| `tests/taxonomy-integrity.test.ts` (suite 37) | 31 checks: uniqueness, flatten==sum, groups, search contract, seed↔DB parity, requests contract | ✅ 31/31 |

---

## 5. Verification gates (all run, all green)

| Gate | Command | Result |
|---|---|---|
| Typecheck | `npx tsc --noEmit` | ✅ exit 0 |
| Lint | `npx eslint .` | ✅ exit 0 |
| Full test suite | `npm test` | ✅ **37/37 suites, 100% green** (incl. Taxonomy Integrity 31/31) |
| Production build | `CONTEXT=deploy-preview NEXT_PUBLIC_USE_MOCK_API=true npm run build` | ✅ compiled, 203/203 static pages |
| build:e2e | `npm run build:e2e` | ✅ compiled, 203/203 static pages |
| Live integration smoke | `npm run start:e2e` on :3100 + curl matrix | ✅ see below |

### Live smoke matrix (final, post-fix)

- **DB:** 25 top + 100 sub + 901 services, 0 orphans/dupes; 18 specialist profiles (16 curated + 2 dev), 59 `specialist_services`.
- **Search:** «برق و لوازم خانگی»→category · «تعمیر لوازم خانگی»→subcategory+category · «لوازم پخت و پز»→group→subcategory · «کولرم خراب شده»→subcategory+5 AC services · «تعمیر یخچال»→2 services+subcategory.
- **Specialists:** `facilities`→spc_001,spc_007 · `cleaning`→spc_002 · `digital`→spc_009,spc_003 · `home-electronics`→spc_011 · `cooling-heating`→spc_001 · `device-repair`→spc_003 · `specialty=ac-repair`→spc_001 · `specialty=mobile-repair`→spc_003.
  (`appliance-repair`→0 public is expected: no *approved* specialist links there; the `verified`-status dev specialist is hidden from public per design.)
- **Requests:** slug `side-by-side-repair`→`svc_side_by_side_repair` · `svc_fridge_repair`→persisted · `specialtyId=mobile-repair`→`svc_mobile_repair` · unknown→400 · wrong-category→400 · deep-link `groupId+specialtyId` path→`svc_side_by_side_repair`.
- **Booking configs:** catalog=901, offered=7, config created via slug AND `svc_` id.
- **Explore:** 125 categories with live open-request counts; `/api/explore/specialists` items present.
- **Pages (SSR 200):** `/`, `/services`, `/services/home-electronics`, `/services/facilities`, `/explore`, `/specialists`, `/search?q=…`, `/sitemap.xml`, `/specialists/spc_001`, `/client/create-request?category=…&service=…`.
- **Sitemap:** 49 URLs = 9 static + 25 category + 15 specialist profiles.

---

## 6. Files changed for this phase (taxonomy scope)

- `src/db/taxonomy.ts` — expanded to 25/100/18/901 + `ServiceGroup`, `findSpecialtyGroup`, `ALL_SERVICE_GROUPS`, `SPECIALTY_BY_SLUG`, `serviceIdFromSlug`/`serviceSlugFromId`, colloquial terms.
- `src/db/taxonomy-seed.ts` (new) — `buildTaxonomySeedRows()` single DB-derivation.
- `src/db/seed-db.ts` — upsert mirror (was do-nothing), curated specialist_services via taxonomy slugs.
- `src/db/seed.ts`, `src/db/specialist-seed-data.ts` — derived views stay derived.
- `src/app/api/categories/route.ts` — 4th-level groups + flat list + stats.
- `src/app/api/search/route.ts` — group/colloquial-aware, deduped.
- `src/app/api/specialists/route.ts` — hierarchy-aware category filter (root-cause fix).
- `src/app/api/specialists/me/route.ts` — skills → taxonomy sync.
- `src/app/api/specialists/me/service-booking-configs/route.ts` — slug acceptance (root-cause fix).
- `src/app/api/requests/route.ts` — serviceId/specialtyId contract + hierarchy validation.
- `src/app/api/seed/route.ts` — consumes the shared builder.
- `src/app/admin/services/page.tsx` — flat list via `ALL_SPECIALTIES` + group tag via `SPECIALTY_BY_SLUG`.
- `src/app/client/create-request/page.tsx` — deep-link `service`→specialtyId/groupId resolution + `groupId` reset on category change.
- `src/app/services/page.tsx`, `src/app/services/[slug]/page.tsx`, `src/app/specialists/page.tsx`, `src/app/explore/page.tsx`, `src/app/sitemap.ts`, `src/components/landing/*`, core agent/verification — verified consumers (no parallel lists).
- `src/tests/taxonomy-integrity.test.ts` (new, suite 37) + `src/tests/run-all.ts` (registered).

---

## 7. Post-phase notes

- **Re-seed after `npm test`:** `search-consistency.test.ts` removes the curated specialists during cleanup (by design). The gate sequence below includes the re-seed step.
- **`depositSystem` heuristic** documented in §2 — intentionally unchanged (financial policy, keyword-based).
- No commit/push/merge was made (standing rule). Working tree holds all phase changes.
