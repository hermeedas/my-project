import { guideFor, guideSlugs } from "@/services/seo/articles";
import { publicPages } from "@/services/seo/publicPages";
import { siteOrigin } from "@/services/seo/site";

export const dynamic = "force-static";

export function GET() {
  const pages = [publicPages.about, publicPages.services, publicPages.guides, publicPages.faq, publicPages.terms, publicPages.privacy];
  const text = ["# Karixo | کاریکسو", "", "> Karixo is a Persian-language marketplace connecting people seeking services with specialists in Iran. Karixo facilitates requests and offers; it does not itself perform the work.", "",
    "This optional discovery file describes first-party public content in Persian (fa-IR). It is not an API, a crawler authorization policy, a list of locations with active supply, or a guarantee of citation.", "",
    "## منابع اصلی", "", ...pages.map((p) => `- [${p.label}](${siteOrigin}${p.path}): ${p.description}`), "",
    "## راهنماهای تخصصی", "", ...guideSlugs.map((slug) => `- [${guideFor(slug)!.title}](${siteOrigin}/guides/${slug})`), "",
    "## نقشهٔ سایت", "", `- [XML sitemap](${siteOrigin}/sitemap.xml)`, ""].join("\n");
  return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
