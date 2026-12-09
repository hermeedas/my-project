// ─── /specialists — Server Component Shell ─────────────────────────────────
// The interactive specialist directory (search, filters, paginated list) is a
// client component (`SpecialistsPageClient`) because it depends on
// `useSearchParams` + fetch. To make the page meaningful for crawlers AND for
// users who land with JavaScript disabled, this server component renders the
// H1 + intro, then the client island (search + list) takes the page's top —
// categories sit AFTER the marketplace, just before the footer.

import { PageSeo } from "@/components/seo/PageSeo";
import { publicPages } from "@/services/seo/publicPages";
import { Suspense } from "react";
import Link from "next/link";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import SpecialistsPageClient from "@/components/specialists/SpecialistsPageClient";
import { db } from "@/db";
import { fetchCatalogTree } from "@/db/catalog";

// ISR — the category quick-nav renders the live DB catalog; regenerate at
// most every 5 min. Without a reachable DB (build-time prerender) the nav
// section renders empty rather than failing the build.
export const revalidate = 300;

export default async function SpecialistsPage() {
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
      <PageSeo page={publicPages.specialists} crumbs={[publicPages.specialists]} />

      <section className="border-b border-border bg-gradient-to-b from-accent/10 to-transparent">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 sm:py-14">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div>
              <h1 className="text-3xl sm:text-4xl font-black mb-3">
                متخصصین <span className="text-accent">کاریکسو</span>
                <span className="mr-3 inline-flex items-center rounded-full bg-accent/15 border border-accent/20 px-3 py-1 text-xs font-bold text-accent align-middle">
                  بازار مشتری
                </span>
              </h1>
              <p className="text-text-secondary text-sm sm:text-base max-w-2xl leading-relaxed">
                فهرست متخصصان احراز هویت‌شدهٔ در دسترس — جستجو بر اساس مهارت، استان،
                شهر، امتیاز، تجربه و قیمت. پروفایل‌های نمایش‌داده‌شده باید معیارهای
                عمومی فعال‌بودن و تأیید هویت را داشته باشند.
              </p>
            </div>
          </div>
        </div>
      </section>

      <Suspense
        fallback={
          <div className="flex-1 max-w-7xl mx-auto w-full px-4 sm:px-6 py-10">
            <p className="text-center text-text-muted">در حال بارگذاری فهرست متخصصین…</p>
          </div>
        }
      >
        <SpecialistsPageClient />
      </Suspense>

      {/* Indexable category quick-nav — useful for crawlers AND for users.
          Categories live AFTER the marketplace so the search/list section
          opens the page; each link goes to the canonical /services/[slug] page. */}
      <section
        id="specialist-categories"
        aria-labelledby="specialist-categories-heading"
        className="border-t border-border bg-surface/40"
      >
        <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 py-10 sm:py-12">
          <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 mb-6">
            <div>
              <h2 id="specialist-categories-heading" className="text-xl sm:text-2xl font-black">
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
