# KARIXO SMART BOOKING INFRASTRUCTURE — AUDIT & ARCHITECTURE

**تاریخ:** 2026-08-12
**وضعیت فعلی:** 25 Category, 100 Subcategory, 906 Specialty, 31 Province
**هدف:** افزودن سیستم رزرو اختیاری بدون آسیب به Marketplace فعلی

---

## 1. معماری فعلی — خلاصه

### Database Schema (از `src/db/schema.ts`):
- **users**: id, phone, role (client/specialist/...), isActive, trustScore در specialistProfiles
- **clientProfiles**: userId, totalRequests, totalSpent
- **specialistProfiles**: userId, province/city, bio, experienceYears, skills[], verificationStatus, rating, totalReviews, completedJobs, cancelledJobs, responseTimeMinutes, isAvailable, commissionRate, minProjectPrice, hourlyRate, **workHours jsonb** {days, start, end}, workHistory[], trustScore
- **provinces/cities**: جغرافیا
- **categories/services**: دسته و خدمت (DB) — جدا از taxonomy.ts که Source of Truth است
- **specialistServices**: many-to-many متخصص ↔ خدمت
- **requests**: clientId, categoryId, serviceId, title, description, province/city, budgetMin/Max, preferredDate, status (enum 13 حالته), selectedSpecialistId, offerCount, isUrgent, completion fields
- **offers**: requestId, specialistId, price, estimatedDays, status (pending/accepted/rejected/withdrawn/expired), unique partial index برای جلوگیری از duplicate active offer
- **conversations/messages**: یک conversation به ازای هر request، پیام‌ها
- **payments/transactions/escrows**: پرداخت → escrow → settlement, gatewayRef unique برای idempotency, wallets (availableBalance, lockedBalance)
- **refunds/settlements**: بازپرداخت و تسویه
- **reviews**: requestId, specialistId, rating 1-5
- **verificationDocuments, tickets, disputes, notifications, sessions**...

### State Machines:
- **requestStateMachine**: 13 وضعیت (created → waiting_for_offers → offers_received → specialist_selected → waiting_payment → payment_confirmed → contact_unlocked → service_started → service_completed → customer_confirmed → waiting_settlement → settled / disputed / cancelled) با RBAC
- **escrowStateMachine**: 10 وضعیت (created → payment_pending → paid → held_in_escrow → service_completed → release_requested → settled / refunded / disputed / cancelled)

### Specialist Dashboard (`/specialist/dashboard`):
- KPIs از `/api/specialists/me/summary`
- فرصت‌های جدید (`/api/requests`), پیشنهادهای فعال/پروژه‌ها (`/api/offers`)
- هیچ بخش رزرو فعلاً وجود ندارد

### Customer Flow:
- `/client/create-request` → ایجاد درخواست (عنوان، دسته، بودجه، تاریخ ترجیحی)
- → انتشار → دریافت پیشنهاد از متخصصین → انتخاب → پرداخت → آزادسازی تماس → چت → انجام خدمت → تایید → تسویه

### Payment:
- Online gateway → paid → held_in_escrow → service_completed → release_requested → settled
- قابلیت Dispute و Refund

### Trust:
- `trustScore` در specialistProfiles (0-100) — بر اساس تکمیل کار، کنسلی، امتیاز
- `rating`, `totalReviews`, `responseTimeMinutes`

---

## 2. قوانین غیرقابل مذاکره — بررسی انطباق

- ❌ حذف قابلیت فعلی: هیچ چیز حذف نمی‌شود — booking به عنوان ماژول جدید اضافه می‌شود
- ❌ تغییر URL فعلی: URLهای فعلی مثل `/specialists/[id]`, `/client/requests/[id]` دست نخورده می‌مانند — booking routes جدید `/api/bookings`, `/api/specialists/me/booking-settings`, `/specialist/booking` اضافه می‌شود
- ❌ تغییر Design System: از `Button`, `Badge`, `Card` موجود استفاده می‌شود
- ❌ بازنویسی Business Logic: request و escrow state machine دست نخورده، booking state machine جدید جدا ایجاد می‌شود اما با همان pattern
- ❌ سیستم جدا موازی: booking از جداول موجود (users, specialistProfiles, services, requests, offers, payments, escrows) استفاده می‌کند و به آن‌ها لینک می‌شود — نه جدا
- ✅ فقط ماژول Booking اضافه می‌شود

---

## 3. تصمیم محصول دو سطحی — تحلیل

**LEVEL 1: Specialist Booking Capability**
- آیا متخصص اصلاً رزرو می‌پذیرد؟ → `booking_settings.isBookingEnabled`
- اگر غیرفعال: هیچ UI رزرو در پروفایل نمایش داده نمی‌شود (مطابق فاز 5)

