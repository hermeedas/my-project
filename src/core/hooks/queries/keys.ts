// ─── KARIXO QUERY-KEY CONTRACT (P6) ────────────────────────────────────────
// Single source of truth for TanStack Query keys. Every page/hook must build
// its keys here so that invalidation from one screen invalidates the cache
// used by every other screen (e.g. a sent chat message invalidates the
// conversation list on the dashboard AND in /chat).
//
// Contract (asserted in src/tests/query-keys.test.ts):
//   * keys are stable strings/arrays — never interpolate volatile values into
//     the entity part of a key (only into the id part, as a separate element);
//   * each entity has a unique key prefix — no collisions between entities;
//   * role-scoped keys (requests) — /api/requests is role-dependent (a client
//     sees own requests, a specialist sees marketplace opportunities), so the
//     key carries the role to prevent cross-role cache pollution.

export const queryKeys = {
  requests: {
    all: (role: string) => ["requests", role] as const,
    detail: (id: string) => ["requests", "detail", id] as const,
  },
  specialists: {
    all: ["specialists", "all"] as const,
    explore: (sort: string) => ["specialists", "explore", sort] as const,
    detail: (id: string) => ["specialists", "detail", id] as const,
  },
  conversations: {
    all: ["conversations"] as const,
    forUser: (userId: string | null) => ["conversations", { userId }, "list"] as const,
    messages: (conversationId: string, userId: string | null = null) => ["conversations", { userId }, conversationId, "messages"] as const,
  },
  notifications: {
    all: ["notifications"] as const,
  },
  offers: {
    all: ["offers"] as const,
  },
  favorites: {
    all: ["favorites"] as const,
  },
  payments: {
    all: ["payments"] as const,
    quote: (requestId: string) => ["payments", "quote", requestId] as const,
  },
  specialistSummary: {
    all: ["specialists", "me", "summary"] as const,
  },
  specialistQualifications: {
    all: ["specialists", "me", "qualifications"] as const,
  },
  specialistCapabilities: {
    all: ["specialists", "me", "capabilities"] as const,
  },
  specialistOnboarding: {
    all: ["specialists", "me", "onboarding"] as const,
  },
  /**
   * The specialist's own per-service booking configs (workflow category, booking
   * mode, delivery modes, price override). One entity, one key: the services page
   * and the dashboard's workflow panel must never hold two caches that disagree
   * about what the specialist just saved.
   */
  specialistServiceConfigs: {
    all: ["specialists", "me", "service-configs"] as const,
  },
} as const;
