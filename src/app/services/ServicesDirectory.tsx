"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import {
  Search,
  Layers,
  ChevronLeft,
  ShieldCheck,
  Zap,
  ArrowLeft,
  CheckCircle2,
} from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { Badge } from "@/components/ui/Badge";
import { playClickTick } from "@/core/sound/soundEngine";

/** Plain (client-safe) projection of the DB catalog tree for this directory. */
export interface ServicesDirectoryCategory {
  slug: string;
  name: string;
  icon: string | null;
  keywords: string[];
  subcategories: {
    slug: string;
    name: string;
    keywords: string[];
    specialties: { slug: string; name: string; keywords: string[] }[];
  }[];
}

export default function ServicesListPage({
  categories,
  totalSpecialtiesCount,
}: {
  categories: ServicesDirectoryCategory[];
  totalSpecialtiesCount: number;
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategorySlug, setSelectedCategorySlug] = useState<string>("all");

  // Filtered categories and specialties based on search
  const filteredCategories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return categories.filter((cat) => {
      if (selectedCategorySlug !== "all" && cat.slug !== selectedCategorySlug) {
        return false;
      }
      if (!q) return true;
      const matchCatName = cat.name.toLowerCase().includes(q);
      const matchCatKeywords = (cat.keywords || []).some((k) => k.toLowerCase().includes(q));
      const matchSub = cat.subcategories.some(
        (sub) =>
          sub.name.toLowerCase().includes(q) ||
          sub.specialties.some(
            (sp) =>
              sp.name.toLowerCase().includes(q) ||
              (sp.keywords || []).some((k) => k.toLowerCase().includes(q))
          )
      );
      return matchCatName || matchCatKeywords || matchSub;
    });
  }, [searchQuery, selectedCategorySlug, categories]);

  return (
    <div className="flex min-h-screen flex-col bg-bg text-text">
      <Navbar />

      {/* Hero Header Section */}
      <section className="relative overflow-hidden border-b border-border bg-gradient-to-b from-accent/10 to-transparent py-14">
        <div className="pointer-events-none absolute top-0 right-1/4 h-96 w-96 rounded-full bg-accent/10 blur-3xl" />
        <div className="pointer-events-none absolute bottom-0 left-1/4 h-80 w-80 rounded-full bg-info/10 blur-3xl" />

        <div className="max-w-7xl mx-auto px-4 sm:px-6 relative z-10">
          <nav aria-label="breadcrumb" className="mb-5 flex items-center gap-2 text-xs font-medium text-text-muted">
            <Link href="/" className="transition-colors hover:text-text">خانه</Link>
            <span>/</span>
            <span className="font-bold text-accent">دسته‌بندی جامع خدمات</span>
          </nav>

          <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-accent/20 bg-accent/10 px-3 py-1 text-xs font-bold text-accent">
            <Layers size={14} />
            <span>پوشش کامل ۲۵ دسته‌بندی و بیش از {totalSpecialtiesCount.toLocaleString("fa-IR")} تخصص</span>
          </div>

          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div>
              <h1 className="mb-3 text-3xl font-black tracking-tight text-text sm:text-5xl">
                دایرکتوری خدمات <span className="text-accent">کاریکسو</span>
              </h1>
              <p className="max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-base">
                تمام خدمات تخصصی مورد نیاز برای ساختمان، تاسیسات، خودرو، دیجیتال، زیبایی، آموزش و امور حقوقی با قرارداد شفاف و پرداخت قابل پیگیری.
              </p>
            </div>

            {/* Quick Stats Pill */}
            <div className="flex shrink-0 items-center gap-3 rounded-2xl border border-border bg-surface px-5 py-3">
              <div className="text-right">
                <div className="num-tabular text-xl font-black text-text">{categories.length.toLocaleString("fa-IR")}</div>
                <div className="text-[11px] text-text-muted">دسته‌بندی فعال</div>
              </div>
              <div className="h-8 w-px bg-border" />
              <div className="text-right">
                <div className="num-tabular text-xl font-black text-accent">{totalSpecialtiesCount.toLocaleString("fa-IR")}</div>
                <div className="text-[11px] text-text-muted">زیرخدمت تخصصی</div>
              </div>
            </div>
          </div>

          {/* Search bar inside header */}
          <div className="mt-8 relative max-w-2xl">
            <div className="relative flex items-center">
              <Search className="absolute right-4 text-zinc-500 pointer-events-none" size={18} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="جستجوی سریع بین تمام تخصص‌ها (مثلا: تعمیر پکیج، وکیل ملکی، طراحی سایت، نقاشی ساختمان)..."
                className="w-full bg-zinc-900/90 border border-zinc-800/90 hover:border-zinc-700 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 rounded-2xl py-3.5 pr-11 pl-4 text-sm text-white placeholder:text-zinc-500 transition-all outline-none"
              aria-label="جستجوی سریع بین تمام تخصص‌ها (مثلا: تعمیر پکیج، وکیل ملکی، طراحی سایت، نقاشی ساختمان)" />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="absolute left-3 text-xs text-zinc-400 hover:text-white px-2 py-1 rounded-lg bg-zinc-800"
                >
                  پاک‌سازی
                </button>
              )}
            </div>
          </div>

          {/* Category Filter Chips */}
          <div className="flex items-center gap-2 mt-6 overflow-x-auto pb-2 scrollbar-none">
            <button
              onClick={() => {
                playClickTick();
                setSelectedCategorySlug("all");
              }}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                selectedCategorySlug === "all"
                  ? "bg-accent text-white shadow-lg shadow-accent/20"
                  : "border border-border bg-surface text-text-muted hover:border-border-light hover:text-text"
              }`}
            >
              همه دسته‌ها ({categories.length.toLocaleString("fa-IR")})
            </button>
            {categories.map((cat) => (
              <button
                key={cat.slug}
                onClick={() => {
                  playClickTick();
                  setSelectedCategorySlug(selectedCategorySlug === cat.slug ? "all" : cat.slug);
                }}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                  selectedCategorySlug === cat.slug
                    ? "bg-blue-600 text-white shadow-lg shadow-blue-600/20"
                    : "bg-zinc-900/80 border border-zinc-800 text-zinc-400 hover:text-white hover:border-zinc-700"
                }`}
              >
                <span>{cat.icon}</span>
                <span>{cat.name}</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Main Categories Grid */}
      <main className="flex-1 max-w-7xl mx-auto w-full px-4 sm:px-6 py-10 space-y-8">
        {filteredCategories.length === 0 ? (
          <div className="surface-card p-12 text-center">
            <Search size={40} className="mx-auto mb-3 text-text-faint" />
            <h3 className="mb-1 text-base font-bold text-text">خدمتی با این مشخصات یافت نشد</h3>
            <p className="mx-auto mb-4 max-w-md text-xs text-text-muted">
              عبارت جستجو را تغییر دهید یا مستقیماً از طریق دستیار هوشمند کاریکسو سفارش خود را ثبت کنید.
            </p>
            <button
              onClick={() => {
                setSearchQuery("");
                setSelectedCategorySlug("all");
              }}
              className="cursor-pointer rounded-xl bg-accent px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-accent-hover"
            >
              مشاهده تمام خدمات
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {filteredCategories.map((cat) => {
              const allSpecialtiesInCat = cat.subcategories.flatMap((sub) => sub.specialties);
              return (
                <div
                  key={cat.slug}
                  className="surface-card surface-card-hover flex flex-col justify-between p-6"
                >
                  <div>
                    {/* Header */}
                    <div className="mb-4 flex items-center justify-between border-b border-border pb-4">
                      <div className="flex items-center gap-3.5">
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-border bg-surface-muted text-2xl">
                          {cat.icon}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <h2 className="text-base font-bold text-text">{cat.name}</h2>
                          </div>
                          <p className="mt-0.5 text-xs text-text-muted">
                            {cat.subcategories.length} زیرشاخه • {allSpecialtiesInCat.length} تخصص فعال
                          </p>
                        </div>
                      </div>

                      <Link
                        href={`/services/${cat.slug}`}
                        onClick={playClickTick}
                        className="flex shrink-0 items-center gap-1 rounded-xl border border-accent/20 bg-accent/10 px-3 py-1.5 text-xs font-bold text-accent transition-all hover:bg-accent/20"
                      >
                        <span>صفحه دسته</span>
                        <ChevronLeft size={14} />
                      </Link>
                    </div>

                    {/* Subcategories list & specialties */}
                    <div className="space-y-3.5 mb-4">
                      {cat.subcategories.map((sub) => (
                        <div key={sub.slug} className="rounded-2xl border border-border bg-surface-muted p-3.5">
                          <div className="mb-2 flex items-center justify-between text-xs font-bold text-text-secondary">
                            <span>{sub.name}</span>
                            <span className="text-[10px] text-text-muted">{sub.specialties.length} تخصص</span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {sub.specialties.slice(0, 6).map((sp) => (
                              <Link
                                key={sp.slug}
                                href={`/service/${sp.slug}`}
                                onClick={playClickTick}
                                className="truncate rounded-lg border border-border bg-surface px-2.5 py-1 text-[11px] text-text-secondary transition-all hover:border-accent/40 hover:bg-accent/10 hover:text-text"
                                title={sp.name}
                              >
                                {sp.name}
                              </Link>
                            ))}
                            {sub.specialties.length > 6 && (
                              <Link
                                href={`/services/${cat.slug}`}
                                className="rounded-lg bg-surface px-2 py-1 text-[10px] text-accent-bright transition-colors hover:text-white"
                              >
                                +{sub.specialties.length - 6} مورد دیگر
                              </Link>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Card bottom CTA */}
                  <div className="flex items-center justify-between border-t border-border pt-3 text-xs">
                    <span className="flex items-center gap-1 text-[11px] text-success">
                      <ShieldCheck size={13} />
                      پرداخت محافظت‌شده و قابل پیگیری
                    </span>
                    <Link
                      href={`/client/create-request?category=${cat.slug}`}
                      onClick={playClickTick}
                      className="flex items-center gap-1 font-bold text-accent transition-colors hover:text-accent-hover"
                    >
                      <span>ثبت سفارش در این دسته</span>
                      <ArrowLeft size={13} />
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Guaranteed Trust Banner */}
        <section className="flex flex-col items-center justify-between gap-6 rounded-2xl border border-accent/20 bg-accent/5 p-6 text-center sm:flex-row sm:p-8 sm:text-right">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-success/20 bg-success/10 px-3 py-1 text-xs font-bold text-success">
              <CheckCircle2 size={13} />
              <span>استاندارد کیفیت و شفافیت کاریکسو</span>
            </div>
            <h3 className="text-xl font-bold text-text">خدمت مورد نظر خود را پیدا نکردید؟</h3>
            <p className="max-w-xl text-xs leading-relaxed text-text-muted sm:text-sm">
              با استفاده از ایجنت هوشمند کاریکسو یا فرم ثبت سفارش باز، نیاز خود را به زبان ساده بنویسید تا متخصصین تاییدشده سریعاً برای شما پیشنهاد ارسال کنند.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <Link
              href="/client/create-request"
              onClick={playClickTick}
              className="px-5 py-3 rounded-2xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shadow-lg shadow-blue-600/25 transition-all"
            >
              ثبت درخواست اختصاصی
            </Link>
            <Link
              href="/specialists"
              onClick={playClickTick}
              className="px-4 py-3 rounded-2xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-bold transition-all border border-zinc-700"
            >
              مشاهده متخصصین
            </Link>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
