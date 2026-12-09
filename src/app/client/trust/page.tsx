"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { authHeaders } from "@/components/auth/session";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { KarixoBrandLink } from "@/components/ui/KarixoLogo";
import { ShieldCheck, ArrowRight, AlertTriangle, CheckCircle2, TrendingUp, Lock } from "lucide-react";

interface CustomerTrust {
  reliabilityScore: number;
  trustLevel: string;
  trustLabelFa: string;
  displayStatus: string;
  completedBookings: number;
  totalBookings: number;
  cancellationRate: number;
  noShowRate: number;
  activeBookingLimit: number;
  depositRequired: boolean;
  restrictions: { isLimited: boolean; isBlocked: boolean; reason?: string };
}

export default function CustomerTrustCenter() {
  const [data, setData] = useState<CustomerTrust | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/client/trust", { headers: authHeaders() });
        const json = await res.json();
        if (json.success) setData(json.data);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#050507] text-white flex items-center justify-center">
        <div className="text-zinc-400 text-xs">در حال بارگذاری اطلاعات شاخص اعتماد...</div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-[#050507] text-white flex items-center justify-center flex-col gap-4">
        <p className="text-zinc-400">اطلاعاتی یافت نشد</p>
        <Link href="/client/dashboard">
          <Button variant="outline" className="border-zinc-800">بازگشت به داشبورد</Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col font-sans">
      <header className="bg-[#050507]/80 backdrop-blur-xl border-b border-zinc-800/80 sticky top-0 z-30">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <KarixoBrandLink size={28} />
            <Link href="/client/dashboard" className="flex items-center gap-2 text-xs text-zinc-400 hover:text-white transition-colors">
              <ArrowRight size={16} />
              <span>بازگشت به میز کار</span>
            </Link>
          </div>
          <div className="flex items-center gap-2 font-bold text-sm text-white">
            <ShieldCheck size={16} className="text-emerald-400" />
            <span>مرکز شفافیت و شاخص اعتماد کارفرما</span>
          </div>
          <div className="w-16" />
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6 flex-1 w-full">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Trust Score Card */}
          <div className="bg-gradient-to-br from-blue-950/40 to-zinc-900/80 border border-blue-500/30 rounded-3xl p-6 text-center card-lift">
            <div className="text-4xl font-black text-white mb-1">{data.reliabilityScore}</div>
            <div className="text-xs text-zinc-400">امتیاز اعتبار و پایبندی (از ۱۰۰)</div>
            <div className="mt-3">
              <Badge variant={data.trustLevel === "trusted" ? "success" : data.trustLevel === "limited" ? "danger" : "info"} size="sm">
                سطح {data.trustLabelFa}
              </Badge>
            </div>
            <div className="text-[11px] text-emerald-400 font-bold mt-2.5 flex items-center justify-center gap-1">
              <CheckCircle2 size={13} />
              <span>{data.displayStatus}</span>
            </div>
          </div>

          {/* Activities Stats */}
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 card-lift space-y-2 text-xs">
            <h3 className="font-bold text-white text-sm mb-3">سوابق فعالیت‌های موفق</h3>
            <div className="flex justify-between py-1 border-b border-zinc-800/60">
              <span className="text-zinc-400">تعداد کل پروژه‌ها:</span>
              <span className="font-bold text-white">{data.totalBookings.toLocaleString("fa-IR")}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-zinc-800/60">
              <span className="text-zinc-400">تکمیل و تسویه شده:</span>
              <span className="font-bold text-emerald-400">{data.completedBookings.toLocaleString("fa-IR")}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-zinc-800/60">
              <span className="text-zinc-400">نرخ لغو سفارش:</span>
              <span className="text-zinc-300">{data.cancellationRate}٪</span>
            </div>
          </div>

          {/* Policy & Status */}
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 card-lift space-y-2 text-xs">
            <h3 className="font-bold text-white text-sm mb-3">وضعیت دسترسی‌ها</h3>
            <div className="flex justify-between py-1 border-b border-zinc-800/60">
              <span className="text-zinc-400">حداکثر سفارش فعال:</span>
              <span className="font-bold text-white">{data.activeBookingLimit}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-zinc-800/60">
              <span className="text-zinc-400">وضعیت حساب:</span>
              <span className="font-bold text-emerald-400">فعال و بدون محدودیت</span>
            </div>
            <div className="pt-2 text-[11px] text-zinc-400 leading-relaxed">
              پایبندی به پرداخت‌های امن و تایید به‌موقع کار، امتیاز اعتماد شما را افزایش می‌دهد.
            </div>
          </div>
        </div>

        {/* Explain Card */}
        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 sm:p-8">
          <h2 className="font-bold text-white text-sm sm:text-base mb-2 flex items-center gap-2">
            <Lock size={16} className="text-blue-400" />
            <span>نحوه محاسبه و شفافیت شاخص اعتماد کاریکسو</span>
          </h2>
          <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
            شاخص اعتماد کاریکسو بر مبنای انجام موفق پروژه‌ها، تعامل محترمانه در پیام‌رسان، و پایبندی به قرارداد و تسویه شفاف محاسبه می‌شود. کارفرمایان با شاخص اعتماد بالاتر در اولویت پاسخگویی متخصصین برتر قرار می‌گیرند.
          </p>
        </div>
      </main>
    </div>
  );
}
