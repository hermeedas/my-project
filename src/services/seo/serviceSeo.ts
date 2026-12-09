// ─── KARIXO SERVICE-SEO DATA SERVICE ────────────────────────────────────────
// The SINGLE source of truth for service + service×location SEO landing pages.
// Every indexability decision, every canonical URL, and every sitemap entry for
// service pages flows through here so robots / canonical / sitemap can never
// drift from one another.
//
// Data model (already in the codebase — nothing invented):
//   Service ids come straight from the DB row (admin-created ids included —
//   nothing is derived from a slug at runtime).
//   The DB catalog tree (categories/services, groups since migration 0099)
//   is the ONLY source for which entities exist and what they are called.
//   specialist_services (is_active)    → which specialists offer a service
//   specialist_profiles + listing view → PUBLIC gate (approved + available + active)
//   specialist_profiles.province_id    → provable location supply (province level)
//   provinces                          → geography.PROVINCES (31, clean slugs)
//
// LOCATION GRANULARITY = PROVINCE and CITY (two indexable tiers):
//   • PROVINCE — clean unique slugs ("tehran","fars"); matched on
//     specialist_profiles.province_id.
//   • CITY — clean slugs derived from the county seat (see seo/cities.ts);
//     matched on specialist_profiles.city_id via the county's DB city ids.
// Both tiers are indexable ONLY when ≥1 PUBLIC specialist who offers that
// service is genuinely based in that province / city — proven by the DB, never
// the blind service×geography matrix. City pages capture «… شیراز/مشهد/اصفهان»
// searches; province pages capture the broader region.

// NOTE: server-only module — it imports `@/db` (pg pool) so it can never be
// bundled into a Client Component; keep all imports of it inside server code.
import { siteOrigin as baseUrl } from "@/services/seo/site";
import { cache } from "react";
import { and, eq, sql, desc } from "drizzle-orm";
import { db } from "@/db";
import {
  services,
  specialistProfiles,
  specialistServices,
  marketplaceSpecialistAccounts,
  provinces as provincesTable,
} from "@/db/schema";
import {
  fetchCatalogSnapshot,
  type CatalogFlatSpecialty,
} from "@/db/catalog";
import { resolveRiskProfiles } from "@/db/catalog";
import type { ServiceRiskProfile } from "@/db/service-risk";
import { PROVINCE_BY_SLUG, type Province } from "@/db/geography";
import { PUBLIC_SPECIALIST_CONDITIONS } from "@/services/search/specialistSearch";
import {
  resolveSeoCity,
  seoCityForDbCityId,
  type SeoCity,
} from "./cities";



/** Minimum PUBLIC specialists offering a service for its page to be indexable. */
export const MIN_SERVICE_SUPPLY = 1;
/** Minimum PUBLIC specialists in a province for a service×province page. */
export const MIN_LOCATION_SUPPLY = 1;
/** Minimum PUBLIC specialists in a city for a service×city page. */
export const MIN_CITY_SUPPLY = 1;

// ── Public-eligibility predicate (mirrors PUBLIC_SPECIALIST_CONDITIONS) ──────
// One public-visibility predicate for every SEO surface (robots, canonical,
// sitemap, supply counts). Identity is tested through the shared filter so the
// SEO supply set can never disagree with the marketplace/search supply set.
const PUBLIC_AND = and(...PUBLIC_SPECIALIST_CONDITIONS);
const ACTIVE_OFFER = and(eq(specialistServices.isActive, true), eq(services.isActive, true));


export interface ServiceLocationSupply {
  provinceSlug: string;
  provinceName: string;
  count: number;
}

export interface ServiceCitySupply {
  citySlug: string;
  cityName: string;
  provinceSlug: string;
  provinceName: string;
  count: number;
}

export interface ServiceSeoData {
  specialty: CatalogFlatSpecialty;
  serviceId: string;
  serviceSlug: string;
  /** DB-resolved risk (override → seeded rule → null fail-closed). */
  risk: ServiceRiskProfile | null;
  supplyCount: number;
  indexable: boolean;
  locations: ServiceLocationSupply[]; // provinces WITH real supply
  cities: ServiceCitySupply[]; // cities WITH real supply (Local SEO tier)
  relatedServices: CatalogFlatSpecialty[];
  siblingServices: CatalogFlatSpecialty[]; // other services in the same subcategory
}

