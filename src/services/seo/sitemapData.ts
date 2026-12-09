import { unstable_cache } from "next/cache";
import { db } from "@/db";
import { fetchCatalogTree } from "@/db/catalog";
import { getIndexableServiceMatrix } from "./serviceSeo";
import { buildSitemapEntries } from "./sitemapEntries";

// Hosting builds have no production DB. Read on request and cache ONLY a real,
// non-empty supply. An empty result (zero supply, or a query that succeeds
// while the catalog is momentarily inconsistent) must NOT enter the cache —
// otherwise a stale `[]` would be served for `revalidate` seconds, surviving
// restarts, and the sitemap would silently lose every service URL. Rejecting
// inside the cached callback keeps emptiness out of the incremental cache;
// the caller catches and fails closed (omits URLs) with an error log.
const readSupply = unstable_cache(
  async () => {
    const matrix = await getIndexableServiceMatrix();
    if (matrix.length === 0) {
      throw new Error("Empty service matrix; refusing to cache a sitemap without service URLs");
    }
    return matrix;
  },
  ["seo-service-matrix-v3"],
  { revalidate: 3600 }
);

// Top-level category paths — live DB so admin-created categories are indexed.
// Empty is refused for the same reason as the supply; a fresh pre-seed deploy
// simply recomputes per request until the catalog is materialized.
const readCategorySlugs = unstable_cache(
  async () => {
    const tree = await fetchCatalogTree(db, { activeOnly: true });
    const slugs = tree.categories.map((c) => c.slug);
    if (slugs.length === 0) {
      throw new Error("Empty catalog category tree; refusing to cache a sitemap without category URLs");
    }
    return slugs;
  },
  ["sitemap-category-slugs-v2"],
  { revalidate: 3600 }
);

export async function loadSitemap() {
  const [matrix, categorySlugs] = await Promise.all([
    // Fail closed (omit URLs) but never silently: an empty sitemap must be
    // diagnosable in server logs.
    readSupply().catch((error) => {
      console.error("[sitemap] service matrix read failed:", error);
      return [] as Awaited<ReturnType<typeof getIndexableServiceMatrix>>;
    }),
    readCategorySlugs().catch((error) => {
      console.error("[sitemap] category slugs read failed:", error);
      return [] as string[];
    }),
  ]);
  return buildSitemapEntries(matrix, categorySlugs);
}
