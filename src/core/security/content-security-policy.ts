import { getRealtimeEndpoint } from "@/core/realtime/endpoint";

type CspEnvironment = Record<string, string | undefined>;

function exactHttpsOrigin(value: string | undefined, pathPattern: RegExp): string | null {
  try {
    const url = new URL(value ?? "");
    return url.protocol === "https:" && !url.port && !url.username && !url.password &&
      !url.search && !url.hash && /^[a-z0-9.-]+$/i.test(url.hostname) &&
      pathPattern.test(url.pathname) && url.href === `${url.origin}${url.pathname}`
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

function exactSentryOrigin(value: string | undefined): string | null {
  try {
    const url = new URL(value ?? "");
    // Sentry DSNs encode the publishable project key in username. Keep only
    // that documented form; credentials, port, query and fragment are refused.
    return url.protocol === "https:" && !url.port && /^[a-z0-9_-]+$/i.test(url.username) &&
      !url.password && !url.search && !url.hash && /^[a-z0-9.-]+$/i.test(url.hostname) &&
      /^\/(?:[a-z0-9_-]+\/)*\d+$/.test(url.pathname)
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

/**
 * Build the per-response CSP used by the request proxy. The nonce is generated
 * for each request and is also passed to Next.js in the request CSP header so
 * framework bootstrap scripts and our JSON-LD blocks share the same nonce.
 */
export function createContentSecurityPolicy(
  nonce: string,
  options: { production: boolean; env?: CspEnvironment },
): string {
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(nonce)) throw new Error("Invalid CSP nonce");
  const env = options.env ?? process.env;
  const realtimeOrigin = env.NEXT_PUBLIC_REALTIME_ENABLED === "true"
    ? getRealtimeEndpoint(env.NEXT_PUBLIC_SUPABASE_URL)?.origin
    : undefined;
  const sentryOrigin = exactSentryOrigin(env.NEXT_PUBLIC_SENTRY_DSN);
  const directStorageOrigin = exactHttpsOrigin(
    env.NEXT_PUBLIC_KARIXO_S3_DIRECT_ORIGIN ?? env.NEXT_PUBLIC_ARVAN_DIRECT_ORIGIN,
    /^\/$/,
  );

  return [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://static.cloudflareinsights.com${options.production ? "" : " 'unsafe-eval'"}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self' https://cloudflareinsights.com https://static.cloudflareinsights.com${directStorageOrigin ? ` ${directStorageOrigin}` : ""}${sentryOrigin ? ` ${sentryOrigin}` : ""}${realtimeOrigin ? ` ${realtimeOrigin}` : ""}`,
    "frame-src 'self'",
    "media-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    ...(options.production ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}
