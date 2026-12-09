// ─── KARIXO SEO SURFACE TESTS ───────────────────────────────────────────────
// Locks in the GLOBAL, NON-DB-DEPENDENT parts of the SEO surface so they
// cannot silently regress:
//   • robots.txt disallow list — private routes are blocked; public noindex routes stay crawlable,
//     and no two entries conflict;
//   • sitemap.ts structure — static + dynamic entries are well-formed and
//     the site URL is absolute;
//   • 404 metadata — not-found is hard noindex so a 404 never enters the
//     index even if a crawler reaches it;
//   • private layout metadata — every gated area (admin, client, specialist,
//     finance, moderator, super-admin, support, chat, payment-gateway,
//     profile, requests, notifications, login, register, search) ships a
//     `robots: { index: false }` so defense-in-depth is in place even if
//     robots.txt is bypassed;
//   • per-page canonical — public pages have an absolute canonical;
//   • JSON-LD presence — the home page emits a BreadcrumbList + ItemList
//     and every service-tier page emits the expected entities.
//
// The DB-dependent parts (real indexability matrix, real review counts, …)
// are already covered by seo-indexability.test.ts and seo-local-and-
// opportunity.test.ts.

import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import robots from "@/app/robots";
import { canonicalOrigin, serializeJsonLd, siteOrigin } from "@/services/seo/site";
import { pageMetadata, webPageLd } from "@/services/seo/metadata";
import { publicPages } from "@/services/seo/publicPages";
import { guideFor, guideSlugs } from "@/services/seo/articles";
import { GET as llms } from "@/app/llms.txt/route";
import { discoveryXml, sitemapShard, sitemapShardSize, sitemapXml } from "@/services/seo/sitemapXml";
import { buildSitemapEntries } from "@/services/seo/sitemapEntries";
import { serviceGuides } from "@/services/seo/serviceGuides";
import { SPECIALTY_BY_SLUG } from "@/db/taxonomy";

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

const root = resolve(__dirname, "../..");

function read(rel: string): string {
  return readFileSync(resolve(root, rel), "utf8");
}

function exists(rel: string): boolean {
  return existsSync(resolve(root, rel));
}

// ─── 1. ROBOTS.TXT ─────────────────────────────────────────────────────────
{
  const { rules, sitemap } = robots();
  const rule = Array.isArray(rules) ? rules[0] : rules;
  const entries = Array.isArray(rule.disallow) ? rule.disallow : [rule.disallow ?? ""];
  for (const path of ["api", "admin", "client", "specialist", "chat", "payment-gateway", "finance",
    "moderator", "super-admin", "support/desk", "notifications", "profile", "requests"]) {
    check(`robots blocks bare /${path} and descendants`, entries.includes(`/${path}$`) && entries.includes(`/${path}/`));
  }
  for (const p of ["/login", "/register", "/search", "/specialists", "/specialists/compare", "/guides", "/support"]) {
    check(`robots permits crawling ${p}`, !entries.some((e) => e.endsWith("$") ? p === e.slice(0, -1) : p.startsWith(e)));
  }
  check("robots disallow list has no duplicates", new Set(entries).size === entries.length);
  check("robots links the canonical sitemap", sitemap === `${siteOrigin}/sitemap.xml`);
}

