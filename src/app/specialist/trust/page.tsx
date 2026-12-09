"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { authHeaders } from "@/components/auth/session";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { KarixoBrandLink } from "@/components/ui/KarixoLogo";
import { ShieldCheck, Award, Clock, Star, CheckCircle, AlertTriangle, Briefcase, TrendingUp, ArrowRight } from "lucide-react";
import { formatJalaliDate } from "@/core/utils/jalali";
import { playClickTick } from "@/core/sound/soundEngine";
import { deriveIdentityState, identityStateBadgeVariant, identityStateLabelFa } from "@/core/trust/identityStatus";

interface TrustData {
  trustScore: number;
  trustLevel: string;
  trustLabelFa: string;
  verificationStatus: string;
  identityState: string;
  identityDocuments: Record<string, string>;
  verificationLevel: string;
  verificationLevelLabel: string;
  verificationLevelProgress: number;
  verificationRequirements: { label: string; done: boolean }[];
  profileCompletionScore: number;
  accountAgeDays: number;
  lastVerificationAt?: string;
  badges: { type: string; labelFa: string; isEarned: boolean; earnedAt?: string }[];
  stats: {
    completedJobs: number;
    completedBookings: number;
    totalReviews: number;
    rating: number;
    cancelledJobs: number;
    noShowCount: number;
    avgResponseMinutes: number;
    trustScore: number;
    bookingReliabilityScore: number;
  };
  recentEvents: { id: string; eventType: string; titleFa: string; createdAt: string; isPublic: boolean }[];
  restrictions?: { isLimited: boolean; isDisabled: boolean; reason?: string };
  factors?: Record<string, { value: number; weight: number; contribution: number; descriptionFa: string }>;
  explanations?: string[];
}

function identityStatusUi(status: string) {
  if (status === "not_submitted") return { label: "بارگذاری نشده", variant: "default" as const };
  const state = deriveIdentityState(status);
  return { label: identityStateLabelFa(state), variant: identityStateBadgeVariant(state) };
}