**LEVEL 2: Service Booking Capability**
- برای هر خدمت: Direct / Approval Required / No Booking
- مثال: برقکار — تعمیر فوری برق = No Booking, نصب لوستر = Direct Booking
- پیاده‌سازی: جدول `service_booking_configs` با `specialistId + serviceId` → `bookingType`

این دو سطح از هم جدا ولی وابسته: اگر L1 غیرفعال باشد، L2 بی‌معنی است.

---

## 4. طراحی دیتابیس پیشنهادی — قبل از اجرا

### Enums جدید:
```sql
booking_status: pending, confirmed, payment_pending, paid, in_progress, completed, cancelled, rejected, expired, disputed, no_show
booking_type: direct, approval_required, no_booking
day_of_week: saturday, sunday, monday, tuesday, wednesday, thursday, friday
```

### جداول جدید:

**booking_settings (1 row per specialist):**
- id uuid PK
- specialistId text FK → specialistProfiles.id UNIQUE
- isBookingEnabled boolean default false
- workingDays jsonb string[] — مثلا ["saturday","sunday",...]
- startTime varchar(5) — "09:00"
- endTime varchar(5) — "18:00"
- slotDurationMinutes integer default 60
- breakDurationMinutes integer default 0
- bufferMinutes integer default 15 (فاصله بین مشتری‌ها)
- dailyCapacity integer default 8
- minAdvanceHours integer default 12 (حداقل زمان قبل از رزرو)
- maxAdvanceDays integer default 30
- createdAt, updatedAt

**availability_rules (recurring weekly):**
- id uuid PK
- specialistId FK
- dayOfWeek day_of_week enum
- startTime varchar(5)
- endTime varchar(5)
- isActive boolean default true
- createdAt

**availability_exceptions (holidays, vacations):**
- id uuid PK
- specialistId FK
- exceptionDate date
- isClosed boolean — اگر true تعطیل
- customStart varchar(5) nullable
- customEnd varchar(5) nullable
- reason varchar(200)
- createdAt

**service_booking_configs:**
- id uuid PK
- specialistId FK
- serviceId FK → services.id
- bookingType booking_type enum default no_booking
- durationMinutes integer nullable (override از booking_settings)
- priceOverride decimal nullable
- isActive boolean default true
- UNIQUE(specialistId, serviceId)

**bookings (core):**
- id text PK (bk_xxx)
- specialistId FK
- clientId FK → clientProfiles.id
- userId FK → users.id (client user)
- serviceId FK → services.id
- requestId FK nullable → requests.id (اگر booking از request ایجاد شده)
- offerId FK nullable → offers.id
- transactionId FK nullable → transactions.id
- bookingDate date
- startTime varchar(5) — "14:00"
- endTime varchar(5) — "15:00"
- status booking_status enum default pending
- bookingType booking_type
- price decimal
- commissionAmount decimal
- settlementAmount decimal
- cancellationReason text nullable
- clientNotes text
- specialistNotes text
- paymentId FK nullable → payments.id
- escrowId FK nullable → escrows.id uuid
- isPaid boolean default false
- confirmedAt timestamp
- completedAt timestamp
- cancelledAt timestamp
- createdAt, updatedAt
- UNIQUE(specialistId, bookingDate, startTime) برای جلوگیری از double booking در سطح DB + partial index برای status not cancelled/rejected

**booking_events (audit log):**
- id uuid PK
- bookingId FK
- actorId FK → users.id
- actorRole varchar(20)
- fromStatus booking_status nullable
- toStatus booking_status
- action varchar(50)
- description text
- metadata jsonb
- createdAt

**cancellation_policies (optional, برای آینده):**
- id uuid PK
- specialistId FK nullable (null = global)
- hoursBefore integer — چند ساعت قبل می‌توان لغو کرد
- feePercentage decimal
- description

**ارتباط با موجود:**
- bookings.specialistId → specialistProfiles.id (کاربر فعلی)
- bookings.clientId → clientProfiles.id
- bookings.serviceId → services.id (خدمت موجود)
- bookings.requestId → requests.id (اختیاری — اگر booking از طریق درخواست معمولی به رزرو تبدیل شد)
- bookings.paymentId → payments.id (پرداخت امن)
- bookings.escrowId → escrows.id (صندوق امانت)

**Booking Reliability Score:**
- اضافه کردن فیلدها به specialistProfiles یا جدول جدید `specialist_booking_stats`:
  - totalBookings integer
  - completedBookings integer
  - cancelledBySpecialist integer
  - noShowCount integer
  - avgResponseMinutes integer
  - bookingReliabilityScore integer 0-100 (محاسبه از موارد بالا + rating + completion)

