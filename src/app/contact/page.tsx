import Link from "next/link";
import { Mail, MapPin, MessageSquare, Send, Headset } from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";

export default function ContactPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#050507] text-white font-sans">
      <Navbar />

      <section className="relative border-b border-zinc-800/80 bg-gradient-to-b from-blue-950/20 to-transparent py-16 text-center overflow-hidden">
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-96 h-96 bg-blue-600/10 rounded-full blur-3xl pointer-events-none" />

        <div className="max-w-4xl mx-auto px-4 sm:px-6 relative z-10">
          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-blue-500/10 border border-blue-500/20 text-xs font-bold text-blue-400 mb-4">
            <Headset size={14} />
            <span>مرکز ارتباط و صدای مشتریان کاریکسو</span>
          </div>

          <h1 className="text-3xl sm:text-5xl font-black mb-3 tracking-tight">ارتباط و پشتیبانی</h1>
          <p className="text-sm sm:text-base text-zinc-400 max-w-xl mx-auto">تیم پشتیبانی، داوری و روابط عمومی کاریکسو همواره پاسخگوی شماست</p>
        </div>
      </section>

      <main className="flex-1 max-w-5xl mx-auto w-full px-4 sm:px-6 py-12 grid grid-cols-1 lg:grid-cols-2 gap-8">
        {/* Contact Info */}
        <div className="space-y-4">
          <h2 className="text-base font-bold text-white mb-4">راه‌های ارتباط مستقیم</h2>

          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-5 flex items-center gap-4 card-lift">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 shrink-0">
              <Mail size={22} />
            </div>
            <div>
              <div className="text-xs text-zinc-400 mb-0.5 font-medium">پست الکترونیک رسمی</div>
              <a href="mailto:support@karixo.ir" className="font-bold text-base hover:text-emerald-400 transition-colors" dir="ltr">support@karixo.ir</a>
            </div>
          </div>

          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-5 flex items-center gap-4 card-lift">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 shrink-0">
              <MapPin size={22} />
            </div>
            <div>
              <div className="text-xs text-zinc-400 mb-0.5 font-medium">دفتر مرکزی</div>
              <p className="font-bold text-sm text-zinc-200">ایران — پشتیبانی آنلاین در سراسر کشور</p>
            </div>
          </div>

          <div className="bg-zinc-900/40 border border-zinc-800/80 rounded-3xl p-5 text-xs text-zinc-400 leading-relaxed">
            <span className="text-white font-bold block mb-1">ساعات کاری و پاسخگویی:</span>
            زمان پاسخ به نوع و مسیر پیگیری درخواست بستگی دارد.
          </div>
        </div>

        <section className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 sm:p-8 space-y-4 shadow-xl" aria-labelledby="contact-ticket">
          <div className="flex items-center gap-2">
            <MessageSquare size={18} className="text-blue-400" aria-hidden="true" />
            <h2 id="contact-ticket" className="text-base font-bold text-white">ثبت و پیگیری تیکت پشتیبانی</h2>
          </div>
          <p className="text-sm leading-relaxed text-zinc-300">برای ارسال پیام و دریافت پاسخ در حساب خود، از مرکز پشتیبانی تیکت ثبت کنید. اگر به حساب دسترسی ندارید، از نشانی ایمیل این صفحه استفاده کنید.</p>
          <Link href="/support" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-blue-400/60 px-4 text-sm font-bold text-blue-200 hover:bg-blue-950/60 focus-visible:outline-2 focus-visible:outline-blue-300">
            <Send size={15} aria-hidden="true" />
            رفتن به مرکز پشتیبانی
          </Link>
        </section>
      </main>

      <Footer />
    </div>
  );
}
