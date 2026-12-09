"use client";

import { useState, useMemo } from "react";
import { ChevronDown, HelpCircle, Search, ShieldCheck, CheckCircle2 } from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { Input } from "@/components/ui/Input";

interface FaqItem {
  id: string;
  category: "general" | "escrow" | "client" | "specialist" | "dispute";
  q: string;
  a: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    id: "1",
    category: "general",
    q: "کاریکسو دقیقاً چگونه کار می‌کند؟",
    a: "کاریکسو بازار خدمات است: کارفرما درخواست ثبت می‌کند، متخصص پیشنهاد می‌دهد، پس از توافق پرداخت از درگاه معتبر ثبت می‌شود و وضعیت مالی معامله تا تکمیل و تسویه در کاریکسو حسابداری می‌شود. کاریکسو بانک یا کیف پول بانکی کاربران نیست.",
  },
  {
    id: "2",
    category: "escrow",
    q: "پرداخت محافظت‌شده چگونه کار می‌کند؟",
    a: "پس از انتخاب متخصص، مبلغ از درگاه پرداخت معتبر به نام معامله ثبت می‌شود. کاریکسو ادعای مالکیت پول شما یا ارائه اسکرو قانونی ندارد؛ فقط وضعیت پرداخت، کارمزد و تسویه را ثبت و حسابرسی می‌کند. پس از تایید پایان کار، مبلغ خالص متخصص برای واریز به شبا واجد شرایط می‌شود. در صورت اختلاف، بازگشت وجه طبق سیاست قرارداد بررسی می‌شود.",
  },
  {
    id: "3",
    category: "specialist",
    q: "چگونه می‌توانم به عنوان متخصص در کاریکسو ثبت‌نام و درآمد داشته باشم؟",
    a: "در صفحه ثبت‌نام، گزینه «متخصص» را انتخاب کنید و پس از ورود، از بخش «احراز هویت» مدارک هویتی و سوابق خود را بارگذاری نمایید. پس از تایید توسط تیم پشتیبانی، می‌توانید متناسب با شرایط حساب و خدمت برای درخواست‌های واجد شرایط پیشنهاد ارسال کنید. شرایط تسویه در حساب متخصص نمایش داده می‌شود.",
  },
  {
    id: "4",
    category: "client",
    q: "آیا ثبت سفارش برای کارفرمایان هزینه‌ای دارد؟",
    a: "خیر، ثبت درخواست و مشاهده پروفایل حرفه‌ای متخصص رایگان است. پرداخت طبق سیاست همان خدمت (کامل، مرحله‌ای یا پس از اتمام) انجام می‌شود و مبلغ از سرور محاسبه می‌گردد.",
  },
  {
    id: "5",
    category: "client",
    q: "اطلاعات تماس متخصص چه زمانی در دسترس قرار می‌گیرد؟",
    a: "پروفایل حرفه‌ای متخصص (نام نمایشی، تخصص، امتیاز، نمونه‌کار) قبل از پرداخت قابل مشاهده است. اطلاعات تماس مستقیم فقط وقتی آزاد می‌شود که قرارداد و سیاست پرداخت آن خدمت اجازه بدهند — پرداخت به‌تنهایی همیشه به معنی آزادسازی تماس نیست.",
  },
  {
    id: "6",
    category: "specialist",
    q: "کمیسیون کاریکسو از پروژه‌ها چقدر است؟",
    a: "کمیسیون پیش‌فرض پلتفرم ۱۰٪ از مبلغ پروژه است که از سهم متخصص کسر می‌شود و صرف زیرساخت بازار، پیگیری پرداخت و فرآیند داوری می‌گردد. این نرخ در فاکتور نهایی شفاف است.",
  },
  {
    id: "7",
    category: "dispute",
    q: "در صورت نارضایتی از کیفیت کار یا بروز اختلاف چه اقدامی انجام می‌شود؟",
    a: "اگر کار مطابق توافق نباشد، کارفرما می‌تواند اختلاف یا درخواست بازگشت وجه ثبت کند. تیم داوری مدارک را طبق سیاست قرارداد بررسی می‌کند. نتیجه به نفع هیچ طرفی از پیش تضمین نمی‌شود و تسویه تا تصمیم نهایی می‌تواند متوقف شود.",
  },
  {
    id: "8",
    category: "specialist",
    q: "تسویه حساب متخصصان پس از پایان کار چقدر زمان می‌برد؟",
    a: "پس از تایید کارفرما، مبلغ خالص متخصص به‌عنوان «تسویه‌شده» ثبت می‌شود. درخواست واریز به شبا طبق بررسی مالی پردازش می‌گردد. این عدد موجودی کیف پول بانکی داخل کاریکسو نیست.",
  },
];

