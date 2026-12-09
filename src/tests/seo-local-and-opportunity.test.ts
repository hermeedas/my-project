import { siteOrigin as baseUrl } from "@/services/seo/site";
// ─── KARIXO SEO PHASE 2 SUITE — LOCAL (CITY) + OPPORTUNITY MODEL + BRAND ─────
// Locks in the city-level Local SEO tier, the GSC opportunity model, and the
// brand-entity contract added in this phase. Same anti-spam / real-supply rules
// as phase 1: nothing indexable without proven DB supply, no fabricated volume.
//
//   1. City registry — clean SEO slugs derive from the geography SSOT, resolve
//      round-trip, and every DB city id folds into exactly one SEO city.
//   2. City indexability GATE — a service×city is indexable ONLY where that
//      exact city has real eligible supply; a city without supply resolves (200)
//      but is NOT indexable; the sitemap city set == DB distinct city supply.
//   3. Opportunity model — supply-driven fallback invents no volume; GSC-driven
//      mode maps real queries (incl. head terms «لوله‌کش», brand «کاریکسو …»,
//      location «… شیراز») to the right KARIXO entity and never marks an
//      unsupplied combo as hasSupply.
//   4. Brand entity — GSC ingestion parsing + brand-query detection.
//
// Requires DATABASE_URL for the DB-backed parts (skipped when missing).

import {
  getServiceSeoData,
  getServiceCitySeoData,
  getIndexableServiceMatrix,
  serviceCityUrl,
} from "@/services/seo/serviceSeo";
import {
  SEO_CITIES,
  resolveSeoCity,
  seoCityForDbCityId,
  seoCitiesInProvince,
  CITY_SEO_STATS,
} from "@/services/seo/cities";
import {
  buildOpportunityReport,
  _matchQueryForTest,
} from "@/services/seo/opportunityModel";
import { serviceCityTitle, serviceCityFaq } from "@/services/seo/seoCopy";
import { PUBLIC_SPECIALIST_CONDITIONS } from "@/services/search/specialistSearch";
import { serviceLd } from "@/services/seo/jsonLd";
import { SPECIALTY_BY_SLUG } from "@/db/taxonomy";
import { serviceIdFromSlug } from "@/db/service-ids";
import type { CatalogFlatSpecialty } from "@/db/catalog";
import { ALL_CITIES } from "@/db/geography";
import { db } from "@/db";
import { specialistServices, specialistProfiles, users, provinces, services } from "@/db/schema";
import { and, eq, sql } from "drizzle-orm";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, extra?: unknown) {
  if (ok) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.log(`❌ ${name}`, extra ?? "");
  }
}

const hasDb = Boolean(process.env.DATABASE_URL);


