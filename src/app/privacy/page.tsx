import { pageMetadata } from "@/services/seo/metadata";
import { publicPages } from "@/services/seo/publicPages";
import { PageSeo } from "@/components/seo/PageSeo";
import Link from "next/link";
import { ShieldCheck, Lock, Eye, Database, UserCheck, Clock, FileText, ArrowLeft } from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { CURRENT_TERMS_VERSION } from "@/core/legal/terms";

const page = publicPages.privacy;
export const metadata = pageMetadata(page);

const PRIVACY_SECTIONS = [
  {
    id: "intro",
    icon: ShieldCheck,
    title: "تعهد ما به حریم خصوصی شما",
    content: `کاریکسو به حریم خصوصی و امنیت داده‌های کاربران خود متعهد است. این سند توضیح می‌دهد چه اطلاعاتی جمع‌آوری می‌کنیم، چرا و چگونه از آن‌ها استفاده می‌کنیم، و چگونه از آن‌ها محافظت می‌کنیم.

استفاده شما از کاریکسو به منزله پذیرش شیوه‌های توصیف‌شده در این سند است. اگر سؤالی دارید، از طریق پشتیبانی با ما در تماس باشید.`,
  },
  {
    id: "collected",
    icon: Database,
    title: "چه داده‌هایی جمع‌آوری می‌شود؟",
    content: `**داده‌های هویتی:**
• نام و نام خانوادگی
• شماره موبایل (احراز هویت با OTP)
• آدرس ایمیل (اختیاری)
• کد ملی (برای متخصصین — جهت احراز هویت)
• تصاویر مدارک شناسایی (برای متخصصین — جهت احراز هویت)

**داده‌های پروفایل:**
• استان و شهر
• آدرس (اختیاری)
• مهارت‌ها و سوابق کاری (متخصصین)
• تصویر پروفایل
• نمونه‌کار (متخصصین)

**داده‌های مالی:**
• شماره کارت (فقط ماسک و هش — شماره کامل ذخیره نمی‌شود)
• شماره شبا (برای تسویه متخصصین)
• سوابق تراکنش‌ها و پرداخت‌ها

**داده‌های فعالیت:**
• درخواست‌ها و پیشنهادها
• پیام‌های گفتگو
• نظرات و امتیازها
• لاگ‌های فنی (آدرس IP، مرورگر، زمان دسترسی)`,
  },
  {
    id: "purpose",
    icon: Eye,
    title: "چرا این داده‌ها را جمع‌آوری می‌کنیم؟",
    content: `• **احراز هویت:** تأیید هویت کاربران و جلوگیری از حساب‌های جعلی
• **ارتباط خدماتی:** اتصال مشتری به متخصص مناسب
• **پردازش مالی:** ثبت پرداخت، محاسبه کارمزد و تسویه
• **امنیت:** جلوگیری از تقلب، سوءاستفاده و نقض قوانین
• **پشتیبانی:** رسیدگی به اختلافات و شکایات
• **بهبود خدمات:** تحلیل آماری ناشناس برای بهبود تجربه کاربری
• **تعهدات قانونی:** رعایت مقررات جمهوری اسلامی ایران`,
  },
  {
    id: "sharing",
    icon: UserCheck,
    title: "آیا داده‌های شما با دیگران به اشتراک گذاشته می‌شود؟",
    content: `داده‌های شما فقط در موارد زیر با اشخاص ثالث به اشتراک گذاشته می‌شود:

• **متخصص/مشتری طرف معامله:** اطلاعات تماس فقط پس از قرارداد و طبق سیاست پرداخت آزاد می‌شود.
• **درگاه پرداخت:** اطلاعات پرداخت برای پردازش تراکنش ارسال می‌شود.
• **سرویس پیامک:** شماره موبایل برای ارسال کد تأیید.
• **ذخیره‌سازی ابری:** فایل‌های بارگذاری‌شده در سرویس ابری معتبر ذخیره می‌شوند.
• **مراجع قانونی:** در صورت الزام قانونی یا دستور مرجع قضایی.

**هرگز:** داده‌های شما را نمی‌فروشیم، اجاره نمی‌دهیم یا برای تبلیغات در اختیار شخص ثالث قرار نمی‌دهیم.`,
  },
  {
    id: "security",
    icon: Lock,
    title: "چگونه از داده‌های شما محافظت می‌کنیم؟",
    content: `• رمزنگاری نشست‌ها (SHA-256) — توکن خام هرگز ذخیره نمی‌شود
• کوکی امن HttpOnly با SameSite=Lax
• شماره کارت فقط به‌صورت ماسک و هش ذخیره می‌شود
• دسترسی مبتنی بر نقش (RBAC) برای کارکنان
• ثبت تمام عملیات حساس در لاگ حسابرسی
• رمزنگاری ارتباطات (HTTPS/TLS)
• محدودیت نرخ درخواست برای جلوگیری از حملات
• بررسی منظم امنیت زیرساخت`,
  },
  {
    id: "retention",
    icon: Clock,
    title: "چه مدت داده‌ها نگهداری می‌شوند؟",
    content: `• **نشست‌ها:** ۷ روز پس از آخرین فعالیت
• **کد تأیید (OTP):** ۲ دقیقه
• **اعلانات خوانده‌شده:** حداکثر ۹۰ روز
• **لاگ‌های فعالیت:** حداکثر ۱۸۰ روز
• **اطلاعات مالی:** طبق مقررات مالیاتی و قانونی (حداقل ۵ سال)
• **مدارک احراز هویت:** تا تعیین تکلیف + دوره نگهداری قانونی
• **پیام‌ها و پروژه‌ها:** تا زمان حذف حساب یا درخواست کاربر

پس از حذف حساب، داده‌های شخصی حذف یا ناشناس‌سازی می‌شوند، مگر داده‌هایی که نگهداری آن‌ها طبق قانون الزامی است.`,
  },
  {
    id: "rights",
    icon: FileText,
    title: "حقوق شما",
    content: `شما به‌عنوان کاربر کاریکسو حقوق زیر را دارید:

• **دسترسی:** مشاهده اطلاعاتی که از شما داریم
• **اصلاح:** ویرایش اطلاعات نادرست یا ناقص
• **حذف:** درخواست حذف حساب و داده‌های شخصی
• **اعتراض:** اعتراض به نحوه پردازش داده‌هایتان
• **انتقال:** دریافت نسخه‌ای از داده‌هایتان

برای اعمال هر یک از این حقوق، از طریق بخش پشتیبانی یا تنظیمات حساب اقدام کنید.`,
  },
  {
    id: "cookies",
    icon: Lock,
    title: "کوکی‌ها",
    content: `کاریکسو از کوکی‌ها برای موارد زیر استفاده می‌کند:

• **کوکی ضروری (نشست):** برای ورود امن و حفظ وضعیت ورود. این کوکی بدون آن، استفاده از پلتفرم ممکن نیست.
• **کوکی تحلیلی (Cloudflare Web Analytics):** تحلیل ناشناس بازدیدها برای بهبود خدمات. این کوکی اطلاعات شخصی شما را ردیابی نمی‌کند.

شما می‌توانید کوکی‌های غیرضروری را از تنظیمات مرورگر خود محدود کنید.`,
  },
  {
    id: "children",
    icon: ShieldCheck,
    title: "حریم خصوصی کودکان",
    content: `کاریکسو برای افراد زیر ۱۸ سال طراحی نشده است. اگر زیر ۱۸ سال هستید، باید با رضایت ولی قانونی از پلتفرم استفاده کنید. ما آگاهانه اطلاعات شخصی کودکان جمع‌آوری نمی‌کنیم.`,
  },
  {
    id: "changes",
    icon: FileText,
    title: "تغییرات این سند",
    content: `این سند ممکن است به‌روزرسانی شود. تغییرات اساسی از طریق اعلان درون‌برنامه اطلاع‌رسانی می‌شود. ادامه استفاده از کاریکسو پس از تغییرات به منزله پذیرش نسخه جدید است.`,
  },
  {
    id: "contact",
    icon: UserCheck,
    title: "تماس با ما",
    content: `برای سؤالات مربوط به حریم خصوصی:

• از طریق بخش پشتیبانی در حساب کاربری
• صفحه تماس: /contact
• ایمیل: support@karixo.ir`,
  },
];

