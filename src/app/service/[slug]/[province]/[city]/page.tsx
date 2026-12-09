import { siteOrigin } from "@/services/seo/site";
import { JsonLd, PageSeo } from "@/components/seo/PageSeo";
import { pageMetadata, type PageSeoInput } from "@/services/seo/metadata";
import { publicPages } from "@/services/seo/publicPages";
import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import {
  resolveServiceSlug, getServiceCitySeoData,
  getIndexableServiceMatrix,
} from "@/services/seo/serviceSeo";
import {
  serviceCityTitle,
  serviceCityDescription,
} from "@/services/seo/seoCopy";
import { serviceLd } from "@/services/seo/jsonLd";
import { ServiceCitySeoPageBody } from "@/components/seo/ServiceSeoPage";

export const revalidate = 3600;
export const dynamicParams = true;

// Only PRERENDER service×city combos that genuinely have city-level supply —
// never the blind service×city matrix.
export async function generateStaticParams() {
  try {
    const matrix = await getIndexableServiceMatrix();
    const params: { slug: string; province: string; city: string }[] = [];
    for (const entry of matrix) {
      for (const c of entry.cities) {
        params.push({ slug: entry.slug, province: c.provinceSlug, city: c.citySlug });
      }
    }
    return params.slice(0, 1000);
  } catch {
    return [];
  }
}

type Params = { slug: string; province: string; city: string };
type Props = { params: Promise<Params> };

async function load({ slug, province, city }: Params) {
  const specialty = await resolveServiceSlug(slug);
  if (!specialty) notFound();
  // Validate the exact geography before redirecting so invalid combinations
  // are 404 rather than redirect chains. Do not carry untrusted query strings.
  const data = await getServiceCitySeoData(specialty.slug, province, city);
  if (!data) notFound();
  if (slug !== specialty.slug) permanentRedirect(`/service/${specialty.slug}/${province}/${city}`);
  const page: PageSeoInput = { path: `/service/${specialty.slug}/${data.province.slug}/${data.city.slug}`, title: serviceCityTitle(specialty, data.city.name),
    description: serviceCityDescription(specialty, data.city.name, data.citySupplyCount), index: data.cityIndexable, dynamicImage: true };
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
    { label: data.province.name, path: `/service/${specialty.slug}/${data.province.slug}` as const },
    { label: data.city.name, path: page.path },
  ];
  return <>
    <PageSeo page={page} crumbs={crumbs} showTrail={false} />
    {page.index && <JsonLd data={serviceLd({ specialty, url: `${siteOrigin}${page.path}`, description: page.description, areaServedName: data.city.name, areaServedType: "City", areaContainedInName: data.province.name, })} />}
    <ServiceCitySeoPageBody data={data} />
  </>;
}
