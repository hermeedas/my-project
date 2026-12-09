import { isIP } from "node:net";
import { isLocalDevelopmentRuntime, isProductionRuntime } from "@/core/dev/devMode";

/** Parse an operator-supplied origin, rejecting URL credentials, paths and aliases. */
function parseOrigin(value: string, options: { production: boolean; trailingSlash: boolean }): URL | null {
  try {
    const url = new URL(value);
    if (value !== url.origin && (!options.trailingSlash || value !== `${url.origin}/`)) return null;
    if (options.production) {
      if (url.protocol !== "https:" || !url.hostname.includes(".") || isIP(url.hostname) || url.hostname.endsWith(".")) return null;
    } else if (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

/**
 * The browser origin used for sensitive writes and WebAuthn. In every deployed
 * runtime, use configuration rather than a request URL built from Host or
 * forwarded headers. Production configuration must be HTTPS and, when both
 * variables are present, they must agree. A local checkout may use the
 * listener origin as a convenience; public previews need configuration too.
 */
export function trustedBrowserOrigin(localRequestOrigin: string): string | null {
  const explicit = process.env.WEB_AUTHN_ORIGIN?.trim();
  const site = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  const production = isProductionRuntime();
  const configured = explicit ? parseOrigin(explicit, { production, trailingSlash: false }) : null;
  if (explicit && !configured) return null;
  if (production) {
    const siteOrigin = site ? parseOrigin(site, { production: true, trailingSlash: true }) : null;
    if ((site && !siteOrigin) || (configured && siteOrigin && configured.origin !== siteOrigin.origin)) return null;
    return configured?.origin ?? siteOrigin?.origin ?? null;
  }
  if (configured) return configured.origin;
  if (isLocalDevelopmentRuntime()) return localRequestOrigin;
  return site ? parseOrigin(site, { production: false, trailingSlash: true })?.origin ?? null : null;
}
