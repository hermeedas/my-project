// ─── src/core/config/feature-flags-db.ts ─────────────────────────────────────
// H-10 — DB adapter for the feature flag registry.
//
// The `feature_flags` table is the operator's OVERRIDE layer; the code registry
// in ./feature-flags.ts is the schema and the default. Reads therefore merge the
// two (a key with no row still resolves, to its code default), and a read also
// materialises any missing rows so the admin UI and the table cannot drift apart
// again.
//
// Flags gate UX and rollout only. They are never an authorization source — every
// guarded action still goes through the RBAC permission gate.
// ─────────────────────────────────────────────────────────────────────────────

import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { featureFlags } from "@/db/schema";
import {
  FEATURE_FLAG_DEFS,
  evaluateFeatureFlag,
  type FeatureFlagContext,
  type FeatureFlagDefinition,
  type StoredFeatureFlag,
} from "./feature-flags";

/** A flag as the API/UI sees it: stored state merged over the code default. */
export interface ResolvedFeatureFlag extends StoredFeatureFlag {
  description: string;
  rolloutPercent: number;
  targetRoles: string[];
  /** True when the row came from the table rather than the code default. */
  overridden: boolean;
  updatedAt: string;
}

const DEFAULT_ROLLOUT = 100;

function resolve(
  definition: FeatureFlagDefinition,
  row: typeof featureFlags.$inferSelect | undefined
): ResolvedFeatureFlag {
  return {
    key: definition.key,
    enabled: row ? row.enabled === true : definition.defaultEnabled,
    description: row?.description || definition.description,
    rolloutPercent:
      row?.rolloutPercent ?? definition.defaultRolloutPercent ?? DEFAULT_ROLLOUT,
    targetRoles:
      (row?.targetRoles as string[] | null) ??
      [...(definition.defaultTargetRoles ?? [])],
    overridden: Boolean(row),
    updatedAt: (row?.updatedAt ?? row?.createdAt ?? new Date()).toISOString(),
  };
}

/**
 * Every registered flag, stored state merged over code defaults, in registry
 * order. Missing rows are inserted (idempotent) so the table stays a faithful
 * mirror of the registry — the same self-healing convention the RBAC and
 * service-workflow mirrors use.
 */
export async function listFeatureFlags(): Promise<ResolvedFeatureFlag[]> {
  const rows = await db.select().from(featureFlags);
  const byKey = new Map(rows.map((row) => [row.key, row]));

  const missing = FEATURE_FLAG_DEFS.filter((definition) => !byKey.has(definition.key));
  if (missing.length > 0) {
    await db
      .insert(featureFlags)
      .values(
        missing.map((definition) => ({
          key: definition.key,
          enabled: definition.defaultEnabled,
          description: definition.description,
          rolloutPercent: definition.defaultRolloutPercent ?? DEFAULT_ROLLOUT,
          targetRoles: [...(definition.defaultTargetRoles ?? [])],
        }))
      )
      .onConflictDoNothing({ target: featureFlags.key });
    for (const definition of missing) {
      const [inserted] = await db
        .select()
        .from(featureFlags)
        .where(eq(featureFlags.key, definition.key))
        .limit(1);
      if (inserted) byKey.set(definition.key, inserted);
    }
  }

  return FEATURE_FLAG_DEFS.map((definition) => resolve(definition, byKey.get(definition.key)));
}

/** One flag, or null when the key is not in the registry. */
export async function getFeatureFlag(key: string): Promise<ResolvedFeatureFlag | null> {
  const definition = FEATURE_FLAG_DEFS.find((flag) => flag.key === key);
  if (!definition) return null;
  const [row] = await db
    .select()
    .from(featureFlags)
    .where(eq(featureFlags.key, key))
    .limit(1);
  return resolve(definition, row);
}

/**
 * Server-side gate for code that branches on a flag. Unregistered keys resolve
 * to disabled, so a typo fails closed rather than accidentally enabling a path.
 */
