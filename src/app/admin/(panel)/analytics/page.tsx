"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { ArrowRight, BarChart3, TrendingUp, Percent, Wallet } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Skeleton } from "@/components/ui/Skeleton";
import { formatToman } from "@/core/utils/jalali";
import { playClickTick } from "@/core/sound/soundEngine";

interface RevenuePoint {
  day: string;
  value: number;
}
interface CategorySlice {
  label: string;
  value: number;
  color: string;
}
interface FunnelStep {
  label: string;
  value: number;
}
interface Analytics {
  revenueByDay: RevenuePoint[];
  requestsByCategory: CategorySlice[];
  funnel: FunnelStep[];
  kpis: {
    registrationRate: number | null;
    offerConversion: number;
    paymentSuccess: number;
    avgTicketSize: number;
    activeSpecialists: number;
    monthlyRevenue: number;
  };
}

function BarChart({ data }: { data: RevenuePoint[] }) {
  const max = Math.max(...data.map((d) => d.value)) || 1;
  return (
    <div className="flex items-end gap-2 h-44" dir="rtl">
      {data.map((point) => {
        const height = (point.value / max) * 100;
        return (
          <div key={point.day} className="flex-1 flex flex-col items-center gap-2 group">
            <span className="text-[9px] text-zinc-400 opacity-0 group-hover:opacity-100 transition-opacity">
              {(point.value / 1000000).toFixed(1)}M
            </span>
            <div className="w-full flex items-end" style={{ height: "130px" }}>
              <div
                className="w-full bg-gradient-to-t from-blue-600 to-cyan-400 rounded-t-lg transition-all group-hover:opacity-80"
                style={{ height: `${height}%` }}
              />
            </div>
            <span className="text-[9px] text-zinc-400 whitespace-nowrap">{point.day}</span>
          </div>
        );
      })}
    </div>
  );
}

