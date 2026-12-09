> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# انتخاب ارائه‌دهنده — شواهد عمومی و صف بررسی

۱۸ نوامبر ۲۰۲۶. **هیچ انتخاب تجاری نهایی، تماس فروش، افتتاح حساب، آزمون sandbox یا تست از شبکه گردو انجام نشده است.** سند عمومی وجود قابلیت را نشان می‌دهد، نه فعال‌بودن آن برای Karixo. برای همهٔ نامزدهای بیرونی، پذیرش شامل **شخصیت حقوقی/شناسه ملی، دارنده و زنجیره تأمین، اقامت processing/log/backup/edge/DR، قرارداد/DPA و حذف، tariff با مالیات/تعهد مصرف، سهمیه و burst، SLA جدا از ساعت پشتیبانی، sandbox و export** است. موارد تأییدنشده بدون امتیاز می‌مانند؛ «ایرانی بودن نام» کافی نیست.

| وزن | معیار و شاهد لازم |
|---:|---|
| ۲۵٪ | تناسب فنی: داستان پذیرش و نتایج تست capability |
| ۲۰٪ | پایداری/SLA: دامنه SLA، خط مبنا، زمان رفع، مانور قطعی |
| ۲۰٪ | هزینه مقیاس: نرخ واحد، ماهانه، اتصال/پشتیبانی، صورت‌حساب سه سناریو |
| ۱۵٪ | امنیت/اقامت: DPA، کنترل دسترسی، مکان تمام نسخه‌ها، حذف |
| ۱۰٪ | API: نسخه، محدودیت درخواست، قرارداد خطا، idempotency، sandbox |
| ۵٪ | پشتیبانی/قرارداد: escalation و مالکیت روشن |
| ۵٪ | انتقال: export آزموده، فرمت باز و تداوم پس از لغو |

پس از احراز شروط سخت، برای هر معیار ۰–۵ با شناسه شاهد و وزن محاسبه می‌شود (`Σ weight × score/5`). ناقص = بدون امتیاز و بدون رتبه نهایی؛ عدم احراز شرط سخت مستقل از امتیاز باعث عدم پذیرش است.

## زیرساخت داخل گردو، نه مقایسهٔ میزبان دوم

