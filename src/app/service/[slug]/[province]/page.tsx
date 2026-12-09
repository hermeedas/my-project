import { siteOrigin } from "@/services/seo/site";
import { JsonLd, PageSeo } from "@/components/seo/PageSeo";
import { pageMetadata, type PageSeoInput } from "@/services/seo/metadata";
import { publicPages } from "@/services/seo/publicPages";
import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import {
  resolveServiceSlug, getServiceLocationSeoData,
  getIndexableServiceMatrix,
} from "@/services/seo/serviceSeo";
import {
  serviceLocationTitle,
  serviceLocationDescription,
} from "@/services/seo/seoCopy";
import { serviceLd } from "@/services/seo/jsonLd";
import { ServiceLocationSeoPageBody } from "@/components/seo/ServiceSeoPage";

export const revalidate = 3600;
export const dynamicParams = true;

// Only PRERENDER combos that genuinely have supply — never the blind matrix.
export async function generateStaticParams() {
  try {
    const matrix = await getIndexableServiceMatrix();
    const params: { slug: string; province: string }[] = [];
    for (const entry of matrix) {
      for (const province of entry.provinceSlugs) {
        params.push({ slug: entry.slug, province });
      }
    }
    return params.slice(0, 500);
  } catch {
    return [];
  }
}

type Params = { slug: string; province: string };
type Props = { params: Promise<Params> };

async function load({ slug, province }: Params) {
  const specialty = await resolveServiceSlug(slug);
  if (!specialty) notFound();
  // Validate the exact geography before redirecting so invalid combinations
  // are 404 rather than redirect chains. Do not carry untrusted query strings.
  const data = await getServiceLocationSeoData(specialty.slug, province);
  if (!data) notFound();
  if (slug !== specialty.slug) permanentRedirect(`/service/${specialty.slug}/${province}`);
  const page: PageSeoInput = { path: `/service/${specialty.slug}/${data.province.slug}`, title: serviceLocationTitle(specialty, data.province.name),
    description: serviceLocationDescription(specialty, data.province.name, data.locationSupplyCount), index: data.locationIndexable, dynamicImage: true };
  return { data, page, specialty };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return pageMetadata((await load(await params)).page);
}

export default async function ServicePage({ params }: Props) {
  const { data, page, specialty } = await load(await params);
  const crumbs = [publicPages.services,
    { label: specialty.categoryName, path: `/services/${specialty.categorySlug}` as const },
    { label: specialty.name, path: `/service/${specialty.slug}` as const },
    { label: data.province.name, path: page.path },
  ];
  return <>
    <PageSeo page={page} crumbs={crumbs} showTrail={false} />
    {page.index && <JsonLd data={serviceLd({ specialty, url: `${siteOrigin}${page.path}`, description: page.description, areaServedName: data.province.name, })} />}
    <ServiceLocationSeoPageBody data={data} />
  </>;
}
