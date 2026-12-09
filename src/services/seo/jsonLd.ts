// ─── KARIXO SEO JSON-LD BUILDERS ────────────────────────────────────────────
// Truthful structured data only. We NEVER emit AggregateRating/Review unless
// there are real, visible reviews. Prices are not asserted (quote-based marketplace). Schema types match
// visible page content: Service, ProfessionalService, BreadcrumbList, Person,
// ItemList.

import { siteOrigin as baseUrl } from "@/services/seo/site";
import type { CatalogFlatSpecialty } from "@/db/catalog";

type Json = Record<string, unknown>;

export function breadcrumbLd(items: { name: string; url: string }[]): Json {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: it.name,
      item: it.url,
    })),
  };
}

export function serviceLd(opts: {
  specialty: CatalogFlatSpecialty;
  url: string;
  description: string;
  areaServedName?: string; // province name for location pages, else country
  areaServedType?: "AdministrativeArea" | "City"; // City for city-level pages
  areaContainedInName?: string; // parent province name when areaServedType=City
}): Json {
  let areaServed: Json;
  if (opts.areaServedName && opts.areaServedType === "City") {
    areaServed = {
      "@type": "City",
      name: opts.areaServedName,
      ...(opts.areaContainedInName
        ? { containedInPlace: { "@type": "AdministrativeArea", name: opts.areaContainedInName } }
        : {}),
    };
  } else if (opts.areaServedName) {
    areaServed = { "@type": "AdministrativeArea", name: opts.areaServedName };
  } else {
    areaServed = { "@type": "Country", name: "Iran" };
  }
  const ld: Json = {
    "@context": "https://schema.org",
    "@type": "Service",
    name: opts.specialty.name,
    serviceType: opts.specialty.name,
    category: opts.specialty.categoryName,
    description: opts.description,
    url: opts.url,
    // Karixo facilitates discovery/booking; it is not the local contractor.
    broker: { "@id": `${baseUrl}/#organization` },
    areaServed,
    // NO Offers/price (quote-based) and NO aggregateRating (no real reviews).
  };
  return ld;
}

export function itemListLd(opts: {
  name: string;
  items: { name: string; url: string }[];
}): Json {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: opts.name,
    itemListElement: opts.items.map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: it.name,
      url: it.url,
    })),
  };
}

/**
 * Person / ProfessionalService for a specialist. `includeRating` MUST be false
 * unless the profile has real, visible reviews. Never fabricates ratings.
 */
export function specialistLd(opts: {
  name: string;
  url: string;
  bio: string;
  jobTitle: string;
  cityName?: string | null;
  provinceName?: string | null;
  includeRating: boolean;
  rating?: number;
  reviewCount?: number;
}): Json[] {
  const address: Json = {
    "@type": "PostalAddress",
    addressCountry: "IR",
  };
  if (opts.cityName) address.addressLocality = opts.cityName;
  if (opts.provinceName) address.addressRegion = opts.provinceName;

  const person: Json = {
    "@context": "https://schema.org",
    "@type": "Person",
    name: opts.name,
    description: opts.bio || undefined,
    jobTitle: opts.jobTitle,
    address,
    url: opts.url,
  };

  const service: Json = {
    "@context": "https://schema.org",
    "@type": "ProfessionalService",
    name: `${opts.name} — ${opts.jobTitle}`,
    description: opts.bio || undefined,
    provider: { "@type": "Person", name: opts.name },
    areaServed:
      opts.cityName || opts.provinceName
        ? {
            "@type": "AdministrativeArea",
            name: opts.cityName ?? opts.provinceName ?? undefined,
          }
        : { "@type": "Country", name: "Iran" },
    url: opts.url,
  };

  // ONLY attach rating when there are genuine, visible reviews.
  if (opts.includeRating && opts.reviewCount && opts.reviewCount > 0 && opts.rating) {
    const rating = {
      "@type": "AggregateRating",
      ratingValue: opts.rating,
      reviewCount: opts.reviewCount,
      bestRating: 5,
      worstRating: 1,
    };
    person.aggregateRating = rating;
    service.aggregateRating = rating;
  }

  return [person, service];
}

/**
 * Build a `Review` array of the publicly-visible review rows for a
 * specialist profile. Each row MUST come from the reviews table — never
 * from a denormalized counter on the profile. Empty list is fine; the
 * caller skips emitting a Review block when this is empty so a profile
 * with zero real reviews carries no review schema (the truth rule).
 */
export function reviewListLd(
  reviews: { rating: number; comment: string | null; reviewerName: string | null; createdAt: string | Date }[]
): Json {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: reviews.map((r, i) => ({
      "@type": "ListItem",
      position: i + 1,
      item: {
        "@type": "Review",
        reviewRating: {
          "@type": "Rating",
          ratingValue: r.rating,
          bestRating: 5,
          worstRating: 1,
        },
        author: r.reviewerName
          ? { "@type": "Person", name: r.reviewerName }
          : { "@type": "Person", name: "کارفرمای کاریکسو" },
        datePublished: typeof r.createdAt === "string" ? r.createdAt : r.createdAt.toISOString(),
        ...(r.comment ? { reviewBody: r.comment } : {}),
      },
    })),
  };
}

/**
 * Build an `ItemList` of a specialist's bookable services, each item
 * linking to the corresponding service SEO page. Used on the specialist
 * profile to give crawlers a concrete internal-linking map of services
 * the specialist actually offers.
 */
export function bookableServiceListLd(
  services: { name: string; slug: string }[]
): Json {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "خدمات قابل سفارش",
    itemListElement: services.map((s, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: s.name,
      url: `${baseUrl}/service/${s.slug}`,
    })),
  };
}