export async function isFeatureEnabled(
  key: string,
  ctx: FeatureFlagContext = {}
): Promise<boolean> {
  const definition = FEATURE_FLAG_DEFS.find((flag) => flag.key === key);
  if (!definition) return false;
  const [row] = await db
    .select()
    .from(featureFlags)
    .where(eq(featureFlags.key, key))
    .limit(1);
  return evaluateFeatureFlag(key, row ?? null, ctx).enabled;
}

/**
 * Enabled-state for several flags in one query (used by capability resolvers
 * that must not issue N round-trips per dashboard render).
 */
export async function getFeatureFlags(
  keys: readonly string[],
  ctx: FeatureFlagContext = {}
): Promise<Record<string, boolean>> {
  const wanted = keys.filter((key) =>
    FEATURE_FLAG_DEFS.some((definition) => definition.key === key)
  );
  if (wanted.length === 0) return {};

  const rows = await db
    .select()
    .from(featureFlags)
    .where(inArray(featureFlags.key, wanted));
  const byKey = new Map(rows.map((row) => [row.key, row]));

  return Object.fromEntries(
    wanted.map((key) => [key, evaluateFeatureFlag(key, byKey.get(key) ?? null, ctx).enabled])
  );
}

/** Fields an operator may change. */
export interface FeatureFlagPatch {
  enabled?: boolean;
  rolloutPercent?: number;
  targetRoles?: readonly string[];
  description?: string;
}

/**
 * Upsert one flag. Returns the resolved state, or null for an unregistered key.
 *
 * The patch is MERGED onto the current state (stored row, else code default) —
 * the admin UI patches single fields, e.g. `rolloutPercent` on its own, so an
 * absent field must never reset the others. `updatedBy` records who moved the
 * switch (the column existed and was never populated).
 */
export async function setFeatureFlag(
  key: string,
  patch: FeatureFlagPatch,
  updatedBy?: string | null
): Promise<ResolvedFeatureFlag | null> {
  const definition = FEATURE_FLAG_DEFS.find((flag) => flag.key === key);
  if (!definition) return null;

  const current = await getFeatureFlag(key);
  const base = current ?? resolve(definition, undefined);

  const nextEnabled =
    typeof patch.enabled === "boolean" ? patch.enabled : base.enabled;
  const nextRollout =
    typeof patch.rolloutPercent === "number"
      ? Math.min(100, Math.max(0, Math.round(patch.rolloutPercent)))
      : base.rolloutPercent;
  const nextRoles = Array.isArray(patch.targetRoles)
    ? patch.targetRoles.filter((role): role is string => typeof role === "string")
    : base.targetRoles;
  const nextDescription =
    typeof patch.description === "string" && patch.description.trim()
      ? patch.description.trim()
      : base.description;

  const [row] = await db
    .insert(featureFlags)
    .values({
      key,
      enabled: nextEnabled,
      description: nextDescription,
      rolloutPercent: nextRollout,
      targetRoles: nextRoles,
      updatedBy: updatedBy ?? null,
    })
    .onConflictDoUpdate({
      target: featureFlags.key,
      set: {
        enabled: nextEnabled,
        description: nextDescription,
        rolloutPercent: nextRollout,
        targetRoles: nextRoles,
        updatedBy: updatedBy ?? null,
        updatedAt: new Date(),
      },
    })
    .returning();

  return resolve(definition, row);
}

/** Bulk upsert used by the seed so a fresh environment matches the registry. */
export async function syncFeatureFlagRegistry(): Promise<number> {
  const rows = await db
    .select({ key: featureFlags.key })
    .from(featureFlags)
    .where(inArray(featureFlags.key, FEATURE_FLAG_DEFS.map((flag) => flag.key)));
  const existing = new Set(rows.map((row) => row.key));
  const missing = FEATURE_FLAG_DEFS.filter((definition) => !existing.has(definition.key));
  if (missing.length === 0) return 0;

  await db
    .insert(featureFlags)
    .values(
      missing.map((definition) => ({
        key: definition.key,
        enabled: definition.defaultEnabled,
        description: definition.description,
        rolloutPercent: definition.defaultRolloutPercent ?? DEFAULT_ROLLOUT,
        targetRoles: [...(definition.defaultTargetRoles ?? [])],
      }))
    )
    .onConflictDoNothing({ target: featureFlags.key });
  return missing.length;
}