export default function PrivacyPage() {
  return (
    <div className="min-h-screen w-full min-w-0 max-w-full w-full min-w-0 max-w-full flex flex-col bg-[#050507] text-white font-sans" dir="rtl">
      <Navbar />
      <PageSeo page={page} crumbs={[page]} />

      {/* Header */}
      <section className="border-b border-zinc-800/80 bg-gradient-to-b from-emerald-950/20 via-[#050507] to-transparent py-14 sm:py-20 text-center relative overflow-hidden">
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-96 h-96 bg-emerald-600/10 rounded-full blur-3xl pointer-events-none" />

        <div className="max-w-4xl mx-auto px-4 sm:px-6 relative z-10">
          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-xs font-bold text-emerald-400 mb-5">
            <ShieldCheck size={14} />
            <span>حریم خصوصی و حفاظت از داده‌ها</span>
          </div>

          <h1 className="text-3xl sm:text-5xl font-black tracking-tight mb-4 text-white">
            سیاست حریم خصوصی کاریکسو
          </h1>
          <p className="text-xs sm:text-sm text-zinc-400 max-w-2xl mx-auto leading-relaxed">
            شفافیت درباره نحوه جمع‌آوری، استفاده و محافظت از اطلاعات شما — تعهد ما به حفظ حریم خصوصی کاربران
          </p>

          <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              href="/terms"
              className="inline-flex w-full sm:w-auto items-center justify-center rounded-2xl bg-zinc-900 border border-zinc-800 px-6 py-3 text-xs font-medium text-zinc-300 hover:text-white hover:border-zinc-700 transition-colors"
            >
              مشاهده قوانین و مقررات
              <ArrowLeft size={16} className="mr-2" />
            </Link>
          </div>
        </div>
      </section>

      {/* Sections */}
      <main className="flex-1 max-w-4xl mx-auto w-full px-4 sm:px-6 py-12 space-y-6">
        {PRIVACY_SECTIONS.map((section) => {
          const Icon = section.icon;
          return (
            <div
              key={section.id}
              id={section.id}
              className="scroll-mt-28 bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 sm:p-8 hover:border-zinc-700 transition-all"
            >
              <div className="flex items-start gap-3 mb-4">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/10 border border-emerald-500/20">
                  <Icon size={20} className="text-emerald-400" />
                </div>
                <h2 className="font-bold text-base sm:text-lg text-white leading-snug pt-1.5">
                  {section.title}
                </h2>
              </div>
              <div className="space-y-3">
                {section.content.split("\n\n").map((para, idx) => (
                  <p key={idx} className="text-xs sm:text-[13px] text-zinc-300 leading-7 whitespace-pre-line">
                    {para}
                  </p>
                ))}
              </div>
            </div>
          );
        })}
      </main>

      <Footer />
    </div>
  );
}
