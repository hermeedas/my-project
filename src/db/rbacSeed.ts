// ─── RBAC BOOTSTRAP DATA ────────────────────────────────────────────────────
// Canonical initial dataset inserted into the database on first access.
// The admin panel manages these live afterward; nothing is read from here at runtime.
//
// The staff/admin catalogue below serves the administration UI and legacy
// permission keys. It is intentionally distinct from the marketplace
// enforcement matrix in `src/core/auth/rbac.ts`. Production reference sync
// mirrors both vocabularies; it never replaces either set or deletes
// operator-created links.

export const RBAC_DEFAULT_PERMISSIONS: Array<{
  key: string;
  name: string;
  module: string;
  description: string;
}> = [
  // مدیریت کاربران
  { key: "admin.users.view", name: "مشاهده کاربران", module: "users", description: "دسترسی به لیست و پروفایل کاربران" },
  { key: "admin.users.edit", name: "ویرایش کاربران", module: "users", description: "ویرایش اطلاعات کاربران" },
  { key: "admin.users.block", name: "مسدودسازی کاربر", module: "users", description: "فعال/غیرفعال کردن حساب کاربر" },
  { key: "admin.users.role", name: "تغییر نقش کاربر", module: "users", description: "تخصیص نقش به کاربران پلتفرم" },
  // متخصصین
  { key: "admin.specialists.view", name: "مشاهده متخصصین", module: "specialists", description: "دسترسی به لیست متخصصین" },
  { key: "admin.specialists.verify", name: "تایید احراز هویت", module: "specialists", description: "بررسی و تایید مدارک متخصصین" },
  { key: "admin.specialists.edit", name: "ویرایش متخصص", module: "specialists", description: "ویرایش سوابق و شهرت متخصصین" },
  // مالی
  { key: "finance.transactions.view", name: "مشاهده تراکنش‌ها", module: "finance", description: "دسترسی به گزارش تراکنش‌ها" },
  { key: "finance.commission.manage", name: "مدیریت کمیسیون", module: "finance", description: "تغییر قوانین و نرخ کمیسیون" },
  { key: "finance.settlement.manage", name: "مدیریت تسویه", module: "finance", description: "بررسی و انجام تسویه‌های متخصصین" },
  { key: "finance.refund.manage", name: "مدیریت بازگشت وجه", module: "finance", description: "تایید و پردازش ریفاند مشتریان" },
  // درخواست‌ها و اختلافات
  { key: "requests.view", name: "مشاهده درخواست‌ها", module: "requests", description: "دسترسی به تمام درخواست‌های پلتفرم" },
  { key: "disputes.manage", name: "داوری اختلافات", module: "requests", description: "بررسی و صدور رای اختلافات" },
  // پشتیبانی
  { key: "support.tickets.manage", name: "مدیریت تیکت‌ها", module: "support", description: "پاسخگویی و بستن تیکت‌های کاربران" },
  { key: "reviews.moderate", name: "مدیریت نظرات", module: "support", description: "تایید یا حذف نظرات گزارش‌شده" },
  { key: "reports.manage", name: "مدیریت گزارش‌های کاربران", module: "moderation", description: "مشاهده و رسیدگی به گزارش‌های محتوایی کاربران" },
  // سیستم
  { key: "system.settings.manage", name: "مدیریت تنظیمات", module: "system", description: "تغییر تنظیمات عمومی و مالی پلتفرم" },
  { key: "system.features.manage", name: "مدیریت قابلیت‌ها", module: "system", description: "فعال/غیرفعال کردن Feature Flags" },
  { key: "system.status.view", name: "مشاهده سلامت سیستم", module: "system", description: "دسترسی به وضعیت سرویس‌ها" },
  { key: "audit.view", name: "مشاهده گزارش حسابرسی", module: "system", description: "دسترسی به لاگ فعالیت‌ها و رویدادها" },
  // کاربران داخلی
  { key: "staff.view", name: "مشاهده کارکنان", module: "staff", description: "دسترسی به لیست کاربران داخلی" },
  { key: "staff.manage", name: "مدیریت کارکنان", module: "staff", description: "افزودن، ویرایش و تغییر نقش کارکنان داخلی" },
  { key: "staff.roles.manage", name: "مدیریت نقش‌ها", module: "staff", description: "ایجاد و ویرایش نقش‌ها و مجوزها" },
];

export const RBAC_DEFAULT_ROLES: Array<{
  key: string;
  name: string;
  description: string;
  isSystem: boolean;
  permissionKeys: string[];
}> = [
  {
    key: "super_admin",
    name: "مدیر ارشد",
    description: "دسترسی کامل به تمام بخش‌های سیستم",
    isSystem: true,
    permissionKeys: RBAC_DEFAULT_PERMISSIONS.map((p) => p.key),
  },
  {
    key: "admin",
    name: "مدیر",
    description: "مدیریت عملیات روزانه پلتفرم",
    isSystem: true,
    permissionKeys: [
      "admin.users.view", "admin.users.edit", "admin.users.block",
      "admin.specialists.view", "admin.specialists.verify",
      "requests.view", "disputes.manage", "reports.manage",
      "support.tickets.manage", "reviews.moderate",
      "system.status.view", "audit.view",
      "staff.view",
    ],
  },
  {
    key: "support_agent",
    name: "پشتیبان",
    description: "پاسخگویی به تیکت‌ها و شکایات کاربران",
    isSystem: true,
    permissionKeys: [
      "admin.users.view", "requests.view",
      "support.tickets.manage", "reviews.moderate",
    ],
  },
  {
    key: "financial_manager",
    name: "مدیر مالی",
    description: "مدیریت تراکنش‌ها، کمیسیون و تسویه‌ها",
    isSystem: true,
    permissionKeys: [
      "finance.transactions.view", "finance.commission.manage",
      "finance.settlement.manage", "finance.refund.manage",
      "requests.view", "audit.view",
    ],
  },
  {
    key: "moderator",
    name: "ناظر",
    description: "نظارت بر محتوا و فعالیت‌های پلتفرم",
    isSystem: true,
    permissionKeys: [
      "admin.users.view", "admin.specialists.view",
      "requests.view", "disputes.manage", "reviews.moderate", "reports.manage", "audit.view",
    ],
  },
];