export interface ServiceLocationSeoData extends ServiceSeoData {
  province: Province;
  provinceSlug: string;
  locationSupplyCount: number;
  locationIndexable: boolean;
  otherLocations: ServiceLocationSupply[]; // sibling provinces for this service
  citiesInProvince: ServiceCitySupply[]; // supplied cities within this province
}

export interface ServiceCitySeoData extends ServiceSeoData {
  city: SeoCity;
  citySlug: string;
  province: Province;
  provinceSlug: string;
  citySupplyCount: number;
  cityIndexable: boolean;
  otherCities: ServiceCitySupply[]; // sibling cities for this service
  provinceSupplyCount: number; // supply in the parent province (for the up-link)
}

// ── URL builders (canonical, one entity → one URL) ──────────────────────────
export function serviceUrl(slug: string): string {
  return `${baseUrl}/service/${slug}`;
}
export function serviceLocationUrl(slug: string, provinceSlug: string): string {
  return `${baseUrl}/service/${slug}/${provinceSlug}`;
}
export function serviceCityUrl(slug: string, provinceSlug: string, citySlug: string): string {
  return `${baseUrl}/service/${slug}/${provinceSlug}/${citySlug}`;
}

/** Per-request memoized catalog snapshot (active entities only). */
const getCatalogSnapshot = cache(() => fetchCatalogSnapshot(db, { activeOnly: true }));

/**
 * Per-request memoized snapshot of EVERY catalog entity, including inactive
 * ones. Used ONLY for entity resolution: a known-but-ineligible entity (e.g.
 * an inactive service) must render a soft-404 (200 + noindex) rather than a
 * hard 404, per the platform's URL contract — unknown slugs 404, known
 * entities always resolve and their indexability is decided from supply.
 * Never used for internal links, supply or JSON-LD enrichment.
 */
const getAllCatalogSnapshot = cache(() => fetchCatalogSnapshot(db, { activeOnly: false }));

/** Resolve a service slug (variant-tolerant) to a DB-backed catalog entity. */
export async function resolveServiceSlug(slug: string): Promise<CatalogFlatSpecialty | null> {
  // tolerate an accidental underscore form (svc-id style)
  const dashed = slug.replace(/_/g, "-");
  const snapshot = await getAllCatalogSnapshot();
  return snapshot.find((s) => s.slug === dashed) ?? null;
}

// ── Related / sibling services (crawlable internal-link graph) ───────────────
function relatedFor(snapshot: readonly CatalogFlatSpecialty[], specialty: CatalogFlatSpecialty): {
  related: CatalogFlatSpecialty[];
  siblings: CatalogFlatSpecialty[];
} {
  const bySlug = new Map(snapshot.map((s) => [s.slug, s]));
  const explicit = (specialty.relatedSlugs ?? [])
    .map((s) => bySlug.get(s))
    .filter((s): s is CatalogFlatSpecialty => Boolean(s));
  const siblings = snapshot.filter(
    (s) =>
      s.subcategorySlug === specialty.subcategorySlug && s.slug !== specialty.slug
  );
  // Fill related from siblings when no explicit relatedSlugs are authored yet.
  const related = explicit.length > 0 ? explicit : siblings.slice(0, 6);
  return { related: related.slice(0, 8), siblings: siblings.slice(0, 12) };
}

// ── Location supply breakdown for one service (provinces with real supply) ──
async function fetchServiceLocationSupply(
  serviceId: string
): Promise<ServiceLocationSupply[]> {
  const rows = await db
    .select({
      provinceSlug: provincesTable.slug,
      provinceName: provincesTable.name,
      count: sql<number>`count(distinct ${specialistProfiles.id})`.mapWith(Number),
    })
    .from(specialistServices)
    .innerJoin(services, eq(services.id, specialistServices.serviceId))
    .innerJoin(specialistProfiles, eq(specialistProfiles.id, specialistServices.specialistId))
    .innerJoin(marketplaceSpecialistAccounts, eq(marketplaceSpecialistAccounts.userId, specialistProfiles.userId))
    .innerJoin(provincesTable, and(eq(provincesTable.id, specialistProfiles.provinceId), eq(provincesTable.isActive, true)))
    .where(
      and(
        PUBLIC_AND,
        eq(specialistServices.serviceId, serviceId),
        ACTIVE_OFFER,
      )
    )
    .groupBy(provincesTable.slug, provincesTable.name)
    .orderBy(desc(sql`count(distinct ${specialistProfiles.id})`));
  return rows.filter((r) => r.count >= MIN_LOCATION_SUPPLY && PROVINCE_BY_SLUG.has(r.provinceSlug));
}

