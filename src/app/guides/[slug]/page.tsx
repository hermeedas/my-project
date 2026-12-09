import Link from "next/link";
import { notFound } from "next/navigation";
import { AppPage } from "@/components/layout/AppPage";
import { JsonLd, PageSeo } from "@/components/seo/PageSeo";
import { guideFor, guideSlugs } from "@/services/seo/articles";
import { language, organizationId, pageMetadata, type PageSeoInput } from "@/services/seo/metadata";
import { publicPages } from "@/services/seo/publicPages";
import { siteOrigin } from "@/services/seo/site";
import { db } from "@/db";
import { fetchCatalogSnapshot } from "@/db/catalog";

type Props = { params: Promise<{ slug: string }> };
// ISR — service display names come from the live DB catalog. Build without a
// reachable DB degrades the link labels to the slug; ISR refills them.
export const revalidate = 3600;
export const dynamicParams = false;
export function generateStaticParams() { return guideSlugs.map((slug) => ({ slug })); }

async function getGuide(slug: string) {
  const guide = guideFor(slug);
  if (!guide) notFound();
  let service: { slug: string; name: string; categorySlug: string | null; categoryName: string | null } | null = null;
  try {
    const snapshot = await fetchCatalogSnapshot(db, { activeOnly: true });
    const match = snapshot.find((sp) => sp.slug === slug);
    if (match) {
      service = { slug: match.slug, name: match.name, categorySlug: match.categorySlug ?? null, categoryName: match.categoryName ?? null };
    }
  } catch {
    service = null; // build-time without a reachable DB
  }
  if (!service) service = { slug, name: slug, categorySlug: null, categoryName: null };
  const page: PageSeoInput = { path: `/guides/${guide.slug}`, title: `${guide.title} | کاریکسو`, description: guide.answer, dates: guide.dates };
  return { guide, page, service };
}
export async function generateMetadata({ params }: Props) {
  return pageMetadata((await getGuide((await params).slug)).page);
}

function DateLabel({ value }: { value: string }) {
  const date = new Intl.DateTimeFormat("fa-IR", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));
  return <time dateTime={value}>{date}</time>;
}

export default async function GuidePage({ params }: Props) {
  const { guide, page, service } = await getGuide((await params).slug);
  const url = `${siteOrigin}${page.path}`;
  return <AppPage maxWidth="4xl" footer>
    <PageSeo page={page} crumbs={[publicPages.guides, { label: service.name, path: page.path }]} />
    <JsonLd data={{ "@context": "https://schema.org", "@type": "Article", "@id": `${url}#article`, url,
      headline: guide.title, description: guide.answer, inLanguage: language,
      mainEntityOfPage: { "@id": `${url}#webpage` }, author: { "@id": organizationId }, publisher: { "@id": organizationId },
      datePublished: guide.dates.publishedAt, dateModified: guide.dates.updatedAt }} />
    <article className="space-y-8 py-6 leading-loose">
      <header className="space-y-4 border-b border-border pb-6">
        <p className="text-sm text-text-muted"><Link className="hover:underline" href="/about">کاریکسو</Link> • آخرین بازبینی: <DateLabel value={guide.reviewedAt} />
          {guide.dates.publishedAt && <> • انتشار: <DateLabel value={guide.dates.publishedAt} /></>}</p>
        <h1 className="text-3xl font-black leading-relaxed sm:text-4xl">{guide.title}</h1>
        <p className="text-text-secondary">{guide.answer}</p>
      </header>
      {guide.sections.map(({ question, answer }, i) => <section key={question} aria-labelledby={`answer-${i}`} className="space-y-3">
        <h2 id={`answer-${i}`} className="text-xl font-bold">{question}</h2><p className="text-text-secondary">{answer}</p>
      </section>)}
      <aside className="space-y-3 rounded-xl border border-border bg-surface p-5" aria-label="مسیر ادامه">
        <p className="text-sm text-text-secondary">این راهنما تعرفهٔ ثابت، عرضهٔ محلی یا نتیجهٔ سفارش را تضمین نمی‌کند. وضعیت عرضه و شرایط خدمت را پیش از ثبت درخواست بررسی کنید.</p>
        <ul className="flex flex-wrap gap-4 text-sm text-accent">
          <li><Link className="hover:underline" href={`/service/${service.slug}`}>عرضه و ثبت درخواست {service.name}</Link></li>
          {service.categorySlug && service.categoryName && (
            <li><Link className="hover:underline" href={`/services/${service.categorySlug}`}>دیگر خدمات {service.categoryName}</Link></li>
          )}
          <li><Link className="hover:underline" href="/guides">همهٔ راهنماهای کاریکسو</Link></li>
        </ul>
      </aside>
    </article>
  </AppPage>;
}
