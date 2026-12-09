import type { Metadata } from "next";
import { siteOrigin } from "./site";
import type { PublicPage } from "./publicPages";

export const language = "fa-IR";
export const organizationId = `${siteOrigin}/#organization`;
export const websiteId = `${siteOrigin}/#website`;
const shareImage = `${siteOrigin}/brand/logo/icon-512x512.png`;

export type EditorialDates = { publishedAt?: string; updatedAt: string };
export type PageSeoInput = Pick<PublicPage, "path" | "title" | "description" | "schema"> & {
  index?: boolean;
  dates?: EditorialDates;
  /** Dynamic Next image files provide their own metadata for marketplace services. */
  dynamicImage?: boolean;
};

export function pageMetadata(page: PageSeoInput): Metadata {
  const url = `${siteOrigin}${page.path}`;
  const images = page.dynamicImage ? {} : { images: [{ url: shareImage, width: 512, height: 512, alt: "نشان کاریکسو" }] };
  const { title, description, dates } = page;
  const social = { title, description, url, siteName: "کاریکسو", locale: "fa_IR", ...images };
  return {
    title: { absolute: title }, description,
    alternates: { canonical: url },
    robots: { index: page.index ?? true, follow: true, "max-image-preview": "large" },
    openGraph: dates ? { ...social, type: "article", publishedTime: dates.publishedAt, modifiedTime: dates.updatedAt } : { ...social, type: "website" },
    twitter: { title, description, card: "summary_large_image", ...(page.dynamicImage ? {} : { images: [shareImage] }) },
  };
}

export function webPageLd(page: PageSeoInput, breadcrumb = false) {
  const url = `${siteOrigin}${page.path}`;
  return {
    "@context": "https://schema.org", "@type": page.schema ?? "WebPage", "@id": `${url}#webpage`,
    url, name: page.title, description: page.description, inLanguage: language,
    isPartOf: { "@id": websiteId }, publisher: { "@id": organizationId },
    ...(breadcrumb ? { breadcrumb: { "@id": `${url}#breadcrumb` } } : {}),
    ...(page.dates ? { datePublished: page.dates.publishedAt, dateModified: page.dates.updatedAt, mainEntity: { "@id": `${url}#article` } } : {}),
  };
}