const CATEGORY_TABS = [
  { id: "all", label: "همه سوالات" },
  { id: "escrow", label: "پرداخت و تسویه" },
  { id: "client", label: "راهنمای کارفرمایان" },
  { id: "specialist", label: "راهنمای متخصصان" },
  { id: "dispute", label: "داوری و بازگشت وجه" },
];

export default function FAQPage() {
  const [openIndex, setOpenIndex] = useState<string | null>("1");
  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState("all");

  const filteredFaqs = useMemo(() => {
    return FAQ_ITEMS.filter((item) => {
      if (activeTab !== "all" && item.category !== activeTab) return false;
      if (search.trim()) {
        const qLower = search.trim().toLowerCase();
        return item.q.toLowerCase().includes(qLower) || item.a.toLowerCase().includes(qLower);
      }
      return true;
    });
  }, [activeTab, search]);

  return (
    <div className="min-h-screen flex flex-col bg-[#050507] text-white font-sans">
      <Navbar />

      <section className="relative border-b border-zinc-800/80 bg-gradient-to-b from-blue-950/20 to-transparent py-16 text-center overflow-hidden">
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-96 h-96 bg-blue-600/10 rounded-full blur-3xl pointer-events-none" />

        <div className="max-w-3xl mx-auto px-4 sm:px-6 relative z-10">
          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-blue-500/10 border border-blue-500/20 text-xs font-bold text-blue-400 mb-4">
            <HelpCircle size={14} />
            <span>پایگاه دانش و سوالات متداول</span>
          </div>

          <h1 className="text-3xl sm:text-5xl font-black mb-3 tracking-tight">
            پرسش‌های متداول کاربران
          </h1>
          <p className="text-xs sm:text-sm text-zinc-400 max-w-xl mx-auto mb-6 leading-relaxed">
            پاسخ‌های شفاف و کامل به پرتکرارترین پرسش‌های کارفرمایان و متخصصان درباره نحوه کارکرد کاریکسو
          </p>

          {/* Quick Search */}
          <div className="relative max-w-md mx-auto">
            <Search size={16} className="absolute right-4 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="جستجو در سوالات..."
              className="w-full bg-zinc-900/90 border border-zinc-800 rounded-2xl pr-11 pl-4 py-3 text-xs sm:text-sm text-white placeholder:text-zinc-500 outline-none focus:border-blue-500 transition-colors backdrop-blur-xl"
            aria-label="جستجو در سوالات" />
          </div>
        </div>
      </section>

      <main className="flex-1 max-w-3xl mx-auto w-full px-4 sm:px-6 py-10 space-y-6">
        {/* Category Tabs */}
        <div className="flex gap-2 overflow-x-auto pb-2 no-scrollbar">
          {CATEGORY_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                activeTab === tab.id
                  ? "bg-blue-600 text-white shadow-md shadow-blue-600/20"
                  : "bg-zinc-900/80 border border-zinc-800 text-zinc-400 hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* FAQ Accordion List */}
        <div className="space-y-3">
          {filteredFaqs.length === 0 ? (
            <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-8 text-center text-xs text-zinc-400">
              سوالی مطابق با عبارت جستجوی شما یافت نشد.
            </div>
          ) : (
            filteredFaqs.map((item) => {
              const isOpen = openIndex === item.id;
              return (
                <div
                  key={item.id}
                  className={`bg-zinc-900/60 border rounded-2xl overflow-hidden transition-all duration-200 card-lift ${
                    isOpen ? "border-blue-500/40 bg-zinc-900/90 shadow-lg shadow-black/40" : "border-zinc-800/80 hover:border-zinc-700"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setOpenIndex(isOpen ? null : item.id)}
                    className="w-full flex items-center justify-between p-5 text-right transition-colors cursor-pointer"
                  >
                    <span className="font-bold text-xs sm:text-sm text-white leading-relaxed">{item.q}</span>
                    <ChevronDown
                      size={18}
                      className={`text-zinc-400 transition-transform duration-300 shrink-0 mr-3 ${
                        isOpen ? "rotate-180 text-blue-400" : ""
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-5 pb-5 pt-0 text-xs sm:text-[13px] text-zinc-300 leading-7 animate-fade-in border-t border-zinc-800/60 mt-1 pt-3">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
}