// ── City supply breakdown for one service (cities with real supply) ─────────
// Groups DB supply by specialist_profiles.city_id, then folds every DB city id
// into its clean SEO city (county) so the counts are per searchable city.
async function fetchServiceCitySupply(
  serviceId: string
): Promise<ServiceCitySupply[]> {
  const conds = [
    PUBLIC_AND,
    eq(specialistServices.serviceId, serviceId),
    ACTIVE_OFFER,
  ];
  const rows = await db
    .select({
      cityId: specialistProfiles.cityId,
      provinceSlug: provincesTable.slug,
      count: sql<number>`count(distinct ${specialistProfiles.id})`.mapWith(Number),
    })
    .from(specialistServices)
    .innerJoin(services, eq(services.id, specialistServices.serviceId))
    .innerJoin(specialistProfiles, eq(specialistProfiles.id, specialistServices.specialistId))
    .innerJoin(marketplaceSpecialistAccounts, eq(marketplaceSpecialistAccounts.userId, specialistProfiles.userId))
    .innerJoin(provincesTable, and(eq(provincesTable.id, specialistProfiles.provinceId), eq(provincesTable.isActive, true)))
    .where(and(...conds))
    .groupBy(specialistProfiles.cityId, provincesTable.slug);

  // Fold DB city ids → SEO city (county), summing distinct specialists.
  const byCity = new Map<string, ServiceCitySupply>();
  for (const r of rows) {
    if (!r.cityId) continue;
    const seoCity = seoCityForDbCityId(r.cityId);
    if (!seoCity || seoCity.provinceSlug !== r.provinceSlug) continue;
    const key = `${seoCity.provinceSlug}/${seoCity.slug}`;
    const existing = byCity.get(key);
    if (existing) {
      existing.count += r.count;
    } else {
      byCity.set(key, {
        citySlug: seoCity.slug,
        cityName: seoCity.name,
        provinceSlug: seoCity.provinceSlug,
        provinceName: seoCity.provinceName,
        count: r.count,
      });
    }
  }
  return [...byCity.values()]
    .filter((c) => c.count >= MIN_CITY_SUPPLY)
    .sort((a, b) => b.count - a.count);
}

/**
 * Full data for a /service/[slug] page. Returns null if the slug is not a real
 * taxonomy entity. `indexable` is TRUE only with genuine public supply.
 */
/** Risk for the SEO sensitivity label — DB-authoritative (override wins). */
async function fetchServiceRisk(serviceId: string, specialty: CatalogFlatSpecialty): Promise<ServiceRiskProfile | null> {
  const resolved = await resolveRiskProfiles(db, [
    { id: serviceId, slug: specialty.slug, name: specialty.name },
  ]);
  return resolved.get(serviceId)?.profile ?? null;
}

async function fetchServiceSupplyCount(serviceId: string) {
  const [row] = await db.select({ count: sql<number>`count(distinct ${specialistProfiles.id})`.mapWith(Number) })
    .from(specialistServices)
    .innerJoin(services, eq(services.id, specialistServices.serviceId))
    .innerJoin(specialistProfiles, eq(specialistProfiles.id, specialistServices.specialistId))
    .innerJoin(marketplaceSpecialistAccounts, eq(marketplaceSpecialistAccounts.userId, specialistProfiles.userId))
    .where(and(PUBLIC_AND, eq(specialistServices.serviceId, serviceId), ACTIVE_OFFER));
  return row?.count ?? 0;
}