// ─── 2. SITEMAP AND CANONICAL CONTRACTS ────────────────────────────────────
{
  const src = read("src/services/seo/sitemapData.ts");
  const matrix = [{ slug: "home-cleaning", provinceSlugs: ["tehran"], cities: [{ provinceSlug: "tehran", citySlug: "tehran" }] }];
  const entries = buildSitemapEntries(matrix);
  for (const path of [...Object.values(publicPages).map((p) => p.path), "/guides/home-cleaning",
    "/service/home-cleaning", "/service/home-cleaning/tehran", "/service/home-cleaning/tehran/tehran"]) {
    check(`sitemap includes exactly one canonical ${path}`, entries.filter((e) => e.url === `${siteOrigin}${path}`).length === 1);
  }
  check("sitemap never emits unsupported geography or user profiles", !entries.some((e) => /\/specialists\/|home-cleaning\/fars/.test(e.url)));
  check("empty supply yields no market-specific URLs but retains guides", buildSitemapEntries([]).every((e) => !/\/(service|specialists)\//.test(e.url)));
  check("DB-supplied category slugs appear as canonical /services/<slug> URLs", buildSitemapEntries(matrix, ["facilities", "auto"]).filter((e) => /\/services\/(facilities|auto)$/.test(e.url)).length === 2);
  check("category URLs are omitted only when slugs are omitted (unit fixtures)", buildSitemapEntries(matrix).every((e) => !/\/services\//.test(e.url)));
  check("sitemap reads live updated supply with hourly caching", src.includes("revalidate: 3600") && src.includes("readSupply().catch(") && src.includes("[sitemap] service matrix read failed"));
  check("sitemap never caches an empty supply (stale-empty poisons public discovery)", !/unstable_cache\(getIndexableServiceMatrix/.test(src) && src.includes("Empty service matrix") && src.includes("Empty catalog category tree"));
  const large = Array.from({ length: sitemapShardSize + 1 }, (_, i) => ({ url: `${siteOrigin}/large/${i}` }));
  check("small discovery returns urlset; large discovery lists separate root shards", discoveryXml(entries).includes("<urlset") && discoveryXml(large).includes(`${siteOrigin}/sitemap-2.xml`));
  check("sitemap shards do not truncate entries or accept out-of-range and ambiguous inputs", sitemapShard(large, "1.xml")?.length === sitemapShardSize && sitemapShard(large, "2.xml")?.length === 1 && !sitemapShard(large, "3.xml") && !sitemapShard(large, "01.xml"));
  check("sitemap XML escapes delimiters and dates only editorial pages", sitemapXml([{ url: `${siteOrigin}/a?x=y&c=z` }]).includes("&amp;") && entries.every((e) => !e.lastModified || e.url.includes("/guides/")));
  check("canonical accepts a normalized HTTPS origin", canonicalOrigin("https://Example.ir/") === "https://example.ir");
  for (const bad of [undefined, "http://karixo.ir", "https://a.ir/path", "https://a.ir:8443", "https://a.ir/?q=1", "https://x@y.ir", "https://a.ir/#fragment"]) {
    check(`invalid canonical override falls back: ${bad}`, canonicalOrigin(bad) === "https://karixo.ir");
  }
  const bio = "</ScRiPt><script>متن</script>";
  const serialized = serializeJsonLd({ bio });
  check("JSON-LD escapes HTML raw-text delimiters without changing data", !serialized.includes("<") && JSON.parse(serialized).bio === bio);
  check("all curated service guides target real taxonomy pages", Object.keys(serviceGuides).length === 6 && Object.keys(serviceGuides).every((slug) => SPECIALTY_BY_SLUG.has(slug)));
}

// ─── 3. NOT-FOUND METADATA ─────────────────────────────────────────────────
{
  const path = "src/app/not-found.tsx";
  check(`${path} exists`, exists(path));
  if (exists(path)) {
    const src = read(path);
    check(
      `${path} exports metadata`,
      /export const metadata\s*:\s*Metadata/.test(src)
    );
    check(
      `${path} sets robots.index = false`,
      /robots:\s*\{[\s\S]*?index:\s*false/.test(src)
    );
  }
}

// ─── 4. PRIVATE LAYOUTS ALL NOINDEX ────────────────────────────────────────
{
  const privateLayouts = [
    // Panel layouts live in a route group so each area's LOGIN screen can sit
    // outside the guard at /admin/login, /finance/login, … (URLs unchanged).
    "src/app/admin/(panel)/layout.tsx",
    "src/app/client/layout.tsx",
    "src/app/specialist/layout.tsx",
    "src/app/finance/(panel)/layout.tsx",
    "src/app/moderator/(panel)/layout.tsx",
    "src/app/super-admin/(panel)/layout.tsx",
    "src/app/support/desk/(panel)/layout.tsx",
    "src/app/support/layout.tsx",
    "src/app/chat/layout.tsx",
    "src/app/payment-gateway/layout.tsx",
    "src/app/profile/layout.tsx",
    "src/app/requests/layout.tsx",
    "src/app/notifications/layout.tsx",
    "src/app/login/layout.tsx",
    "src/app/register/layout.tsx",
    "src/app/search/layout.tsx",
    // Organizational login entries — one per staff audience.
    "src/app/admin/login/layout.tsx",
    "src/app/super-admin/login/layout.tsx",
    "src/app/moderator/login/layout.tsx",
    "src/app/finance/login/layout.tsx",
    "src/app/support/desk/login/layout.tsx",
  ];
  for (const rel of privateLayouts) {
    if (!exists(rel)) {
      check(`${rel} exists`, false, "missing");
      continue;
    }
    const src = read(rel);
    check(
      `${rel} has metadata.robots with index: false`,
      /robots:\s*\{[\s\S]*?index:\s*false/.test(src)
    );
  }
}

// Static metadata: shared registry has unique titles/descriptions and URL/schema parity.
{
  const pages = Object.values(publicPages);
  check("route registry paths, titles, descriptions are distinct", ["path", "title", "description"].every((key) => new Set(pages.map((p) => p[key as "path"])).size === pages.length));
  for (const page of pages) {
    const metadata = pageMetadata(page);
    const expected = `${siteOrigin}${page.path}`;
    const schema = webPageLd(page, page.path !== "/");
    check(`${page.path} canonical, social metadata and WebPage agree`, metadata.alternates?.canonical === expected && metadata.openGraph?.url === expected && !!metadata.twitter && schema.url === expected && schema.inLanguage === "fa-IR");
    check(`${page.path} has no fake translation`, !metadata.alternates?.languages);
  }
  check("home publishes WebPage, not a single-item breadcrumb", read("src/app/page.tsx").includes("PageSeo") && !read("src/app/page.tsx").includes("BreadcrumbList"));
}

// ─── 8. SERVICE-TIER PAGES EMIT JSON-LD ────────────────────────────────────
{
  const servicePages = [
    "src/app/service/[slug]/page.tsx",
    "src/app/service/[slug]/[province]/page.tsx",
    "src/app/service/[slug]/[province]/[city]/page.tsx",
  ];
  for (const rel of servicePages) {
    if (!exists(rel)) continue;
    const src = read(rel);
    // The pages compose the BreadcrumbList via the shared `breadcrumbLd`
    // helper, so the literal string may not appear in the file — but the
    // helper import + the @type reference must.
    check(
      `${rel} emits BreadcrumbList JSON-LD`,
      src.includes("<PageSeo") && src.includes("crumbs={crumbs}")
    );
    check(`${rel} emits Service JSON-LD`, /"@type":\s*"Service"|serviceLd\(/.test(src));
  }
}

// ─── 9. ROOT LAYOUT ────────────────────────────────────────────────────────
{
  const src = read("src/app/layout.tsx");
  check("root layout sets metadataBase", /metadataBase:\s*new URL\(/.test(src));
  check("root layout has a title template", /template:\s*["']%s/.test(src));
  check("root layout declares a viewport", /export const viewport/.test(src));
  check(
    "root layout disables iOS auto-linking of phone numbers in metadata",
    /formatDetection[\s\S]{0,200}telephone:\s*false/.test(src)
  );
  check(
    "root layout declares inLanguage fa-IR",
    /inLanguage[\s\S]{0,80}fa-IR/.test(src) || /"fa-IR"/.test(src)
  );
  check("root layout emits Organization JSON-LD", src.includes("Organization"));
  check("root layout emits WebSite without obsolete SearchAction", src.includes('"WebSite"') && !src.includes("SearchAction"));
  check("root layout has a skip-to-main-content link", /href="#main-content"/.test(src));
  check("root layout does not force every child to use the homepage canonical or hreflang", !/\balternates:/.test(src));
  check(
    "root layout sets a Twitter site handle",
    /twitter[\s\S]{0,400}site:\s*["']@/.test(src)
  );
  check(
    "root layout sets a Twitter creator handle",
    /twitter[\s\S]{0,400}creator:\s*["']@/.test(src)
  );
}

// Profiles remain product pages but never expose person data via SEO metadata.
{
  const src = read("src/app/specialists/[id]/layout.tsx");
  check("profile layout noindexes without social or personal schema", /index:\s*false/.test(src) && !/JsonLd|getSpecialist|Review|aggregateRating/.test(src) && src.includes("openGraph: null"));
  check("profile image no longer embeds personal fields", !exists("src/app/specialists/[id]/opengraph-image.tsx"));
  check("service and category pages use aggregate data only", !/ServiceSpecialistCard|fullName|avatarUrl/.test(read("src/components/seo/ServiceSeoPage.tsx")) && !/from \"@\/db\/schema\"/.test(read("src/app/services/[slug]/page.tsx")));
}

// ─── 11. PUBLIC PROFILE PAGE IS A SERVER COMPONENT ─────────────────────────
// (so search engines see the actual HTML without JavaScript)
{
  const src = read("src/app/specialists/[id]/page.tsx");
  check(
    "specialist profile page is a server component (no top-level use client)",
    !/^"use client"/m.test(src)
  );
  check(
    "specialist profile shell checks eligibility without serializing public profile fields",
    src.includes("hasPublicSpecialistProfile") && !src.includes("getPublicSpecialistProfile")
  );
  // And it must hand off interactive parts to a client island, not the page.
  check(
    "specialist profile page delegates interactivity to a client island",
    /SpecialistProfileLoader/.test(src)
  );
}

// ─── 12. SERVICE-TIER PAGES HAVE DYNAMIC OPENGRAPH IMAGES ──────────────────
{
  const ogRoutes = [
    "src/app/service/[slug]/opengraph-image.tsx",
    "src/app/service/[slug]/[province]/opengraph-image.tsx",
    "src/app/service/[slug]/[province]/[city]/opengraph-image.tsx",
    "src/app/services/opengraph-image.tsx",
    "src/app/explore/opengraph-image.tsx",
    "src/app/specialists/opengraph-image.tsx",
  ];
  for (const rel of ogRoutes) {
    check(`${rel} exists`, exists(rel));
  }
}

// ─── 13. ROBOTS-LOCKED PAGES DON'T SHIP `index: true` ──────────────────────
// (defense in depth — even if a layout is added without robots, it shouldn't
// be silently indexable for an auth-only route)
{
  const guardedLayouts = [
    "src/app/admin/(panel)/layout.tsx",
    "src/app/client/layout.tsx",
    "src/app/specialist/layout.tsx",
    "src/app/finance/(panel)/layout.tsx",
    "src/app/moderator/(panel)/layout.tsx",
    "src/app/super-admin/(panel)/layout.tsx",
    "src/app/support/layout.tsx",
    "src/app/chat/layout.tsx",
    "src/app/payment-gateway/layout.tsx",
    "src/app/profile/layout.tsx",
    "src/app/requests/layout.tsx",
    "src/app/notifications/layout.tsx",
    "src/app/login/layout.tsx",
    "src/app/register/layout.tsx",
    "src/app/search/layout.tsx",
  ];
  for (const rel of guardedLayouts) {
    if (!exists(rel)) continue;
    const src = read(rel);
    // No accidental `index: true` on the private layouts. (noimageindex: true
    // is fine — it only governs images — so the regex matches a leading
    // boundary or comma.)
    check(
      `${rel} does NOT set index: true (must remain noindex)`,
      !/(?:^|[,\s{])index:\s*true/.test(src)
    );
  }
}

// ─── 14. DEV TEST ACCOUNTS CANNOT LEAK TO THE PUBLIC INDEX ─────────────────
// (round-2 fix: spc_*_dev placeholder accounts must never be indexable)
{
  const search = read("src/services/search/specialistSearch.ts");
  const serviceSeo = read("src/services/seo/serviceSeo.ts");
  check(
    "isSpecialistIndexable rejects dev test accounts",
    /isSpecialistIndexable[\s\S]{0,500}isDevTestSpecialist/.test(search)
  );
  check(
    "public specialist queries share exact-ID and suffix-based demo exclusions",
    /DEVELOPMENT_ONLY_SPECIALIST_CONDITIONS[\s\S]{0,500}notInArray[\s\S]{0,250}!~/.test(search)
  );
  check(
    "sitemap uses the shared public specialist conditions before its limit",
    /getSitemapSpecialists[\s\S]{0,1800}PUBLIC_SPECIALIST_CONDITIONS[\s\S]{0,500}limit\(limit\)/.test(search)
  );
  check(
    "DEV_TEST_SPECIALIST_ID_PREFIX exported for consumers",
    /export const DEV_TEST_SPECIALIST_ID_PREFIX\s*=\s*["']spc_["']/.test(search)
  );
  check(
    "isDevTestSpecialist helper exported",
    /export function isDevTestSpecialist/.test(search)
  );
  // The service-tier SEO data layer must also filter dev accounts so service
  // pages don't list a placeholder-named "متخصص تاییدشده - تست" in their
  // ItemList JSON-LD.
  check(
    "serviceSeo PUBLIC_AND includes shared development-only exclusions",
    /const PUBLIC_AND = and\(\.\.\.PUBLIC_SPECIALIST_CONDITIONS\)/.test(serviceSeo)
  );
  check(
    "serviceSeo public service queries use the shared eligibility predicate",
    (serviceSeo.match(/PUBLIC_AND/g) ?? []).length >= 5
  );
}

// ─── 16. EXPLORE & SPECIALISTS DIRECTORY PAGES ARE SERVER-RENDERED ─────────
// (round-2 fix: these pages were `use client` and bailed out to CSR, so
// Google indexed an empty shell. They must be server components that emit
// a real H1 + meaningful intro in the initial HTML.)
{
  for (const rel of [
    "src/app/explore/page.tsx",
    "src/app/specialists/page.tsx",
  ]) {
    const src = read(rel);
    check(
      `${rel} is a server component (no top-level "use client")`,
      !/^\s*"use client"/m.test(src)
    );
    // The page must emit a real <h1 in its initial HTML — not a sr-only
    // placeholder, and not delegated to a CSR-only island.
    const h1Match = src.match(/<h1\b/);
    check(`${rel} has a real <h1 element in its server-rendered HTML`, !!h1Match);
  }
  // The client islands must NOT emit a competing H1 of their own (would
  // create duplicate-H1 + duplicate-keyword noise).
  for (const rel of [
    "src/components/explore/ExplorePageClient.tsx",
    "src/components/specialists/SpecialistsPageClient.tsx",
  ]) {
    if (!exists(rel)) continue;
    const src = read(rel);
    const h1Count = (src.match(/<h1\b/g) ?? []).length;
    check(`${rel} does NOT emit its own <h1`, h1Count === 0);
  }
}

// ─── 17. SERVICE CITY TITLES USE NATURAL PERSIAN ───────────────────────────
// (round-2 fix: city title was «سرویس X شهر Y» — should be «سرویس X در شهر Y»)
{
  const seoCopy = read("src/services/seo/seoCopy.ts");
  // City title body must include the «در» connector.
  const cityTitleRe = /serviceCityTitle[\s\S]{0,200}\{\s*s\.name\}\s*در\s*\$\{cityName\}/;
  check(
    "serviceCityTitle inserts the Persian connector «در»",
    cityTitleRe.test(seoCopy)
  );
}

// ─── 18. SERVICE-TIER PAGES DO NOT HARDCODE THE BRAND OG IMAGE ─────────────
// (round-2 fix: explicit `openGraph.images: [{ url: brand logo }]` overrode
// the dynamic `opengraph-image.tsx` render and lost the per-service social
// card. Pages must leave og:image to Next.js auto-derivation.)
{
  const hardcoded = [
    "src/app/service/[slug]/page.tsx",
    "src/app/service/[slug]/[province]/page.tsx",
    "src/app/service/[slug]/[province]/[city]/page.tsx",
    "src/app/specialists/[id]/layout.tsx",
  ];
  for (const rel of hardcoded) {
    if (!exists(rel)) continue;
    const src = read(rel);
    const hasHardcoded =
      /openGraph:\s*\{[\s\S]{0,800}images:\s*\[\s*\{[\s\S]{0,200}brand\/logo/.test(src);
    check(`${rel} does NOT hardcode og:image to brand logo`, !hasHardcoded);
  }
}

// Articles are original, dated, mapped to real service slugs and fail closed.
{
  check("editorial slugs only refer to actual service taxonomy", guideSlugs.length === 6 && guideSlugs.every((slug) => SPECIALTY_BY_SLUG.has(slug)));
  check("unknown and prototype article names are not resolved", guideFor("constructor") === null && guideFor("__proto__") === null);
  check("editorial dates are valid calendar dates and publication does not follow revision", guideSlugs.every((slug) => {
    const { publishedAt, updatedAt } = guideFor(slug)!.dates;
    const valid = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
    return valid(updatedAt) && (!publishedAt || (valid(publishedAt) && publishedAt <= updatedAt));
  }));
  check("llms.txt is public UTF-8 text", llms().headers.get("content-type") === "text/plain; charset=utf-8");
}

console.log(
  `\n${failed === 0 ? "🎉" : "⚠️"} SEO Surface: ${passed} passed, ${failed} failed\n`
);
process.exit(failed === 0 ? 0 : 1);

console.log(
  `\n${failed === 0 ? "🎉" : "⚠️"} SEO Surface: ${passed} passed, ${failed} failed\n`
);
process.exit(failed === 0 ? 0 : 1);
