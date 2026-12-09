// ─── SENTRY SERVER CONFIG (P5 — errors only) ─────────────────────────────
// Server/route-handler runtime. Errors-only: no tracing spans or session
// replay. Non-KIV events pass through the mandatory scrubEvent beforeSend hook;
// KIV API events are dropped entirely because generic PII scrubbing is not a
// sufficient biometric-data boundary. If SENTRY_DSN is absent, the SDK is not
// initialized and captureException calls no-op.

import * as Sentry from "@sentry/nextjs";
import { restrictiveSentryDataCollection, minimalSentryEvent } from "@/core/observability/scrub";

if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment:
      process.env.SENTRY_ENVIRONMENT ||
      (process.env.NODE_ENV === "production" ? "production" : "development"),
    // Errors only (per approved P5 scope): tracing stays off until explicitly
    // enabled after staging validation.
    release: process.env.KARIXO_RELEASE_SHA,
    tracesSampleRate: 0,
    dataCollection: restrictiveSentryDataCollection(),
    beforeSend: minimalSentryEvent,
  });
}
