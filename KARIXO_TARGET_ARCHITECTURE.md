> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# معماری پیشنهادی Karixo — برای تصویب مالک

**تصمیم پیشنهادی:** یک Next.js modular monolith روی PaaS گردو، PostgreSQL مرجع پایدار، worker خصوصی و realtime جدا؛ اپلیکیشن خارج از گردو مستقر نشود. سرویس تخصصی ایرانی فقط پس از اثبات قرارداد/اقامت داده و ضرورت. این طرح هنوز اجرا نشده است.

```text
کاربر ← HTTPS ← ورودی گردو / قابلیت لبه ایرانیِ تأییدشده ← Next.js web + API
                               ↳ WSS مجاز → Centrifugo (مدیریت خصوصی)
Next.js ← شبکه خصوصی و TLS تأییدشده → PostgreSQL نویسنده / outbox
                                          ↳ worker خصوصی → adapterهای تأییدشده
Next.js / worker ↔ MinIO خصوصی؛ مسیر مجاز برای فایل/قرنطینه
Next.js / realtime ↔ Redis داخلی قابل بازسازی؛ هویت/کیف پول در Redis نیست
KIV → DB/role/کلید/ذخیره جدا؛ تنها نتیجه و شناسه غیرحساس به برنامه اصلی
متریک/لاگ/trace → observability خصوصی گردو؛ backup رمز‌شده → مخزن مستقل ایرانی
```

### ۲۶ مرز ماژول و منبع حقیقت

| # | مالک ماژول | داده یا فرمان تحت اختیار / قاعده تعامل |
|---:|---|---|
| ۱ | حساب و حریم خصوصی | حساب، رضایت، حذف و retention؛ نه ledger |
| ۲ | ورود، نشست و OTP | challenge، delivery، session/revoke؛ مستقل از KYC |
| ۳ | کارکنان و RBAC | مجوز action، MFA/step-up، review نقش |
| ۴ | KIV/هویت | پرونده خصوصی؛ فقط نتیجه جهت‌دار و وضعیت محدود |
| ۵ | مالکیت بانکی | تطبیق مقصد و کنترل تغییر مقصد؛ نه اجراکننده حواله |
| ۶ | متخصص و qualification | تخصص، مدرک، انقضا و محدودیت رشته |
| ۷ | کاتالوگ | سرویس، نسخه سیاست و فعال‌بودن رشته |
| ۸ | جغرافیا و زمان | شناسه پایدار، alias قدیمی، PostGIS، UTC/IANA |
| ۹ | جستجو و SEO | projection قابل ساخت مجدد؛ cache عمومی مجزا |
| ۱۰ | درخواست و پیشنهاد | state machine و پذیرش نسخه پیشنهاد |
| ۱۱ | ظرفیت و رزرو | قفل/قید ضد overlap، انقضای مشروط، time slot |
| ۱۲ | قرارداد/سفارش | قرارداد موجود برای Marketplace؛ lineage مشخص برای رزرو |
| ۱۳ | قیمت‌گذاری | snapshot تعرفه، کمیسیون، مالیات و بیعانه |
| ۱۴ | درگاه و intent | adapter، attempt، callback/inbox، وضعیت نامعلوم |
| ۱۵ | دفترکل | journal با تراز DB، reversal، projection مانده |
| ۱۶ | refund و اختلاف پرداخت | سقف تجمعی و state machine برگشت |
| ۱۷ | برداشت و تسویه | maker-checker، رزرو payable و تطبیق |
| ۱۸ | تطبیق و مالیات | صورت‌حساب مستقل، مغایرت و گزارش حسابداری |
| ۱۹ | چت | membership، پیام پایدار و cursor؛ revoke/block |
| ۲۰ | اعلان | routing و preference، outbox SMS/email، in-app |
| ۲۱ | فایل | metadata، scan، retention، مجوز امضا |
| ۲۲ | تیکت و شکایت | رسیدگی و پیوند با case/contract بدون edit مستقیم مالی |
| ۲۳ | اعتماد و نظارت محتوا | گزارش، moderation، اعتراض و آثار محدود در read models |
| ۲۴ | job و تحویل رویداد | outbox، lease، replay و DLQ؛ source of truth در PG |
| ۲۵ | مشاهده‌پذیری و incident | متریک/لاگ پالایش‌شده، فقط دسترسی اپراتور |
| ۲۶ | پلتفرم و DR | artifact، migration، rollout و restore؛ نقش جدا |

