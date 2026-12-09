# Karixo Backup & Recovery Strategy

> **تصمیم جاری:** [تحویل نهایی Production](FINAL-PRODUCTION-HANDOFF-FA.md) مرجع انتشار و دروازهٔ آن است. انتخاب نهایی سکو: **Runflare** طبق [راهنمای Runflare](RUNFLARE-DEPLOY-FA.md)؛ نام Arvan/Liara/Gerdoo در دستورهای تاریخی، انتخاب فعلی یا تأیید خرید نیست.


## Objectives

- **RPO:** حداکثر از دست رفتن داده قابل قبول: ۱۵ دقیقه
- **RTO:** زمان بازیابی هدف: کمتر از ۱ ساعت برای رخدادهای معمول
- **Scope:** کاربران، درخواست‌ها، پیشنهادات، تراکنش‌ها، Escrow، پیام‌ها، مدارک، گزارش حسابرسی

## PostgreSQL Backups

### Daily Full Backup

```bash
pg_dump "$DATABASE_URL" --format=custom --file="karixo-$(date +%Y-%m-%d).dump"
```

### WAL Archiving

در محیط تولید، WAL archiving باید فعال باشد تا امکان Point-in-Time Recovery فراهم شود.

### Retention

- پشتیبان روزانه: ۳۰ روز
- پشتیبان هفتگی: ۱۲ هفته
- پشتیبان ماهانه: ۱۲ ماه

## Storage Backups

فایل‌های مدارک، تصاویر پروفایل، رسیدها و فایل‌های چت باید در Cloud Storage با versioning نگهداری شوند.

## Recovery Process

1. Incident identification
2. Freeze write operations if data corruption suspected
3. Restore latest full backup
4. Replay WAL to target timestamp
5. Run data integrity checks
6. Verify `/api/health` and `/api/system/status`
7. Re-enable traffic
8. Produce audit report

## Export Capability

Admin exports should include:

- Users
- Requests
- Transactions
- Settlements
- Disputes
- Audit logs

All exports must be permission-protected and logged in `audit_logs`.

## Disaster Recovery Drills

- Monthly restore drill to staging database
- Quarterly full disaster recovery exercise
- Automated backup verification with checksum validation

## بررسی آفلاین سلامت artifact قبل از مانور

`node scripts/verify-restore-artifacts.mjs <restore-directory> <manifest.json> <approved-manifest-sha256>` محتوای **فهرست‌شده** را روی یک دایرکتوری جدا، ثابت و بدون نویسندهٔ هم‌زمان می‌خواند. manifest نسخهٔ ۱ با آرایهٔ `files` و ورودی‌های `kind` (`database` یا `object`)، `path` نسبی، `bytes` و `sha256` است؛ هر دو نوع لازم‌اند. نام‌های فایل در artifact باید نسبی، ساده و بدون symlink باشند. SHA-256 خود manifest باید **پیش از مانور و از محل مورد اعتماد جداگانه** تأیید شود؛ hash ساختن از همان نسخهٔ تازه‌رسیده اصالت یا پوشش را ثابت نمی‌کند. نام‌های واقعی، dumps و manifest حساس را در Git یا چت قرار ندهید.

کد خروج `0` یعنی همهٔ موارد فهرست‌شده برابرند؛ `1` یعنی حداقل یک فایل ناموجود/ناخوانا/ناسازگار است و مانور باید متوقف شود؛ `2` یعنی ورودی یا pin نامعتبر/غیرقابل‌خواندن است. هیچ نام فایل یا اندازه‌ای در گزارش نیست. ابزار چیزی restore نمی‌کند، با DB یا object store تماس نمی‌گیرد و `fullCoverageVerified`، `functionalRestoreVerified` و `pitrVerified` را همواره `false` گزارش می‌کند. به‌تنهایی آزمون MinIO، معنای دادهٔ dump یا مانور PITR نیست. برای دامنهٔ حیاتی، هدف سخت‌گیرانهٔ [طرح DR](../KARIXO_BACKUP_DR_PLAN.md) و تأیید مالک مقدم است؛ هدف عمومی ۱۵ دقیقه در ابتدای این سند شاهد RPO حاصل‌شده نیست.

## مانور مشترک دیتابیس و فایل

[مانور محلی قابل تکرار](synthetic-recovery-drill-fa.md) صحت فایل‌های فهرست‌شده را با بازپخش WAL واقعی PostgreSQL تا دو نقطهٔ پیش و پس از حذف یک پیوست ساختگی، سپس آزمون handler چت روی هر clone تکمیل می‌کند. این شاهد محدود به کلاستر مصنوعی و مخزن فایل شبیه‌سازی‌شده است؛ برای staging به نسخهٔ واقعی اشیا، ذخیرهٔ مستقل WAL، مجوز و سنجش زمان نیاز است.
