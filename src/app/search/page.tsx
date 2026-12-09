"use client";

import { useState, useEffect, useCallback, useRef, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import { ChevronLeft, Search as SearchIcon } from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { HighlightMatch } from "@/components/ui/HighlightMatch";
import { playClickTick } from "@/core/sound/soundEngine";

interface SearchResult {
  id: string;
  type: "category" | "subcategory" | "service" | "specialist" | "province" | "city";
  title: string;
  subtitle?: string;
  icon?: string;
  href: string;
}

const typeLabels: Record<SearchResult["type"], string> = {
  category: "دسته‌بندی",
  subcategory: "زیردسته",
  service: "خدمت",
  specialist: "متخصص",
  province: "استان",
  city: "شهر",
};

function SearchContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const initialQuery = searchParams.get("q") || "";

  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(initialQuery.trim().length >= 2);
  const [message, setMessage] = useState(
    initialQuery.trim().length < 2 ? "برای جستجو حداقل ۲ کاراکتر وارد کنید" : ""
  );
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const searchApi = useCallback(async (value: string) => {
    const res = await fetch(`/api/search?q=${encodeURIComponent(value)}`);
    return res.json();
  }, []);

  const runSearch = useCallback(
    async (value: string) => {
      if (value.trim().length < 2) {
        setResults([]);
        setTotal(0);
        setMessage("برای جستجو حداقل ۲ کاراکتر وارد کنید");
        return;
      }
      setLoading(true);
      try {
        const data = await searchApi(value);
        if (data.success) {
          setResults(data.data.results);
          setTotal(data.data.total);
          setMessage(data.message || "");
        }
      } catch {
        setMessage("خطا در ارتباط با سرور");
      } finally {
        setLoading(false);
      }
    },
    [searchApi]
  );

  useEffect(() => {
    if (!initialQuery || initialQuery.trim().length < 2) return;
    let active = true;
    searchApi(initialQuery)
      .then((data) => {
        if (!active) return;
        if (data.success) {
          setResults(data.data.results);
          setTotal(data.data.total);
          setMessage(data.message || "");
        }
      })
      .catch(() => {
        if (active) setMessage("خطا در ارتباط با سرور");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [initialQuery, searchApi]);

  const handleChange = (value: string) => {
    setQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      runSearch(value);
      const params = new URLSearchParams();
      if (value) params.set("q", value);
      router.replace(`/search?${params.toString()}`);
    }, 300);
  };

  return (
    <div className="flex min-h-screen flex-col bg-bg text-text">
      <Navbar />

      <section className="relative overflow-hidden border-b border-border bg-gradient-to-b from-accent/10 to-transparent py-14">
        <div className="pointer-events-none absolute top-0 left-1/2 h-96 w-96 -translate-x-1/2 rounded-full bg-accent/10 blur-3xl" />

        <div className="relative z-10 mx-auto max-w-3xl px-4 text-center sm:px-6">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-accent/20 bg-accent/10 px-3.5 py-1 text-xs font-bold text-accent">
            <SearchIcon size={14} />
            <span>جستجوی هوشمند و سراسری کاریکسو</span>
          </div>

          <h1 className="mb-6 text-3xl font-black tracking-tight sm:text-4xl">جستجو در بازار کاریکسو</h1>
          <div className="relative">
            <SearchIcon size={20} className="absolute top-1/2 right-4 -translate-y-1/2 text-text-muted" />
            <input
              // The sole purpose of /search is the query box, so focusing it
              // on load matches user expectation rather than stealing focus.
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
              value={query}
              onChange={(e) => handleChange(e.target.value)}
              placeholder="جستجوی خدمت، نام متخصص، دسته‌بندی یا شهر..."
              aria-label="جستجو"
              className="w-full rounded-2xl border border-border bg-surface py-4 pr-12 pl-4 text-sm text-text outline-none
                placeholder:text-text-muted transition-all focus:border-accent focus:ring-4 focus:ring-accent/10"
            />
          </div>
        </div>
      </section>

      <section className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:px-6">
        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-20 w-full rounded-2xl" />
            ))}
          </div>
        ) : results.length === 0 ? (
          <EmptyState
            icon={<SearchIcon size={40} />}
            title={query.length < 2 ? "جستجوی خود را آغاز کنید" : "نتیجه‌ای یافت نشد"}
            description={message || "عبارت دیگری را امتحان کنید یا درخواست خود را ثبت کنید"}
          />
        ) : (
          <>
            <p className="mb-4 text-xs text-text-muted">
              {total.toLocaleString("fa-IR")} نتیجه در کاریکسو یافت شد
            </p>
            <div className="space-y-2.5">
              {results.map((result) => (
                <Link
                  key={result.id}
                  href={result.href as never}
                  onClick={playClickTick}
                  className="surface-card surface-card-hover card-lift group flex items-center gap-4 p-4"
                >
                  <span className="shrink-0 text-2xl">{result.icon}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-text transition-colors group-hover:text-accent">
                        <HighlightMatch text={result.title} query={query} />
                      </span>
                      <Badge variant="default" size="sm">{typeLabels[result.type]}</Badge>
                    </div>
                    {result.subtitle && (
                      <p className="mt-1 text-xs text-text-muted">{result.subtitle}</p>
                    )}
                  </div>
                  <ChevronLeft size={18} className="shrink-0 text-text-faint" />
                </Link>
              ))}
            </div>
          </>
        )}
      </section>

      <Footer />
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-bg" />}>
      <SearchContent />
    </Suspense>
  );
}
