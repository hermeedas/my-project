> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# گزارش بار — برنامه آزمون، نه نتیجهٔ اندازه‌گیری

**k6 `NOT_TESTED`؛ پذیرش ظرفیت `BLOCKED`**. نه Gerdoo staging، نه شاخص CPU/IOPS تولید و نه نتیجه load واقعی موجود است. Next build محلی آزمون ظرفیت نیست. پیش‌بینی [مدل هزینه](KARIXO_INFRASTRUCTURE_COST_MODEL.md) فقط ورودی است.

| سناریو | بار پایه API/WS همزمان/پیام بر ثانیه | بازهٔ هدف ۲–۳ برابر |
|---|---|---|
| لانچ | ۲۰ / ۲۰۰ / ۱۰ | API ۴۰–۶۰؛ WS ۴۰۰–۶۰۰؛ پیام ۲۰–۳۰ |
| رشد | ۱۲۰ / ۲٬۰۰۰ / ۸۰ | API ۲۴۰–۳۶۰؛ WS ۴–۶ هزار؛ پیام ۱۶۰–۲۴۰ |
| بالا | ۵۰۰ / ۱۰٬۰۰۰ / ۴۰۰ | API ۱٬۰۰۰–۱٬۵۰۰؛ WS ۲۰–۳۰ هزار؛ پیام ۸۰۰–۱٬۲۰۰ |

مخلوط پیشنهادی HTTP: ۴۵٪ جستجو/catalog، ۲۰٪ reads مجاز، ۱۵٪ chat catch-up و نوشتن، ۱۰٪ رزرو/درخواست، ۵٪ پرداخت شبیه‌سازی‌شده و ۵٪ metadata/download نمونه؛ WSS/messages stream جدا تا دوبارشماری رخ ندهد. تعیین حجم فعال DB و فایل، index و cardinality نزدیک سناریو و scrub کامل. k6 از load generator مجاز و جدا، ظرفیت خود generator و skew زمان ثبت شود؛ provider فقط stub وفادار به قرارداد، نه Bulk SMS/انتقال واقعی.

پله‌ها: smoke و baseline ۱۵ دقیقه؛ ramp/steady ۲× حداقل ۳۰ دقیقه؛ spike ۳× و بازیابی؛ stress step-up تا محدودیت مصوب یا stop؛ soak ۲× حداقل ۴ ساعت بعد از مانور اولیه. ثبت p50/p95/p99، نرخ موفقیت کاربردی، dropped iterations، latency WSS/lag و catch-up origin، صف worker، CPU/RSS/OOM، pool/locks/WAL/IOPS، cache hit/eviction، egress و مصرف قابل صورتحساب، restart و headroom. سناریوی جدا قطعی Redis/realtime و replay worker روی staging، نه تزریق روی شبکه واقعی.

آستانهٔ پیشنهادی قبل از آزمون: p95 خواندن پویا ≤۳۰۰ms و write داخلی ≤۶۰۰ms بدون provider، p99 ≤۱٫۵s، نرخ خطای غیرمنتظره <۱٪، تحویل چت p95 ≤۱s، بدون overbooking، اختلاف دفترکل، از‌دست‌رفتن پیام یا افشای داده. ramp متوقف شود اگر saturation پایدار، failure مالی یا error budget شکسته شود. سقف بار نهایی و انتخاب پلن فقط بعد از اندازه‌گیری پایداری و هزینه؛ `observed: none`.

## شاهد بعدی: فقط smoke محلی HTTP

برنامه و تصمیم ظرفیت بالا به‌قوت خود باقی است. دو مسیر ثابت خواندنی (`/api/health` و `/api/categories`) روی Next ساخته‌شده و PostgreSQL موقت در ۲۰ و ۴۰ درخواست/ثانیه برای ۱۰ ثانیه سنجیده شدند. در ۴۰ درخواست/ثانیه ۴۰۰ پاسخ صحیح و بدون drop ثبت شد، p95 مسیرها به‌ترتیب ۴۷٫۱ و ۲۸٫۲ میلی‌ثانیه. این k6، آزمون نویسنده‌ها، WSS یا soak نیست و ظرفیت staging را اثبات نمی‌کند. [فرمان و حدود](docs/local-acceptance-fa.md#اندازهگیری-کوتاه-محلی).
