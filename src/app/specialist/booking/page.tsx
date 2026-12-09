"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { authHeaders } from "@/components/auth/session";
import { Button } from "@/components/ui/Button";
import { KarixoBrandLink } from "@/components/ui/KarixoLogo";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { Badge } from "@/components/ui/Badge";
import { ShieldCheck, Award, Clock, TrendingUp, AlertTriangle, ArrowRight } from "lucide-react";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";
import { showToast, ToastContainer } from "@/components/ui/Toast";

interface BookingSettings {
  isBookingEnabled: boolean;
  workingDays: string[];
  startTime: string;
  endTime: string;
  slotDurationMinutes: number;
  breakDurationMinutes: number;
  bufferMinutes: number;
  dailyCapacity: number;
  minAdvanceHours: number;
  maxAdvanceDays: number;
}

interface Reliability {
  reliabilityScore: number;
  trustLevel: "trusted" | "reliable" | "normal" | "limited";
  trustLabelFa: string;
  completionRate: number;
  onTimeRate: number;
  responseRate: number;
  ratingScore: number;
}

interface BookingStatsData {
  stats: any;
  calculated: {
    totalBookings: number;
    completedBookings: number;
    totalIncome: number;
    activeBookings: number;
  };
  reliability: Reliability;
  trustLevel: { level: string; label: string; labelFa: string };
}

const DAYS = [
  { key: "saturday", label: "شنبه" },
  { key: "sunday", label: "یکشنبه" },
  { key: "monday", label: "دوشنبه" },
  { key: "tuesday", label: "سه‌شنبه" },
  { key: "wednesday", label: "چهارشنبه" },
  { key: "thursday", label: "پنجشنبه" },
  { key: "friday", label: "جمعه" },
];

