# بازبینی پنج Moderate مربوط به Sentry — 2026-11-06

بررسی با `npm audit --omit=dev` و dependency tree انجام شد. پیش از اصلاح، پنج مورد زیر در audit مربوط به dependency graph تولیدی بودند؛ این به معنی قابل‌فراخوانی‌بودن همهٔ توابع vulnerable در runtime نیست.

| مورد گزارش‌شده | مستقیم/غیرمستقیم | در dependencyهای production؟ | از ورودی KIV قابل دسترسی؟ |
|---|---|---|---|
| `@sentry/nextjs@10.76.2` | مستقیم (`package.json`) | بله؛ در instrumentation و `next.config.ts` استفاده می‌شود | SDK سراسری در runtime حاضر است؛ اما `glob` در ورودی HTTP KIV فراخوانی نمی‌شود. KIV API errors اکنون در `beforeSend` حذف می‌شوند. |
| `@sentry/bundler-plugins@10.76.2` | غیرمستقیم از Sentry Next | بله در npm production graph؛ عمدتاً ابزار build/source-map | خیر؛ build-time globbing، نه پردازش request KIV. |
| `@sentry/webpack-plugin@5.4.1` | غیرمستقیم از Sentry bundler chain | بله در graph پیش از اصلاح؛ ابزار build | خیر؛ KIV request به آن نمی‌رسد. |
| `glob@13.0.6` | غیرمستقیم از Sentry bundler plugin | بله پیش از اصلاح؛ استفادهٔ موردنظر در build | خیر؛ patternهای build، نه دادهٔ ارسالی کاربر KIV. |
| `minimatch@10.2.6` | غیرمستقیم از `glob`؛ نسخهٔ دیگری هم در ابزار lint/type parsing بود | یک node production و nodeهای dev وجود داشتند | production node از Sentry build chain است و از artifact/request data KIV قابل فراخوانی نیست. |

## راه‌حل اعمال‌شده در candidate

- package direct range به `@sentry/nextjs: ^11.11.0` به‌روزرسانی شد. نسخهٔ 11.11.0 peer range رسمی Next شامل `^16.0.0-0` و Node range شامل Node `22.12+ <23` است؛ محیط تست Node `22.22.3` و Next `16.4.5` است.
- tree جدید: `@sentry/nextjs@11.11.0` → `@sentry/bundler-plugins@11.11.0` → `glob@14.0.4` → `minimatch@11.0.5`; `@sentry/webpack-plugin` دیگر در tree نصب‌شده حضور ندارد.
- این تغییر یک major upgrade است، نه override کورکورانه. Typecheck و build باید دوباره روی این candidate اجرا شوند.
- Sentry v11 به‌صورت پیش‌فرض نسبت به v10 دادهٔ بیشتری جمع می‌کند؛ `sendDefaultPii` هم حذف شده است. در هر دو config کلاینت و سرور، `dataCollection` صریحاً برای user info، cookies، headers، bodies، queryها، database data، AI/MCP/GraphQL، queue arguments، stack variables و source context محدود شده است. رخدادهای KIV API کلاً از `beforeSend` برگردانده نمی‌شوند.
- نتیجهٔ candidate پس از تغییر: `npm audit --omit=dev` برابر صفر است؛ full audit هنوز ۱۲ Moderate دارد که همگی در dev graph هستند (Drizzle Kit / ESLint toolchain) و هیچ High/Critical ندارد. این موارد جداگانه باید در dependency maintenance بررسی شوند؛ برای حذفشان downgrade کورکورانه به Next 15 توصیه نمی‌شود.
