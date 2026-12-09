> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# معماری چت و Realtime

**موجود:** `api/chat/{conversations,messages,block,unblock}`, ذخیره PostgreSQL، `api/realtime/token` و Supabase `postgres_changes` در `wsService.ts`. `attachmentUrl` فعلی ورودی client است. هدف حفظ رفتار مفید گفتگو و انتقال بدون از دست‌دادن پیام است.

1. API با نشست، عضویت فعلی، وضعیت workflow و block تصمیم بگیرد. `POST` idempotent بر `(conversation,sender,clientMessageId)`، server sequence برای هر گفتگو در commit، `messageId` پایدار و outbox در همان TX. دریافت و read watermark جدا؛ unread از PG/کَش قابل بازسازی؛ ack ارسال تنها پس از commit. write از WebSocket مرورگر غیرفعال.
2. Centrifugo روی گردو فقط کانال خصوصی. `JWT` کوتاه‌عمر و viewer-scoped، API جدا هر subscribe/reconnect عضویت و version آن را بازبینی کند؛ روی لغو/مسدودسازی اتصال قبلی disconnect/revoke شود، نه اتکا فقط به expiry. JWT query/log نشود؛ admin API/metrics خصوصی. WSS/token referrer محافظت، origin allowlist، limit per user/client و backpressure. رویداد push ترجیحاً فقط شناسه/sequence بدون متن؛ API دوباره مجوز بدهد.
3. وصل/قطع: snapshot با watermark، buffering رویدادهای رسیده، GET cursor (`after_sequence`, sort ascending, max page) از PostgreSQL تا high watermark، dedup و retry با jitter. gap یا history منقضی با REST پر شود؛ Redis/Centrifugo مرجع نیستند. شبکه گیر کرده، token rotate، restart/rollout، block در میانه catch-up، و chunk از دست‌رفته آزموده شود. قطع WS با polling محدود و status صادقانه؛ پیام هرگز صرفاً transient نباشد.
4. پیوست با `stored_file_id` متعلق به ارسال‌کننده و متصل به conversation، قرنطینه و scan و MIME قبل از انتشار؛ اشتراک private با امضای کوتاه یا stream با مجوز، لینک شخص ثالث یا URL خام به‌عنوان فایل معتبر نه. در clear تاریخچه، سیاست دید کاربر در برابر retention، شکایت و legal hold مستقل.

**انتقال:** مقایسه read/cursor و شمارش نمونه با PG اصلی؛ publisher جدید shadow بدون event برای کاربران؛ canary ثبت‌شده روی کنترل‌پذیرترین محیط، یک writer؛ fallback به REST و تداوم message ID. Supabase Realtime تا پذیرش WS/CSP/old SW و پایان rollback حذف نشود. معیار پیشنهادی delivery `p95 ≤1s` در بار هدف، صفر پیام خودی گم و صفر دسترسی متقاطع؛ آزمون عملی `BLOCKED`.