export default function SpecialistBookingPage() {
  const [settings, setSettings] = useState<BookingSettings | null>(null);
  const [statsData, setStatsData] = useState<BookingStatsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [settingsRes, statsRes] = await Promise.all([
          fetch("/api/specialists/me/booking-settings", { headers: authHeaders() }).then(r => r.json()),
          fetch("/api/specialists/me/booking-stats", { headers: authHeaders() }).then(r => r.json()).catch(() => ({ success: false })),
        ]);
        if (settingsRes.success) setSettings(settingsRes.data);
        if (statsRes.success) setStatsData(statsRes.data);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const handleSave = async () => {
    if (!settings) return;
    const workHours = (parseInt(settings.endTime.split(":")[0]) - parseInt(settings.startTime.split(":")[0])) * 60;
    const maxPossible = Math.floor(workHours / (settings.slotDurationMinutes + settings.bufferMinutes)) || 1;
    if (settings.dailyCapacity > maxPossible * 1.5) {
      showToast("error", `ظرفیت روزانه با این ساعات همخوانی ندارد — حداکثر ممکن حدود ${maxPossible} اسلات است`);
      return;
    }
    setSaving(true);
    playClickTick();
    try {
      const res = await fetch("/api/specialists/me/booking-settings", {
        method: "POST",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const json = await res.json();
      if (json.success) {
        playSuccessChime();
        showToast("success", "تنظیمات رزرو آنلاین با موفقیت ذخیره شد");
      } else {
        showToast("error", json.message || "خطا در ذخیره");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setSaving(false);
    }
  };

  const toggleDay = (dayKey: string) => {
    if (!settings) return;
    playClickTick();
    const exists = settings.workingDays.includes(dayKey);
    setSettings({
      ...settings,
      workingDays: exists ? settings.workingDays.filter(d => d !== dayKey) : [...settings.workingDays, dayKey],
    });
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#050507] text-white flex items-center justify-center text-xs text-zinc-400">
        در حال بارگذاری تنظیمات تقویم کاری...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col font-sans">
      <ToastContainer />
      <header className="bg-[#050507]/80 backdrop-blur-xl border-b border-zinc-800/80 sticky top-0 z-30">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <KarixoBrandLink size={28} />
            <Link href="/specialist/dashboard" className="flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors">
              <ArrowRight size={16} />
              <span>بازگشت به میز کار</span>
            </Link>
          </div>
          <div className="flex items-center gap-2 font-bold text-sm text-white">
            <Clock size={16} className="text-cyan-400" />
            <span>پیکربندی زمان‌بندی و رزرو آنلاین</span>
          </div>
          <div className="w-16" />
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6 flex-1 w-full min-w-0">
        {/* Trust & Reliability Score Card */}
        {statsData && (
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
            <h2 className="text-sm font-bold text-white mb-4 flex items-center gap-2">
              <ShieldCheck className="text-emerald-400" size={18} />
              <span>شاخص پایبندی و اعتبار رزروهای شما</span>
            </h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-4 text-center">
                <div className="text-2xl font-black text-white">{statsData.reliability.reliabilityScore}</div>
                <div className="text-[10px] text-zinc-400 mt-1">امتیاز رزرو (۰ تا ۱۰۰)</div>
                <Badge variant={statsData.reliability.reliabilityScore >= 75 ? "success" : "warning"} size="sm" className="mt-2">
                  {statsData.reliability.trustLabelFa}
                </Badge>
              </div>
              <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-4 text-center">
                <div className="font-bold text-white text-base">{statsData.calculated.totalBookings.toLocaleString("fa-IR")}</div>
                <div className="text-[10px] text-zinc-400 mt-1">کل رزروها</div>
              </div>
              <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-4 text-center">
                <div className="font-bold text-emerald-400 text-base">{statsData.calculated.completedBookings.toLocaleString("fa-IR")}</div>
                <div className="text-[10px] text-zinc-400 mt-1">تکمیل موفق ({statsData.reliability.completionRate}٪)</div>
              </div>
              <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-4 text-center">
                <div className="font-bold text-white text-base">{statsData.calculated.totalIncome.toLocaleString("fa-IR")} تومان</div>
                <div className="text-[10px] text-zinc-400 mt-1">درآمد کل رزروها</div>
              </div>
            </div>
          </div>
        )}

        <div className="space-y-5">
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
            <h3 className="font-bold text-sm text-white mb-3">۱. فعال‌سازی قابلیت رزرو مستقیم</h3>
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                aria-label="پذیرش رزرو آنلاین در پروفایل فعال باشد"
                checked={settings?.isBookingEnabled}
                onChange={(e) => setSettings(s => s ? { ...s, isBookingEnabled: e.target.checked } : s)}
                className="w-5 h-5 rounded-lg border-zinc-700 bg-zinc-950 text-blue-600"
              />
              <span className="text-xs font-bold text-white">پذیرش رزرو آنلاین در پروفایل فعال باشد</span>
            </label>
          </div>

          {settings?.isBookingEnabled && (
            <>
              <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
                <h3 className="font-bold text-sm text-white mb-3">۲. روزهای کاری در دسترس</h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {DAYS.map(d => (
                    <label key={d.key} className={`flex items-center gap-2 border rounded-xl p-2.5 cursor-pointer text-xs transition-colors ${
                      settings.workingDays.includes(d.key)
                        ? "bg-blue-500/10 border-blue-500/30 text-white font-bold"
                        : "bg-zinc-950 border-zinc-800 text-zinc-400"
                    }`}>
                      <input type="checkbox" aria-label={d.label} checked={settings.workingDays.includes(d.key)} onChange={() => toggleDay(d.key)} className="hidden" />
                      <span>{d.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
                <h3 className="font-bold text-sm text-white mb-3">۳. ساعات کاری و ظرفیت روزانه</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block text-zinc-300 mb-1 font-medium" htmlFor="specialist-booking-start">ساعت شروع کار</label>
                    {/* eslint-disable-next-line jsx-a11y/control-has-associated-label */}
                    <input id="specialist-booking-start" type="time" value={settings.startTime} onChange={e => setSettings(s => s ? { ...s, startTime: e.target.value } : s)} className="w-full bg-zinc-950 border border-zinc-800 rounded-xl p-2.5 text-white outline-none focus:border-blue-500" />
                  </div>
                  <div>
                    <label className="block text-zinc-300 mb-1 font-medium" htmlFor="specialist-booking-page-f1">ساعت پایان کار</label>
                    {/* eslint-disable-next-line jsx-a11y/control-has-associated-label */}
                    <input id="specialist-booking-page-f1" type="time" value={settings.endTime} onChange={e => setSettings(s => s ? { ...s, endTime: e.target.value } : s)} className="w-full bg-zinc-950 border border-zinc-800 rounded-xl p-2.5 text-white outline-none focus:border-blue-500" />
                  </div>
                  <div>
                    <label className="block text-zinc-300 mb-1 font-medium" htmlFor="specialist-booking-page-f2">مدت زمان هر نوبت (دقیقه)</label>
                    {/* eslint-disable-next-line jsx-a11y/control-has-associated-label */}
                    <input id="specialist-booking-page-f2" type="number" value={settings.slotDurationMinutes} onChange={e => setSettings(s => s ? { ...s, slotDurationMinutes: Number(e.target.value) } : s)} className="w-full bg-zinc-950 border border-zinc-800 rounded-xl p-2.5 text-white outline-none focus:border-blue-500" />
                  </div>
                  <div>
                    <label className="block text-zinc-300 mb-1 font-medium" htmlFor="specialist-booking-page-f3">حداکثر ظرفیت پذیرش روزانه</label>
                    {/* eslint-disable-next-line jsx-a11y/control-has-associated-label */}
                    <input id="specialist-booking-page-f3" type="number" value={settings.dailyCapacity} onChange={e => setSettings(s => s ? { ...s, dailyCapacity: Number(e.target.value) } : s)} className="w-full bg-zinc-950 border border-zinc-800 rounded-xl p-2.5 text-white outline-none focus:border-blue-500" />
                  </div>
                </div>
              </div>
            </>
          )}

          <Button onClick={handleSave} disabled={saving} className="w-full cta-shine bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-2xl py-3.5 text-xs shadow-lg shadow-blue-600/25">
            {saving ? "در حال ذخیره..." : "ذخیره تغییرات تقویم کاری"}
          </Button>
        </div>
      </main>
    </div>
  );
}
