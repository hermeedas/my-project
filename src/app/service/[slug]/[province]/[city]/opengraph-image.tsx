import { getServiceCitySeoData, resolveServiceSlug } from "@/services/seo/serviceSeo";
import { renderServiceShareImage } from "@/core/og/serviceShareImage";
import { PROVINCE_BY_SLUG } from "@/db/geography";

export const runtime = "nodejs";
export const alt = "سفارش آنلاین خدمات در شهر شما | کاریکسو";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function ServiceCityOpenGraphImage({
  params,
}: {
  params: Promise<{ slug: string; province: string; city: string }>;
}) {
  const { slug, province, city } = await params;
  let serviceName: string | undefined;
  let categoryName: string | undefined;
  let cityName: string | undefined;
  let provinceName: string | undefined;
  let supplyCount: number | undefined;

  try {
    const data = await getServiceCitySeoData(slug, province, city);
    if (data) {
      serviceName = data.specialty.name;
      categoryName = data.specialty.categoryName;
      cityName = data.city.name;
      provinceName = data.province.name;
      supplyCount = data.citySupplyCount;
    } else {
      const sp = await resolveServiceSlug(slug);
      if (sp) {
        serviceName = sp.name;
        categoryName = sp.categoryName;
      }
      const prov = PROVINCE_BY_SLUG.get(province);
      if (prov) {
        provinceName = prov.name;
      }
      // cityName resolution requires the city registry; skip if not present.
    }
  } catch {
    // DB unavailable (e.g. build-time) — generic share image, no crash.
  }

  return renderServiceShareImage({
    serviceName: serviceName ?? "خدمات کاریکسو",
    categoryName,
    cityName,
    provinceName,
    supplyCount,
  });
}
