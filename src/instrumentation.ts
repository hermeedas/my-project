// ─── SENTRY INSTRUMENTATION (P5) ─────────────────────────────────────────
// Next.js runs this module once per runtime when the app boots. It wires the
// server config into the Node.js runtime (route handlers, server components,
// services) so @sentry/nextjs auto-instrumentation captures route-handler
// exceptions and our explicit `captureException` calls are delivered.
//
// Client-side is bootstrapped separately by the SDK from sentry.client.config.ts
// (picked up automatically because withSentryConfig is applied in next.config.ts).

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // sentry.server.config.ts lives at the project root (standard Sentry
    // location, alongside next.config.ts).
    await import("../sentry.server.config");
    const { registerManagedHttpMetrics } = await import("@/core/observability/http-metrics");
    registerManagedHttpMetrics();
  }
  // Edge runtime is intentionally not instrumented in P5 scope.
}
