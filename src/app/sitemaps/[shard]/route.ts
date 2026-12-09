import { loadSitemap } from "@/services/seo/sitemapData";
import { sitemapShard, sitemapXml, xmlResponse } from "@/services/seo/sitemapXml";

export async function GET(_request: Request, { params }: { params: Promise<{ shard: string }> }) {
  const { shard } = await params;
  const entries = /^[1-9][0-9]{0,5}\.xml$/.test(shard) ? sitemapShard(await loadSitemap(), shard) : null;
  if (!entries) return new Response(null, { status: 404, headers: { "X-Robots-Tag": "noindex" } });
  return xmlResponse(sitemapXml(entries));
}
