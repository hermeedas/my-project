// ─── /explore — Server Component Shell ─────────────────────────────────────
// The interactive marketplace (search, filters, request/specialist lists) is
// a client component (`ExplorePageClient`). Keep the marketplace controls and
// results near the top; place the complete indexable category directory after
// the interactive content, just before the footer.

import { Suspense } from "react";
import Link from "next/link";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import ExplorePageClient from "@/components/explore/ExplorePageClient";
import { db } from "@/db";
import { fetchCatalogTree } from "@/db/catalog";

// ISR — the category directory is live DB data; regenerate at most every
// 5 min. If the DB is unreachable (e.g. build-time prerender without
// credentials), the section renders without chips rather than failing.
export const revalidate = 300;

export default async function ExplorePage() {
  let categories: { slug: string; name: string; icon: string | null; subcategoryCount: number }[] = [];
  try {
    const tree = await fetchCatalogTree(db, { activeOnly: true });
    categories = tree.categories.map((c) => ({
      slug: c.slug,
      name: c.name,
      icon: c.icon,
      subcategoryCount: c.subcategories.length,
    }));
  } catch {
    // Build-time without a reachable DB — ISR will fill this in at runtime.
  }
  return (
    <div className="min-h-screen flex flex-col bg-bg">
      <Navbar />

      <section className="border-b border-border bg-gradient-to-b from-accent/10 to-transparent">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-7 sm:py-9">
          <h1 className="text-2xl sm:text-3xl font-black text-center mb-2">
            بازار خدمات <span className="text-accent">کاریکسو</span>
          </h1>
          <p className="text-center text-text-secondary max-w-2xl mx-auto text-sm sm:text-base leading-7">
            درخواست‌های فعال و پروفایل‌های احراز هویت‌شده را جستجو کنید؛ جزئیات هر مورد پیش از انتخاب قابل بررسی است.
          </p>
        </div>
      </section>

      <Suspense
        fallback={
          <div className="flex-1 max-w-7xl mx-auto w-full px-4 sm:px-6 py-10">
            <p className="text-center text-text-muted">در حال بارگذاری بازار خدمات…</p>
          </div>
        }
      >
        <ExplorePageClient />
      </Suspense>

      <section
        id="service-categories"
        aria-labelledby="service-categories-heading"
        className="border-t border-border bg-surface/40"
      >
        <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 py-10 sm:py-12">
          <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 mb-5">
            <div>
              <h2 id="service-categories-heading" className="text-xl sm:text-2xl font-black">
                دسته‌بندی خدمات
              </h2>
              <p className="mt-1 text-sm text-text-secondary">
                دسته موردنظرتان را انتخاب کنید و خدمات تخصصی هر حوزه را ببینید.
              </p>
            </div>
            <Link href="/services" className="text-sm text-accent-bright hover:underline shrink-0">
              مشاهده همه خدمات ←
            </Link>
          </div>

          <nav aria-label="دسته‌بندی خدمات">
            <ul className="flex flex-wrap gap-2.5">
              {categories.map((c) => (
                <li key={c.slug}>
                  <Link
                    href={`/services/${c.slug}`}
                    className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-sm bg-bg border border-border text-text-secondary hover:border-accent/60 hover:text-accent transition-colors"
                  >
                    {c.icon && <span aria-hidden="true">{c.icon}</span>}
                    <span>{c.name}</span>
                    <span className="text-[10px] text-text-faint">
                      {c.subcategoryCount.toLocaleString("fa-IR")}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </section>

      <Footer />
    </div>
  );
}
