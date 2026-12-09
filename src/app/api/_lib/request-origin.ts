import type { NextRequest } from "next/server";
import { trustedBrowserOrigin } from "@/core/security/browser-origin";

/** Same-origin cookie mutation. Non-browser server clients need not send Origin. */
export function allowsBrowserMutation(req: NextRequest): boolean {
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") return false;
  const origin = req.headers.get("origin");
  if (origin === null) return true;

  try {
    // Neither the URL nor the Host/forwarded headers are a deployed allowlist.
    // The URL is used only as a local-development fallback.
    const requestUrl = req.url ?? req.nextUrl?.href ?? "";
    const requestOrigin = requestUrl ? new URL(requestUrl).origin : "";
    const expected = trustedBrowserOrigin(requestOrigin);
    return expected !== null && origin === expected;
  } catch {
    return false;
  }
}
