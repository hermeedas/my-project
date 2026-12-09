// ─── CANONICAL TOP-LEVEL CATEGORY SLUGS (stable public contract) ────────────
// The 25 top-level service-category slugs are the platform's permanent public
// contract: they appear in URLs (/services/<slug>), the sitemap, the SEO
// landing pages, the deposit policy and the risk classifier. The DB seed
// materializes exactly this set; admin panels may rename display names,
// keywords and descriptions, and may create or deactivate subtrees — the 25
// slugs themselves are stable identifiers, never a second copy of the catalog.
//
// Keep in sync with the seeded top-level categories (taxonomy.ts). If this
// list and the seed ever disagree, the seed is the bug — do not fork this.

export const CANONICAL_TOP_CATEGORY_SLUGS = [
  "facilities",
  "building-repair",
  "home-electronics",
  "cleaning",
  "transport",
  "auto",
  "digital",
  "beauty",
  "education",
  "health-care",
  "professional-services",
  "events",
  "photography",
  "carpentry",
  "gardening",
  "security",
  "design-art",
  "fitness",
  "pet-care",
  "tailoring",
  "industrial",
  "real-estate",
  "tourism",
  "food",
  "entertainment",
] as const;

const CANONICAL_SET = new Set<string>(CANONICAL_TOP_CATEGORY_SLUGS);

/** True when `slug` is one of the 25 stable top-level contract slugs. */
export function isCanonicalTopCategorySlug(slug: string): boolean {
  return CANONICAL_SET.has(slug);
}
