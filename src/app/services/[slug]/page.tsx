import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ChevronLeft, Layers, CheckCircle2 } from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { cache } from "react";
import { db } from "@/db";
import { fetchCatalogTree, type CatalogCategory } from "@/db/catalog";
import { pageMetadata, type PageSeoInput } from "@/services/seo/metadata";
import { publicPages } from "@/services/seo/publicPages";
import { PageSeo } from "@/components/seo/PageSeo";

// ISR — the category page renders the live DB catalog; regenerate hourly.
// Build-time prerender without a reachable DB emits no static params and the
// page 404s until the first ISR pass — acceptable, and self-healing.
export const revalidate = 3600;
export const dynamicParams = true;

const getTree = cache(() => fetchCatalogTree(db, { activeOnly: true }));

export async function generateStaticParams() {
  try {
    const tree = await getTree();
    return tree.categories.map((c) => ({ slug: c.slug }));
  } catch {
    return [];
  }
}

function categorySeo(category: CatalogCategory): PageSeoInput {
  const samples = category.subcategories.flatMap((sub) => sub.specialties).slice(0, 3).map((s) => s.name).join("، ");
  return { path: `/services/${category.slug}`, title: `خدمات ${category.name} و تخصص‌های مرتبط | کاریکسو`, description: `دستهٔ ${category.name} را در کاریکسو مرور کنید: ${samples}. وضعیت عرضه و مراحل ثبت درخواست را در صفحهٔ هر خدمت ببینید.`, schema: "CollectionPage" };
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  try {
    const tree = await getTree();
    const category = tree.categories.find((c) => c.slug === slug);
    return category ? pageMetadata(categorySeo(category)) : { title: "دسته یافت نشد", robots: { index: false, follow: false } };
  } catch {
    return { title: "دسته یافت نشد", robots: { index: false, follow: false } };
  }
}