async function loadServiceSeoData(slug: string): Promise<ServiceSeoData | null> {
  const specialty = await resolveServiceSlug(slug);
  if (!specialty) return null;
  const snapshot = await getCatalogSnapshot();
  const serviceId = specialty.id;

  const [locations, cities, supplyCount, risk] = await Promise.all([
    fetchServiceLocationSupply(serviceId),
    fetchServiceCitySupply(serviceId),
    fetchServiceSupplyCount(serviceId),
    fetchServiceRisk(serviceId, specialty),
  ]);
  const { related, siblings } = relatedFor(snapshot, specialty);

  return {
    specialty,
    serviceId,
    serviceSlug: specialty.slug,
    risk,
    supplyCount,
    indexable: supplyCount >= MIN_SERVICE_SUPPLY,
    locations,
    cities,
    relatedServices: related,
    siblingServices: siblings,
  };
}
export const getServiceSeoData = cache(loadServiceSeoData);


/**
 * Full data for a /service/[slug]/[province] page. Returns null if either the
 * service slug or the province slug is not a real entity. `locationIndexable`
 * is TRUE only when there is genuine public supply for that EXACT province.
 */
async function loadServiceLocationSeoData(
  slug: string,
  provinceSlug: string
): Promise<ServiceLocationSeoData | null> {
  const specialty = await resolveServiceSlug(slug);
  const province = PROVINCE_BY_SLUG.get(provinceSlug);
  if (!specialty || !province) return null;
  const snapshot = await getCatalogSnapshot();
  const serviceId = specialty.id;

  const [locations, cities, risk] = await Promise.all([
    fetchServiceLocationSupply(serviceId),
    fetchServiceCitySupply(serviceId),
    fetchServiceRisk(serviceId, specialty),
  ]);

  const locationSupplyCount = locations.find((location) => location.provinceSlug === provinceSlug)?.count ?? 0;
  const { related, siblings } = relatedFor(snapshot, specialty);
  const supplyCount = locations.reduce((a, l) => a + l.count, 0);

  return {
    specialty,
    serviceId,
    serviceSlug: specialty.slug,
    risk,
    supplyCount,
    indexable: supplyCount >= MIN_SERVICE_SUPPLY,
    locations,
    cities,
    relatedServices: related,
    siblingServices: siblings,
    province,
    provinceSlug,
    locationSupplyCount,
    locationIndexable: locationSupplyCount >= MIN_LOCATION_SUPPLY,
    otherLocations: locations.filter((l) => l.provinceSlug !== provinceSlug),
    citiesInProvince: cities.filter((item) => item.provinceSlug === provinceSlug),
  };
}
export const getServiceLocationSeoData = cache(loadServiceLocationSeoData);


/**
 * Full data for a /service/[slug]/[province]/[city] Local-SEO page. Returns null
 * if the service slug, province slug, or city slug is not a real entity, or if
 * the city does not belong to the province. `cityIndexable` is TRUE only when
 * there is genuine public supply for that EXACT city (any DB city in the county).
 */
async function loadServiceCitySeoData(
  slug: string,
  provinceSlug: string,
  citySlug: string
): Promise<ServiceCitySeoData | null> {
  const specialty = await resolveServiceSlug(slug);
  const province = PROVINCE_BY_SLUG.get(provinceSlug);
  const city = resolveSeoCity(provinceSlug, citySlug);
  if (!specialty || !province || !city) return null;
  const snapshot = await getCatalogSnapshot();
  const serviceId = specialty.id;

  const [cities, locations, risk] = await Promise.all([
    fetchServiceCitySupply(serviceId),
    fetchServiceLocationSupply(serviceId),
    fetchServiceRisk(serviceId, specialty),
  ]);

  const citySupplyCount = cities.find((area) => area.provinceSlug === provinceSlug && area.citySlug === citySlug)?.count ?? 0;
  const { related, siblings } = relatedFor(snapshot, specialty);
  const supplyCount = locations.reduce((a, l) => a + l.count, 0);
  const provinceSupplyCount =
    locations.find((l) => l.provinceSlug === provinceSlug)?.count ?? 0;

  return {
    specialty,
    serviceId,
    serviceSlug: specialty.slug,
    risk,
    supplyCount,
    indexable: supplyCount >= MIN_SERVICE_SUPPLY,
    locations,
    cities,
    relatedServices: related,
    siblingServices: siblings,
    city,
    citySlug: city.slug,
    province,
    provinceSlug,
    citySupplyCount,
    cityIndexable: citySupplyCount >= MIN_CITY_SUPPLY,
    otherCities: cities.filter(
      (c) => !(c.provinceSlug === provinceSlug && c.citySlug === city.slug)
    ),
    provinceSupplyCount,
  };
}
export const getServiceCitySeoData = cache(loadServiceCitySeoData);