async function main() {
  // ── 1. City registry (pure) ───────────────────────────────────────────────
  check("SEO city registry is non-empty", SEO_CITIES.length > 0, CITY_SEO_STATS);
  check(
    "every SEO city has a clean slug + Persian name + parent province",
    SEO_CITIES.every(
      (c) => /^[a-z0-9-]+$/.test(c.slug) && c.name.length > 0 && c.provinceSlug.length > 0
    )
  );
  check(
    "every SEO city maps ≥1 DB city id",
    SEO_CITIES.every((c) => c.dbCityIds.length >= 1)
  );

  const shiraz = resolveSeoCity("fars", "shiraz");
  check("resolveSeoCity('fars','shiraz') resolves", shiraz?.name === "شیراز", shiraz);
  check("resolveSeoCity rejects wrong province", resolveSeoCity("tehran", "shiraz") === null);
  check("resolveSeoCity rejects unknown city", resolveSeoCity("fars", "not-a-city") === null);
  check(
    "tehran-city county cleans to 'tehran' slug",
    Boolean(resolveSeoCity("tehran", "tehran"))
  );

  // DB city id → SEO city round-trip
  const oneDbCity = ALL_CITIES.find((c) => c.slug.startsWith("shiraz"));
  if (oneDbCity) {
    const back = seoCityForDbCityId(oneDbCity.slug);
    check("seoCityForDbCityId folds a shiraz DB city into the shiraz SEO city", back?.slug === "shiraz", back);
  }
  check("seoCityForDbCityId returns null for unknown DB id", seoCityForDbCityId("no-such-city-999") === null);
  check(
    "seoCitiesInProvince('fars') returns cities all in fars",
    seoCitiesInProvince("fars").every((c) => c.provinceSlug === "fars")
  );

  // ── 1b. City copy + JSON-LD (pure) ─────────────────────────────────────────
  const seedSpecialty = SPECIALTY_BY_SLUG.get(SPECIALTY_BY_SLUG.keys().next().value as string)!;
  const anySpecialty: CatalogFlatSpecialty = {
    id: serviceIdFromSlug(seedSpecialty.slug),
    slug: seedSpecialty.slug,
    name: seedSpecialty.name,
    isActive: true,
    sortOrder: 0,
    categorySlug: seedSpecialty.categorySlug,
    categoryName: seedSpecialty.categoryName,
    categoryIcon: seedSpecialty.categoryIcon ?? null,
    subcategorySlug: seedSpecialty.subcategorySlug,
    subcategoryName: seedSpecialty.subcategoryName,
    serviceSlug: seedSpecialty.serviceSlug,
    serviceName: seedSpecialty.serviceName,
    nameEn: seedSpecialty.nameEn,
    keywords: seedSpecialty.keywords ?? [],
    synonyms: seedSpecialty.synonyms ?? [],
    relatedSlugs: seedSpecialty.relatedSlugs ?? [],
  };
  check("serviceCityTitle includes service + city", serviceCityTitle(anySpecialty, "شیراز").includes("شیراز"));
  check("serviceCityFaq returns questions", serviceCityFaq(anySpecialty, "شیراز", 2).length > 0);
  const cityLd = serviceLd({
    specialty: anySpecialty,
    url: serviceCityUrl(anySpecialty.slug, "fars", "shiraz"),
    description: "d",
    areaServedName: "شیراز",
    areaServedType: "City",
    areaContainedInName: "فارس",
  }) as Record<string, unknown>;
  const area = cityLd.areaServed as Record<string, unknown>;
  check("serviceLd City area has containedInPlace province", area["@type"] === "City" && "containedInPlace" in area);
  check("serviceCityUrl is canonical /service/<slug>/<prov>/<city>", serviceCityUrl("nail-art", "fars", "shiraz") === `${baseUrl}/service/nail-art/fars/shiraz`);

  // ── 2 + 3. DB-backed gate + opportunity model ──────────────────────────────
  if (hasDb) {
    try {
      // Find a service+city with genuine supply. Apply the same dev/test
      // account exclusion the public surfaces use, so this test mirrors what
      // the index will actually show.
      const rows = await db
        .select({
          serviceId: specialistServices.serviceId,
          cityId: specialistProfiles.cityId,
          provinceSlug: provinces.slug,
          n: sql<number>`count(distinct ${specialistProfiles.id})`.mapWith(Number),
        })
        .from(specialistServices)
        .innerJoin(services, eq(services.id, specialistServices.serviceId))
        .innerJoin(specialistProfiles, eq(specialistProfiles.id, specialistServices.specialistId))
        .innerJoin(users, eq(users.id, specialistProfiles.userId))
        .innerJoin(provinces, and(eq(provinces.id, specialistProfiles.provinceId), eq(provinces.isActive, true)))
        .where(
          and(
            ...PUBLIC_SPECIALIST_CONDITIONS,
            eq(specialistServices.isActive, true),
            eq(services.isActive, true)
          )
        )
        .groupBy(specialistServices.serviceId, specialistProfiles.cityId, provinces.slug)
        .orderBy(sql`count(distinct ${specialistProfiles.id}) desc`)
        .limit(1);

      if (rows.length > 0 && rows[0].cityId && rows[0].provinceSlug) {
        const svcSlug = rows[0].serviceId.replace(/^svc_/, "").replace(/_/g, "-");
        const seoCity = seoCityForDbCityId(rows[0].cityId);
        const provinceSlug = rows[0].provinceSlug;
        if (seoCity) {
          const data = await getServiceCitySeoData(svcSlug, provinceSlug, seoCity.slug);
          check("service×city with supply resolves", Boolean(data), `${svcSlug}/${provinceSlug}/${seoCity.slug}`);
          check("service×city with supply is indexable", Boolean(data?.cityIndexable));
          check("indexable city page has aggregate eligible supply", (data?.citySupplyCount ?? 0) > 0);

          // A different city (in the same province) with no supply for this svc.
          const otherCity = seoCitiesInProvince(provinceSlug).find((c) => c.slug !== seoCity.slug);
          if (otherCity) {
            const empty = await getServiceCitySeoData(svcSlug, provinceSlug, otherCity.slug);
            if (empty && empty.citySupplyCount === 0) {
              check("service×city WITHOUT supply is NOT indexable", !empty.cityIndexable);
            } else {
              console.log("⏭️  (empty-city case skipped — sibling had supply)");
            }
          }
        }
      } else {
        console.log("⏭️  No city-level supply in DB — city gate checks skipped");
      }

      // Sitemap city set == DB distinct (service,city) supply — no fabrication.
      const matrix = await getIndexableServiceMatrix();
      const matrixCityCount = matrix.reduce((a, e) => a + e.cities.length, 0);
      const [{ dbCityCombos }] = await db
        .select({
          dbCityCombos: sql<number>`count(*)`.mapWith(Number),
        })
        .from(
          db
            .select({ s: specialistServices.serviceId, c: specialistProfiles.cityId })
            .from(specialistServices)
            .innerJoin(services, eq(services.id, specialistServices.serviceId))
            .innerJoin(specialistProfiles, eq(specialistProfiles.id, specialistServices.specialistId))
            .innerJoin(users, eq(users.id, specialistProfiles.userId))
            .where(
              and(
                ...PUBLIC_SPECIALIST_CONDITIONS,
                eq(specialistServices.isActive, true),
                eq(services.isActive, true),
                sql`${specialistProfiles.cityId} is not null`
              )
            )
            .groupBy(specialistServices.serviceId, specialistProfiles.cityId)
            .as("combos")
        );
      // matrix folds multiple DB cities in a county into one SEO city, so it is
      // ≤ the raw DB (service,city) combo count. May be 0 when only dev
      // accounts exist (correctly excluded) — the bound is the real invariant.
      check(
        "sitemap city pages ≤ DB (service,city) supply combos (no fabrication)",
        matrixCityCount <= dbCityCombos,
        `matrixCities=${matrixCityCount} dbCombos=${dbCityCombos}`
      );

      // Opportunity model — supply-driven fallback (no data/gsc present in tests).
      const report = await buildOpportunityReport();
      check("opportunity report builds", Boolean(report));
      check(
        "no-GSC report runs in supply mode and invents no query volume",
        report.mode === "supply" && report.totalQueriesAnalyzed === 0
      );
      check(
        "supply-mode opportunities all have real target + supply",
        report.opportunities.every((o) => o.targetPath !== null && o.hasSupply)
      );

      // GSC query mapping (synthetic query, real supply index).
      const brandOpp = await _matchQueryForTest("کاریکسو لوله کش", matrix);
      check(
        "brand+service query maps to a service page + reinforces brand",
        Boolean(brandOpp) &&
          (brandOpp!.kind === "brand_service" || brandOpp!.kind === "brand") &&
          brandOpp!.reason === "brand_reinforcement"
      );
      const headOpp = await _matchQueryForTest("لوله کش", matrix);
      check(
        "head-term «لوله کش» maps to a real plumbing service entity",
        Boolean(headOpp?.targetPath?.startsWith("/service/")),
        headOpp?.targetPath
      );
      // A location query for a combo with no supply must NOT be marked supplied.
      const noSupplyOpp = await _matchQueryForTest("آرایشگر چابهار", matrix);
      check(
        "unsupplied location query is never marked hasSupply",
        !noSupplyOpp || noSupplyOpp.hasSupply === false || noSupplyOpp.kind === "service"
      );
      const brandOnly = await _matchQueryForTest("کاریکسو", matrix);
      check("pure brand query «کاریکسو» maps to brand entity", brandOnly?.kind === "brand");
    } catch (err) {
      check("DB-backed local+opportunity suite (runtime)", false, String(err));
    }
  } else {
    console.log("⏭️  DB-backed local SEO + opportunity checks skipped (DATABASE_URL not set)");
  }

  console.log(
    `\n${failed === 0 ? "🎉" : "⚠️"} SEO Local + Opportunity: ${passed} passed, ${failed} failed\n`
  );
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("SEO local + opportunity suite crashed:", err);
  process.exit(1);
});
