// ─── KARIXO EDGE PROXY ────────────────────────────────────────────────────
// Defense in depth for private pages.
//
// Authorization is, and remains, enforced in two places that this file does
// NOT replace:
//   1. every API route resolves the caller against the database (401), and
//   2. <RouteGuard> checks the real role client-side before rendering.
//
// What this adds is an edge-level bounce for requests that carry no session
// cookie at all. Without it, a logged-out visitor to /admin/dashboard gets a
// 200 and downloads the entire admin bundle before the client guard decides
// to redirect them. That is wasted bandwidth, a slower redirect, and it puts
// privileged page chunks in the caches of people who never had an account.
//
// It also routes guests to the RIGHT login screen: each private area belongs
// to an auth entry (see `@/core/auth/entries`), so /admin/* sends guests to
// /admin/login, /finance/* to /finance/login, and so on — never to a shared
// catch-all /login. The login screens themselves are always public, which is
// why they are exempted before the area match runs.
//
// Deliberately cookie-presence only: this runs on the edge runtime,
// where the pg driver cannot run, so it must not be trusted to decide *who*
// the caller is or *what role* they hold. A forged cookie gets past this file
// and is then rejected by (1) and (2). Never move a real authorization
// decision here.

import { NextRequest, NextResponse } from "next/server";
// Import from the dependency-free module, NOT from `session-manager`: that
// path reaches `@/db` → `pg`, which Turbopack treats as an async external and
// which would make this entry an async module with empty synchronous exports
// (serverless wrappers then fail with "nextHandler is not a function").
import { SESSION_COOKIE } from "@/app/api/_lib/session-cookie";
// Also dependency-free (types + plain data only) so the edge bundle stays
// synchronously loadable.
import { entryForLoginPath, entryForPrivatePath } from "@/core/auth/entries";
import { createContentSecurityPolicy } from "@/core/security/content-security-policy";

function nextWithNonce(req: NextRequest, headers = new Headers(req.headers)) {
  const nonce = btoa(crypto.randomUUID());
  const policy = createContentSecurityPolicy(nonce, {
    production: process.env.NODE_ENV === "production",
  });
  // Next.js reads the request CSP to nonce its own inline bootstrap scripts.
  // The explicit x-nonce is consumed only by our JSON-LD server components.
  headers.set("Content-Security-Policy", policy);
  headers.set("x-nonce", nonce);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export default function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;

  // API routes must keep returning JSON 401s from their own auth guards —
  // NEVER an HTML redirect to /login. Explicit and first, so a future prefix
  // addition can never accidentally swallow the API namespace.
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    const requestId = crypto.randomUUID();
    const headers = new Headers(req.headers);
    headers.set("x-request-id", requestId);
    headers.set("x-correlation-id", requestId);
    const res = nextWithNonce(req, headers);
    res.headers.set("x-request-id", requestId);
    return res;
  }

  // Override the default device denial only for the exact, cookie-bearing
  // staging identity-capture page. Its server/API independently attest the DB,
  // authorize the session and require explicit consent before camera use.
  if (pathname === "/identity-verification" && process.env.KARIXO_MANAGED_RUNTIME === "true" &&
      process.env.KARIXO_DEPLOYMENT_ENV === "staging" && process.env.KARIXO_IDENTITY_PILOT === "isolated-staging" &&
      process.env.IDENTITY_STAGING_VIDEO_CAPTURE === "true" && req.cookies.get(SESSION_COOKIE)?.value) {
    const response = nextWithNonce(req);
    response.headers.set("Permissions-Policy", "camera=(self), microphone=(self), geolocation=(), interest-cohort=(), payment=()");
    return response;
  }

  // A login screen is public by definition. Checked BEFORE the private-area
  // match, otherwise /admin/login would be bounced by its own /admin prefix
  // into an infinite redirect loop.
  if (entryForLoginPath(pathname)) return nextWithNonce(req);

  const area = entryForPrivatePath(pathname);
  if (!area) return nextWithNonce(req);

  if (req.cookies.get(SESSION_COOKIE)?.value) {
    // Presence only — validity is decided by the API layer against the DB.
    // Forward the intended path so the server page guard can still honour the
    // `?next=` contract if it has to bounce an expired/revoked session.
    const headers = new Headers(req.headers);
    headers.set("x-karixo-path", `${pathname}${search}`);
    return nextWithNonce(req, headers);
  }

  // Preserve the intended destination so the entry's login screen can return
  // the user to it, matching the `?next=` contract RouteGuard already uses.
  const loginUrl = new URL(area.path, req.url);
  loginUrl.searchParams.set("next", `${pathname}${search}`);

  const res = NextResponse.redirect(loginUrl);
  // A redirect that depends on a cookie must never be served from a shared cache.
  res.headers.set("Cache-Control", "no-store");
  return res;
}

export const config = {
  // Apply a fresh nonce to every application request so Next.js can nonce
  // framework/bootstrap scripts as well as HTML documents. Immutable Next.js
  // assets remain outside the proxy; the per-request CSP intentionally makes
  // nonce-bearing HTML dynamic and prevents a CDN from sharing an old nonce.
  // API: overwrite untrusted correlation headers; no auth or redirect here.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