---

## 5. موتور Availability — طراحی

**ورودی:** specialistId, date range
**خروجی:** لیست Slotهای آزاد {date, startTime, endTime, isAvailable}

**الگوریتم:**
1. دریافت booking_settings + availability_rules + availability_exceptions + bookings (وضعیت‌های فعال: pending, confirmed, payment_pending, paid, in_progress)
2. برای هر روز در بازه:
   - اگر exception isClosed → روز تعطیل
   - وگرنه اگر custom hours دارد → استفاده از آن
   - وگرنه از availability_rules روز هفته + start/end
3. تولید slotها: از startTime تا endTime با قدم slotDuration + buffer + break
4. حذف slotهای رزرو شده (bookings در همان تاریخ و ساعت)
5. حذف slotهای گذشته + کمتر از minAdvanceHours
6. اعمال dailyCapacity

**جلوگیری از Double Booking:**
- DB unique constraint: UNIQUE(specialistId, bookingDate, startTime) WHERE status NOT IN ('cancelled','rejected','expired')
- Application level: SELECT FOR UPDATE یا transaction با isolation level serializable — اولین transaction موفق slot را می‌گیرد، دومی خطای unique constraint می‌گیرد و به کاربر پیام "این زمان قبلاً رزرو شد"
- همچنین می‌توان از advisory lock در Postgres استفاده کرد

---

## 6. چرخه حیات Booking — State Machine

```
PENDING (درخواست اولیه / نیاز به تایید)
  ↓ (متخصص تایید / یا اگر Direct → خودکار)
CONFIRMED
  ↓ (در صورت نیاز به پرداخت)
PAYMENT_PENDING
  ↓ (پرداخت موفق)
PAID → HELD_IN_ESCROW (ایجاد escrow)
  ↓
IN_PROGRESS (خدمت آغاز شد)
  ↓
COMPLETED (متخصص تکمیل اعلام کرد)
  ↓
CUSTOMER_CONFIRMED → WAITING_SETTLEMENT → SETTLED

شاخه‌های دیگر:
PENDING → REJECTED (متخصص رد کرد)
هر وضعیت قبل از IN_PROGRESS → CANCELLED (مشتری یا متخصص لغو)
CANCELLED → با policy کسر هزینه احتمالی
EXPIRED (زمان گذشت و تایید نشد)
DISPUTED (اختلاف)
NO_SHOW (عدم حضور)
```

**Event Log:** هر تغییر وضعیت یک ردیف در booking_events ثبت می‌کند — بدون event log هیچ تغییری مجاز نیست.

---

## 7. پرداخت امن — ادغام با Escrow موجود

**Flow پیشنهادی (همانند فعلی requests):**

1. Customer رزرو می‌کند → booking با status PENDING/CONFIRMED
2. اگر خدمت نیاز به پرداخت دارد → ایجاد payment record (amount از service_booking_configs یا specialistServices.price)
3. Customer پرداخت → payment status paid → ایجاد transaction → escrow held_in_escrow (پول در صندوق امانت)
4. Service Execution (IN_PROGRESS)
5. Customer Confirmation (COMPLETED) → escrow release_requested → settled → واریز به متخصص

**اگر:**
- متخصص پایان جعلی اعلام کرد → Customer می‌تواند Dispute باز کند → payment freeze (escrow disputed)
- اختلاف → Admin Arbitration (از disputes موجود استفاده می‌شود)
- No Show → با توجه به cancellation_policies جریمه

**امنیت:** پول مستقیم به متخصص منتقل نمی‌شود، همیشه از escrow می‌گذرد.

---

## 8. آنتی‌فرواد و Trust

1. **زمان جعلی باز کردن:**
   - راهکار: Booking Reliability Score — اگر متخصص زمان‌های زیادی باز کند ولی همیشه لغو کند، Score کاهش و Ranking پایین

2. **حاضر نشدن متخصص:**
   - ثبت NO_SHOW در booking_events
   - اثر: trustScore کاهش، bookingReliabilityScore کاهش، محدودیت رزرو (مثلاً dailyCapacity کاهش خودکار)

3. **سوءاستفاده مشتری:**
   - Customer Cancellation Score — اگر مشتری زیاد لغو کند، محدودیت رزرو

4. **تغییر زمان زیاد:**
   - Reschedule Policy — حداکثر 2 بار تغییر، بعد جریمه