// ── Sitemap sources (SAME gate as robots/canonical — never diverges) ─────────

export interface SitemapServiceEntry {
  slug: string;
  provinceSlugs: string[]; // provinces WITH supply → indexable location pages
  cities: { provinceSlug: string; citySlug: string }[]; // cities WITH supply
}

/**
 * Every indexable service + its indexable provinces, in ONE bounded query.
 * A service appears only if it has ≥MIN_SERVICE_SUPPLY public specialists; a
 * province appears under it only if it has ≥MIN_LOCATION_SUPPLY public
 * specialists for that service. This is the authoritative sitemap membership.
 */
export async function getIndexableServiceMatrix(): Promise<SitemapServiceEntry[]> {
  const rows = await db
    .select({
      serviceId: specialistServices.serviceId,
      provinceSlug: provincesTable.slug,
      cityId: specialistProfiles.cityId,
      count: sql<number>`count(distinct ${specialistProfiles.id})`.mapWith(Number),
    })
    .from(specialistServices)
    .innerJoin(services, eq(services.id, specialistServices.serviceId))
    .innerJoin(specialistProfiles, eq(specialistProfiles.id, specialistServices.specialistId))
    .innerJoin(marketplaceSpecialistAccounts, eq(marketplaceSpecialistAccounts.userId, specialistProfiles.userId))
    .leftJoin(provincesTable, and(eq(provincesTable.id, specialistProfiles.provinceId), eq(provincesTable.isActive, true)))
    .where(
      and(
        PUBLIC_AND,
        ACTIVE_OFFER,
      )
    )
    .groupBy(specialistServices.serviceId, provincesTable.slug, specialistProfiles.cityId);

  const snapshot = await getCatalogSnapshot();
  const slugByServiceId = new Map(snapshot.map((s) => [s.id, s.slug]));
  interface Agg {
    total: number;
    provinces: Map<string, number>;
    cities: Map<string, { provinceSlug: string; citySlug: string; count: number }>;
  }
  const byService = new Map<string, Agg>();
  for (const r of rows) {
    // Real, ACTIVE catalog entity only — id→slug via the DB snapshot so
    // admin-created services (non-conventional ids included) are contained too.
    const slug = slugByServiceId.get(r.serviceId);
    if (!slug) continue;
    let e = byService.get(slug);
    if (!e) {
      e = { total: 0, provinces: new Map(), cities: new Map() };
      byService.set(slug, e);
    }
    e.total += r.count;
    if (r.provinceSlug && PROVINCE_BY_SLUG.has(r.provinceSlug)) {
      e.provinces.set(r.provinceSlug, (e.provinces.get(r.provinceSlug) ?? 0) + r.count);
    }
    // Fold DB city id → clean SEO city so counts are per searchable city.
    if (r.cityId) {
      const seoCity = seoCityForDbCityId(r.cityId);
      if (seoCity && r.provinceSlug === seoCity.provinceSlug) {
        const key = `${seoCity.provinceSlug}/${seoCity.slug}`;
        const c = e.cities.get(key);
        if (c) c.count += r.count;
        else
          e.cities.set(key, {
            provinceSlug: seoCity.provinceSlug,
            citySlug: seoCity.slug,
            count: r.count,
          });
      }
    }
  }

  const out: SitemapServiceEntry[] = [];
  for (const [slug, e] of byService) {
    if (e.total < MIN_SERVICE_SUPPLY) continue;
    const provinceSlugs = [...e.provinces.entries()]
      .filter(([, c]) => c >= MIN_LOCATION_SUPPLY)
      .map(([p]) => p);
    const cities = [...e.cities.values()]
      .filter((c) => c.count >= MIN_CITY_SUPPLY)
      .map((c) => ({ provinceSlug: c.provinceSlug, citySlug: c.citySlug }));
    out.push({ slug, provinceSlugs, cities });
  }
  return out;
}

/** Slugs to statically prerender (bounded) — the indexable services. */
export async function getIndexableServiceSlugs(limit = 400): Promise<string[]> {
  try {
    const matrix = await getIndexableServiceMatrix();
    return matrix.slice(0, limit).map((m) => m.slug);
  } catch {
    return [];
  }
}
