"use client";

import { useState, useEffect, useMemo, useCallback, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  Search,
  SlidersHorizontal,
  BadgeCheck,
  AlertCircle,
  X,
} from "lucide-react";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { SearchPicker } from "@/components/ui/SearchPicker";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { FavoriteButton } from "@/components/ui/FavoriteButton";
import { SpecialistCard } from "@/components/marketplace/SpecialistCard";
import { useCatalog } from "@/components/catalog/useCatalog";
import { PROVINCES, getCitiesByProvince } from "@/db/geography";
import { useCurrentUser } from "@/core/hooks/useCurrentUser";

interface Specialist {
  id: string;
  fullName: string;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
  bio: string;
  rating: number | null;
  totalReviews: number;
  completedJobs: number;
  skills: string[];
  categoryNames: string[];
  primaryCategoryIcon: string;
  provinceName: string;
  provinceSlug: string;
  cityName: string;
  citySlug: string;
  isVerified: boolean;
  isActive: boolean;
  isAvailable?: boolean;
  experienceYears: number;
  basePrice: number;
  minProjectPrice?: number | null;
  hourlyRate?: number | null;
  trustScore?: number;
}

const RATING_OPTIONS = [
  { id: "", label: "همه امتیازها" },
  { id: "4.5", label: "۴.۵+ ستاره" },
  { id: "4", label: "۴+ ستاره" },
  { id: "3.5", label: "۳.۵+ ستاره" },
  { id: "3", label: "۳+ ستاره" },
];

const EXPERIENCE_OPTIONS = [
  { id: "", label: "هر تجربه‌ای" },
  { id: "1", label: "حداقل ۱ سال" },
  { id: "3", label: "حداقل ۳ سال" },
  { id: "5", label: "حداقل ۵ سال" },
  { id: "10", label: "حداقل ۱۰ سال" },
];

const SORT_OPTIONS = [
  { id: "rating", label: "برترین امتیاز" },
  { id: "jobs", label: "بیشترین پروژه موفق" },
  { id: "reviews", label: "بیشترین نظر" },
  { id: "experience", label: "بیشترین تجربه" },
  { id: "price", label: "کمترین قیمت پایه" },
];

