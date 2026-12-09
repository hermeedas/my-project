# Karixo API Contracts

تمام ارتباط Frontend با سیستم از مسیر `/api` انجام می‌شود. Frontend هرگز مستقیماً به دیتابیس یا SDK خارجی متصل نمی‌شود.

## Authentication

### POST `/api/auth/otp/request`
**Purpose:** ارسال OTP به شماره موبایل ایرانی.

**Input:**
```json
{ "phone": "09123456789" }
```

**Success:**
```json
{ "success": true, "message": "کد تایید به شماره شما ارسال شد", "data": { "expiresIn": 120 } }
```

**Errors:**
- `400 VALIDATION_ERROR` شماره نامعتبر
- `500 SERVER_ERROR` خطای ارسال

### POST `/api/auth/otp/verify`
**Purpose:** تایید OTP و ایجاد session token.

**Input:**
```json
{ "phone": "09123456789", "code": "123456" }
```

**Success:**
```json
{ "success": true, "data": { "user": {}, "token": "..." } }
```

---

## Requests

### GET `/api/requests`
**Purpose:** لیست درخواست‌ها با فیلتر.

**Query:**
- `status` optional
- `search` optional
- `categoryId` optional

**Output:**
```json
{ "success": true, "data": { "requests": [], "total": 0 } }
```

### POST `/api/requests`
**Purpose:** ثبت درخواست جدید توسط مشتری.

**Auth:** client/admin

**Input:**
```json
{
  "title": "تعمیر کولر گازی",
  "description": "...",
  "categoryId": "facilities",
  "budgetMin": 200000,
  "budgetMax": 500000,
  "provinceId": "tehran",
  "isUrgent": true
}
```

**Output:**
```json
{ "success": true, "message": "درخواست با موفقیت ثبت شد", "data": { "id": "req_..." } }
```

### POST `/api/workflows/request-transition`
**Purpose:** تغییر وضعیت درخواست با اعتبارسنجی نقش و مجوز.

**Input:**
```json
{ "currentStatus": "created", "action": "publish", "actorRole": "client" }
```

**Output:**
```json
{
  "success": true,
  "message": "درخواست منتشر شد و در انتظار پیشنهاد متخصصین است",
  "data": { "nextStatus": "waiting_for_offers", "audit": {} }
}
```

---

## Offers

### GET `/api/offers?requestId=req_001`
**Purpose:** دریافت پیشنهادهای یک درخواست.

### POST `/api/offers`
**Purpose:** ثبت پیشنهاد متخصص.

**Auth:** specialist

**Input:**
```json
{ "requestId": "req_001", "price": 350000, "estimatedDays": 1, "description": "..." }
```

### POST `/api/offers/[id]/accept`
**Purpose:** پذیرش پیشنهاد توسط مشتری و انتقال به پرداخت.

---

## Payments & Escrow

### GET `/api/payments/rules`
**Purpose:** دریافت قوانین مالی قابل تنظیم.

### POST `/api/payments/commission`
**Purpose:** محاسبه کمیسیون پویا بر اساس دسته، متخصص و قوانین.

**Input:**
```json
{ "amount": 1000000, "categoryId": "facilities", "specialistId": "spc_001" }
```

**Output:**
```json
{
  "success": true,
  "data": {
    "amount": 1000000,
    "commissionAmount": 80000,
    "settlementAmount": 920000,
    "appliedRule": "کمیسیون تاسیسات",
    "rateLabel": "8%"
  }
}
```

### POST `/api/payments/create`
**Purpose:** ایجاد تراکنش پرداخت.

### POST `/api/payments/verify`
**Purpose:** تایید پرداخت از درگاه و آزادسازی اطلاعات تماس.

---

## Chat

### GET `/api/chat/conversations`
**Purpose:** لیست مکالمات کاربر.

### GET `/api/chat/messages?conversationId=conv_001`
**Purpose:** دریافت پیام‌های مکالمه.

### POST `/api/chat/messages`
**Purpose:** ارسال پیام.

---

## Reviews

### GET `/api/reviews?specialistId=spc_001`
**Purpose:** دریافت نظرات متخصص.

### POST `/api/reviews`
**Purpose:** ثبت نظر پس از تکمیل سرویس.

---

## AI Ready

### POST `/api/ai/category`
**Purpose:** پیشنهاد دسته‌بندی بر اساس شرح درخواست.

### POST `/api/ai/price-estimate`
**Purpose:** تخمین قیمت بازه‌ای برای درخواست.

---

## Storage

### POST `/api/files/upload`
**Purpose:** بارگذاری فایل با اعتبارسنجی حجم و نوع.

**Input:** `multipart/form-data`
- `file`
- `folder`

---

## Notifications

### GET `/api/notifications`
**Purpose:** دریافت اعلان‌ها.

### PATCH `/api/notifications/[id]/read`
**Purpose:** خوانده شدن یک اعلان.

### PATCH `/api/notifications/read-all`
**Purpose:** خوانده شدن تمام اعلان‌ها.
