"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { ArrowRight, Check, X, Star, Award, Clock, Briefcase, Scale, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Avatar } from "@/components/ui/Avatar";
import { EmptyState } from "@/components/ui/EmptyState";
import { formatToman } from "@/core/utils/jalali";

interface Specialist {
  id: string;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
  rating: number;
  totalReviews: number;
  completedJobs: number;
  skills: string[];
  provinceName: string;
  isVerified: boolean;
  experienceYears: number;
  responseTimeMinutes: number;
  basePrice: number;
}

function mapApiSpecialist(s: {
  id: string;
  name: string;
  avatarUrl?: string | null;
  rating?: number | null;
  totalReviews?: number;
  completedJobs?: number;
  skills?: string[];
  isVerified?: boolean;
  experienceYears?: number | null;
  responseTimeMinutes?: number | null;
  startingPrice?: number | null;
}): Specialist {
  const parts = (s.name || "متخصص").split(" ");
  return {
    id: s.id,
    firstName: parts[0] || "متخصص",
    lastName: parts.slice(1).join(" "),
    avatarUrl: s.avatarUrl ?? null,
    rating: Number(s.rating ?? 0),
    totalReviews: Number(s.totalReviews ?? 0),
    completedJobs: Number(s.completedJobs ?? 0),
    skills: s.skills ?? [],
    provinceName: "—",
    isVerified: Boolean(s.isVerified),
    experienceYears: Number(s.experienceYears ?? 0),
    responseTimeMinutes: Number(s.responseTimeMinutes ?? 0),
    basePrice: Number(s.startingPrice ?? 0),
  };
}

