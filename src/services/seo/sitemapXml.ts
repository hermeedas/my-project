import type { MetadataRoute } from "next";
import { siteOrigin } from "./site";

// Even with very long service paths, this stays far below the protocol's 50MB/50k limits.
export const sitemapShardSize = 10_000;
const ns = "http://www.sitemaps.org/schemas/sitemap/0.9";
const xmlHeader = '<?xml version="1.0" encoding="UTF-8"?>';
const escape = (value: string) => value.replace(/[&<>'"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&apos;", '"': "&quot;" })[c]!);

export function sitemapXml(entries: MetadataRoute.Sitemap) {
  return `${xmlHeader}\n<urlset xmlns="${ns}">\n${entries.map(({ url, lastModified }) =>
    `<url><loc>${escape(url)}</loc>${lastModified ? `<lastmod>${escape(lastModified instanceof Date ? lastModified.toISOString() : lastModified)}</lastmod>` : ""}</url>`).join("\n")}\n</urlset>`;
}

export function discoveryXml(entries: MetadataRoute.Sitemap) {
  if (entries.length <= sitemapShardSize) return sitemapXml(entries);
  const shards = Math.ceil(entries.length / sitemapShardSize);
  return `${xmlHeader}\n<sitemapindex xmlns="${ns}">\n${Array.from({ length: shards }, (_, i) =>
    `<sitemap><loc>${escape(`${siteOrigin}/sitemap-${i + 1}.xml`)}</loc></sitemap>`).join("\n")}\n</sitemapindex>`;
}

export function sitemapShard(entries: MetadataRoute.Sitemap, shard: string) {
  if (!/^[1-9][0-9]{0,5}\.xml$/.test(shard)) return null;
  const start = (Number(shard.slice(0, -4)) - 1) * sitemapShardSize;
  if (entries.length <= sitemapShardSize || start >= entries.length) return null;
  return entries.slice(start, start + sitemapShardSize);
}

export function xmlResponse(text: string) {
  return new Response(text, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=0, must-revalidate" } });
}