export default async function ServiceCategoryPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  let category: CatalogCategory | undefined;
  try {
    const tree = await getTree();
    category = tree.categories.find((c) => c.slug === slug);
  } catch {
    category = undefined;
  }
  if (!category) notFound();

  const allSpecialties = category.subcategories.flatMap((s) => s.specialties);

  const page = categorySeo(category);
  const crumbs = [publicPages.services, { label: category.name, path: page.path }];

  return (
    <div className="min-h-screen flex flex-col bg-[#050507] text-white">
      <Navbar />

      {/* Header */}
      <section className="relative border-b border-zinc-800/80 bg-gradient-to-b from-blue-950/20 via-[#050507] to-transparent py-14 overflow-hidden">
        <div className="absolute top-0 right-1/4 w-96 h-96 bg-blue-600/10 rounded-full blur-3xl pointer-events-none" />

        <div className="max-w-6xl mx-auto px-4 sm:px-6 relative z-10">
          <PageSeo page={page} crumbs={crumbs} />

          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-3xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-4xl shadow-xl shrink-0">
                {category.icon ?? "🛠️"}
              </div>
              <div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h1 className="text-2xl sm:text-4xl font-black text-white">{category.name}</h1>
                </div>
                <p className="text-xs sm:text-sm text-zinc-400 mt-1">
                  {category.subcategories.length} زیرشاخه • {allSpecialties.length.toLocaleString("fa-IR")} عنوان تخصص در دسته‌بندی کاریکسو
                </p>
              </div>
            </div>

            <Link
              href={`/client/create-request?category=${category.slug}`}
              className="px-5 py-3 bg-blue-600 hover:bg-blue-500 rounded-2xl text-xs font-bold text-white shadow-lg shadow-blue-600/25 transition-all shrink-0"
            >
              ثبت سفارش در {category.name}
            </Link>
          </div>
        </div>
      </section>

      {/* Subcategories and Specialties */}
      <main className="flex-1 max-w-6xl mx-auto w-full px-4 sm:px-6 py-12 space-y-10">
        <div className="space-y-8">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-black text-white flex items-center gap-2">
              <Layers size={20} className="text-blue-400" />
              <span>زیرشاخه‌ها و تخصص‌های {category.name}</span>
            </h2>
            <span className="text-xs text-zinc-400">{allSpecialties.length.toLocaleString("fa-IR")} خدمت در دسته‌بندی</span>
          </div>

          <div className="space-y-6">
            {category.subcategories.map((sub) => {
              const subSpecialties = sub.specialties;
              const groups = sub.groups;
              return (
                <div
                  key={sub.slug}
                  id={sub.slug}
                  className="bg-zinc-900/50 border border-zinc-800/80 rounded-3xl p-6 transition-all hover:border-zinc-700 scroll-mt-24"
                >
                  <div className="flex items-center justify-between mb-4 pb-3 border-b border-zinc-800/60">
                    <div>
                      <h3 className="font-bold text-base text-white">{sub.name}</h3>
                      {sub.keywords && sub.keywords.length > 0 && (
                        <p className="text-[11px] text-zinc-400 mt-0.5">
                          کلمات مرتبط: {sub.keywords.slice(0, 4).join("، ")}
                        </p>
                      )}
                    </div>
                    <span className="text-xs font-medium text-blue-400 bg-blue-500/10 px-3 py-1 rounded-xl border border-blue-500/20">
                      {subSpecialties.length} تخصص
                    </span>
                  </div>

                  {groups.length > 0 ? (
                    <div className="space-y-5">
                      {groups.map((group) => (
                        <div key={group.slug}>
                          <div className="flex items-center gap-2 mb-3">
                            <span className="text-xs font-bold text-amber-400 bg-amber-500/10 px-2.5 py-1 rounded-lg border border-amber-500/20">
                              {group.name}
                            </span>
                            <span className="text-[10px] text-zinc-500">{group.specialties.length} خدمت</span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                            {group.specialties.map((sp) => (
                              <Link
                                key={sp.slug}
                                href={`/service/${sp.slug}`}
                                className="bg-zinc-950/70 border border-zinc-800/80 hover:border-blue-500/50 hover:bg-zinc-900/90 rounded-2xl p-4 transition-all group flex flex-col justify-between"
                              >
                                <div>
                                  <div className="flex items-center justify-between mb-1.5">
                                    <h4 className="font-bold text-sm text-zinc-200 group-hover:text-blue-400 transition-colors">
                                      {sp.name}
                                    </h4>
                                    <ChevronLeft size={14} className="text-zinc-500 group-hover:text-blue-400 transition-colors" />
                                  </div>
                                  {sp.keywords && sp.keywords.length > 0 && (
                                    <p className="text-[10px] text-zinc-400 line-clamp-1">
                                      {sp.keywords.slice(0, 3).join(" • ")}
                                    </p>
                                  )}
                                </div>

                                <div className="mt-3 pt-2.5 border-t border-zinc-900 flex items-center justify-between text-[11px]">
                                  <span className="text-emerald-400 flex items-center gap-1">
                                    <CheckCircle2 size={12} />
                                    جزئیات خدمت
                                  </span>
                                  <span className="text-blue-400 font-bold group-hover:underline">مشاهده متخصصان ←</span>
                                </div>
                              </Link>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {subSpecialties.map((sp) => (
                        <Link
                          key={sp.slug}
                          href={`/service/${sp.slug}`}
                          className="bg-zinc-950/70 border border-zinc-800/80 hover:border-blue-500/50 hover:bg-zinc-900/90 rounded-2xl p-4 transition-all group flex flex-col justify-between"
                        >
                          <div>
                            <div className="flex items-center justify-between mb-1.5">
                              <h4 className="font-bold text-sm text-zinc-200 group-hover:text-blue-400 transition-colors">
                                {sp.name}
                              </h4>
                              <ChevronLeft size={14} className="text-zinc-500 group-hover:text-blue-400 transition-colors" />
                            </div>
                            {sp.keywords && sp.keywords.length > 0 && (
                              <p className="text-[10px] text-zinc-400 line-clamp-1">
                                {sp.keywords.slice(0, 3).join(" • ")}
                              </p>
                            )}
                          </div>

                          <div className="mt-3 pt-2.5 border-t border-zinc-900 flex items-center justify-between text-[11px]">
                            <span className="text-emerald-400 flex items-center gap-1">
                              <CheckCircle2 size={12} />
                              جزئیات خدمت
                            </span>
                            <span className="text-blue-400 font-bold group-hover:underline">مشاهده متخصصان ←</span>
                          </div>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <aside className="flex flex-wrap gap-4 border-t border-zinc-800 pt-6" aria-label="ابزارهای مرتبط">
          <Link href={`/specialists?category=${category.slug}`} className="text-blue-300 hover:underline">جست‌وجوی متخصص در {category.name}</Link>
          <Link href="/guides" className="text-blue-300 hover:underline">راهنمای برآورد قیمت و مقایسهٔ پیشنهادها</Link>
        </aside>
      </main>

      <Footer />
    </div>
  );
}