مالک داده تنها نویسنده دامنه است؛ routeها command/query صریح فراخوانی کنند. عملیات لازمِ چند دامنه در یک تراکنش PG، انتقال بیرونی پس از commit. از همگام‌سازی با dual-write پرهیز؛ قرارداد رویداد `eventId/type/version/aggregateId` با حداقل داده. کنترل دسترسی در API و لایه دامنه، نه صرف UI.

### تصمیم‌های قابل برگشت

- **PG:** تطبیق نسخه مبدأ و قابلیت TLS و عملیات با add-on PostGIS گردو قبل از ساخت؛ ID شهر مستقل از ترتیب، aliasهای فعلی برای URL و joins، GiST برای مختصات، منطقه زمانی IANA (مثلاً `Asia/Tehran`) و timestamp UTC؛ داده آدرس خصوصی و حداقلی. KIV بدون join با DB اصلی و roleهای مستقل. read replica فقط پس از اندازه‌گیری و نه خواندن بلافاصله پس از نوشتن برای عملیات حساس.
- **صف:** outbox در همان commit، claim محدود با lock/lease و انقضای lease، unique event/consumer و retry محدود/DLQ؛ side-effect نامعلوم نیازمند lookup نه retry کور. RabbitMQ در صورت نیاز به fanout/جداسازی throughput پس از سنجش backlog و هزینه وارد شود؛ outbox حتی در آن حالت باقی می‌ماند. Redis برای cache، rate limit و حضور؛ در قطعی، limiter حساس fail-closed یا fallback PG با سقف محافظتی.
- **Storage:** استفاده از شناسه شیء، نه URL provider؛ قرنطینه؛ اعتبارسنجی حجم، MIME واقعی و scan محلی؛ فقط فایل clean با ACL، TTL کوتاه و `no-store`؛ مرورگر هرگز کلید S3 نمی‌گیرد. چون add-on خصوصی است، مسیر اولیه stream کنترل‌شدهٔ API است؛ برای لینک امضایی مرورگر مسیر HTTPS اختصاصیِ سازگار با امضا نیازمند آزمون، بدون بازکردن کنسول. استقلال backup از حساب/کلید عملیاتی.
- **گردو:** سرویس وب/realtime بی‌حالت، worker و telemetry خصوصی. Cron فقط برای اجرای کوتاه؛ سقف مستند ۵ دقیقه. endpoint عمومی پیش‌فرض `gerdoo.app` همیشه فعال طبق مستندات؛ قبل از WAF بررسی کنترل bypass با تصدیق ورودی/host و مبنای trust IP. جداسازی اپ/محیط شبکه خصوصی بین اپ‌ها را قطع می‌کند؛ نحوهٔ جداسازی KIV و دسترسی حداقلی پیش از انتخاب توپولوژی تأیید شود. به volume سرویس برای multi-replica اتکا نشود. «ابرک» fallback نیست: [مستندات گردو](https://docs.gerdoo.cloud/) پایان آن در ۳۰ آبان ۱۴۰۵ را اعلام می‌کند.
- **لبه و عملیات:** cache فقط asset عمومی immutable و صفحات عمومی تأییدشده؛ هیچ API خصوصی، callback، نشست، KIV یا مدرک cache نشود. از foreign telemetry و edge خارج ایران استفاده نشود. runner خصوصی Gerdoo با artifact امضاشده، SBOM، promotion یک digest، بررسی وابستگی و بدون راز برای PR. انتخاب Git hosting و دسترسی اعضا نیازمند تصمیم جداست.

### مرحله و پذیرش

۱. **اکنون:** مالک طرح، رشته‌های مجاز و سقف بودجهٔ بررسی را تأیید کند؛ هنوز اجازهٔ Production نیست. ۲. پروژهٔ staging ایزوله و quote/شبکه؛ اصلاح P0 و آماده‌سازی migration قابل‌تکرار؛ مالک قبل از هر محیط یا اتصال تأیید کند. ۳. اجرای تطبیقی هویت/فایل و چت با داده ساختگی؛ سپس مالی sandbox و DR. ۴. مانور انتقال با معیار rollback؛ فقط پس از همه gateها، درخواست مجوز کتبی cutover محدود. ۵. خروج Netlify/Supabase پس از دوره rollback، export مستقل و قبول مالک. در نبود قابلیت حیاتی روی گردو `BLOCKED`؛ هیچ تغییر میزبانی خودکار نیست.

طرح‌های تفصیلی: [مالی](KARIXO_FINANCIAL_ARCHITECTURE.md)، [هویت](KARIXO_IDENTITY_ARCHITECTURE.md)، [چت](KARIXO_CHAT_ARCHITECTURE.md)، [migration](KARIXO_DATABASE_MIGRATION_PLAN.md)، [بازیابی](KARIXO_BACKUP_DR_PLAN.md).
