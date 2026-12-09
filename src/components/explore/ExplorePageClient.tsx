"use client";

import { Suspense, useEffect, useRef, useState, useCallback, useMemo } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Search,
  FileText,
  Star,
  CheckCircle,
  Filter,
  Zap,
  AlertCircle,
  Handshake,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { showToast } from "@/components/ui/Toast";
import { RequestCard } from "@/components/marketplace/RequestCard";
import { SpecialistCard } from "@/components/marketplace/SpecialistCard";
import { authHeaders } from "@/components/auth/session";
import { formatRelativeTime, formatToman } from "@/core/utils/jalali";
import { PROVINCES, getCitiesByProvince } from "@/db/geography";
import { SearchPicker } from "@/components/ui/SearchPicker";
import { useCurrentUser } from "@/core/hooks/useCurrentUser";

interface SelectionOffer {
  id: string;
  requestId: string;
  specialistId: string;
  specialistName: string;
  specialistRating?: number;
  price: number;
  estimatedDays: number | null;
  description: string | null;
  status: string;
  createdAt: string;
}

interface SelectionRequest {
  id: string;
  title: string;
  status: string;
  categoryId: string | null;
  categoryName: string | null;
  provinceId: string | null;
  budgetMin?: number;
  budgetMax?: number;
}

interface ExploreRequest {
  id: string;
  title: string;
  excerpt: string;
  categoryName: string | null;
  provinceName: string | null;
  cityName: string | null;
  budgetMin: number | null;
  budgetMax: number | null;
  isUrgent: boolean;
  offerCount: number;
  status: string;
  createdAt: string;
}

interface ExploreSpecialist {
  id: string;
  name: string;
  bio: string | null;
  rating: number | null;
  totalReviews: number;
  completedJobs: number;
  experienceYears: number | null;
  skills: string[];
  trustScore: number;
}

interface CategoryOption {
  id: string;
  name: string;
  slug: string;
  icon: string | null;
  openRequestCount: number;
}

function ExplorePageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useCurrentUser();
  const [query, setQuery] = useState(searchParams.get("q") || "");
  const [category, setCategory] = useState(searchParams.get("category") || "");
  const [province, setProvince] = useState(searchParams.get("province") || "");
  const [city, setCity] = useState(searchParams.get("city") || "");
  const [minBudget, setMinBudget] = useState(searchParams.get("minBudget") || "");
  const [maxBudget, setMaxBudget] = useState(searchParams.get("maxBudget") || "");
  const [urgent, setUrgent] = useState("");
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);

  const [requests, setRequests] = useState<ExploreRequest[]>([]);
  const [specialists, setSpecialists] = useState<ExploreSpecialist[]>([]);
  const [specSearch, setSpecSearch] = useState("");
  const [specMinRating, setSpecMinRating] = useState("");
  const [specSort, setSpecSort] = useState("rating");
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  // Geography options — single source of truth (31 provinces)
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

  const selectionRequestId = searchParams.get("request");
  const [selection, setSelection] = useState<{
    request: SelectionRequest | null;
    offers: SelectionOffer[];
    relatedSpecialists: ExploreSpecialist[];
    loadingSelection: boolean;
  }>({ request: null, offers: [], relatedSpecialists: [], loadingSelection: false });
  const [acceptingOffer, setAcceptingOffer] = useState<string | null>(null);

  useEffect(() => {
    if (!selectionRequestId) return;
    let active = true;
    (async () => {
      setSelection((prev) => ({ ...prev, loadingSelection: true }));
      try {
        const [reqRes, offRes] = await Promise.all([
          fetch(`/api/requests/${selectionRequestId}`, { headers: authHeaders() }).then((r) => r.json()),
          fetch(`/api/offers?requestId=${selectionRequestId}`, { headers: authHeaders() }).then((r) => r.json()),
        ]);
        if (!active) return;
        const request: SelectionRequest | null = reqRes.success ? reqRes.data : null;
        const offers: SelectionOffer[] = offRes.success ? offRes.data.offers || [] : [];
        setSelection({ request, offers, relatedSpecialists: [], loadingSelection: false });

        if (request) {
          const params = new URLSearchParams();
          if (request.categoryId) params.set("category", request.categoryId);
          if (request.provinceId) params.set("province", request.provinceId);
          const specRes = await fetch(`/api/explore/specialists?${params.toString()}`);
          const specData = await specRes.json();
          if (active && specData.success) {
            setSelection((prev) => ({ ...prev, relatedSpecialists: specData.data.items || [] }));
          }
        }
      } catch {
        if (active) setSelection((prev) => ({ ...prev, loadingSelection: false }));
      }
    })();
    return () => {
      active = false;
    };
  }, [selectionRequestId]);

  const acceptOffer = async (offer: SelectionOffer) => {
    if (acceptingOffer) return;
    setAcceptingOffer(offer.id);
    try {
      const res = await fetch(`/api/offers/${offer.id}/accept`, {
        method: "POST",
        headers: authHeaders(),
      });
      const data = await res.json();
      if (res.ok) {
        showToast("success", data.message || "متخصص انتخاب شد");
        setTimeout(() => {
          router.push(`/client/payment?request=${offer.requestId}&offer=${offer.id}&amount=${offer.price}`);
        }, 800);
      } else {
        showToast("error", data.message || "خطا در انتخاب متخصص");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setAcceptingOffer(null);
    }
  };

  const fetchRequests = useCallback(
    async (q: string, cat: string, prov: string, cityVal: string, urg: string, srt: string, pg: number, minB: string, maxB: string) => {
      const params = new URLSearchParams();
      if (q) params.set("q", q);
      if (cat) params.set("category", cat);
      if (prov) params.set("province", prov);
      if (cityVal) params.set("city", cityVal);
      if (minB) params.set("minBudget", minB);
      if (maxB) params.set("maxBudget", maxB);
      if (urg) params.set("urgent", urg);
      if (srt) params.set("sort", srt);
      params.set("page", String(pg));
      const res = await fetch(`/api/explore/requests?${params.toString()}`);
      const data = await res.json();
      return data.success ? data.data : null;
    },
    []
  );

  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleSearchChange = (value: string) => {
    setQuery(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      setPage(1);
      fetchRequests(value, category, province, city, urgent, sort, 1, minBudget, maxBudget)
        .then((data) => {
          if (data) {
            setRequests(data.items);
            setTotal(data.total);
          }
        })
        .catch(() => undefined);
    }, 300);
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = await fetchRequests(query, category, province, city, urgent, sort, page, minBudget, maxBudget);
        if (active && data) {
          setRequests(data.items);
          setTotal(data.total);
        }
      } catch {
        if (active) setError(true);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [query, category, province, city, minBudget, maxBudget, urgent, sort, page, fetchRequests]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (query) params.set("q", query);
    if (category) params.set("category", category);
    if (province) params.set("province", province);
    if (city) params.set("city", city);
    if (minBudget) params.set("minBudget", minBudget);
    if (maxBudget) params.set("maxBudget", maxBudget);
    if (urgent) params.set("urgent", urgent);
    if (sort !== "newest") params.set("sort", sort);
    const qs = params.toString();
    window.history.replaceState(null, "", qs ? `/explore?${qs}` : "/explore");
  }, [query, category, province, city, minBudget, maxBudget, urgent, sort]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [specRes, catRes] = await Promise.all([
          fetch("/api/explore/specialists"),
          fetch("/api/explore/categories"),
        ]);
        const specData = await specRes.json();
        const catData = await catRes.json();
        if (active && specData.success) setSpecialists(specData.data.items);
        if (active && catData.success) setCategories(catData.data);
      } catch {
        /* keep previous state */
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const params = new URLSearchParams();
      if (specSearch) params.set("q", specSearch);
      if (specMinRating) params.set("minRating", specMinRating);
      if (specSort) params.set("sort", specSort);
      try {
        const res = await fetch(`/api/explore/specialists?${params.toString()}`);
        const data = await res.json();
        if (active && data.success) setSpecialists(data.data.items);
      } catch {
        /* keep previous state */
      }
    })();
    return () => {
      active = false;
    };
  }, [specSearch, specMinRating, specSort]);

  const totalPages = Math.max(1, Math.ceil(total / 12));
  const isSpecialist = user?.role === "specialist";

  return (
    <div className="min-h-screen flex flex-col bg-bg">
      {selectionRequestId && (
        <section className="border-b border-border bg-accent/5">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5">
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-accent/15 flex items-center justify-center text-accent">
                  <Handshake size={20} />
                </div>
                <div>
                  <h2 className="font-bold">
                    {selection.loadingSelection
                      ? "در حال بارگذاری درخواست..."
                      : selection.request
                      ? `انتخاب متخصص برای: ${selection.request.title}`
                      : "درخواست یافت نشد یا به آن دسترسی ندارید"}
                  </h2>
                  {selection.request && (
                    <p className="text-xs text-text-secondary mt-0.5">
                      وضعیت: {selection.request.status === "waiting_for_offers" || selection.request.status === "offers_received"
                        ? "در انتظار انتخاب متخصص"
                        : selection.request.status}
                      {" • "}دسته: {selection.request.categoryName || "—"}
                      {selection.request.budgetMax != null && ` • بودجه تا ${formatToman(selection.request.budgetMax)}`}
                    </p>
                  )}
                </div>
              </div>
              <Link
                href={`/client/requests/${selectionRequestId}`}
                className="flex items-center gap-1.5 text-sm text-text-secondary hover:text-text"
              >
                <X size={16} />
                بازگشت به درخواست
              </Link>
            </div>

            {selection.request && (
              <div className="mt-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {selection.offers.length === 0 && !selection.loadingSelection ? (
                  <p className="text-sm text-text-muted md:col-span-3">
                    هنوز پیشنهادی برای این درخواست ثبت نشده است. از متخصص‌های مرتبط زیر بازدید کنید.
                  </p>
                ) : (
                  selection.offers
                    .filter((o) => o.status === "pending")
                    .map((offer) => (
                      <div key={offer.id} className="bg-surface border border-border rounded-2xl p-4 flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="w-9 h-9 rounded-full bg-accent/15 flex items-center justify-center text-accent font-bold text-sm shrink-0">
                              {offer.specialistName[0]}
                            </div>
                            <div className="min-w-0">
                              <div className="font-bold text-sm truncate">{offer.specialistName}</div>
                              <div className="text-[10px] text-text-muted">
                                {offer.specialistRating != null
                                  ? `امتیاز ${offer.specialistRating.toLocaleString("fa-IR", { maximumFractionDigits: 1 })}`
                                  : "متخصص کاریکسو"}
                              </div>
                            </div>
                          </div>
                          <Badge variant="info" size="sm">{formatToman(offer.price)}</Badge>
                        </div>
                        <p className="text-xs text-text-secondary line-clamp-2">{offer.description}</p>
                        <div className="flex items-center justify-between text-[10px] text-text-muted">
                          <span>{offer.estimatedDays?.toLocaleString("fa-IR")} روز</span>
                          <span>{formatRelativeTime(offer.createdAt)}</span>
                        </div>
                        <Button
                          size="sm"
                          loading={acceptingOffer === offer.id}
                          disabled={acceptingOffer !== null}
                          onClick={() => void acceptOffer(offer)}
                        >
                          <CheckCircle size={14} />
                          انتخاب این متخصص
                        </Button>
                      </div>
                    ))
                )}
              </div>
            )}

            {selection.request && selection.relatedSpecialists.length > 0 && (
              <div className="mt-4">
                <p className="text-xs text-text-muted mb-2">متخصص‌های مرتبط با این درخواست:</p>
                <div className="flex gap-2 flex-wrap">
                  {selection.relatedSpecialists.slice(0, 6).map((s) => (
                    <Link
                      key={s.id}
                      href={`/specialists/${s.id}`}
                      className="flex items-center gap-2 px-3 py-2 rounded-xl bg-surface border border-border hover:border-border-light transition-colors text-sm"
                    >
                      <span className="w-6 h-6 rounded-full bg-accent/15 flex items-center justify-center text-accent text-[10px] font-bold">
                        {s.name[0]}
                      </span>
                      <span className="font-medium">{s.name}</span>
                      <span className="flex items-center gap-0.5 text-[10px] text-warning">
                        <Star size={10} className="fill-warning" />
                        {s.rating != null ? s.rating.toLocaleString("fa-IR", { maximumFractionDigits: 1 }) : "—"}
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      <section className="border-b border-border bg-gradient-to-b from-accent/10 to-transparent">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-7 sm:py-9">
          {/* The H1 + intro are rendered server-side by /explore/page.tsx so the
              initial HTML is meaningful for crawlers. This client component
              intentionally does NOT re-emit a competing H1. The H2 below is the
              client-side visual cue that the page has hydrated. */}
          <h2 className="sr-only">بازار خدمات</h2>

          <div className="relative max-w-2xl mx-auto">
            <div className="flex items-center bg-surface border border-border rounded-2xl overflow-hidden focus-within:border-accent focus-within:ring-4 focus-within:ring-accent/10 transition-all">
              <Search size={20} className="mr-4 text-text-muted shrink-0" aria-hidden="true" />
              <input
                value={query}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder="جستجو در خدمات و پروژه‌ها..."
                aria-label="جستجو در بازار خدمات"
                className="flex-1 bg-transparent py-4 text-sm text-text placeholder:text-text-faint outline-none"
              />
              <Button
                size="sm"
                className="ml-2 rounded-xl"
                onClick={() => {
                  setPage(1);
                  fetchRequests(query, category, province, city, urgent, sort, page, minBudget, maxBudget)
                    .then((data) => {
                      if (data) {
                        setRequests(data.items);
                        setTotal(data.total);
                      }
                    })
                    .catch(() => undefined);
                }}
              >
                جستجو
              </Button>
            </div>
          </div>

          <div className="flex flex-nowrap items-center justify-start sm:justify-center gap-2 mt-4 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
            {categories.slice(0, 10).map((cat) => (
              <button
                key={cat.id}
                onClick={() => {
                  setCategory(cat.id === category ? "" : cat.id);
                }}
                className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-full text-sm border transition-all ${
                  category === cat.id
                    ? "bg-accent text-white border-accent"
                    : "bg-surface border-border text-text-secondary hover:border-border-light hover:text-text"
                }`}
              >
                {cat.icon && <span className="ml-1">{cat.icon}</span>}
                {cat.name}
                <span className="mr-1 text-xs text-text-secondary">({cat.openRequestCount.toLocaleString("fa-IR")})</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8 flex-1 w-full">
        <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-6">
          <aside className="lg:sticky lg:top-20 h-fit space-y-4">
            <div className="bg-surface border border-border rounded-3xl p-4 space-y-4">
              <div className="flex items-center gap-2 font-bold text-sm">
                <Filter size={16} className="text-accent" aria-hidden="true" />
                فیلترها — ۳۱ استان کامل
                {isSpecialist && <Badge variant="warning" size="sm">بازار متخصص</Badge>}
              </div>

              <SearchPicker
                options={provinceOptions}
                value={province}
                onChange={(opt) => {
                  setProvince(opt?.id ?? "");
                  setCity("");
                  setPage(1);
                }}
                placeholder="همه استان‌ها"
                searchPlaceholder="جستجوی استان..."
                emptyMessage="استانی یافت نشد"
              />

              <SearchPicker
                options={cityOptions}
                value={city}
                onChange={(opt) => {
                  setCity(opt?.id ?? "");
                  setPage(1);
                }}
                placeholder={province ? `شهرهای ${PROVINCES.find((p) => p.slug === province)?.name || ""}` : "ابتدا استان را انتخاب کنید"}
                searchPlaceholder="جستجوی شهر..."
                emptyMessage="شهری یافت نشد"
                disabled={!province}
              />

              <div>
                <span id="budget-group-label" className="block text-xs text-text-muted mb-1.5">بودجه (تومان)</span>
                <div className="flex items-center gap-2" role="group" aria-labelledby="budget-group-label">
                  <input
                    type="number"
                    value={minBudget}
                    onChange={(e) => {
                      setMinBudget(e.target.value);
                      setPage(1);
                    }}
                    placeholder="از"
                    dir="ltr"
                    className="w-full bg-bg border border-border rounded-xl px-3 py-2 text-sm outline-none focus:border-accent placeholder:text-text-faint"
                  aria-label="از" />
                  <span className="text-text-muted text-xs">تا</span>
                  <input
                    type="number"
                    value={maxBudget}
                    onChange={(e) => {
                      setMaxBudget(e.target.value);
                      setPage(1);
                    }}
                    placeholder="تا"
                    dir="ltr"
                    className="w-full bg-bg border border-border rounded-xl px-3 py-2 text-sm outline-none focus:border-accent placeholder:text-text-faint"
                  aria-label="تا" />
                </div>
              </div>

              <div>
                <label className="block text-xs text-text-muted mb-1.5" htmlFor="explore-urgency">فوریت</label>
                <select
                  id="explore-urgency"
                  value={urgent}
                  onChange={(e) => setUrgent(e.target.value)}
                  className="w-full bg-bg border border-border rounded-xl px-3 py-2 text-sm outline-none focus:border-accent"
                >
                  <option value="">همه</option>
                  <option value="true">فوری</option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-text-muted mb-1.5" htmlFor="explore-page-f1">مرتب‌سازی</label>
                <select id="explore-page-f1"
                  value={sort}
                  onChange={(e) => setSort(e.target.value)}
                  className="w-full bg-bg border border-border rounded-xl px-3 py-2 text-sm outline-none focus:border-accent"
                >
                  <option value="newest">جدیدترین</option>
                  <option value="budget">بالاترین بودجه</option>
                  <option value="offers">بیشترین پیشنهاد</option>
                </select>
              </div>

              <div className="pt-2 border-t border-border">
                <p className="text-[11px] text-text-faint leading-relaxed">
                  منبع جغرافیا: ۳۱ استان، {PROVINCES.reduce((s, p) => s + p.counties.length, 0)} شهرستان و شهرهای مرتبط — به‌عنوان single source of truth از src/db/geography.ts. انتخاب استان فقط شهرهای مرتبط را نمایش می‌دهد.
                </p>
              </div>
            </div>
          </aside>

          <div>
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-bold text-lg">
                {isSpecialist ? "درخواست‌های مناسب شما" : "درخواست‌های باز"}
                <span className="text-text-muted text-sm mr-2">({total.toLocaleString("fa-IR")})</span>
              </h2>
              <Link href="/client/create-request" className="text-sm text-accent-bright hover:underline">
                درخواست جدید ثبت کنید ←
              </Link>
            </div>

            {loading ? (
              <div className="space-y-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-28 w-full rounded-3xl" />
                ))}
              </div>
            ) : error ? (
              <div className="bg-surface border border-danger/30 rounded-3xl p-10 text-center">
                <AlertCircle size={40} className="mx-auto text-danger mb-4" aria-hidden="true" />
                <h3 className="font-bold mb-1">خطا در دریافت درخواست‌ها</h3>
                <p className="text-sm text-text-muted mb-4">لطفا دوباره تلاش کنید</p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setError(false);
                    setPage(1);
                  }}
                >
                  تلاش مجدد
                </Button>
              </div>
            ) : requests.length === 0 ? (
              <div className="bg-surface border border-border rounded-3xl p-12 text-center">
                <FileText size={40} className="mx-auto text-text-muted mb-4" aria-hidden="true" />
                <h3 className="font-bold mb-1">درخواستی یافت نشد</h3>
                <p className="text-sm text-text-muted">فیلترها را تغییر دهید یا درخواست جدید ثبت کنید</p>
              </div>
            ) : (
              <div className="space-y-3">
                {requests.map((r) => (
                  <RequestCard
                    key={r.id}
                    href={`/requests/${r.id}`}
                    title={r.title}
                    description={r.excerpt}
                    categoryName={r.categoryName}
                    status={r.status}
                    isUrgent={r.isUrgent}
                    offerCount={r.offerCount}
                    createdAt={r.createdAt}
                    budgetMin={r.budgetMin}
                    budgetMax={r.budgetMax}
                    location={[r.cityName, r.provinceName].filter(Boolean).join("، ") || undefined}
                  />
                ))}
              </div>
            )}

            {totalPages > 1 && (
              <div className="flex items-center justify-center gap-2 mt-6">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  قبلی
                </Button>
                <span className="text-sm text-text-muted">
                  صفحه {page.toLocaleString("fa-IR")} از {totalPages.toLocaleString("fa-IR")}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  بعدی
                </Button>
              </div>
            )}
          </div>
        </div>

        <section className="mt-14">
          <div className="flex items-center justify-between mb-5 flex-wrap gap-2">
            <h2 className="font-bold text-xl flex items-center gap-2">
              <Star size={20} className="text-warning" aria-hidden="true" />
              متخصص‌های برتر
            </h2>
            <div className="flex items-center gap-2 flex-wrap">
              <input
                value={specSearch}
                onChange={(e) => setSpecSearch(e.target.value)}
                placeholder="جستجوی متخصص..."
                className="bg-surface border border-border rounded-xl px-3 py-1.5 text-xs outline-none focus:border-accent placeholder:text-text-faint w-36"
              aria-label="جستجوی متخصص" />
              <select
                value={specMinRating}
                onChange={(e) => setSpecMinRating(e.target.value)}
                className="bg-surface border border-border rounded-xl px-2 py-1.5 text-xs outline-none focus:border-accent"
                aria-label="حداقل امتیاز"
              >
                <option value="">همه امتیازها</option>
                <option value="4.5">۴.۵+</option>
                <option value="4">۴+</option>
                <option value="3.5">۳.۵+</option>
              </select>
              <select
                value={specSort}
                onChange={(e) => setSpecSort(e.target.value)}
                className="bg-surface border border-border rounded-xl px-2 py-1.5 text-xs outline-none focus:border-accent"
                aria-label="مرتب‌سازی متخصص‌ها"
              >
                <option value="rating">برترین امتیاز</option>
                <option value="jobs">بیشترین پروژه</option>
                <option value="reviews">بیشترین نظر</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {specialists.map((sp) => (
              <SpecialistCard
                key={sp.id}
                href={`/specialists/${sp.id}`}
                name={sp.name}
                rating={sp.rating}
                totalReviews={sp.totalReviews}
                completedJobs={sp.completedJobs}
                skills={sp.skills}
                trustScore={sp.trustScore}
                compact
              />
            ))}
          </div>
        </section>

        <section className="mt-14 mb-4">
          <div className="relative bg-gradient-to-br from-accent/20 to-accent/5 border border-accent/20 rounded-3xl p-8 sm:p-12 text-center overflow-hidden">
            <div className="relative">
              <h2 className="text-2xl sm:text-3xl font-black mb-3">
                <Zap size={26} className="inline text-warning ml-1" aria-hidden="true" />
                متخصص هستید؟
              </h2>
              <p className="text-text-secondary mb-6 max-w-lg mx-auto">
                همین حالا در بازار کاریکسو ثبت‌نام کنید، فرصت‌های واقعی را ببینید و برای پروژه‌ها پیشنهاد بدهید
              </p>
              <div className="flex flex-col sm:flex-row gap-3 justify-center">
                <Link href="/register?role=specialist">
                  <Button size="lg">ثبت‌نام متخصصین</Button>
                </Link>
                <Link href="/specialist/opportunities">
                  <Button variant="outline" size="lg">مشاهده فرصت‌های شغلی</Button>
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

export default function ExplorePageClient() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-bg" />}>
      <ExplorePageContent />
    </Suspense>
  );
}
