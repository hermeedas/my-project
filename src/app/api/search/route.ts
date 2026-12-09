import { NextRequest, NextResponse } from "next/server";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { categories, services } from "@/db/schema";
import { fetchCatalogSearchIndex } from "@/db/catalog";
import { getSpecialtySearchTerms } from "@/core/utils/searchTerms";
import { PROVINCES, ALL_CITIES } from "@/db/geography";
import { searchSpecialistsDb } from "@/services/search/specialistSearch";
import { matchesQuery, matchesQuerySmart, relevanceScore } from "@/core/utils/persianSearch";
import { parseLimit } from "../_lib/pagination";
import { enforceRateLimit } from "../_lib/rate-limit";
import { RATE_LIMITS } from "@/core/security/rateLimiter";
import { extractIp } from "@/core/utils/userAgent";

export interface SearchResult {
  id: string;
  type: "category" | "subcategory" | "service" | "specialist" | "province" | "city";
  title: string;
  subtitle?: string;
  icon?: string;
  href: string;
}

/**
 * Global search across the unified catalog (live DB, active entities only —
 * admin-created taxonomy is first-class), geography and the specialist
 * registry. Hierarchy-aware: a query matches the MAIN CATEGORY, the
 * SUBCATEGORY (4th-level groups included) or the SERVICE (specialty) name at
 * any depth, and returns the relevant parent (category) and child (specialty)
 * results together. Matching is Persian-robust (ZWNJ / Arabic letterforms /
 * digit variants) plus colloquial-tolerant (`matchesQuerySmart`: possessive
 * suffixes, stop-words, two-way substring, token intersection).
 */
export async function GET(req: NextRequest) {
  // Rate limit: 60 searches per minute per IP
  const rateLimitResponse = await enforceRateLimit(
    req,
    "search",
    RATE_LIMITS.search,
    extractIp(req.headers)
  );
  if (rateLimitResponse) return rateLimitResponse;

  const url = new URL(req.url);
  const query = (url.searchParams.get("q") || "").trim();
  // Cap the result count (production safety): an unbounded limit param is
  // meaningless because the sources are bounded, and a cap keeps the payload
  // predictable for every client.
  const limit = parseLimit(url.searchParams.get("limit"), 20);

  if (query.length < 2) {
    return NextResponse.json({
      success: true,
      data: { results: [], total: 0 },
      message: "برای جستجو حداقل ۲ کاراکتر وارد کنید",
    });
  }

  const results: SearchResult[] = [];
  const seen = new Set<string>();
  const pushResult = (r: SearchResult) => {
    if (seen.has(r.id)) return;
    seen.add(r.id);
    results.push(r);
  };

  // Live DB catalog — one indexed walk for the whole hierarchy.
  // (The seeded taxonomy is never consulted at runtime.)
  const catalog = await fetchCatalogSearchIndex(db, { activeOnly: true });

  // Categories (main level)
  for (const category of catalog.tops) {
    const terms = [category.name, ...category.keywords];
    if (terms.some((term) => matchesQuerySmart(term, query))) {
      pushResult({
        id: `cat_${category.slug}`,
        type: "category",
        title: category.name,
        subtitle: `${category.specialtyCount} خدمت تخصصی`,
        icon: category.icon ?? undefined,
        href: `/services/${category.slug}`,
      });
    }
  }

  // Subcategories (second level — دسته اصلی → زیردسته). Also matches the
  // 4th-level group names so «زیرزیردسته» queries resolve to their subcategory.
  for (const sub of catalog.subs) {
    if (sub.terms.some((term) => matchesQuerySmart(term, query))) {
      pushResult({
        id: `sub_${sub.slug}`,
        type: "subcategory",
        title: sub.name,
        subtitle: `${sub.categoryName} • ${sub.specialtyCount} خدمت`,
        icon: sub.categoryIcon ?? undefined,
        href: `/services/${sub.categorySlug}#${sub.slug}`,
      });
    }
  }

  // Specialties / services (leaf level — matching includes group breadcrumb).
  // Ids come from the DB row — admin-created services are first-class here.
  for (const specialty of catalog.specialties) {
    if (getSpecialtySearchTerms(specialty).some((term) => matchesQuerySmart(term, query))) {
      const breadcrumb = specialty.serviceName
        ? `${specialty.categoryName} › ${specialty.subcategoryName} › ${specialty.serviceName}`
        : `${specialty.categoryName} › ${specialty.subcategoryName}`;
      pushResult({
        // The DB `services.id` — the SAME id specialist_services and every
        // endpoint use. Never emit a derived id for non-conventional rows.
        id: specialty.id,
        type: "service",
        title: specialty.name,
        subtitle: breadcrumb,
        icon: specialty.categoryIcon ?? undefined,
        href: `/specialists?specialty=${specialty.slug}`,
      });
    }
  }

  // (Admin-created DB services are matched by the SAME index above — the
  // catalog walk reads live rows, so nothing is missed and nothing is matched
  // twice.)

  // Specialists: live PostgreSQL, always filtered to verified + active,
  // Persian-robust ILIKE (ZWNJ / letterform / digits).
  const specialists = await searchSpecialistsDb({ search: query, limit });
  for (const specialist of specialists) {
    pushResult({
      id: specialist.id,
      type: "specialist",
      title: specialist.fullName,
      subtitle: `${specialist.skills[0] ?? ""} • ${specialist.cityName ?? ""}`,
      icon: "👤",
      href: `/specialists/${specialist.id}`,
    });
  }

  // Provinces
  for (const province of PROVINCES) {
    const terms = [province.name, ...(province.keywords ?? [])];
    if (terms.some((term) => matchesQuery(term, query))) {
      pushResult({
        id: `prv_${province.slug}`,
        type: "province",
        title: province.name,
        subtitle: "جستجوی متخصصین این استان",
        icon: "📍",
        href: `/specialists?province=${province.slug}`,
      });
    }
  }

  // Cities (capped — there are 1000+)
  let cityHits = 0;
  for (const city of ALL_CITIES) {
    if (cityHits >= 8) break;
    if (matchesQuery(city.name, query)) {
      cityHits++;
      pushResult({
        id: `city_${city.slug}`,
        type: "city",
        title: city.name,
        subtitle: `${city.provinceName} › شهرستان ${city.countyName}`,
        icon: "🏙️",
        href: `/specialists?province=${city.provinceSlug}&city=${city.slug}`,
      });
    }
  }

  results.sort((a, b) => relevanceScore(a.title, query) - relevanceScore(b.title, query));

  const limited = results.slice(0, limit);

  return NextResponse.json({
    success: true,
    data: { results: limited, total: results.length },
    message: limited.length > 0 ? "نتایج جستجو آماده است" : "نتیجه‌ای یافت نشد",
  });
}
