// ─── SENTRY CLIENT CONFIG (P5 — errors only) ─────────────────────────────
// Browser runtime (error.tsx / global-error.tsx + window errors). Errors
// only: `tracesSampleRate: 0`, no session replay, mandatory beforeSend scrub,
// and complete suppression of events tagged as KIV API traffic. The browser
// sends only non-KIV events to the Sentry ingest endpoint allowed by CSP.

import * as Sentry from "@sentry/nextjs";
import { restrictiveSentryDataCollection, minimalSentryEvent } from "@/core/observability/scrub";

if (process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN,
    environment:
      process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ||
      process.env.SENTRY_ENVIRONMENT ||
      (process.env.NODE_ENV === "production" ? "production" : "development"),
    release: process.env.NEXT_PUBLIC_KARIXO_RELEASE_SHA,
    tracesSampleRate: 0,
    dataCollection: restrictiveSentryDataCollection(),
    beforeSend: minimalSentryEvent,
    // No session replay (would need replay SDK + replay-session CSP sources).
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
  });
}