function SpecialistsContent() {
  const searchParams = useSearchParams();
  const { user } = useCurrentUser();

  const [specialists, setSpecialists] = useState<Specialist[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  // Base filters
  const [search, setSearch] = useState(searchParams.get("q") ?? "");
  const [category, setCategory] = useState(searchParams.get("category") ?? "");
  const [subcategory, setSubcategory] = useState(searchParams.get("subcategory") ?? "");
  const [specialty, setSpecialty] = useState(searchParams.get("specialty") ?? "");
  const [province, setProvince] = useState(searchParams.get("province") ?? "");
  const [city, setCity] = useState(searchParams.get("city") ?? "");

  // Extended filters for Customer Marketplace
  const [minRating, setMinRating] = useState(searchParams.get("minRating") ?? "");
  const [minExperience, setMinExperience] = useState(searchParams.get("minExperience") ?? "");
  const [minPrice, setMinPrice] = useState(searchParams.get("minPrice") ?? "");
  const [maxPrice, setMaxPrice] = useState(searchParams.get("maxPrice") ?? "");
  const [availableOnly, setAvailableOnly] = useState(searchParams.get("available") === "true");
  const [sortBy, setSortBy] = useState(searchParams.get("sortBy") ?? "rating");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">(
    (searchParams.get("sortOrder") as any) ?? "desc"
  );
  const [showFilters, setShowFilters] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const pageSize = 12;

  // Live catalog — the DB owns which categories/specialties exist and are
  // active; admin-created entries appear without a deploy.
  const { categories } = useCatalog();

  // Derived options
  const categoryOptions = useMemo(
    () => categories.map((c) => ({ id: c.slug, label: c.name, icon: c.icon ?? undefined })),
    [categories]
  );

  const subcategoryOptions = useMemo(
    () =>
      (categories.find((c) => c.slug === category)?.subcategories ?? []).map((sub) => ({
        id: sub.slug,
        label: sub.name,
      })),
    [categories, category]
  );

  const specialtyOptions = useMemo(() => {
    const cat = categories.find((c) => c.slug === category);
    if (!cat) return [];
    const subs = subcategory
      ? cat.subcategories.filter((s) => s.slug === subcategory)
      : cat.subcategories;
    return subs.flatMap((sub) =>
      sub.specialties.map((sp) => ({ id: sp.slug, label: sp.name, sublabel: sub.name }))
    );
  }, [categories, category, subcategory]);

  const provinceOptions = useMemo(
    () => PROVINCES.map((p) => ({ id: p.slug, label: p.name })),
    []
  );

  const cityOptions = useMemo(
    () =>
      getCitiesByProvince(province).map((c) => ({
        id: c.slug,
        label: c.name,
        sublabel: c.countyName !== c.name ? `شهرستان ${c.countyName}` : undefined,
      })),
    [province]
  );

  const fetchSpecialists = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set("search", search.trim());
      if (category) params.set("category", category);
      if (subcategory) params.set("subcategory", subcategory);
      if (specialty) params.set("specialty", specialty);
      if (province) params.set("province", province);
      if (city) params.set("city", city);
      if (minRating) params.set("minRating", minRating);
      if (minExperience) params.set("minExperience", minExperience);
      if (minPrice) params.set("minPrice", minPrice);
      if (maxPrice) params.set("maxPrice", maxPrice);
      if (availableOnly) params.set("available", "true");
      if (sortBy) params.set("sortBy", sortBy);
      if (sortOrder) params.set("sortOrder", sortOrder);
      params.set("page", String(page));
      params.set("pageSize", String(pageSize));

      const res = await fetch(`/api/specialists?${params}`);
      const data = await res.json();
      if (data.success) {
        // New DB-FIRST contract: data.data = { items, total, page, pageSize, hasMore }
        // Legacy mock contract: data.data = array
        if (Array.isArray(data.data)) {
          setSpecialists(data.data);
          setTotal(data.total ?? data.data.length);
          setHasMore(false);
        } else if (data.data && Array.isArray(data.data.items)) {
          setSpecialists(data.data.items);
          setTotal(data.data.total ?? 0);
          setHasMore(data.data.hasMore ?? false);
        } else if (Array.isArray(data.data?.items)) {
          setSpecialists(data.data.items);
          setTotal(data.data.total ?? 0);
          setHasMore(data.data.hasMore ?? false);
        } else {
          setSpecialists([]);
          setTotal(0);
          setHasMore(false);
        }
      } else setError(true);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [
    search,
    category,
    subcategory,
    specialty,
    province,
    city,
    minRating,
    minExperience,
    minPrice,
    maxPrice,
    availableOnly,
    sortBy,
    sortOrder,
    page,
    pageSize,
  ]);

  // Reset to page 1 when any filter (except page) changes
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPage(1);
  }, [search, category, subcategory, specialty, province, city, minRating, minExperience, minPrice, maxPrice, availableOnly, sortBy, sortOrder]);

  useEffect(() => {
    const timer = setTimeout(fetchSpecialists, 250);
    return () => clearTimeout(timer);
  }, [fetchSpecialists]);

  const hasFilters = Boolean(
    search ||
      category ||
      subcategory ||
      specialty ||
      province ||
      city ||
      minRating ||
      minExperience ||
      minPrice ||
      maxPrice ||
      availableOnly ||
      sortBy !== "rating"
  );

  const resetFilters = () => {
    setSearch("");
    setCategory("");
    setSubcategory("");
    setSpecialty("");
    setProvince("");
    setCity("");
    setMinRating("");
    setMinExperience("");
    setMinPrice("");
    setMaxPrice("");
    setAvailableOnly(false);
    setSortBy("rating");
    setSortOrder("desc");
  };

  const activeFilterCount = [
    search,
    category,
    specialty,
    province,
    city,
    minRating,
    minExperience,
    minPrice,
    maxPrice,
    availableOnly ? "1" : "",
  ].filter(Boolean).length;

  return (
    <div className="min-h-screen flex flex-col bg-bg">
      {/* The H1 + intro are rendered server-side by /specialists/page.tsx so the
          initial HTML is meaningful for crawlers. The H2 below is the
          client-side visual cue that the page has hydrated. */}
      <h2 className="sr-only">فهرست متخصصین</h2>

      <section className="border-b border-border bg-gradient-to-b from-accent/10 to-transparent">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 sm:py-14">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div>
              <p className="text-text-secondary text-sm sm:text-base max-w-2xl leading-relaxed">
                {user?.role === "specialist"
                  ? "شما به عنوان متخصص وارد شده‌اید؛ این بازار نمای مشتری است برای کشف متخصصین. برای فرصت‌های شغلی به بخش فرصت‌ها بروید."
                  : "متخصص مورد نیاز خود را بر اساس مهارت، استان، امتیاز، تجربه و قیمت پیدا کنید. تمامی متخصصین احراز هویت شده هستند."}
              </p>
              {user?.role === "specialist" && (
                <div className="mt-4">
                  <Link href="/specialist/opportunities">
                    <Button size="sm" variant="outline">
                      مشاهده فرصت‌های شغلی برای متخصص
                    </Button>
                  </Link>
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowFilters((v) => !v)}>
                <SlidersHorizontal size={16} />
                فیلترها
                {activeFilterCount > 0 && (
                  <span className="mr-1 w-5 h-5 rounded-full bg-accent text-white text-[10px] flex items-center justify-center">
                    {activeFilterCount.toLocaleString("fa-IR")}
                  </span>
                )}
              </Button>
              {hasFilters && (
                <Button variant="ghost" size="sm" onClick={resetFilters}>
                  <X size={14} />
                  پاک‌سازی
                </Button>
              )}
            </div>
          </div>

          {/* Main search & primary filters */}
          <div className="mt-8 space-y-3">
            <Input
              placeholder="جستجو: مثلا لوله‌کش در شیراز، برقکار تهران..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              icon={<Search size={18} />}
              className="bg-surface"
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <SearchPicker
                options={categoryOptions}
                value={category}
                onChange={(opt) => {
                  setCategory(opt?.id ?? "");
                  setSubcategory("");
                  setSpecialty("");
                }}
                placeholder="همه دسته‌بندی‌ها"
                searchPlaceholder="جستجوی دسته‌بندی..."
                emptyMessage="دسته‌بندی یافت نشد"
              />

              <SearchPicker
                options={subcategoryOptions}
                value={subcategory}
                onChange={(opt) => {
                  setSubcategory(opt?.id ?? "");
                  setSpecialty("");
                }}
                placeholder={category ? "همه زیرشاخه‌ها" : "ابتدا دسته‌بندی"}
                searchPlaceholder="جستجوی زیرشاخه..."
                emptyMessage="زیرشاخه‌ای یافت نشد"
                disabled={!category}
              />

              <SearchPicker
                options={specialtyOptions}
                value={specialty}
                onChange={(opt) => setSpecialty(opt?.id ?? "")}
                placeholder={category ? "همه تخصص‌ها" : "ابتدا دسته‌بندی"}
                searchPlaceholder="جستجوی تخصص..."
                emptyMessage="تخصصی یافت نشد"
                disabled={!category}
              />

              <SearchPicker
                options={provinceOptions}
                value={province}
                onChange={(opt) => {
                  setProvince(opt?.id ?? "");
                  setCity("");
                }}
                placeholder="همه استان‌ها (۳۱ استان)"
                searchPlaceholder="جستجوی استان..."
                emptyMessage="استانی یافت نشد"
              />
            </div>

            {/* Extended filters — collapsible */}
            {showFilters && (
              <div className="bg-surface border border-border rounded-3xl p-4 sm:p-5 space-y-4 animate-fade-in">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <SearchPicker
                    options={cityOptions}
                    value={city}
                    onChange={(opt) => setCity(opt?.id ?? "")}
                    placeholder={province ? "همه شهرها" : "ابتدا استان را انتخاب کنید"}
                    searchPlaceholder="جستجوی شهر..."
                    emptyMessage="شهری یافت نشد"
                    disabled={!province}
                  />

                  <div className="relative">
                    <label className="block text-[11px] text-text-muted mb-1.5" htmlFor="specialists-page-f1">حداقل امتیاز</label>
                    <select id="specialists-page-f1"
                      value={minRating}
                      onChange={(e) => setMinRating(e.target.value)}
                      className="w-full bg-bg border border-border rounded-xl px-3 py-2.5 text-sm outline-none focus:border-accent"
                    >
                      {RATING_OPTIONS.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-text-muted mb-1.5" htmlFor="specialists-page-f2">تجربه کاری</label>
                    <select id="specialists-page-f2"
                      value={minExperience}
                      onChange={(e) => setMinExperience(e.target.value)}
                      className="w-full bg-bg border border-border rounded-xl px-3 py-2.5 text-sm outline-none focus:border-accent"
                    >
                      {EXPERIENCE_OPTIONS.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex gap-2">
                    <div className="flex-1">
                      <label className="block text-[11px] text-text-muted mb-1.5" htmlFor="specialists-page-f4">حداقل قیمت (تومان)</label>
                      <input id="specialists-page-f4"
                        type="number"
                        dir="ltr"
                        value={minPrice}
                        onChange={(e) => setMinPrice(e.target.value)}
                        placeholder="از"
                        className="w-full bg-bg border border-border rounded-xl px-3 py-2.5 text-sm outline-none focus:border-accent placeholder:text-text-faint"
                      aria-label="از" />
                    </div>
                    <div className="flex-1">
                      <label className="block text-[11px] text-text-muted mb-1.5" htmlFor="specialists-page-f5">حداکثر قیمت</label>
                      <input id="specialists-page-f5"
                        type="number"
                        dir="ltr"
                        value={maxPrice}
                        onChange={(e) => setMaxPrice(e.target.value)}
                        placeholder="تا"
                        className="w-full bg-bg border border-border rounded-xl px-3 py-2.5 text-sm outline-none focus:border-accent placeholder:text-text-faint"
                      aria-label="تا" />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-text-muted mb-1.5" htmlFor="specialists-page-f6">مرتب‌سازی</label>
                    <select id="specialists-page-f6"
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value)}
                      className="w-full bg-bg border border-border rounded-xl px-3 py-2.5 text-sm outline-none focus:border-accent"
                    >
                      {SORT_OPTIONS.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-text-muted mb-1.5" htmlFor="specialists-page-f7">ترتیب</label>
                    <select id="specialists-page-f7"
                      value={sortOrder}
                      onChange={(e) => setSortOrder(e.target.value as any)}
                      className="w-full bg-bg border border-border rounded-xl px-3 py-2.5 text-sm outline-none focus:border-accent"
                    >
                      <option value="desc">نزولی (بیشترین اول)</option>
                      <option value="asc">صعودی</option>
                    </select>
                  </div>

                  <label className="flex items-center gap-2 cursor-pointer bg-bg border border-border rounded-xl px-3 py-2.5">
                    <input
                      type="checkbox"
                      aria-label="فقط متخصصان در دسترس"
                      checked={availableOnly}
                      onChange={(e) => setAvailableOnly(e.target.checked)}
                      className="h-4 w-4 rounded border-border"
                    />
                    <span className="text-sm text-text-secondary">فقط آماده همکاری</span>
                  </label>
                </div>

                {/* Active filters display */}
                {activeFilterCount > 0 && (
                  <div className="pt-3 border-t border-border flex flex-wrap gap-2 items-center">
                    <span className="text-xs text-text-muted">فیلترهای فعال:</span>
                    {province && (
                      <Badge variant="info" size="sm">
                        استان: {PROVINCES.find((p) => p.slug === province)?.name}
                      </Badge>
                    )}
                    {city && (
                      <Badge variant="info" size="sm">
                        شهر فعال
                      </Badge>
                    )}
                    {minRating && <Badge variant="warning" size="sm">{minRating}+ امتیاز</Badge>}
                    {minExperience && <Badge variant="default" size="sm">{minExperience} سال تجربه</Badge>}
                    {(minPrice || maxPrice) && <Badge variant="default" size="sm">محدوده قیمت</Badge>}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Results */}
      <section className="flex-1 max-w-7xl mx-auto w-full px-4 sm:px-6 py-10">
        {error ? (
          <div className="bg-surface border border-danger/30 rounded-3xl p-10 text-center">
            <AlertCircle size={40} className="mx-auto text-danger mb-4" />
            <h3 className="font-bold mb-1">خطا در دریافت متخصصین</h3>
            <p className="text-sm text-text-muted mb-4">اتصال را بررسی و دوباره تلاش کنید</p>
            <Button variant="outline" size="sm" onClick={fetchSpecialists}>
              تلاش مجدد
            </Button>
          </div>
        ) : loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
        ) : specialists.length === 0 ? (
          <EmptyState
            icon={<Search size={40} />}
            title="متخصصی یافت نشد"
            description="فیلترها را تغییر دهید یا عبارت جستجو را اصلاح کنید. مطمئن شوید استان و شهر به‌درستی انتخاب شده‌اند."
            action={
              hasFilters ? <Button onClick={resetFilters}>پاک کردن فیلترها</Button> : undefined
            }
          />
        ) : (
          <>
            <div className="flex items-center justify-between mb-5 flex-wrap gap-2">
              <p className="text-sm text-text-secondary">
                <span className="font-bold text-text">{total.toLocaleString("fa-IR")}</span> متخصص یافت شد
                {province && (
                  <span className="mr-2">
                    در {PROVINCES.find((p) => p.slug === province)?.name}
                    {city ? `، ${city}` : ""}
                  </span>
                )}
                <span className="mr-2 text-xs text-text-faint">(صفحه {page.toLocaleString("fa-IR")})</span>
              </p>
              <div className="flex items-center gap-2 text-xs text-text-muted">
                <BadgeCheck size={14} className="text-success" />
                فقط متخصصین تایید شده نمایش داده می‌شوند
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {specialists.map((spc) => (
                <SpecialistCard
                  key={spc.id}
                  href={`/specialists/${spc.id}`}
                  name={spc.fullName}
                  rating={spc.rating}
                  totalReviews={spc.totalReviews}
                  completedJobs={spc.completedJobs}
                  skills={spc.skills}
                  bio={spc.bio}
                  verified={spc.isVerified}
                  location={`${spc.cityName}، ${spc.provinceName}`}
                  basePrice={spc.basePrice}
                  available={spc.isAvailable !== false}
                  highlightQuery={search}
                  action={<FavoriteButton specialistId={spc.id} />}
                />
              ))}
            </div>

            {/* Pagination — real DB-level */}
            {total > pageSize && (
              <div className="mt-8 flex items-center justify-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  قبلی
                </Button>
                <span className="text-sm text-text-secondary">
                  صفحه {page.toLocaleString("fa-IR")} از {Math.max(1, Math.ceil(total / pageSize)).toLocaleString("fa-IR")} — {total.toLocaleString("fa-IR")} متخصص
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!hasMore || loading}
                  onClick={() => setPage((p) => p + 1)}
                >
                  بعدی
                </Button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

export default function SpecialistsPageClient() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-bg" />}>
      <SpecialistsContent />
    </Suspense>
  );
}
