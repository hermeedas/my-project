/** Canonical URLs are configuration, never derived from a request Host. */
export const DEFAULT_SITE_ORIGIN = "https://karixo.ir";

export function canonicalOrigin(configured: string | undefined): string {
  if (!configured) return DEFAULT_SITE_ORIGIN;
  try {
    const url = new URL(configured);
    if (url.protocol === "https:" && !url.username && !url.password && !url.port &&
        url.pathname === "/" && !url.search && !url.hash && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(url.hostname)) return url.origin;
  } catch { /* keep the canonical site if configuration is missing or malformed */ }
  return DEFAULT_SITE_ORIGIN;
}

export const siteOrigin = canonicalOrigin(process.env.SEO_CANONICAL_ORIGIN);

/** JSON inside an HTML raw-text script element must not be able to close it.
 * Profile names, bios and reviews are user-provided, not trusted HTML. */
export function serializeJsonLd(input: unknown): string {
  return JSON.stringify(input).replace(/</g, "\\u003c");
}
