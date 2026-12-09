import { robotsDisallow } from "@/services/seo/crawlPolicy";
import type { MetadataRoute } from "next";
import { siteOrigin as baseUrl } from "@/services/seo/site";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{
      userAgent: "*",
      // Keep public noindex pages (search, login) crawlable so robots can read
      // their directive. Private access still requires authorization in-app.
      disallow: robotsDisallow,
    }],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
