import { getServiceSeoData, resolveServiceSlug } from "@/services/seo/serviceSeo";
import { renderServiceShareImage } from "@/core/og/serviceShareImage";

export const runtime = "nodejs";
export const alt = "سفارش آنلاین خدمات در کاریکسو";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function ServiceOpenGraphImage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  let serviceName: string | undefined;
  let categoryName: string | undefined;
  let supplyCount: number | undefined;

  try {
    const data = await getServiceSeoData(slug);
    if (data) {
      serviceName = data.specialty.name;
      categoryName = data.specialty.categoryName;
      supplyCount = data.supplyCount;
    } else {
      const sp = await resolveServiceSlug(slug);
      if (sp) {
        serviceName = sp.name;
        categoryName = sp.categoryName;
      }
    }
  } catch {
    // DB unavailable (e.g. build-time) — generic share image, no crash.
  }

  return renderServiceShareImage({
    serviceName: serviceName ?? "خدمات کاریکسو",
    categoryName,
    supplyCount,
  });
}