export default function SpecialistTrustCenter() {
  const [data, setData] = useState<TrustData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/specialists/me/trust", { headers: authHeaders() });
        const json = await res.json();
        if (json.success) setData(json.data);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#050507] text-white flex items-center justify-center text-xs text-zinc-400">
        در حال استعلام و محاسبه شاخص اعتماد متخصص...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-[#050507] text-white flex items-center justify-center flex-col gap-4">
        <p className="text-zinc-400">داده‌ای یافت نشد</p>
        <Link href="/specialist/dashboard">
          <Button variant="outline" className="border-zinc-800">بازگشت به داشبورد</Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col font-sans">
      <header className="bg-[#050507]/80 backdrop-blur-xl border-b border-zinc-800/80 sticky top-0 z-30">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <KarixoBrandLink size={28} />
            <Link href="/specialist/dashboard" className="flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors">
              <ArrowRight size={16} />
              <span>بازگشت به میز کار</span>
            </Link>
          </div>
          <div className="flex items-center gap-2 font-bold text-sm text-white">
            <ShieldCheck size={16} className="text-emerald-400" />
            <span>مرکز اعتبار و شفافیت متخصص (Trust Center)</span>
          </div>
          <div className="w-16" />
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6 flex-1 w-full min-w-0">
        {/* Trust Score Hero */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-gradient-to-br from-blue-950/40 via-zinc-900/80 to-zinc-950 border border-blue-500/30 rounded-3xl p-6 text-center card-lift">
            <div className="text-4xl font-black text-white mb-1">{data.trustScore}</div>
            <div className="text-xs text-zinc-400">امتیاز اعتماد کل (از ۱۰۰)</div>
            <div className="mt-3">
              <Badge variant={data.trustLevel === "TRUSTED" ? "success" : data.trustLevel === "RELIABLE" ? "info" : "warning"} size="sm">
                سطح {data.trustLabelFa}
              </Badge>
            </div>
            <p className="text-[10px] text-zinc-300 font-bold mt-2 flex items-center justify-center gap-1">
              <ShieldCheck size={12} />
              <span>سطح احراز: {data.verificationLevelLabel} — {data.verificationLevelProgress}٪</span>
            </p>
          </div>

          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 card-lift space-y-2 text-xs">
            <h3 className="font-bold text-white text-sm mb-3">سطح احراز هویت و مدارک</h3>
            <div className="flex justify-between py-1 border-b border-zinc-800/60">
              <span className="text-zinc-400">وضعیت احراز:</span>
              <Badge variant={identityStatusUi(data.identityState).variant} size="sm">
                {identityStatusUi(data.identityState).label}
              </Badge>
            </div>
            {([ ["کارت ملی", data.identityDocuments.nationalCard], ["عکس سلفی", data.identityDocuments.selfie] ] as const).map(([label, status]) => (
              <div key={label} className="flex justify-between gap-3 py-1 border-b border-zinc-800/60">
                <span className="text-zinc-400">{label}:</span>
                <span className={identityStatusUi(status).variant === "success" ? "text-emerald-300" : "text-zinc-300"}>
                  {identityStatusUi(status).label}
                </span>
              </div>
            ))}
            <div className="flex justify-between py-1 border-b border-zinc-800/60">
              <span className="text-zinc-400">تکمیل پروفایل:</span>
              <span className="font-bold text-white">{data.profileCompletionScore}٪</span>
            </div>
            <div className="flex justify-between py-1 border-b border-zinc-800/60">
              <span className="text-zinc-400">قدمت حساب:</span>
              <span className="text-zinc-300">{data.accountAgeDays.toLocaleString("fa-IR")} روز</span>
            </div>
          </div>

          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 card-lift space-y-2 text-xs">
            <h3 className="font-bold text-white text-sm mb-3">وضعیت دسترسی و ظرفیت</h3>
            <div className={`flex items-center gap-2 font-bold py-1 ${data.restrictions?.isDisabled || data.restrictions?.isLimited ? "text-amber-300" : "text-emerald-400"}`}>
              {data.restrictions?.isDisabled || data.restrictions?.isLimited
                ? <AlertTriangle size={15} />
                : <CheckCircle size={15} />}
              <span>{data.restrictions?.isDisabled ? "رزروها غیرفعال است" : data.restrictions?.isLimited ? "ظرفیت رزرو محدود است" : "محدودیت رزرو ثبت نشده است"}</span>
            </div>
            {data.restrictions?.reason && (
              <p className="text-[11px] text-zinc-400 leading-relaxed">دلیل ثبت‌شده: {data.restrictions.reason}</p>
            )}
            <p className="text-[11px] text-zinc-400 leading-relaxed pt-2">
              امتیاز اعتماد از شاخص‌های عملکرد و داده‌های ثبت‌شده محاسبه می‌شود؛ نتیجهٔ احراز هویت جداگانه در بالا نمایش داده شده است.
            </p>
          </div>
        </div>

        {/* Badges */}
        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
          <h2 className="font-bold text-sm text-white mb-4 flex items-center gap-2">
            <Award size={18} className="text-amber-400" />
            <span>نشان‌های افتخار و تایید صلاحیت کسب‌شده</span>
          </h2>
          <div className="flex flex-wrap gap-2">
            {data.badges.filter(b => b.isEarned).map(b => (
              <Badge key={b.type} variant="success" size="sm" className="px-3 py-1.5 font-bold">
                <CheckCircle size={12} className="ml-1.5" />
                {b.labelFa}
              </Badge>
            ))}
            {data.badges.filter(b => !b.isEarned).length > 0 && (
              <span className="text-xs text-zinc-400 mr-2 flex items-center">
                + {data.badges.filter(b => !b.isEarned).length.toLocaleString("fa-IR")} نشان در انتظار دستیابی
              </span>
            )}
          </div>
        </div>

        {/* Performance stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-4 text-center card-lift">
            <Briefcase size={18} className="mx-auto text-blue-400 mb-1.5" />
            <div className="font-bold text-base text-white">{data.stats.completedJobs.toLocaleString("fa-IR")}</div>
            <div className="text-[11px] text-zinc-400 mt-0.5">پروژه موفق</div>
          </div>
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-4 text-center card-lift">
            <Clock size={18} className="mx-auto text-cyan-400 mb-1.5" />
            <div className="font-bold text-base text-white">{data.stats.completedBookings.toLocaleString("fa-IR")}</div>
            <div className="text-[11px] text-zinc-400 mt-0.5">رزرو آنلاین موفق</div>
          </div>
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-4 text-center card-lift">
            <Star size={18} className="mx-auto text-amber-400 mb-1.5" />
            <div className="font-bold text-base text-white">{Number(data.stats.rating).toLocaleString("fa-IR", { maximumFractionDigits: 1 })}</div>
            <div className="text-[11px] text-zinc-400 mt-0.5">از {data.stats.totalReviews.toLocaleString("fa-IR")} نظر</div>
          </div>
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-4 text-center card-lift">
            <TrendingUp size={18} className="mx-auto text-emerald-400 mb-1.5" />
            <div className="font-bold text-base text-white">{data.stats.bookingReliabilityScore}</div>
            <div className="text-[11px] text-zinc-400 mt-0.5">ضریب پایبندی به تعهد</div>
          </div>
        </div>

        {/* Reputation Timeline */}
        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
          <h2 className="font-bold text-sm text-white mb-4">تاریخچه و وقایع ثبت‌شده در پرونده اعتبار (Reputation Timeline)</h2>
          {data.recentEvents.length === 0 ? (
            <div className="text-xs text-zinc-400 text-center py-4">رویدادی ثبت نشده است.</div>
          ) : (
            <div className="space-y-3">
              {data.recentEvents.map(ev => (
                <div key={ev.id} className="flex items-center justify-between gap-3 text-xs border-b border-zinc-800/60 pb-2.5 last:border-0">
                  <div className="flex items-center gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    <span className="font-bold text-zinc-200">{ev.titleFa}</span>
                  </div>
                  <div className="text-[10px] text-zinc-400">{formatJalaliDate(ev.createdAt)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
