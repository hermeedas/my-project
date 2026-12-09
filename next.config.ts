import { privateCrawlPrefixes, noindexReadPrefixes, privateRobotsHeader } from "./src/services/seo/crawlPolicy";
import { canonicalOrigin } from "./src/services/seo/site";
import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

// ─── CONTENT SECURITY POLICY ───────────────────────────────────────────────
// Karixo serves its own assets from its own origin: fonts come from the
// bundled @fontsource/vazirmatn package. Outbound calls to payment/SMS/AI
// providers happen server-side, so the browser never needs to reach them. The
// single browser-side third party is Cloudflare Web Analytics (Insights),
// narrowly allowlisted in the per-request CSP builder.
//
// 'unsafe-inline' remains limited to styles (Tailwind/React inline styles and
// Next.js critical-CSS injection). Scripts receive a fresh per-request nonce
// from src/proxy.ts; no script-src unsafe-inline exception is used.
//
// 'unsafe-eval' is only allowed in development (React Refresh needs it).
//
// Cloudflare Web Analytics ("Cloudflare Insights") is the one third-party
// script the browser is allowed to load: the beacon is served from
// static.cloudflareinsights.com and reports telemetry back to
// cloudflareinsights.com. Both origins are narrowly allowlisted by the CSP
// helper (script-src for the beacon, connect-src for its sendBeacon payload).
//
// Sentry (P5): the browser SDK reports errors by POSTing to
// https://*.ingest.sentry.io — allowlisted in connect-src only (narrow,
// same pattern as the Insights allowlist; no unsafe-*, nothing else
// broadened). The DSN endpoint is scrubbed of PII client-side before send.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-XSS-Protection", value: "1; mode=block" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), interest-cohort=(), payment=()",
  },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  // Isolate the origin from cross-window references and cross-origin popups.
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "X-DNS-Prefetch-Control", value: "on" },
];

const nextConfig: NextConfig = {
  // Do not advertise the framework/version to attackers scanning for CVEs.
  poweredByHeader: false,

  // Barrel-import optimization: these packages are imported as whole-barrel
  // facades in many client components. Turbopack tree-shakes them per-page,
  // but explicit pragma imports avoid shipping unused module graphs (and cut
  // compile time for the whole project). lucide-react is already on Next's
  // default list.
  experimental: {
    // Build-worker cap. Next.js 16.4.5 defaults experimental.cpus to
    // os.cpus().length - 1 and forks that many child processes for the
    // "Collecting page data" / "Generating static pages" phases (jest-worker
    // ChildProcessWorker pool, created eagerly). On the 80-vCPU Runflare
    // builder that is 79 forked Node processes loading the full server
    // runtime at once; the memory spike OOM-kills the build mid-phase (exit
    // 137, log ends at "Collecting page data using 79 workers"). A fixed
    // small cap keeps the fork count (and peak RSS) bounded on any builder
    // size; 210 prerendered pages still generate in seconds. This key only
    // affects `next build` worker pools — `next start` does not read it.
    cpus: 2,
    optimizePackageImports: [
      "framer-motion",
      "lenis",
      "lucide-react",
      "@tanstack/react-query",
      "date-fns",
      "date-fns-jalali",
      "date-fns-tz",
    ],
  },

  // Cross-origin dev requests are blocked by default. The sandbox/CI preview
  // proxies this app under a generated *.e2b.app host, so without this the dev
  // server rejects the proxied origin and the preview renders blank. Scoped to
  // dev only (this key has no effect on a production build) and limited to that
  // single wildcard — it is not a blanket CORS opening.
  allowedDevOrigins: ["*.e2b.app"],

  // Emit modern image formats; the marketplace is image-heavy (portfolios,
  // avatars, category art) and AVIF/WebP cut payload substantially.
  images: {
    formats: ["image/avif", "image/webp"],
    minimumCacheTTL: 60 * 60 * 24 * 30,
  },

  async rewrites() {
    return [{ source: "/sitemap-:shard([1-9][0-9]{0,5}).xml", destination: "/sitemaps/:shard.xml" }];
  },

  async headers() {
    return [
      {
        // Other hosts (including previews and staging) must
        // never compete with the real canonical host. Crawlers can read this.
        source: "/:path*",
        ...(process.env.CONTEXT === "deploy-preview" || process.env.CONTEXT === "branch-deploy" ? {} : {
          missing: [{ type: "host" as const, value: new URL(canonicalOrigin(process.env.SEO_CANONICAL_ORIGIN)).hostname.replaceAll(".", "\\.") }],
        }),
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      ...[...privateCrawlPrefixes, ...noindexReadPrefixes].map((path) => ({
        source: `/${path}/:rest*`,
        headers: [privateRobotsHeader],
      })),
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
      {
        // API responses are user-specific and must never be cached by a CDN
        // or shared proxy — this is a marketplace with financial data.
        source: "/api/(.*)",
        headers: [
          { key: "Cache-Control", value: "no-store, no-cache, must-revalidate, private" },
          { key: "Vary", value: "Cookie" },
        ],
      },
      // NOTE: no rule for /_next/static — Next.js already serves content-hashed
      // build output as `public, max-age=31536000, immutable` in production, and
      // overriding it here breaks dev-server cache behaviour (Next warns about it).
      {
        source: "/brand/(.*)",
        headers: [{ key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400" }],
      },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  // Source-map upload only happens when SENTRY_AUTH_TOKEN (+ org/project) are
  // present — e.g. in CI with the secrets configured. Without a token the
  // plugin skips upload silently (`silent: true`), so local builds and
  // deploys without Sentry secrets are unaffected.
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  silent: true,
  telemetry: false,
});
