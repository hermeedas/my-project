// ─── KARIXO CITY-LEVEL SEO REGISTRY ─────────────────────────────────────────
// Derives CLEAN, human-readable city SEO slugs from the geography SSOT
// (db/geography.ts) so we can build city-level Local SEO landing pages
// (SERVICE × CITY) — e.g. «لوله کش شیراز», «آرایشگر مشهد» — WITHOUT touching the
// underlying geography data model or inventing new places.
//
// Why a derived registry (evidence-based):
//   • DB city ids/slugs are index-based and ugly ("shiraz-0", "tehran-city-0")
//     and county names repeat across counties — unusable as SEO URLs.
//   • The COUNTY (شهرستان) seat is the real "major city" people search for; its
//     county slug is clean and unique within a province ("shiraz", "mashhad").
//   • Supply in the DB is stored per specialist_profiles.city_id, and every DB
//     city id equals its slug of the form `<countySlug>-<index>`. So a county
//     maps deterministically to the exact set of DB city ids beneath it.
//
// A city page is therefore an aggregation over a county: it targets the county
// seat's name (the searched city) and matches supply for any DB city in that
// county. Indexability is still decided ONLY by real, eligible supply — this
// module never asserts a city is served; it only provides the URL/name mapping.

import {
  PROVINCES,
  ALL_CITIES,
  PROVINCE_BY_SLUG,
  type Province,
} from "@/db/geography";

export interface SeoCity {
  /** Clean SEO slug, unique within its province (e.g. "shiraz", "tehran"). */
  slug: string;
  /** Persian display name = the county seat / major city name. */
  name: string;
  provinceSlug: string;
  provinceName: string;
  /** Underlying county slug in geography.ts. */
  countySlug: string;
  /** Every DB city id (== slug) inside this county — for supply matching. */
  dbCityIds: string[];
}

/** Clean a county slug into a city SEO slug ("tehran-city" → "tehran"). */
function cleanCitySlug(countySlug: string): string {
  return countySlug.replace(/-city$/, "");
}

// Build one SeoCity per county. Key = `${provinceSlug}/${citySlug}` so the same
// clean slug in two different provinces never collides.
const SEO_CITY_LIST: SeoCity[] = [];
const SEO_CITY_BY_KEY = new Map<string, SeoCity>();

for (const province of PROVINCES) {
  const seenInProvince = new Set<string>();
  for (const county of province.counties) {
    let slug = cleanCitySlug(county.slug);
    // Guard against an intra-province clean-slug clash (fall back to raw slug).
    if (seenInProvince.has(slug)) slug = county.slug;
    seenInProvince.add(slug);

    const dbCityIds = ALL_CITIES.filter(
      (c) => c.provinceSlug === province.slug && c.countySlug === county.slug
    ).map((c) => c.slug);

    const city: SeoCity = {
      slug,
      name: county.name,
      provinceSlug: province.slug,
      provinceName: province.name,
      countySlug: county.slug,
      dbCityIds,
    };
    SEO_CITY_LIST.push(city);
    SEO_CITY_BY_KEY.set(`${province.slug}/${slug}`, city);
  }
}

export const SEO_CITIES: readonly SeoCity[] = SEO_CITY_LIST;

/** Resolve a (provinceSlug, citySlug) pair to its SEO city, or null. */
export function resolveSeoCity(provinceSlug: string, citySlug: string): SeoCity | null {
  return SEO_CITY_BY_KEY.get(`${provinceSlug}/${citySlug}`) ?? null;
}

/** All SEO cities within one province (for province → city internal links). */
export function seoCitiesInProvince(provinceSlug: string): SeoCity[] {
  return SEO_CITY_LIST.filter((c) => c.provinceSlug === provinceSlug);
}

/** Map a DB city id (e.g. "shiraz-0") back to its SEO city, or null. */
const SEO_CITY_BY_DB_ID = new Map<string, SeoCity>();
for (const c of SEO_CITY_LIST) {
  for (const id of c.dbCityIds) SEO_CITY_BY_DB_ID.set(id, c);
}
export function seoCityForDbCityId(dbCityId: string): SeoCity | null {
  return SEO_CITY_BY_DB_ID.get(dbCityId) ?? null;
}

/** Province lookup passthrough (keeps SEO callers off geography internals). */
export function provinceForSlug(provinceSlug: string): Province | undefined {
  return PROVINCE_BY_SLUG.get(provinceSlug);
}

export const CITY_SEO_STATS = {
  provinces: PROVINCES.length,
  seoCities: SEO_CITY_LIST.length,
};
