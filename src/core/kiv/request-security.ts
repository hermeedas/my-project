import type { NextRequest } from "next/server";
import { trustedBrowserOrigin } from "@/core/security/browser-origin";

/** KIV writes are browser-originated only; reject absent, opaque or cross-origin Origin headers. */
export function isSameOriginKivMutation(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin || origin === "null") return false;
  try {
    const parsed = new URL(origin);
    const expected = trustedBrowserOrigin(req.nextUrl.origin);
    if (!expected || origin !== parsed.origin || parsed.origin !== expected) return false;
    const fetchSite = req.headers.get("sec-fetch-site");
    return !fetchSite || fetchSite === "same-origin";
  } catch {
    return false;
  }
}
