// ─── src/core/config/feature-flags.ts ────────────────────────────────────────
// H-10 — THE feature flag registry. Pure and side-effect free.
//
// Before this module `/api/feature-flags` served a hardcoded constant
// (SEED_FEATURE_FLAGS) and mutated it in process memory, while the seed route
// wrote the same keys into the `feature_flags` table that nothing ever read —
// so the admin toggle was both non-durable and disconnected from any behaviour.
//
// The split now is:
//   • THIS module: which flags exist, their safe default, and how a stored row
//     plus a caller context resolves to enabled/disabled. No I/O, so it can be
//     imported by client components for display and unit-tested directly.
//   • feature-flags-db.ts: reading and writing the `feature_flags` table.
//
// Design rules
//   1. The code registry is the schema; the DB row is the operator's OVERRIDE.
//      A flag missing from the table falls back to its code default, so a
//      fresh environment behaves predictably and the table self-heals.
//   2. A flag missing from the REGISTRY is not a flag — `isValidFeatureFlagKey`
//      rejects it rather than silently accepting an arbitrary key (which would
//      let the admin UI invent capability switches nobody reads).
//   3. Rollout is deterministic per (key, user) so a user never flip-flops
//      between renders, and `targetRoles` narrows the audience.
//   4. Flags gate UX/rollout only. They are NOT an authorization source —
//      every guarded action still goes through the RBAC permission gate.
// ─────────────────────────────────────────────────────────────────────────────

/** One registered flag: identity + the default applied when no DB row exists. */
export interface FeatureFlagDefinition {
  readonly key: string;
  /** Persian, operator-facing label shown in the admin toggle list. */
  readonly description: string;
  /** Value used when the `feature_flags` table has no row for this key. */
  readonly defaultEnabled: boolean;
  /** Default gradual-rollout percentage (0–100). */
  readonly defaultRolloutPercent?: number;
  /** Default role allowlist; empty/undefined means "any role". */
  readonly defaultTargetRoles?: readonly string[];
}

/**
 * Every flag the platform knows about.
 *
 * The last two are the Phase 2 capability-engine switches. They default to
 * DISABLED so the rollout is opt-in per environment: the resolver modules are
 * additive and the legacy dashboards keep working until an operator flips them.
 */
// Annotated as the interface (not `as const satisfies`) so every element keeps
// the OPTIONAL members — `as const` narrows each literal to exactly the keys it
// spells, and consumers that read `defaultRolloutPercent` would then fail to
// typecheck on the flags that omit it.
export const FEATURE_FLAG_DEFS: readonly FeatureFlagDefinition[] = [
  { key: "feature.chat", description: "سیستم چت", defaultEnabled: true },
  { key: "feature.cash_payment", description: "پرداخت نقدی", defaultEnabled: false },
  { key: "feature.reviews", description: "نظرات و امتیازدهی", defaultEnabled: true },
  { key: "feature.referral", description: "سیستم معرفی", defaultEnabled: false },
  { key: "feature.ai_recommendation", description: "پیشنهاد هوشمند", defaultEnabled: false },
  { key: "feature.urgent_requests", description: "درخواست‌های فوری", defaultEnabled: true },
  // ── Phase 2 capability engine ──────────────────────────────────────────
  {
    key: "feature.capability_engine",
    description: "موتور توانمندی متخصص (قفل پلکانی ماژول‌ها)",
    defaultEnabled: false,
  },
  {
    key: "feature.central_dashboard",
    description: "داشبورد مرکزی پیکربندی‌شده (جایگزین داشبوردهای تکراری)",
    defaultEnabled: false,
  },
];

/** Registered keys, in display order. */
export const FEATURE_FLAG_KEYS: string[] = FEATURE_FLAG_DEFS.map((flag) => flag.key);

/** Key → definition lookup (built once). */
const FLAG_BY_KEY: ReadonlyMap<string, FeatureFlagDefinition> = new Map(
  FEATURE_FLAG_DEFS.map((flag) => [flag.key, flag as FeatureFlagDefinition])
);

