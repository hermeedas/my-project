import { connection } from "next/server";
import { loadSitemap } from "@/services/seo/sitemapData";
import { discoveryXml, xmlResponse } from "@/services/seo/sitemapXml";

export async function GET() {
  await connection();
  return xmlResponse(discoveryXml(await loadSitemap()));
}