function DonutChart({ data }: { data: CategorySlice[] }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  if (data.length === 0 || total === 0) {
    return <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-6 text-center text-xs text-zinc-500">هنوز درخواستی برای دسته‌بندی ثبت نشده است.</div>;
  }
  const radius = 60;
  const circumference = 2 * Math.PI * radius;

  return (
    <div className="flex items-center gap-6">
      <div className="relative shrink-0">
        <svg width="160" height="160" viewBox="0 0 160 160" className="-rotate-90">
          <circle cx="80" cy="80" r={radius} fill="none" stroke="#18181b" strokeWidth="20" />
          {data.map((slice, index) => {
            const portion = slice.value / total;
            const dash = portion * circumference;
            const sliceOffset = data
              .slice(0, index)
              .reduce((sum, s) => sum + (s.value / total) * circumference, 0);
            return (
              <circle
                key={slice.label}
                cx="80"
                cy="80"
                r={radius}
                fill="none"
                stroke={slice.color}
                strokeWidth="20"
                strokeDasharray={`${dash} ${circumference - dash}`}
                strokeDashoffset={-sliceOffset}
                strokeLinecap="butt"
              />
            );
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-bold text-white">{total.toLocaleString("fa-IR")}</span>
          <span className="text-[10px] text-zinc-400">درخواست</span>
        </div>
      </div>
      <div className="flex-1 space-y-2">
        {data.map((slice) => (
          <div key={slice.label} className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-2 text-zinc-300">
              <span className="w-2.5 h-2.5 rounded-sm" style={{ background: slice.color }} />
              {slice.label}
            </span>
            <span className="text-zinc-400 font-bold">{((slice.value / total) * 100).toFixed(0)}٪</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function FunnelChart({ data }: { data: FunnelStep[] }) {
  const max = Math.max(1, ...data.map((step) => step.value));
  return (
    <div className="space-y-2.5">
      {data.map((step) => {
        const width = Math.min(100, (step.value / max) * 100);
        return (
          <div key={step.label}>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="font-medium text-zinc-300">{step.label}</span>
              <span className="text-zinc-400">{step.value.toLocaleString("fa-IR")}</span>
            </div>
            <div className="h-6 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950" dir="rtl">
              <div
                className="h-full rounded-lg bg-gradient-to-l from-blue-600 to-cyan-400 transition-all"
                style={{ width: `${width}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function AdminAnalyticsPage() {
  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/admin/analytics")
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error("ANALYTICS_UNAVAILABLE");
        return result;
      })
      .then((result) => setData(result.data as Analytics))
      .catch(() => setError("گزارش‌های تحلیلی بارگذاری نشدند. اتصال را بررسی و دوباره تلاش کنید."))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#050507] text-white p-6 max-w-7xl mx-auto flex items-center justify-center text-xs text-zinc-400">
        در حال بارگذاری گزارش‌های تحلیلی پلتفرم...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-3xl flex-col items-center justify-center gap-4 px-6 text-center text-white">
        <p className="text-sm text-zinc-300">{error ?? "گزارش تحلیلی در دسترس نیست."}</p>
        <button type="button" onClick={() => window.location.reload()} className="rounded-xl border border-zinc-700 px-4 py-2 text-xs font-bold hover:bg-zinc-900">
          تلاش دوباره
        </button>
      </div>
    );
  }

  const kpiCards = [
    { label: "نرخ تبدیل درخواست به پذیرش پیشنهاد", value: `${data.kpis.offerConversion}٪`, icon: <TrendingUp size={18} />, color: "text-emerald-400" },
    { label: "موفقیت تلاش‌های پرداخت", value: `${data.kpis.paymentSuccess}٪`, icon: <Wallet size={18} />, color: "text-amber-400" },
    { label: "گردش پرداخت ۳۰ روز اخیر", value: `${(data.kpis.monthlyRevenue / 1000000).toFixed(0)}M تومان`, icon: <BarChart3 size={18} />, color: "text-emerald-400" },
    { label: "نرخ تکمیل ثبت‌نام", value: data.kpis.registrationRate == null ? "—" : `${data.kpis.registrationRate}٪`, hint: "دادهٔ بازدید/نشست برای محاسبه ذخیره نمی‌شود", icon: <Percent size={18} />, color: "text-blue-400" },
  ];

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col font-sans">
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-[#050507]/80 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link href="/admin/dashboard" className="flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors">
              <ArrowRight size={16} />
              <span>پنل مدیریت</span>
            </Link>
            <span className="text-zinc-700">|</span>
            <h1 className="font-bold text-sm text-white">تحلیل هوشمند و شاخص‌های رشد پلتفرم</h1>
          </div>
          <Badge variant="info" size="sm">۷ روز گذشته</Badge>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6 flex-1 w-full">
        {/* KPI cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {kpiCards.map((kpi) => (
            <div key={kpi.label} className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-5 card-lift">
              <div className={`${kpi.color} mb-2`}>{kpi.icon}</div>
              <div className="text-2xl font-black text-white">{kpi.value}</div>
              <div className="mt-1 text-xs text-zinc-400">{kpi.label}</div>
              {"hint" in kpi && <div className="mt-1 text-[10px] leading-5 text-zinc-500">{kpi.hint}</div>}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Revenue bar chart */}
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
            <div className="flex items-center justify-between mb-5">
              <h3 className="font-bold text-sm text-white">مبلغ پرداخت ثبت‌شده روزانه (ناخالص)</h3>
              <Badge variant="success" size="sm">{formatToman(data.revenueByDay.reduce((s, d) => s + d.value, 0))}</Badge>
            </div>
            <BarChart data={data.revenueByDay} />
          </div>

          {/* Category donut */}
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
            <h3 className="font-bold text-sm text-white mb-5">توزیع درخواست‌ها بر اساس دسته‌بندی</h3>
            <DonutChart data={data.requestsByCategory} />
          </div>
        </div>

        {/* Conversion funnel */}
        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
          <div className="flex items-center justify-between mb-5">
            <h3 className="font-bold text-sm text-white">تعداد تجمیعی در هر مرحله</h3>
            <span className="text-xs text-zinc-400">این شمارش‌ها cohort مشترک نیستند؛ بازدید و نرخ تبدیل تخمینی نمایش داده نمی‌شود</span>
          </div>
          <FunnelChart data={data.funnel} />
        </div>
      </main>
    </div>
  );
}
