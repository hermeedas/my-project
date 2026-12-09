/** Rendered SEO/GEO checks. Targets a running isolated Next production build;
 * never contacts production. Set SEO_SMOKE_SUPPLY=1 with the documented seed. */
import assert from "node:assert/strict";
import http from "node:http";
import { SPECIALTY_BY_SLUG } from "../../src/db/taxonomy";
import { CANONICAL_TOP_CATEGORY_SLUGS } from "../../src/core/catalog/canonicalTopCategories";
// The fixture DB materializes the 25 canonical top-level categories (the
// permanent public contract, mirroring a seeded production DB) PLUS one
// admin-created category (`seo-fixture`) and (optionally) a service×geo
// supply matrix. All rendered/sitemap assertions derive from this fixture
// universe — never from static taxonomy membership alone.
const FIXTURE_CATEGORY_SLUG = "seo-fixture";
const CATEGORY_PATHS = [...CANONICAL_TOP_CATEGORY_SLUGS.map((slug) => `/services/${slug}`), `/services/${FIXTURE_CATEGORY_SLUG}`];
import { publicPages } from "../../src/services/seo/publicPages";
import { guideFor, guideSlugs } from "../../src/services/seo/articles";
import { siteOrigin } from "../../src/services/seo/site";

const host = new URL(siteOrigin).host;
const port = Number(process.env.SEO_SMOKE_PORT ?? 3221);
assert(Number.isInteger(port) && port >= 1024 && port <= 65535, "Provide an isolated loopback port");
const supplied = process.env.SEO_SMOKE_SUPPLY === "1";
const preview = process.env.SEO_SMOKE_HOSTED_PREVIEW === "1";
const cases = new Set<string>();

async function read(path: string, requestHost = host): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  assert(path.startsWith("/") && !path.startsWith("//"));
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path, headers: { Host: requestHost, "User-Agent": "Googlebot" } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("error", reject);
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.setTimeout(15_000, () => req.destroy(new Error(`Timeout: ${path}`)));
  });
}

function attr(tag: string, name: string) {
  return new RegExp(`(?:^|\\s)${name}="([^"]*)"`, "i").exec(tag)?.[1];
}
function tags(html: string, name: string) {
  // Only direct HTML tags; Next RSC script payloads escape < characters.
  return html.match(new RegExp(`<${name}(?:\\s[^>]*|)\\/?>`, "gi")) ?? [];
}
function metadata(html: string, key: string) {
  return tags(html, "meta").filter((m) => (attr(m, "name") ?? attr(m, "property")) === key).map((tag) => attr(tag, "content")!);
}
function schema(html: string): Record<string, unknown>[] {
  return Array.from(html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g), (m) => JSON.parse(m[1]));
}