| حوزه | مقایسه و پیشنهاد مشروط | خلأ تعیین‌کننده |
|---|---|---|
| compute/PaaS | گردو تنها میزبان؛ build بومی Next یا artifact تأییدشدهٔ CI روی گردو. ابرک گردو طبق [مستندات شروع](https://docs.gerdoo.cloud/) در ۳۰ آبان ۱۴۰۵ خاموش می‌شود؛ fallback نیست. | [تعرفه](https://gerdoo.cloud/pricing) سقف منابع و کیف پول را جدا می‌کند. [SLA عمومی](https://gerdoo.cloud/legal/sla) ۹۹٫۹٪ برای خدمات اصلی می‌گوید ولی صفحه پلن تعهد کیفیت اختصاصی را برای سازمانی می‌داند؛ شمول حقوقی پلن و add-on، DB HA، SLA چند منطقه و escalation کتبی لازم است. |
| PG | [افزونه گردو](https://docs.gerdoo.cloud/data/databases) با نسخه PostGIS مناسب مبدأ گزینهٔ اول؛ PG خودمدیریت روی PaaS با PITR مستقل گزینهٔ مطالعه، نه failover تضمین‌شده؛ در صورت نبود HA/TLS/backup قابل قبول، توقف. | اتصال داخلی، CA/TLS، quota/IOPS، `max_connections`، privileges/extension و export/WAL/PITR؛ حجم زیاد با فرایند رسمی support یا job اختصاصی تأیید شود. |
| Redis | افزونه Redis گردو، Redis/Valkey خودمدیریت روی گردو، یا حذف Redis در فاز کم‌بار و fallback کنترل‌شدهٔ PG؛ Redis حقیقت پایدار نیست. | TLS/ACL، eviction، failover؛ [backup گردو](https://docs.gerdoo.cloud/data/backups) Redis قابل restore از پنل نیست. |
| صف | PG outbox اول؛ RabbitMQ افزونه گردو در صورت نیاز (بدون backup خودکار طبق docs)، RabbitMQ خودمدیریت یا Redis Streams فقط برای دادهٔ قابل بازسازی. | replay و idempotency در PG، backlog و bloat/IOPS؛ quorum/ماندگاری واقعی RabbitMQ نامعلوم. |
| object storage | MinIO add-on گردو، MinIO خودمدیریت با volume گردو، یا store S3-compatible تأییدشده روی گردو؛ اول MinIO مشروط. ظرفیت و تعداد رپلیکا ادعایی نیست. | [افزونه](https://gerdoo.cloud/marketplace/apps/minio)، [volumes](https://docs.gerdoo.cloud/data/volumes): مجوز/نسخه و امنیت، سقف ۳۰۰ GB عمومی در سطح سرویس/دیسک طبق پلن، failover و immutability، backup مستقل و سازگاری signed URL آزموده شود. |
| پایش | روی گردو: (۱) OTel + Prometheus/Grafana + Loki/Tempo؛ (۲) VictoriaMetrics + Grafana و stack لاگ/trace جدا؛ (۳) Zabbix برای uptime/host به‌همراه OTel. اول گزینه ۱ در حداقل اندازه. | هزینه retention/index و نفر-ساعت، cardinality و پاکسازی PII، هشدار از failure domain مستقل داخل ایران؛ Sentry SaaS پذیرفته نیست. |

## خدمات مکمل

| حوزه | شواهد و تفاوت قابل استفاده در تصمیم | مسیر بررسی / شروط خاص |
|---|---|---|
| DNS/WAF/CDN | گردو DNS/ingress ([مستندات](https://docs.gerdoo.cloud/networking)) مبنا؛ آروان [Page Rules](https://docs.arvancloud.ir/en/cdn/page-rules/)، [WAF و محدودیت بدنه](https://docs.arvancloud.ir/en/cdn/dns-records/cloud)؛ [دراک](https://derak.cloud/) CDN Anycast و حضور خارج ایران را اعلام می‌کند. | آروان نامزد، نه انتخاب. صفحه تعرفهٔ آروان در دسترس خواندن نبود؛ تعرفه/edge lock/گزارش لاگ/WS و export DNS در هر سه. ۵۲۴٬۲۸۸ بایت محدودیت مستند WAF آروان را برای مسیر فایل بررسی، نه غیرفعال‌کردن blanket WAF. |
| SMS/OTP | [ملی‌پیامک](https://www.melipayamak.com/) adapter موجود و ارسال پترن؛ عدد تبلیغی پیامک عادی تعرفه OTP نیست. [کاوه‌نگار](https://kavenegar.com/rest.html) مستند REST و محدودیت عمومی batch پیام/وضعیت (۲۰۰/۵۰۰؛ نه rate OTP). [IPPanel](https://ippanelcom.github.io/Edge-Document/) Edge API. [SMS.ir](https://sms.ir/) OTP و ارسال به شماره‌های blacklist را معرفی می‌کند؛ [فراز](https://farazsms.com/) و [مدیانا](https://mediana.ir/) در فهرست تکمیل شواهد؛ upstream فراز/IPPanel برای تنوع واقعی روشن شود. | ملی‌پیامک را فعلاً حفظ کنید. هزینه هر قطعه/الگوی OTP، شماره خدماتی/blacklist، delivery ID، timeout و bill-on-failure، آزمون مجاز اپراتور و sandbox؛ failover کور ممنوع. نرخ OTP نامعلوم است. |
| شاهکار / هویت | [احرازینو](https://ehrazino.com/api/identity/shahkar/) تطبیق bool: ۱٬۴۰۰ تومان/استعلام و حداقل شارژ ۱ میلیون؛ نتیجه منفی معتبر هزینه دارد؛ درخواست اعتبار آزمایشی ذکر شده، sandbox فنی اثبات نشده. [جیبیت](https://jibit.ir/pricing/) شاهکار ۱۲٬۰۰۰ ریال، استعلام هویت ۴۵٬۰۰۰ ریال، پیش‌نیاز اشتراک استعلامی ماهانه ۱۰ میلیون ریال؛ [API.ir](https://www.api.ir/) هویت/استعلام را معرفی می‌کند؛ [رفیر](https://refir.ir/) شاهکار پنلی، API سازمانی تأیید نشده. | یک capability در هر تصمیم: مالکیت موبایل، ثبت‌احوال و بیومتریک خدمات جدا هستند. قرارداد پردازش، صلاحیت دسترسی دولتی و حذف داده پیش از آزمون؛ مستندات قیمت به‌تنهایی مجوز نیست. |
| تطبیق حساب بانکی | جیبیت جدول تطبیق شبا+کدملی+تولد ۲۰٬۰۰۰ ریال و شبا+شناسه ملی شرکت ۴۵٬۰۰۰ ریال؛ رفیر استعلام پنلی شبا ۴۴۰ تومان (مالکیت احراز‌شده نیست)؛ API.ir و احرازینو نامزدهای بررسی endpoint دقیق، نه جایگزین قطعی. | حداقل سه API معادلِ تطبیق مالکیت شبا هنوز مستند نشده. قبل از برداشت، نتیجه به شخص/حساب نسخه‌دار bind شود؛ تغییر حساب step-up و تأیید مجدد. |
| دریافت/بازگشت/واریز | [زیبال](https://zibal.ir/) اول برای بررسی: IPG، split و بانکداری در محصول؛ refund در adapter خاموش و مستند پیمان Karixo در دست نیست. [زرین‌پال](https://www.zarinpal.com/docs/) گزینهٔ adapter جایگزین فقط تراکنش جدید؛ نرخ واقعی از شعار صفحه اول نتیجه نمی‌شود. [جیبیت](https://jibit.ir/pricing/) درگاه، refund جزئی/کامل و بانکداری باز قیمت‌گذاری شده؛ PSP مستقیم [پرداخت الکترونیک سپهر](https://sepehrpay.com/services/) در نمایهٔ رسمی IPG و مسیر گزارش پذیرنده را معرفی می‌کند؛ سند فنی مستقیم در این بررسی باز نشد؛ تعرفه، split و refund قراردادی نامعلوم. | قرارداد ایران، معیار تراکنش مشمول، سقف، VAT و حدود T+، گزارش مستقل، partial refund و idempotency، beneficiary approval، امکان split و نگهداری وجوه طبق تأیید حقوقی. ۷۰ میلیون ریال/ماه سطح پایهٔ پشتیبانی عمومی جیبیت اختیاری است، نه هزینهٔ قطعی. |
| ایمیل | صندوق گردو: [تعرفه رسمی](https://gerdoo.cloud/pricing) ۱۵۰٬۰۰۰ تومان/ماه، ۳٬۰۰۰ گیرنده/ماه و ۲۰۰/روز به ازای حساب؛ بدون بسته ۱۰ گیرنده/روز/صندوق. میلرینو و [پاکت](https://paaket.com/) نامزد اخذ سند SMTP/API؛ میلرینو در این بررسی fetch نشد. self-hosted Postfix روی گردو فقط گزینهٔ بررسی شبکه و deliverability. | سرویس ایمیل تراکنشی دیگری قطعی نیست؛ میزبانی دوم پیشنهاد نمی‌شود. SPF/DKIM/DMARC، bounce/complaint و export، SMTP 465/587، نیاز ارسال به mailbox خارجی و پردازش آن با شرط اقامت؛ پیش‌فرض in-app. |
| نقشه | [نشان](https://developer.neshan.org/) نامزد؛ صفحه در این بررسی fetch نشد. [سیدار](https://devs.cedarmaps.com/) geocode/reverse/routing و REST/SDK؛ [Map.ir](https://help.map.ir/mapp-mapservices/) search/reverse/routing/matrix؛ [شرایط](https://help.map.ir/termsandconditions/) شمارش جداگانه matrix/TSP. | dataset نمونه نهادهٔ فارسی، پوشش استان/روستا و زمان پاسخ؛ نرخ tile/geocode/route، cache/license و geo-egress؛ تایل Google از هیچ واسطه‌ای مجاز نیست. ذخیره شهر/آدرس وابسته به شناسه provider نشود. |
| Push | [پوشه](https://docs.pushe.co/docs/android/hms/intro/) وابستگی Android به FCM/HMS مستند؛ [نجوا](https://doc.najva.com/) و [چابک](https://api.doc.chabokpush.com/) نامزد با خطای دسترسی سند در این بررسی؛ Web Push استاندارد هم معمولاً به endpoint مرورگر، و iOS عموماً به APNs وابسته است. | چهار نامزد به معنی چهار گزینه سازگار نیست. Push پس‌زمینه تا اثبات زنجیره کاملاً مجاز غیرفعال؛ اعلان ماندگار درون‌برنامه‌ای + WS + REST و SMS تراکنشی مجاز. |

## برگه قابل ارسال توسط مالک (هنوز ارسال نشده)

۱. برای گردو: quote جدا برای staging و سه سناریوی [TCO](KARIXO_INFRASTRUCTURE_COST_MODEL.md)، صورتحساب نمونه و VAT، IOPS/storage/conn/replica/WS/build/egress/NAT، backup/WAL/PITR/RPO/RTO، نگهداری تصویر و لاگ، شرایط اتمام اعتبار، آدرس عمومی پیش‌فرض و امکان محدودکردن، جداسازی محیط/نقش، محل build/control-plane و تمام نسخه‌ها، SLA/DR و تفاوت نرخ قراردادی با عمومی. ۲. برای مکمل‌ها: شناسه ملی و مالک داده، قیمت و حداقل تعهد/هزینه اتصال و پشتیبانی، rate limit هر API و SLA، sandbox و داده تست، سازوکار replay/export و زمان حذف. ۳. مالک فقط پس از اجازه، رازهای محیط sandbox را سروری تزریق کند؛ در گفتگو یا گزارش ثبت نشوند.

### آزمون شبکه گردو (`BLOCKED`)

از worker/web staging با allowlist و مقصدهای خودی یا sandbox مجاز: resolution و TLS/CA/SNI، IPv4/IPv6 و IP ثابت در restart/scale (ثبت به‌شکل پالایش‌شده)، latency/connect/error در بازه‌های مختلف، محدودیت timeout و WSS upgrade/idle/reconnect، webhook ورودی و callback با fixture مجاز، SMTP/MinIO خصوصی و عدم مسیر fallback خارجی. برای هر provider تأیید کاربردی و مرزبندی اقامت جداست؛ IP و HTTP ۲۰۰ هیچ‌یک اقامت داده یا موفقیت مالی را ثابت نمی‌کند.
