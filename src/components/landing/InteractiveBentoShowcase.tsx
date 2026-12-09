"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Search,
  ArrowLeft,
  Star,
  ShieldCheck,
  TrendingUp,
  Compass,
  Award,
} from "lucide-react";
import { Button } from "@/components/ui/Button";

export interface FeaturedLandingCategory {
  slug: string;
  name: string;
  icon: string;
  subcategoryCount: number;
}

interface SpecialistItem {
  id: string;
  name: string;
  rating: string;
  reviews: number;
  jobs: number;
  bio: string;
  skill: string;
}

interface SpecialistApiItem {
  id: string;
  name: string;
  rating: number | null;
  totalReviews: number;
  completedJobs: number;
  bio: string | null;
  skills: string[];
}

/**
 * Defer the live DB-backed request until this below-the-fold section is near
 * the viewport. No fabricated specialist fallback is rendered when data is
 * unavailable; failures and empty results are reported plainly.
 */
export function InteractiveBentoShowcase({ categories }: { categories: FeaturedLandingCategory[] }) {
  const router = useRouter();
  const sectionRef = useRef<HTMLElement>(null);
  const [specialists, setSpecialists] = useState<SpecialistItem[]>([]);
  const [loadingSpecialists, setLoadingSpecialists] = useState(true);
  const [specialistLoadError, setSpecialistLoadError] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;

    const controller = new AbortController();
    let cancelled = false;
    let requested = false;

    const loadFeatured = async () => {
      if (requested) return;
      requested = true;
      try {
        const response = await fetch("/api/explore/specialists", {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("SPECIALIST_LIST_UNAVAILABLE");
        const result = await response.json();
        const items: unknown = result?.data?.items;
        if (cancelled) return;
        if (!Array.isArray(items)) throw new Error("INVALID_SPECIALIST_LIST");

        const mapped = (items as SpecialistApiItem[]).map((specialist) => ({
          id: specialist.id,
          name: specialist.name,
          rating: specialist.rating == null
            ? "—"
            : specialist.rating.toLocaleString("fa-IR", { maximumFractionDigits: 1 }),
          reviews: specialist.totalReviews,
          jobs: specialist.completedJobs,
          bio: specialist.bio ?? "",
          skill: specialist.skills?.[0] ?? "",
        }));
        setSpecialists(mapped);
      } catch {
        if (!cancelled) setSpecialistLoadError(true);
      } finally {
        if (!cancelled) setLoadingSpecialists(false);
      }
    };

    if (typeof IntersectionObserver === "undefined") {
      void loadFeatured();
      return () => {
        cancelled = true;
        controller.abort();
      };
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        void loadFeatured();
      },
      { rootMargin: "600px 0px" }
    );
    observer.observe(section);

    return () => {
      cancelled = true;
      controller.abort();
      observer.disconnect();
    };
  }, []);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      router.push(`/explore?q=${encodeURIComponent(searchQuery.trim())}`);
    } else {
      router.push("/explore");
    }
  };

  const featuredCategories = categories.slice(0, 8);

  return (
    <section
      ref={sectionRef}
      id="home-featured-specialists"
      className="relative mx-auto max-w-7xl overflow-x-clip px-4 py-24 sm:px-6 lg:overflow-x-visible lg:px-8"
    >
      {/* Background ambient lighting */}
      <div className="absolute top-1/3 right-10 w-96 h-96 bg-blue-600/10 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-10 left-10 w-80 h-80 bg-cyan-500/10 rounded-full blur-3xl pointer-events-none" />

      {/* Section Header with Big Display Typography */}
      <div className="text-center sm:text-right mb-16">
        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-blue-500/10 border border-blue-500/20 text-xs font-medium text-blue-400 mb-4">
          <Compass size={14} />
          <span>کاوش در بازار خدمات کاریکسو</span>
        </div>
        <h2 className="text-3xl sm:text-5xl font-black text-white tracking-tight leading-tight">
          همه خدمات و متخصصان، <br className="hidden sm:block" />
          <span className="bg-gradient-to-l from-blue-400 via-cyan-300 to-white bg-clip-text text-transparent">
            در یک پلتفرم یکپارچه و امن
          </span>
        </h2>
        <p className="text-zinc-400 text-sm sm:text-base mt-4 max-w-2xl leading-relaxed">
          دسترسی مستقیم به دسته‌بندی‌های برتر بازار کاریکسو با شفافیت کامل قیمت‌ها،
          سابقه متخصصان و پیگیری شفاف پرداخت و تسویه معامله.
        </p>
      </div>

      {/* Futuristic Search & Action Bar */}
      <form
        onSubmit={handleSearchSubmit}
        className="mb-16 bg-zinc-900/80 border border-zinc-800 focus-within:border-blue-500/60 focus-within:ring-4 focus-within:ring-blue-500/10 rounded-3xl p-2.5 sm:p-3 shadow-2xl backdrop-blur-xl transition-all"
      >
        <div className="flex flex-col sm:flex-row items-center gap-3">
          <div className="flex items-center gap-3 flex-1 w-full px-3">
            <Search className="text-zinc-400 shrink-0" size={22} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="جستجوی خدمت یا تخصص (مثال: تعمیر پکیج، برنامه‌نویسی، نظافت...)"
              className="w-full bg-transparent text-white placeholder:text-zinc-400 text-sm sm:text-base outline-none py-2"
            aria-label="جستجوی خدمت یا تخصص (مثال: تعمیر پکیج، برنامه‌نویسی، نظافت...)" />
          </div>
          <Button
            type="submit"
            className="w-full sm:w-auto cta-shine rounded-2xl bg-blue-600 hover:bg-blue-500 text-white font-bold px-8 py-3.5 shadow-lg shadow-blue-600/30"
          >
            جستجو در بازار
            <ArrowLeft size={18} className="mr-2" />
          </Button>
        </div>
      </form>

      {/* Bento Grid: Categories & Top Talents */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Interactive Categories (8 cols) */}
        <div className="lg:col-span-8 space-y-6">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <TrendingUp size={18} className="text-blue-400" />
              <span>دسته‌بندی‌های برگزیده خدمات</span>
            </h3>
            <Link
              href="/explore"
              className="text-xs text-blue-400 hover:text-blue-300 transition-colors flex items-center gap-1 font-bold"
            >
              مشاهده همه دسته‌ها ←
            </Link>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            {featuredCategories.map((cat) => (
              <Link
                key={cat.slug}
                href={`/services/${cat.slug}`}
                className="group relative bg-zinc-900/60 hover:bg-zinc-800/80 border border-zinc-800/80 hover:border-blue-500/40 rounded-2xl p-4 transition-all duration-300 card-lift"
              >
                <div className="text-3xl mb-2 group-hover:scale-110 transition-transform">
                  {cat.icon}
                </div>
                <div className="font-bold text-sm text-zinc-200 group-hover:text-white transition-colors">
                  {cat.name}
                </div>
                <div className="text-[11px] text-zinc-400 mt-1 font-medium">
                  {cat.subcategoryCount.toLocaleString("fa-IR")} زیردسته
                </div>
                <div className="absolute bottom-2 left-2 opacity-0 group-hover:opacity-100 transition-opacity text-blue-400">
                  <ArrowLeft size={14} />
                </div>
              </Link>
            ))}
          </div>

          {/* Value Proposition Hero Banner inside Bento */}
          <div className="relative bg-gradient-to-r from-blue-950/40 via-zinc-900/70 to-zinc-950 border border-blue-500/30 rounded-3xl p-6 sm:p-8 overflow-hidden">
            <div className="relative z-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-xs font-bold text-cyan-400 mb-2">
                  <ShieldCheck size={16} />
                  <span>شفافیت مالی معامله</span>
                </div>
                <h4 className="text-xl sm:text-2xl font-black text-white mb-2">
                  پیگیری شفاف وضعیت مالی
                </h4>
                <p className="text-xs sm:text-sm text-zinc-400 max-w-lg leading-relaxed">
                  پرداخت، قرارداد و وضعیت مالی معامله در کاریکسو شفاف و قابل پیگیری است.
                  بازگشت وجه و اختلاف طبق سیاست قرارداد بررسی می‌شود.
                </p>
              </div>

              <Link href="/client/create-request" className="shrink-0">
                <Button className="rounded-xl bg-cyan-700 hover:bg-cyan-600 text-white font-bold text-xs px-5 py-2.5">
                  ثبت درخواست خدمت
                </Button>
              </Link>
            </div>
          </div>
        </div>

        {/* Right Column: Featured Specialist Spotlight (4 cols) */}
        <div className="lg:col-span-4 bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Award size={18} className="text-amber-400" />
                <span>متخصصان فعال</span>
              </h3>
              <span className="text-[11px] font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
                احراز هویت‌شده
              </span>
            </div>

            <div className="space-y-3">
              {loadingSpecialists && (
                <p className="rounded-2xl border border-zinc-800 p-4 text-xs text-zinc-400" aria-live="polite">
                  در حال دریافت فهرست متخصصان…
                </p>
              )}
              {!loadingSpecialists && specialistLoadError && (
                <p className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4 text-xs text-zinc-300" role="status">
                  اطلاعات متخصصان فعلاً در دسترس نیست؛ دادهٔ نمونه نمایش داده نمی‌شود.
                </p>
              )}
              {!loadingSpecialists && !specialistLoadError && specialists.length === 0 && (
                <p className="rounded-2xl border border-zinc-800 p-4 text-xs text-zinc-400" role="status">
                  هنوز متخصص فعالی برای نمایش در این بخش وجود ندارد.
                </p>
              )}
              {specialists.slice(0, 3).map((sp) => (
                <Link
                  key={sp.id}
                  href={`/specialists/${sp.id}`}
                  className="block bg-zinc-950/60 hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-700 rounded-2xl p-3.5 transition-all group"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-blue-600/20 text-blue-400 font-black flex items-center justify-center text-sm border border-blue-500/30">
                      {sp.name[0]}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between">
                        <h5 className="text-sm font-bold text-white truncate group-hover:text-blue-400 transition-colors">
                          {sp.name}
                        </h5>
                        <div className="flex items-center gap-1 text-xs text-amber-400 font-bold">
                          <Star size={12} className="fill-amber-400" />
                          <span>{sp.rating === "—" ? "بدون امتیاز" : sp.rating}</span>
                        </div>
                      </div>
                      <p className="text-xs text-zinc-400 truncate mt-0.5">
                        {sp.bio || "بیوگرافی ثبت نشده"}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-medium text-zinc-400 mt-2.5 pt-2 border-t border-zinc-800/60">
                    <span>{sp.reviews.toLocaleString("fa-IR")} نظر • {sp.jobs.toLocaleString("fa-IR")} پروژه ثبت‌شده</span>
                    <span className="text-blue-400">{sp.skill || "خدمت تخصصی"}</span>
                  </div>
                </Link>
              ))}
            </div>
          </div>

          <Link href="/explore" className="mt-4 block">
            <Button
              variant="outline"
              className="w-full rounded-xl border-zinc-800 hover:bg-zinc-800 text-zinc-300 text-xs font-bold"
            >
              مشاهده تمامی متخصصین فعال ←
            </Button>
          </Link>
        </div>
      </div>
    </section>
  );
}
export default InteractiveBentoShowcase;