/**
 * True only for a key present in the registry. Rejects unknown keys instead of
 * treating them as flags, so a typo cannot create a phantom capability switch.
 */
export function isValidFeatureFlagKey(key: unknown): key is string {
  return typeof key === "string" && FLAG_BY_KEY.has(key);
}

/** The registered definition, or null for an unregistered key. */
export function getFeatureFlagDefinition(
  key: string
): FeatureFlagDefinition | null {
  return FLAG_BY_KEY.get(key) ?? null;
}

/** The value a flag takes when the DB has no row for it. */
export function featureFlagDefault(key: string): boolean {
  return FLAG_BY_KEY.get(key)?.defaultEnabled ?? false;
}

// ─── Evaluation ─────────────────────────────────────────────────────────────

/** Minimal shape of a stored flag row (matches `featureFlags` in the schema). */
export interface StoredFeatureFlag {
  key: string;
  enabled: boolean;
  description?: string | null;
  rolloutPercent?: number | null;
  targetRoles?: readonly string[] | null;
}

/** Caller context used for role targeting and deterministic bucketing. */
export interface FeatureFlagContext {
  readonly userId?: string | null;
  readonly role?: string | null;
}

/**
 * Deterministic 0–99 bucket for gradual rollout.
 *
 * A small FNV-1a hash over `key|userId`: stable across renders and processes,
 * needs no crypto and no server round-trip, and distributes independently per
 * flag so turning on flag B does not reshuffle who is in flag A's cohort.
 * Without a userId there is nothing to bucket, so the caller gets the full
 * rollout (the percentage is a user-cohort control, not a random kill switch).
 */
export function featureRolloutBucket(key: string, userId?: string | null): number {
  if (!userId) return 0;
  const input = `${key}|${userId}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    // Multiply by the FNV prime, keeping it inside 32-bit range.
    hash = (hash + ((hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24))) >>> 0;
  }
  return hash % 100;
}

/**
 * Resolve a flag for a caller. Pure: pass the stored row (or null) and the
 * context, get a boolean plus the reason — the reason is what makes a locked
 * capability explainable instead of mysterious.
 */
export function evaluateFeatureFlag(
  key: string,
  stored: StoredFeatureFlag | null | undefined,
  ctx: FeatureFlagContext = {}
): { enabled: boolean; reason: string } {
  const definition = getFeatureFlagDefinition(key);
  if (!definition) return { enabled: false, reason: "unregistered" };

  const enabled = stored ? stored.enabled === true : definition.defaultEnabled;
  if (!enabled) return { enabled: false, reason: stored ? "disabled" : "default_disabled" };

  // Role targeting: a non-empty list means "only these roles".
  const roles = stored?.targetRoles ?? definition.defaultTargetRoles ?? [];
  if (roles.length > 0) {
    const role = ctx.role ?? null;
    if (!role || !roles.includes(role)) {
      return { enabled: false, reason: "role_not_targeted" };
    }
  }

  const rollout =
    stored?.rolloutPercent ?? definition.defaultRolloutPercent ?? 100;
  const percent = Math.min(100, Math.max(0, Number.isFinite(rollout) ? rollout : 100));
  if (percent >= 100) return { enabled: true, reason: "enabled" };
  if (percent <= 0) return { enabled: false, reason: "rollout_zero" };

  return featureRolloutBucket(key, ctx.userId) < percent
    ? { enabled: true, reason: "rollout_cohort" }
    : { enabled: false, reason: "rollout_excluded" };
}

/** Convenience: boolean-only resolution. */
export function isFeatureFlagEnabled(
  key: string,
  stored: StoredFeatureFlag | null | undefined,
  ctx: FeatureFlagContext = {}
): boolean {
  return evaluateFeatureFlag(key, stored, ctx).enabled;
}