async function main() {
  const sitemap = await read("/sitemap.xml");
  assert.equal(sitemap.status, 200); assert.match(String(sitemap.headers["content-type"]), /^application\/xml/);
  assert.match(sitemap.body, /^<\?xml[^>]+>\s*<urlset\b/);
  const sitemapUrls = Array.from(sitemap.body.matchAll(/<loc>(.*?)<\/loc>/g), (m) => m[1]);
  assert.equal(new Set(sitemapUrls).size, sitemapUrls.length);
  assert(sitemapUrls.every((url) => url.startsWith(`${siteOrigin}/`) && !/\/specialists\/|\/api\/|\/admin\//.test(url)));
  const paths = [...Object.values(publicPages).map((p) => p.path), ...CATEGORY_PATHS, ...guideSlugs.map((slug) => `/guides/${slug}`)];
  const supplyPaths = sitemapUrls.filter((url) => url.startsWith(`${siteOrigin}/service/`)).map((url) => new URL(url).pathname);
  if (supplied) for (const suffix of ["", "/tehran", "/tehran/tehran"]) assert(supplyPaths.includes(`/service/home-cleaning${suffix}`));
  else assert.equal(supplyPaths.length, 0, "Do not crawl a non-fixture deployment");
  if (supplied) assert.deepEqual([...sitemapUrls.filter((url) => /\/services\/[^/]+$/.test(url)).map((url) => new URL(url).pathname)].sort(), [...CATEGORY_PATHS].sort(), "sitemap must list exactly the DB-supplied categories (25 canonical + fixture), no static taxonomy residue");
  const shareImages = new Set<string>();
  const titles = new Set<string>();
  const descriptions = new Set<string>();
  for (const path of [...paths, ...supplyPaths]) {
    const { status, headers, body } = await read(path);
    assert.equal(status, 200, path); assert(sitemapUrls.includes(`${siteOrigin}${path}`), `missing from sitemap: ${path}`);
    assert.equal(/noindex/.test(String(headers["x-robots-tag"])), preview, `${path} host indexability`);
    assert(!metadata(body, "robots").some((tag) => tag.includes("noindex")), path);
    const canonicals = tags(body, "link").filter((l) => attr(l, "rel") === "canonical").map((l) => attr(l, "href"));
    assert.equal(canonicals.length, 1, path); assert.equal(new URL(canonicals[0]!).href, `${siteOrigin}${path}`, path);
    assert.equal(tags(body, "h1").length, 1, `SSR H1: ${path}`);
    assert.match(tags(body, "html")[0] ?? "", /dir="rtl"/);
    const title = /<title>([^<]+)<\/title>/.exec(body)?.[1];
    const desc = metadata(body, "description");
    assert(title && !titles.has(title), `Title must be unique: ${path}`);
    assert(desc.length === 1 && desc[0] && !descriptions.has(desc[0]), `Description must be unique: ${path}`);
    titles.add(title); descriptions.add(desc[0]);
    assert.equal(new URL(metadata(body, "og:url")[0]).href, `${siteOrigin}${path}`, path);
    const images = metadata(body, "og:image");
    assert.equal(images.length, 1, `OG image: ${path}`);
    const image = new URL(images[0].replaceAll("&amp;", "&"));
    assert.equal(image.origin, siteOrigin, path);
    shareImages.add(image.pathname + image.search);
    assert.equal(metadata(body, "twitter:card")[0], "summary_large_image", path);
    assert(!/hreflang=/i.test(body), `Unexpected translation: ${path}`);
    const nodes = schema(body);
    assert(nodes.every((node) => node["@context"] === "https://schema.org"), path);
    assert(nodes.some((node) => /Page$/.test(String(node["@type"])) && node.url === `${siteOrigin}${path}` && node.inLanguage === "fa-IR"), `WebPage graph: ${path}`);
    assert(nodes.some((node) => node["@type"] === "Organization") && nodes.some((node) => node["@type"] === "WebSite"), path);
    assert(!/"(?:Review|AggregateRating|Person|SearchAction)"/.test(JSON.stringify(nodes)), `unexpected graph: ${path}`);
    if (path !== "/") {
      const crumb = nodes.find((node) => node["@type"] === "BreadcrumbList");
      assert(Array.isArray(crumb?.itemListElement) && crumb.itemListElement.length >= 2 && crumb.itemListElement.at(-1).item === `${siteOrigin}${path}`, `Breadcrumbs: ${path}`);
    }
    if (path.startsWith("/guides/")) {
      const slug = path.split("/").at(-1)!;
      const article = nodes.find((node) => node["@type"] === "Article");
      assert.equal(article?.dateModified, guideFor(slug)!.dates.updatedAt);
      assert.equal(article?.datePublished, guideFor(slug)!.dates.publishedAt);
      assert.match(body, /<article[ >]/);
      assert(body.includes(`href="/service/${slug}"`), path);
      assert(body.includes(`dateTime="${guideFor(slug)!.reviewedAt}"`), `editorial date visible: ${path}`);
    }
    if (path.startsWith("/service/") || path.startsWith("/services/")) assert(!body.includes("seo_public_profile"), `No marketplace user data in SSR: ${path}`);
    for (const tag of tags(body, "a")) {
      const href = attr(tag, "href");
      if (!href?.startsWith("/") || href.startsWith("//")) continue;
      const linkedPath = new URL(href.replaceAll("&amp;", "&"), siteOrigin).pathname;
      if (/^\/(guides|services)\//.test(linkedPath)) assert(paths.includes(linkedPath), `Broken editorial link ${href} on ${path}`);
      if (linkedPath.startsWith("/service/")) {
        const [, , slug, province] = linkedPath.split("/");
        assert(SPECIALTY_BY_SLUG.has(slug) && (!province || supplyPaths.includes(linkedPath)), `Broken service link ${href} on ${path}`);
      }
    }
    cases.add(path);
  }

  for (const path of shareImages) {
    const response = await read(path);
    assert.equal(response.status, 200, `Broken share image: ${path}`);
    assert.match(String(response.headers["content-type"]), /^image\//, path);
  }

  const robots = await read("/robots.txt");
  assert.match(robots.body, new RegExp(`Sitemap: ${siteOrigin}/sitemap.xml`));
  for (const path of ["/api/", "/admin/", "/chat/", "/requests/"]) assert(robots.body.includes(`Disallow: ${path}`));
  assert(!/Disallow: \/(?:guides|services|llms\.txt)/.test(robots.body));
  const llms = await read("/llms.txt");
  assert.match(String(llms.headers["content-type"]), /text\/plain/);
  const references = Array.from(llms.body.matchAll(/\]\((https:\/\/[^)]+)\)/g), (match) => match[1]);
  assert(references.every((url) => sitemapUrls.includes(url) || url === `${siteOrigin}/sitemap.xml`));
  assert(guideSlugs.every((slug) => references.includes(`${siteOrigin}/guides/${slug}`)));
  cases.add("/robots.txt").add("/llms.txt").add("/sitemap.xml");

  for (const path of ["/search?q=test", "/login", "/register", "/specialists/compare", "/api/files/nonexistent", "/api/chat/messages", "/api/admin/dashboard", "/admin/seo", "/profile", "/chat", "/notifications", "/requests/test-id"]) {
    const response = await read(path);
    assert.match(String(response.headers["x-robots-tag"]), /noindex/, path);
    if (/^\/(api|admin|chat|notifications|profile|requests)\b/.test(path)) assert.notEqual(response.status, 200, path);
    cases.add(path);
  }
  for (const path of ["/guides/invalid-test", "/services/invalid-test", "/service/invalid-test", "/service/home-cleaning/tehran/shiraz", "/specialists/invalid-test", "/sitemap-9001.xml"]) {
    const response = await read(path);
    assert.equal(response.status, 404, path);
    assert(/noindex/.test(String(response.headers["x-robots-tag"])) || metadata(response.body, "robots").some((tag) => tag.includes("noindex")), path);
    cases.add(path);
  }
  const wrongHost = await read("/guides", "preview.example.invalid");
  assert.match(String(wrongHost.headers["x-robots-tag"]), /noindex/);
  if (supplied) {
    for (const tail of ["", "/tehran", "/tehran/tehran"]) {
      const alias = await read(`/service/home_cleaning${tail}`);
      assert.equal(alias.status, 308);
      assert.equal(alias.headers.location, `/service/home-cleaning${tail}`);
      cases.add(`/service/home_cleaning${tail}`);
    }
    for (const path of ["/service/ac-repair", "/service/evap-cooler", "/service/home-cleaning/fars", "/specialists/seo_public_profile"]) {
      const { status, body } = await read(path);
      assert.equal(status, 200, path);
      assert(metadata(body, "robots").some((tag) => tag.includes("noindex")), path);
      assert(!body.includes("پروفایل مصنوعی برای بررسی"), path);
      assert(!sitemapUrls.includes(`${siteOrigin}${path}`), path);
      cases.add(path);
    }
    for (const suffix of ["suspended", "deleted", "client"]) {
      const path = `/api/explore/specialists/seo_${suffix}_profile`;
      const res = await read(path);
      assert.equal(res.status, 404, path); assert.match(String(res.headers["x-robots-tag"]), /noindex/);
      cases.add(path);
    }
  }
  console.log(`SEO/GEO HTTP smoke passed (${cases.size} paths; ${titles.size} unique indexable pages)`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