export default function CompareSpecialistsPage() {
  const [selected, setSelected] = useState<string[]>([]);
  const [specialists, setSpecialists] = useState<Specialist[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch("/api/explore/specialists")
      .then((r) => r.json())
      .then((d) => {
        if (active && d.success) setSpecialists((d.data.items || []).map(mapApiSpecialist));
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      if (prev.includes(id)) return prev.filter((s) => s !== id);
      if (prev.length >= 3) return prev;
      return [...prev, id];
    });
  };

  const selectedSpecialists = specialists.filter((s) => selected.includes(s.id));

  return (
    <div className="min-h-screen bg-[#050507] text-white pb-20 font-sans">
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-[#050507]/80 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link href="/specialists" className="flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors">
            <ArrowRight size={16} />
            <span>بازگشت به فهرست متخصصین</span>
          </Link>
          <div className="flex items-center gap-2 font-bold text-sm text-white">
            <Scale size={16} className="text-blue-400" />
            <span>مقایسه هوشمند متخصصان</span>
          </div>
          <div className="w-16" />
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
        {/* Selection Area */}
        <section>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base sm:text-lg font-bold text-white">
              انتخاب متخصصین برای مقایسه (حداکثر ۳ نفر)
            </h2>
            <span className="text-xs text-zinc-400 font-medium">
              {selected.length} از ۳ متخصص انتخاب شده
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {loading && (
              <p className="text-xs text-zinc-500 sm:col-span-2 lg:col-span-4">در حال بارگذاری متخصصین...</p>
            )}
            {!loading && specialists.length === 0 && (
              <p className="text-xs text-zinc-500 sm:col-span-2 lg:col-span-4">
                متخصصی برای مقایسه یافت نشد.
              </p>
            )}
            {specialists.map((spc) => {
              const isSel = selected.includes(spc.id);
              return (
                <button
                  key={spc.id}
                  onClick={() => toggleSelect(spc.id)}
                  className={`bg-zinc-900/60 border rounded-3xl p-5 text-right transition-all cursor-pointer card-lift ${
                    isSel
                      ? "border-blue-500 bg-blue-950/20 ring-2 ring-blue-500/30"
                      : "border-zinc-800/80 hover:border-zinc-700"
                  }`}
                >
                  <div className="flex items-center justify-between mb-3">
                    <Avatar src={spc.avatarUrl} alt={`${spc.firstName} ${spc.lastName}`} size="md" />
                    {isSel ? (
                      <div className="w-6 h-6 rounded-full bg-blue-600 flex items-center justify-center text-white">
                        <Check size={14} />
                      </div>
                    ) : (
                      <div className="w-6 h-6 rounded-full border-2 border-zinc-700" />
                    )}
                  </div>
                  <h3 className="font-bold text-sm text-white mb-1">{spc.firstName} {spc.lastName}</h3>
                  <div className="flex items-center gap-1 text-xs text-amber-400 mb-2 font-bold">
                    <Star size={11} className="fill-amber-400" />
                    {spc.rating.toFixed(1)} ({spc.totalReviews.toLocaleString("fa-IR")} نظر)
                  </div>
                  <Badge variant={spc.isVerified ? "success" : "default"} size="sm">
                    {spc.isVerified ? "احراز شده" : "در انتظار"}
                  </Badge>
                </button>
              );
            })}
          </div>
        </section>

        {/* Comparison Table */}
        {selectedSpecialists.length >= 2 ? (
          <section>
            <h2 className="text-base sm:text-lg font-bold text-white mb-4">جدول مقایسه رودررو</h2>
            <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl overflow-hidden shadow-2xl">
              <table className="w-full text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-zinc-800 bg-zinc-950/80 text-zinc-400">
                    <th className="text-right px-5 py-4 font-bold">ویژگی و شاخص</th>
                    {selectedSpecialists.map((spc) => (
                      <th key={spc.id} className="px-5 py-4 text-center">
                        <div className="flex flex-col items-center gap-2">
                          <Avatar src={spc.avatarUrl} alt={`${spc.firstName} ${spc.lastName}`} size="md" className="border-2 border-blue-500/30" />
                          <span className="font-bold text-white text-sm">{spc.firstName} {spc.lastName}</span>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[
                    {
                      label: "امتیاز رضایت مشتریان",
                      render: (s: Specialist) => (
                        <span className="flex items-center gap-1 justify-center text-amber-400 font-bold">
                          <Star size={13} className="fill-amber-400" />
                          {s.rating.toFixed(1)}
                        </span>
                      ),
                    },
                    {
                      label: "تعداد کل پروژه‌های موفق",
                      render: (s: Specialist) => (
                        <span className="text-zinc-200 font-bold">{s.completedJobs.toLocaleString("fa-IR")} پروژه</span>
                      ),
                    },
                    {
                      label: "سابقه کاری و تجربه",
                      render: (s: Specialist) => `${(s.experienceYears ?? 3).toLocaleString("fa-IR")} سال سابقه رسمی`,
                    },
                    {
                      label: "میانگین زمان پاسخگویی",
                      render: (s: Specialist) => `~ ${(s.responseTimeMinutes ?? 15).toLocaleString("fa-IR")} دقیقه`,
                    },
                    {
                      label: "شروع قیمت پایه",
                      render: (s: Specialist) => (
                        <span className="font-bold text-emerald-400">{formatToman(s.basePrice || 450000)}</span>
                      ),
                    },
                    {
                      label: "وضعیت احراز هویت",
                      render: (s: Specialist) =>
                        s.isVerified ? (
                          <span className="inline-flex items-center gap-1 text-emerald-400 font-bold">
                            <ShieldCheck size={14} />
                            تایید هویت کامل
                          </span>
                        ) : (
                          <span className="text-zinc-500">در حال بررسی</span>
                        ),
                    },
                    {
                      label: "مهارت‌ها و حوزه‌های کاری",
                      render: (s: Specialist) => (
                        <div className="flex flex-wrap gap-1 justify-center">
                          {s.skills.slice(0, 3).map((skill) => (
                            <Badge key={skill} variant="info" size="sm">
                              {skill}
                            </Badge>
                          ))}
                        </div>
                      ),
                    },
                    {
                      label: "اقدام مستقیم",
                      render: (s: Specialist) => (
                        <Link href={`/client/create-request?specialist=${s.id}`}>
                          <Button size="sm" className="bg-blue-600 hover:bg-blue-500 font-bold rounded-xl text-xs">
                            درخواست از این متخصص
                          </Button>
                        </Link>
                      ),
                    },
                  ].map((row) => (
                    <tr key={row.label} className="border-b border-zinc-800/60 hover:bg-zinc-900/80 transition-colors">
                      <td className="px-5 py-4 font-bold text-zinc-300">{row.label}</td>
                      {selectedSpecialists.map((spc) => (
                        <td key={spc.id} className="px-5 py-4 text-center">
                          {row.render(spc)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : (
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-10 text-center">
            <EmptyState
              icon="📊"
              title="حداقل ۲ متخصص را انتخاب کنید"
              description="روی کارت متخصصان بالا کلیک کنید تا جدول مقایسه رودرروی آن‌ها به همراه تعرفه و سوابق تشکیل شود."
            />
          </div>
        )}
      </main>
    </div>
  );
}
