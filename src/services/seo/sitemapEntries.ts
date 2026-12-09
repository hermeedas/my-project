import type { MetadataRoute } from "next";
import type { SitemapServiceEntry } from "@/services/seo/serviceSeo";
import { siteOrigin } from "@/services/seo/site";
import { publicPages } from "./publicPages";
import { guideFor, guideSlugs } from "./articles";

/**
 * Category paths come from the LIVE DB catalog (active top-level categories),
 * supplied by the caller — admin-created categories must appear in the sitemap
 * without a code deploy. When omitted (e.g. unit fixtures), only the static
 * pages, the service matrix and the guides are emitted.
 */
export function buildSitemapEntries(
  matrix: readonly SitemapServiceEntry[],
  categorySlugs: readonly string[] = []
): MetadataRoute.Sitemap {
  const paths = new Set<string>([...Object.values(publicPages).map((p) => p.path), ...categorySlugs.map((slug) => `/services/${slug}`)]);
  for (const entry of [...matrix].sort((a, b) => a.slug.localeCompare(b.slug))) {
    const root = `/service/${entry.slug}`;
    paths.add(root);
    for (const province of [...entry.provinceSlugs].sort()) paths.add(`${root}/${province}`);
    for (const city of entry.cities.map((c) => `${c.provinceSlug}/${c.citySlug}`).sort()) paths.add(`${root}/${city}`);
  }
  return [...Array.from(paths, (path) => ({ url: `${siteOrigin}${path}` })),
    ...guideSlugs.map((slug) => ({ url: `${siteOrigin}/guides/${slug}`, lastModified: guideFor(slug)!.dates.updatedAt }))];
}
