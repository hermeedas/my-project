"use client";

// ─── KARIXO TANSTACK QUERY PROVIDER (P6) ────────────────────────────────────
// Client-side server-state layer. Wraps the app once in the root layout.
//
// Defaults (documented in the P6 plan):
//   * staleTime 30 s  — dashboards reuse cached data on tab-switch / back-nav
//                       without refetching (bounded staleness; server truth via
//                       mutation invalidation + polling/realtime where used).
//   * retry 1         — one automatic retry on transient failures.
//   * refetchOnWindowFocus false — preserves the previous fetch-on-mount
//                       behavior; no surprise refetches.
//   * gcTime default (5 min) — cache is memory-only, never persisted to
//                       localStorage (no sensitive data leaves the tab).
//
// React Query v5 + React 19 pattern: the client is created once per provider
// instance (per request on the server, singleton on the browser).

import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      })
  );

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
