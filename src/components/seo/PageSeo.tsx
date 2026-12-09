import Link from "next/link";
import { headers } from "next/headers";
import { breadcrumbLd } from "@/services/seo/jsonLd";
import { webPageLd, type PageSeoInput } from "@/services/seo/metadata";
import { serializeJsonLd, siteOrigin } from "@/services/seo/site";

export type Crumb = { label: string; path: `/${string}` };

export async function JsonLd({ data }: { data: Record<string, unknown> }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return <script nonce={nonce} type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }} />;
}

export function PageSeo({ page, crumbs = [], showTrail = true }: { page: PageSeoInput; crumbs?: Crumb[]; showTrail?: boolean }) {
  const trail = [{ label: "خانه", path: "/" }, ...crumbs];
  return <>
    {page.index !== false && <JsonLd data={webPageLd(page, crumbs.length > 0)} />}
    {crumbs.length > 0 && <JsonLd data={{ ...breadcrumbLd(trail.map(({ label, path }) => ({ name: label, url: `${siteOrigin}${path}` }))), "@id": `${siteOrigin}${page.path}#breadcrumb` }} />}
    {crumbs.length > 0 && showTrail && <BreadcrumbTrail crumbs={crumbs} />}
  </>;
}

export function BreadcrumbTrail({ crumbs }: { crumbs: Crumb[] }) {
  const trail: Crumb[] = [{ label: "خانه", path: "/" }, ...crumbs];
  return <nav aria-label="مسیر صفحه" className="mx-auto w-full max-w-7xl px-4 pt-3 text-sm text-text-muted">
    <ol className="flex flex-wrap items-center gap-2">
      {trail.map(({ label, path }, i) => <li key={path} className="inline-flex items-center gap-2">
        {i > 0 && <span aria-hidden="true">/</span>}
        {i === trail.length - 1 ? <span aria-current="page">{label}</span> : <Link className="hover:underline" href={path}>{label}</Link>}
      </li>)}
    </ol>
  </nav>;
}
