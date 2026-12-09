// ─── TAXONOMY → DATABASE SEED ROWS ─────────────────────────────────────────
// The ONLY place that derives DB rows from the taxonomy single source of
// truth. Both seed entry points (src/db/seed-db.ts, src/db/sync-reference-data.ts
// and the dev /api/seed route) consume these builders so the `categories` /
// `services` tables are always a pure, complete mirror of taxonomy.ts:
//   categories: 25 top-level rows + 100 subcategory rows + 18 group rows
//     (parent_id hierarchy: top → subcategory → group)
//   services:   all 901 specialty rows (category_id = group slug when the
//     specialty lives under a 4th-level group, else the subcategory slug)
// Presentation metadata (keywords / nameEn / description) rides in jsonb
// `attributes` — never in catalog-semantic columns beyond icon/sort_order.
// Any category/subcategory/group/specialty added to taxonomy.ts propagates
// here automatically — no separate hand-maintained list may exist.

import { CATEGORIES, ALL_SUBCATEGORIES, ALL_SPECIALTIES, serviceIdFromSlug } from "./taxonomy";

export interface CategorySeedRow {
  id: string;
  name: string;
  slug: string;
  icon: string | null;
  parentId: string | null;
  sortOrder: number;
  attributes: Record<string, unknown>;
}

export interface ServiceSeedRow {
  id: string;
  categoryId: string;
  name: string;
  slug: string;
  sortOrder: number;
  attributes: Record<string, unknown>;
}

export interface TaxonomySeedRows {
  categoryRows: CategorySeedRow[];
  serviceRows: ServiceSeedRow[];
}

function presentationAttributes(v: {
  keywords?: string[];
  synonyms?: string[];
  relatedSlugs?: string[];
  nameEn?: string;
  description?: string;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (v.keywords?.length) out.keywords = v.keywords;
  if (v.synonyms?.length) out.synonyms = v.synonyms;
  if (v.relatedSlugs?.length) out.relatedSlugs = v.relatedSlugs;
  if (v.nameEn) out.nameEn = v.nameEn;
  if (v.description) out.description = v.description;
  return out;
}

export function buildTaxonomySeedRows(): TaxonomySeedRows {
  const categoryRows: CategorySeedRow[] = [
    ...CATEGORIES.map((c, i) => ({
      id: c.slug,
      name: c.name,
      slug: c.slug,
      icon: c.icon,
      parentId: null,
      sortOrder: i,
      attributes: presentationAttributes(c),
    })),
    ...ALL_SUBCATEGORIES.map((sub, i) => ({
      id: sub.slug,
      name: sub.name,
      slug: sub.slug,
      icon: null,
      parentId: sub.categorySlug,
      sortOrder: i,
      attributes: presentationAttributes(sub),
    })),
    ...ALL_SUBCATEGORIES.flatMap((sub) =>
      (sub.services ?? []).map((group, i) => ({
        id: group.slug,
        name: group.name,
        slug: group.slug,
        icon: null,
        parentId: sub.slug,
        // Ordering within the parent subcategory follows the seed array order.
        sortOrder: i,
        attributes: presentationAttributes(group),
      }))
    ),
  ];

  // serviceId → parent (group slug when grouped, else subcategory slug)
  const parentByServiceId = new Map<string, string>();
  for (const sub of ALL_SUBCATEGORIES) {
    for (const s of sub.specialties) parentByServiceId.set(serviceIdFromSlug(s.slug), sub.slug);
    for (const g of sub.services ?? []) {
      for (const s of g.specialties) parentByServiceId.set(serviceIdFromSlug(s.slug), g.slug);
    }
  }

  const serviceRows: ServiceSeedRow[] = ALL_SPECIALTIES.map((s, i) => ({
    id: serviceIdFromSlug(s.slug),
    categoryId: parentByServiceId.get(serviceIdFromSlug(s.slug)) ?? s.subcategorySlug,
    name: s.name,
    slug: s.slug,
    sortOrder: i,
    attributes: presentationAttributes(s),
  }));

  return { categoryRows, serviceRows };
}