**Booking Reliability Score فرمول پیشنهادی:**
```
score = 0.4*completionRate + 0.2*onTimeRate + 0.2*responseRate + 0.1*rating + 0.1*noShowInverse
completionRate = completedBookings / totalBookings
onTimeRate = (total - noShow - late) / total
responseRate بر اساس responseTimeMinutes
```

استفاده در Search Ranking و Badge: "رزرو قابل اعتماد"

---

## 9. ادغام با Chat, Contract, Notification

- **Chat:** לפני قرارداد: ارتباط محدود طبق سیاست فعلی (conversation فقط بعد از payment_confirmed یا contact_unlocked). بعد از CONFIRMED + PAID، conversation ایجاد می‌شود (همانند requests)
- **Contract:** می‌توان از requests به عنوان contract استفاده کرد — booking می‌تواند یک request از نوع booking ایجاد کند تا از چرخه فعلی استفاده شود
- **Notification:** برای هر event (new booking, confirmed, cancelled, payment, reminder) یک notification ایجاد می‌شود — از notifications موجود استفاده
- **SEO:** بدون تغییر URL فعلی — برای متخصص فعال badge "رزرو آنلاین"، "امروز در دسترس"، "نزدیک‌ترین زمان آزاد" نمایش داده می‌شود. Schema Person + Service + Appointment آماده

---

## 10. طرح پیاده‌سازی کمترین تغییر

**فاز 1 (DB):** اضافه کردن 7 جدول + 2 enum به schema.ts + migration SQL
**فاز 2 (API):**
- `POST /api/specialists/me/booking-settings` (create/update)
- `GET /api/specialists/me/booking-settings`
- `GET /api/specialists/[id]/availability?date=...&serviceId=...`
- `POST /api/bookings` (ایجاد)
- `GET /api/bookings` (لیست برای مشتری/متخصص)
- `GET /api/bookings/[id]`
- `POST /api/bookings/[id]/confirm|reject|cancel|complete|no-show`
**فاز 3 (Engine):** `src/core/booking/availabilityEngine.ts`, `bookingStateMachine.ts`
**فاز 4 (UI Specialist):** صفحه `/specialist/booking` — مدیریت تنظیمات (از کامپوننت‌های موجود)
**فاز 5 (UI Customer):** در `/specialists/[id]` اگر `isBookingEnabled` نمایش بخش رزرو (انتخاب خدمت → تاریخ → ساعت → پرداخت)
**فاز 6 (Integration):** اتصال به payment escrow, chat, notification

---

## 11. سناریوهای تست نهایی (PHASE 14)

1. متخصص Booking فعال می‌کند → booking_settings.isBookingEnabled=true
2. زمان ایجاد می‌کند → availability_rules + exceptions
3. مشتری رزرو می‌کند → booking PENDING
4. Slot حذف می‌شود → availability engine دیگر آن را آزاد نشان نمی‌دهد
5. مشتری دوم همان زمان را انتخاب می‌کند → DB unique constraint خطا → "این زمان قبلاً رزرو شد"
6. Conflict جلوگیری می‌شود → تست همزمانی با 2 تراکنش موازی
7. پرداخت انجام می‌شود → payment paid + escrow held
8. متخصص تایید می‌کند → CONFIRMED
9. پروژه انجام می‌شود → IN_PROGRESS → COMPLETED
10. مشتری تایید می‌کند → settlement
11. پرداخت آزاد می‌شود → escrow settled → wallet availableBalance افزایش
12. Dispute → escrow disputed + dispute record
13. لغو → CANCELLED + policy اعمال
14. No Show → NO_SHOW + trustScore کاهش

---

## 12. تایید نهایی معماری — قبل از اجرا

- [x] هیچ قابلیت فعلی حذف نمی‌شود
- [x] هیچ URL فعلی تغییر نمی‌کند
- [x] Design System دست نخورده
- [x] Business Logic فعلی بازنویسی نمی‌شود (فقط ماژول جدید)
- [x] سیستم جدا موازی ایجاد نمی‌شود (از جداول موجود استفاده)
- [x] متخصص کنترل کامل دارد (فعال/غیرفعال، روز/ساعت، نوع رزرو هر خدمت)
- [x] هر خدمت سیاست جدا دارد
- [x] Double Booking با unique constraint + transaction غیرممکن
- [x] پرداخت امن از طریق escrow موجود
- [x] کلاهبرداری سخت (Reliability Score + No Show + Cancellation Score)
- [x] اختلاف قابل مدیریت (disputes موجود + booking_events log)
- [x] یکپارچه با KARIXO فعلی
- [x] Enterprise Scale Ready (indexها، partial unique، جداول نرمال)

**آماده برای پیاده‌سازی فاز 1 (DB).**
