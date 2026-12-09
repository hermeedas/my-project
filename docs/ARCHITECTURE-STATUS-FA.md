# وضعیت فعلی معماری و اسناد — مرجع کانونی (فارسی)

> **این سند تنها مرجعِ «چه چیزی اکنون معتبر است» است.** هر اشاره‌ای به Netlify، Gerdoo/گردو یا Supabase در گزارش‌های تاریخ‌دار (PHASE_*، *_REPORT*، RUNBOOKهای قدیمی، فایل‌های *.md ریشه‌ای) مربوط به زمان نگارش آن سند است و برای تصمیم‌گیری امروز **قابل اتکا نیست**. تناقض میان آن اسناد و کد، عیب نیست؛ نبود این توضیح، ریسک است — همین سند رفعش می‌کند.

## مرجع‌های فعلی (به‌ترتیب اولویت)

| دامنه | مرجع معتبر |
|---|---|
| استقرار (Build/Release/Start، env، preflight، کدهای خطا) | [`RUNFLARE-DEPLOY-FA.md`](RUNFLARE-DEPLOY-FA.md) |
| امنیت تحویل و شرایط GO/NO-GO | [`FINAL-PRODUCTION-HANDOFF-FA.md`](FINAL-PRODUCTION-HANDOFF-FA.md) + [`FINAL-12-PART-REPORT-FA.md`](FINAL-12-PART-REPORT-FA.md) |
| CI و گیت‌ها | [`.github/workflows/release-candidate.yml`](../.github/workflows/release-candidate.yml) (۶ جاب؛ منبع حقیقتِ وضعیت) + [`docs/ci-cd.md`](ci-cd.md) |
| معماری امنیتی خط مقدم (TLS verify-full، نقش کم‌اختیار runtime، RLS پرداخت، preflight) | [`../deploy/runflare/`](../deploy/runflare/) + [`../scripts/startup-check.mjs`](../scripts/startup-check.mjs) |
| بکاپ و بازیابی | [`backup-and-disaster-recovery-fa.md`](backup-and-disaster-recovery-fa.md) + [`../deploy/backup/`](../deploy/backup/) |
| دسترسی داده/نقش‌ها (RLS و grants واقعی) | [`database-authorization-access-map.md`](database-authorization-access-map.md) |
| استقرار Staging خلبان هویت | [`OWNER-STAGING-SETUP.md`](OWNER-STAGING-SETUP.md) |

## وضعیت تصمیم‌های معماری (۲۰۲۶‑۱۲)

- **سکوی استقرار نهایی:** Runflare (سرویس Docker وب + دستور استقرار `node scripts/release-runflare.mjs`). Netlify دیگر مرجع استقرار نیست؛ فقط در گزارش‌های تاریخی دیده می‌شود.
- **Gerdoo:** به‌عنوان سکو کنار گذاشته شد. دو Pull Request باز (#44, #45) که تطبیق با Gerdoo را هدف گرفته بودند بسته شدند؛ معادل‌هایشان (target پیش‌فرض Web بدون `RELEASE_SHA`، و مسیرهای Runflare) از قبل روی `main` هستند یا با تصمیم «S3 عمومی/Signed URL» هم‌ترازند و پذیرفته نمی‌شوند.
- **Supabase:** فقط برای realtime JWT/RLS کانال چت به‌کار می‌رود (در تست‌ها و سرویس realtime). منبع حقیقت داده‌ها PostgreSQL مدیریت‌شدهٔ Runflare است؛ نه Supabase DB.
- **دادهٔ مرجع/RBAC:** از migrationها و `npm run db:sync-reference` می‌آید؛ اسکریپت‌های تاریخی seed فقط محلی‌اند.

## قاعدهٔ خواندن اسناد قدیمی

1. تاریخ سند را بخوانید؛ اگر پیش از Runflare است، اعداد و دستوراتش تاریخی‌اند.
2. هر دستور استقرار/DNS/env را فقط از [`RUNFLARE-DEPLOY-FA.md`](RUNFLARE-DEPLOY-FA.md) کپی کنید.
3. اگر سندی با این مارک‌ها یا با کد متناقض بود، این فایل را به‌روز کنید — نه آن گزارش تاریخی را.
