import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Home, Layers, Search, MapPinOff } from "lucide-react";
import { Button } from "@/components/ui/Button";

// 404 must NEVER be indexed: an indexed 404 wastes crawl budget and creates
// a poor SERP experience. Hard noindex, follow true so the rest of the site
// remains discoverable from any link that pointed here.
export const metadata: Metadata = {
  title: { absolute: "صفحه یافت نشد | کاریکسو" },
  alternates: { canonical: null },
  openGraph: null,
  twitter: null,
  robots: {
    index: false,
    follow: true,
    noarchive: true,
    nosnippet: true,
  },
};

export default function NotFound() {
  return (
    <div className="min-h-screen bg-[#050507] text-white flex items-center justify-center p-6 relative overflow-hidden font-sans">
      {/* Background ambient lighting */}
      <div className="absolute top-1/3 right-1/4 w-96 h-96 bg-blue-600/10 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-1/4 left-1/4 w-80 h-80 bg-cyan-500/10 rounded-full blur-3xl pointer-events-none" />

      <div className="relative z-10 text-center max-w-lg w-full bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-8 sm:p-12 shadow-2xl backdrop-blur-xl">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-500/10 border border-blue-500/20 text-xs font-bold text-blue-400 mb-6">
          <MapPinOff size={14} />
          <span>خطای آدرس ۴۰۴</span>
        </div>

        <div className="text-7xl sm:text-9xl font-black text-transparent bg-clip-text bg-gradient-to-b from-blue-400 via-zinc-400 to-zinc-700 mb-4 tracking-tighter">
          ۴۰۴
        </div>

        <h1 className="text-xl sm:text-2xl font-bold text-white mb-3">
          صفحه مورد نظر شما پیدا نشد
        </h1>

        <p className="text-xs sm:text-sm text-zinc-400 mb-8 leading-relaxed">
          صفحه‌ای که به دنبال آن هستید ممکن است حذف شده باشد، نام آن تغییر کرده باشد یا موقتاً در دسترس نباشد.
        </p>

        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Link href="/">
            <Button size="lg" className="w-full sm:w-auto cta-shine bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-2xl px-6 text-xs">
              <Home size={15} className="ml-1.5" />
              بازگشت به صفحه اصلی
            </Button>
          </Link>
          <Link href="/services">
            <Button variant="outline" size="lg" className="w-full sm:w-auto rounded-2xl border-zinc-800 text-zinc-300 text-xs">
              <Layers size={15} className="ml-1.5" />
              مشاهده ۲۵ دسته‌بندی خدمات
            </Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
