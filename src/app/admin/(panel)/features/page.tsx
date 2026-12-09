"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { ArrowRight, ToggleLeft, RefreshCcw, Sliders } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Skeleton } from "@/components/ui/Skeleton";
import { showToast, ToastContainer } from "@/components/ui/Toast";
import { formatJalaliDateTime } from "@/core/utils/jalali";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";

interface FeatureFlag {
  key: string;
  enabled: boolean;
  description: string;
  rolloutPercent: number;
  updatedAt: string;
}

export default function AdminFeatureFlagsPage() {
  const [flags, setFlags] = useState<FeatureFlag[]>([]);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await fetch("/api/feature-flags", { cache: "no-store" });
      const data = await res.json();
      if (data.success) setFlags(data.data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const toggle = async (flag: FeatureFlag) => {
    setUpdating(flag.key);
    playClickTick();
    try {
      const res = await fetch("/api/feature-flags", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: flag.key, enabled: !flag.enabled }),
      });
      const data = await res.json();
      if (res.ok) {
        setFlags((prev) => prev.map((f) => (f.key === flag.key ? data.data : f)));
        playSuccessChime();
        showToast("success", data.message || "وضعیت قابلیت تغییر کرد");
      } else {
        showToast("error", data.message || "خطا در به‌روزرسانی");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setUpdating(null);
    }
  };

  const updateRollout = async (flag: FeatureFlag, value: number) => {
    setFlags((prev) => prev.map((f) => (f.key === flag.key ? { ...f, rolloutPercent: value } : f)));
    await fetch("/api/feature-flags", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: flag.key, rolloutPercent: value }),
    }).catch(() => showToast("error", "خطا در ذخیره درصد انتشار"));
  };

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col font-sans">
      <ToastContainer />
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-[#050507]/80 backdrop-blur-xl">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link href="/admin/dashboard" className="flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors">
              <ArrowRight size={16} />
              <span>پنل مدیریت</span>
            </Link>
            <span className="text-zinc-700">|</span>
            <h1 className="font-bold text-sm text-white">مدیریت قابلیت‌ها و پرچم‌های انتشار (Feature Flags)</h1>
          </div>
          <Button variant="outline" size="sm" className="text-xs border-zinc-800" onClick={load} loading={loading}>
            <RefreshCcw size={13} className="ml-1" />
            به‌روزرسانی
          </Button>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6 flex-1 w-full">
        <div className="bg-gradient-to-r from-blue-950/40 via-zinc-900/60 to-blue-950/40 border border-blue-500/20 rounded-3xl p-5">
          <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
            <strong className="text-white font-bold">پرچم‌های قابلیت (Feature Flags):</strong> امکان فعال، غیرفعال یا انتشار تدریجی قابلیت‌های حساس پلتفرم را بدون دیپلوی مجدد کد فراهم می‌سازد.
          </p>
        </div>

        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-28 w-full rounded-3xl bg-zinc-900/60" />
            ))}
          </div>
        ) : (
          <div className="space-y-3">
            {flags.map((flag) => (
              <div key={flag.key} className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-5 hover:border-blue-500/40 transition-all card-lift">
                <div className="flex items-start justify-between gap-4 mb-4">
                  <div className="flex items-start gap-3.5 flex-1 min-w-0">
                    <div className={`w-10 h-10 rounded-2xl flex items-center justify-center border shrink-0 ${
                      flag.enabled ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-400" : "bg-zinc-950 border-zinc-800 text-zinc-600"
                    }`}>
                      <ToggleLeft size={20} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <h3 className="font-bold text-sm text-white">{flag.description}</h3>
                        <Badge variant={flag.enabled ? "success" : "default"} size="sm">
                          {flag.enabled ? "فعال در سیستم" : "غیرفعال"}
                        </Badge>
                      </div>
                      <div className="text-[10px] text-zinc-400" dir="ltr">{flag.key}</div>
                      <p className="text-[10px] text-zinc-500 mt-1">
                        آخرین تغییر: {formatJalaliDateTime(flag.updatedAt)}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => toggle(flag)}
                    disabled={updating === flag.key}
                    aria-label={`تغییر وضعیت ${flag.description}`}
                    className={`relative w-12 h-6 rounded-full transition-colors shrink-0 disabled:opacity-50 cursor-pointer ${
                      flag.enabled ? "bg-emerald-600" : "bg-zinc-800"
                    }`}
                  >
                    <span
                      className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all ${
                        flag.enabled ? "right-1" : "right-7"
                      }`}
                    />
                  </button>
                </div>

                <div className="pt-3 border-t border-zinc-800/80">
                  <div className="flex items-center justify-between mb-1.5 text-xs">
                    <span className="text-zinc-400">درصد انتشار تدریجی برای کاربران:</span>
                    <span className="font-bold text-blue-400">
                      {flag.rolloutPercent.toLocaleString("fa-IR")}٪
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label={`درصد انتشار ${flag.key}`}
                    min={0}
                    max={100}
                    step={5}
                    value={flag.rolloutPercent}
                    onChange={(e) => updateRollout(flag, Number(e.target.value))}
                    disabled={!flag.enabled}
                    className="w-full accent-blue-500 disabled:opacity-30 cursor-pointer"
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
