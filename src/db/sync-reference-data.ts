// ─── KARIXO REFERENCE-DATA SYNC (production-safe) ───────────────────────────
// A freshly migrated database has the full SCHEMA and no REFERENCE DATA:
//
//   provinces (31) · cities (1037) · categories (125) · services (901)
//   admin permissions (23) + matrix permissions (36) · roles (8) · role_permissions · feature_flags (8)
//
// The development seed (src/db/seed-db.ts) fills those tables, but it refuses
// to run outside a local checkout — by design, since it must never touch a
// deployed database. The dev-only /api/seed route is closed for the same
// reason. Without a production path, a first deployment renders an empty
// catalog: /services lists nothing, the taxonomy pickers are empty and the
// staff roles screen has no roles.
//
// This script is that missing path, and nothing more than that. It writes ONLY
// the reference tables above, always derived from the same single sources of
// truth the seed uses (src/db/geography.ts, src/db/taxonomy.ts,
// src/db/rbacSeed.ts, src/core/auth/rbac.ts, src/core/config/feature-flags.ts). It never creates a
// user, a session, a specialist profile, a request or any other operational
// row — a deployment's identity is still defined exclusively by
// SUPER_ADMIN_* environment variables and the real signup flows.
//
// Contract:
//   • Idempotent — safe to run on every release; re-running changes nothing.
//   • Convergent — rows are a MIRROR of the code, so taxonomy/city/RBAC
//     changes ship by re-running it (no hand-edited SQL).
//   • Never destroys operator state — custom role links and permissions outside
//     the enforcement matrix are left untouched; ambiguous matrix conflicts
//     stop the transaction, and feature-flag overrides keep their values.
//   • Single transaction — a partially synchronized catalog is never
//     committed; a failure rolls the whole run back.
//   • Prints counts only. Never a DSN, a password or a row payload.
//
// Usage (also wired to `npm run db:sync-reference`):
//
//   DATABASE_URL=... DATABASE_SSL=verify-full node --import tsx \
//     src/db/sync-reference-data.ts            # apply
//   ... --check                                 # report gaps, write nothing
//
// ⚠️  Node runtime only. Uses the shared runtime pool configuration, so the TLS
//     policy (DATABASE_SSL=verify-full) and pool bounds match the web process.

import { inArray, sql } from "drizzle-orm";
// Type-only import: erased at compile time, so importing this module (through
// the bundle, for the workflow table) never constructs a pool and never
// requires DATABASE_URL. The runtime handle is loaded inside `main()`.
import type { db as DatabaseHandle, pool as DatabasePool } from "@/db";
import {
  categories,
  cities,
  featureFlags,
  permissions,
  provinces,
  rolePermissions,
  roles,
  services,
} from "@/db/schema";
import { PROVINCES } from "@/db/geography";
import { buildTaxonomySeedRows } from "@/db/taxonomy-seed";
import { RBAC_DEFAULT_PERMISSIONS, RBAC_DEFAULT_ROLES } from "@/db/rbacSeed";
import { rolePermissions as ENFORCEMENT_MATRIX } from "@/core/auth/rbac";
import { FEATURE_FLAG_DEFS } from "@/core/config/feature-flags";
import { SERVICE_WORKFLOW_PROFILES } from "@/db/service-workflow";

const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
// `--workflow-table` turns this bundle into a pure exporter: it prints the
// booking-workflow derivation (`src/db/service-workflow.ts`) and touches no
// database. `scripts/sync-workflow-mirror.mjs` uses it to reconcile
// `service_booking_configs` on a host without tsx, keeping the TypeScript
// module the single source of truth for both.
const emitWorkflowTable = args.length === 1 && args[0] === "--workflow-table";
const rest = emitWorkflowTable ? [] : args;
if (rest.some((arg) => arg !== "--check")) {
  console.error("[reference-data] unknown argument; only --check is accepted");
  process.exit(2);
}

/**
 * The subset of each workflow profile the mirror needs. Generated here, at
 * build time, from the same module a local `sync-service-workflow` run reads.
 */
export const WORKFLOW_MIRROR_PROFILES = SERVICE_WORKFLOW_PROFILES.map((profile) => ({
  slug: profile.slug,
  serviceCategory: profile.defaultServiceCategory,
  bookingMode: profile.defaultBookingMode,
  bookingType: profile.defaultBookingType,
  allowedBookingModes: [...profile.allowedBookingModes],
  supportsDeposit: profile.supportsDeposit,
}));

if (emitWorkflowTable) {
  // ~190 KB in one line. `process.exit()` inside the write callback is what
  // makes this safe: exiting before the pipe has drained truncated the table at
  // 64 KB (the first version of this did exactly that).
  process.stdout.write(`${JSON.stringify(WORKFLOW_MIRROR_PROFILES)}\n`, () => process.exit(0));
}

/** The pool or the open transaction that carries the same schema surface. */
type DbHandle = Parameters<Parameters<typeof DatabaseHandle.transaction>[0]>[0] | typeof DatabaseHandle;

interface Counts {
  provinces: number;
  cities: number;
  categories: number;
  services: number;
  roles: number;
  permissions: number;
  rolePermissions: number;
  featureFlags: number;
}

const EXPECTED = (() => {
  const { categoryRows, serviceRows } = buildTaxonomySeedRows();
  return {
    provinces: PROVINCES.length,
    cities: PROVINCES.flatMap((province) => province.counties.flatMap((county) => county.cities)).length,
    categories: categoryRows.length,
    services: serviceRows.length,
    roles: new Set([...RBAC_DEFAULT_ROLES.map((role) => role.key), ...Object.keys(ENFORCEMENT_MATRIX)]).size,
    permissions: new Set([...RBAC_DEFAULT_PERMISSIONS.map((permission) => permission.key), ...Object.values(ENFORCEMENT_MATRIX).flat()]).size,
    rolePermissions: RBAC_DEFAULT_ROLES.reduce((sum, role) => sum + role.permissionKeys.length, 0) +
      Object.values(ENFORCEMENT_MATRIX).reduce((sum, permissions) => sum + permissions.length, 0),
    featureFlags: FEATURE_FLAG_DEFS.length,
  } satisfies Record<keyof Counts, number | null>;
})();

async function inspectRbacMirror(handle: DbHandle) {
  const matrix = ENFORCEMENT_MATRIX;
  const matrixRoles = Object.keys(matrix);
  const matrixPermissions = [...new Set(Object.values(matrix).flat())];
  const roleRows = await handle
    .select({ id: roles.id, key: roles.key, isSystem: roles.isSystem, isActive: roles.isActive })
    .from(roles)
    .where(inArray(roles.key, matrixRoles));
  const roleByKey = new Map(roleRows.map((row) => [row.key, row]));
  const permissionRows = await handle
    .select({ key: permissions.key })
    .from(permissions)
    .where(inArray(permissions.key, matrixPermissions));
  const presentPermissions = new Set(permissionRows.map((row) => row.key));
  const roleIds = roleRows.map((row) => row.id);
  const actualRows = roleIds.length
    ? await handle
        .select({ roleKey: roles.key, permissionKey: permissions.key })
        .from(rolePermissions)
        .innerJoin(roles, sql`${rolePermissions.roleId} = ${roles.id}`)
        .innerJoin(permissions, sql`${rolePermissions.permissionId} = ${permissions.id}`)
        .where(inArray(rolePermissions.roleId, roleIds))
    : [];

  const expectedLinks = new Set(
    Object.entries(matrix).flatMap(([role, keys]) => keys.map((permission) => `${role}::${permission}`))
  );
  const actualLinks = new Set(actualRows.map((row) => `${row.roleKey}::${row.permissionKey}`));
  const matrixPermissionSet = new Set<string>(matrixPermissions);
  const missingRoles = matrixRoles.filter((key) => !roleByKey.has(key));
  const missingPermissions = matrixPermissions.filter((key) => !presentPermissions.has(key));
  const conflictingRoles = roleRows.filter((row) => !row.isSystem || !row.isActive).map((row) => row.key);
  const missingLinks = [...expectedLinks].filter((link) => !actualLinks.has(link));
  const unexpectedLinks = [...actualLinks].filter((link) => {
    const [role, permission] = link.split("::");
    return matrixPermissionSet.has(permission) && !expectedLinks.has(`${role}::${permission}`);
  });
  return { missingRoles, missingPermissions, conflictingRoles, missingLinks, unexpectedLinks };
}

async function readCounts(handle: DbHandle): Promise<Counts> {
  const result = await handle.execute<{
    provinces: string;
    cities: string;
    categories: string;
    services: string;
    roles: string;
    permissions: string;
    role_permissions: string;
    feature_flags: string;
  }>(sql`
    SELECT
      (SELECT count(*) FROM ${provinces})::text AS provinces,
      (SELECT count(*) FROM ${cities})::text AS cities,
      (SELECT count(*) FROM ${categories})::text AS categories,
      (SELECT count(*) FROM ${services})::text AS services,
      (SELECT count(*) FROM ${roles})::text AS roles,
      (SELECT count(*) FROM ${permissions})::text AS permissions,
      (SELECT count(*) FROM ${rolePermissions})::text AS role_permissions,
      (SELECT count(*) FROM ${featureFlags})::text AS feature_flags
  `);
  const row = result.rows[0];
  return {
    provinces: Number(row?.provinces ?? 0),
    cities: Number(row?.cities ?? 0),
    categories: Number(row?.categories ?? 0),
    services: Number(row?.services ?? 0),
    roles: Number(row?.roles ?? 0),
    permissions: Number(row?.permissions ?? 0),
    rolePermissions: Number(row?.role_permissions ?? 0),
    featureFlags: Number(row?.feature_flags ?? 0),
  };
}

/** Geography. Province/city ids equal their slug (the app's identity domain). */
async function syncGeography(handle: DbHandle): Promise<{ provinces: number; cities: number }> {
  const provinceRows = PROVINCES.map((province, index) => ({
    id: province.slug,
    name: province.name,
    slug: province.slug,
    sortOrder: index + 1,
  }));

  await handle
    .insert(provinces)
    .values(provinceRows)
    .onConflictDoUpdate({
      target: provinces.id,
      set: {
        name: sql`excluded.name`,
        slug: sql`excluded.slug`,
        sortOrder: sql`excluded.sort_order`,
      },
    });

  const cityRows = PROVINCES.flatMap((province) =>
    province.counties.flatMap((county) =>
      county.cities.map((city, index) => ({
        id: city.slug,
        provinceId: province.slug,
        name: city.name,
        slug: city.slug,
        sortOrder: index,
      }))
    )
  );

  await handle
    .insert(cities)
    .values(cityRows)
    .onConflictDoUpdate({
      target: cities.id,
      set: {
        provinceId: sql`excluded.province_id`,
        name: sql`excluded.name`,
        slug: sql`excluded.slug`,
        sortOrder: sql`excluded.sort_order`,
      },
    });

  return { provinces: provinceRows.length, cities: cityRows.length };
}

/** Taxonomy mirror: top-level categories + subcategories + services. */
async function syncTaxonomy(handle: DbHandle): Promise<{ categories: number; services: number }> {
  const { categoryRows, serviceRows } = buildTaxonomySeedRows();

  await handle
    .insert(categories)
    .values(categoryRows)
    .onConflictDoUpdate({
      target: categories.id,
      set: {
        name: sql`excluded.name`,
        slug: sql`excluded.slug`,
        icon: sql`excluded.icon`,
        parentId: sql`excluded.parent_id`,
        sortOrder: sql`excluded.sort_order`,
        attributes: sql`excluded.attributes`,
      },
    });

  await handle
    .insert(services)
    .values(serviceRows)
    .onConflictDoUpdate({
      target: services.id,
      set: {
        categoryId: sql`excluded.category_id`,
        name: sql`excluded.name`,
        slug: sql`excluded.slug`,
        sortOrder: sql`excluded.sort_order`,
        attributes: sql`excluded.attributes`,
      },
    });

  return { categories: categoryRows.length, services: serviceRows.length };
}

/** Staff/admin catalogue plus the authoritative application enforcement matrix. */
async function syncRbac(handle: DbHandle): Promise<{ roles: number; permissions: number; rolePermissions: number }> {
  await handle.insert(permissions).values(RBAC_DEFAULT_PERMISSIONS).onConflictDoNothing();

  // The database-backed permission UI historically contains a staff catalogue
  // (e.g. admin.users.view), while authorization guards use the separate
  // marketplace matrix (e.g. request.create). Both are required at runtime.
  const matrixRoles = Object.keys(ENFORCEMENT_MATRIX);
  const matrixPermissions = [...new Set(Object.values(ENFORCEMENT_MATRIX).flat())];
  const matrixRoleNames: Record<string, string> = {
    guest: "مهمان", client: "مشتری", specialist: "متخصص", moderator: "ناظر",
    support_agent: "پشتیبان", financial_manager: "مدیر مالی", admin: "مدیر", super_admin: "مدیر ارشد",
  };
  if (matrixRoles.some((key) => !matrixRoleNames[key]) || Object.keys(matrixRoleNames).some((key) => !matrixRoles.includes(key))) {
    throw new Error("RBAC_MATRIX_ROLE_SET_INVALID");
  }

  const currentRoles = await handle.select({
    id: roles.id, key: roles.key, isSystem: roles.isSystem, isActive: roles.isActive,
  }).from(roles);
  const matrixRoleSet = new Set(matrixRoles);
  const currentMatrixRoles = currentRoles.filter((row) => matrixRoleSet.has(row.key));
  if (currentMatrixRoles.some((row) => !row.isSystem || !row.isActive)) {
    throw new Error("RBAC_MATRIX_ROLE_CONFLICT");
  }

  const matrixPermissionSet = new Set<string>(matrixPermissions);
  const matrixExpected = new Map<string, Set<string>>(
    Object.entries(ENFORCEMENT_MATRIX).map(([role, keys]) => [role, new Set<string>(keys)])
  );
  const currentMatrixRoleIds = new Set(currentMatrixRoles.map((row) => row.id));
  if (currentMatrixRoleIds.size) {
    const existingMatrixLinks = await handle
      .select({ roleId: rolePermissions.roleId, permissionKey: permissions.key, roleKey: roles.key })
      .from(rolePermissions)
      .innerJoin(roles, sql`${rolePermissions.roleId} = ${roles.id}`)
      .innerJoin(permissions, sql`${rolePermissions.permissionId} = ${permissions.id}`)
      .where(inArray(rolePermissions.roleId, [...currentMatrixRoleIds]));
    const unexpected = existingMatrixLinks.some((link) =>
      currentMatrixRoleIds.has(link.roleId) && matrixPermissionSet.has(link.permissionKey) &&
      !matrixExpected.get(link.roleKey)?.has(link.permissionKey)
    );
    if (unexpected) throw new Error("RBAC_MATRIX_LINK_CONFLICT");
  }

  const matrixPermissionRows = matrixPermissions.map((key) => ({
    key,
    name: `مجوز ماتریس: ${key}`,
    module: key.split(".")[0],
    description: "مجوز سامانه؛ منبع دسترسی src/core/auth/rbac.ts است.",
  }));
  await handle.insert(permissions).values(matrixPermissionRows).onConflictDoNothing();

  const missingRoles = matrixRoles.filter((key) => !currentRoles.some((row) => row.key === key));
  if (missingRoles.length) {
    await handle.insert(roles).values(missingRoles.map((key) => ({
      key, name: matrixRoleNames[key], isSystem: true,
    }))).onConflictDoNothing();
  }

  const roleRows = await handle.select({ id: roles.id, key: roles.key }).from(roles);
  const roleIdByKey = new Map(roleRows.map((row) => [row.key, row.id]));
  const permissionRows = await handle.select({ id: permissions.id, key: permissions.key }).from(permissions);
  const permissionIdByKey = new Map(permissionRows.map((row) => [row.key, row.id]));

  const adminLinks = RBAC_DEFAULT_ROLES.flatMap((seedRole) => {
    const roleId = roleIdByKey.get(seedRole.key);
    if (!roleId) return [];
    return seedRole.permissionKeys.flatMap((permissionKey) => {
      const permissionId = permissionIdByKey.get(permissionKey);
      return permissionId ? [{ roleId, permissionId }] : [];
    });
  });
  const matrixLinks = Object.entries(ENFORCEMENT_MATRIX).flatMap(([roleKey, keys]) => {
    const roleId = roleIdByKey.get(roleKey);
    if (!roleId) return [];
    return keys.flatMap((permissionKey) => {
      const permissionId = permissionIdByKey.get(permissionKey);
      return permissionId ? [{ roleId, permissionId }] : [];
    });
  });
  const links = [...adminLinks, ...matrixLinks];
  if (links.length) await handle.insert(rolePermissions).values(links).onConflictDoNothing();

  return {
    roles: new Set([...RBAC_DEFAULT_ROLES.map((role) => role.key), ...matrixRoles]).size,
    permissions: new Set([...RBAC_DEFAULT_PERMISSIONS.map((permission) => permission.key), ...matrixPermissions]).size,
    rolePermissions: links.length,
  };
}

/**
 * Feature-flag registry. Only MISSING rows are inserted: an operator override
 * (enabled/rollout/roles) survives every deployment.
 */
async function syncFlags(handle: DbHandle): Promise<number> {
  const existing = await handle.select({ key: featureFlags.key }).from(featureFlags);
  const present = new Set(existing.map((row) => row.key));
  const missing = FEATURE_FLAG_DEFS.filter((definition) => !present.has(definition.key));
  if (missing.length === 0) return 0;

  await handle
    .insert(featureFlags)
    .values(
      missing.map((definition) => ({
        key: definition.key,
        enabled: definition.defaultEnabled,
        description: definition.description,
        rolloutPercent: definition.defaultRolloutPercent ?? 100,
        targetRoles: [...(definition.defaultTargetRoles ?? [])],
      }))
    )
    .onConflictDoNothing({ target: featureFlags.key });
  return missing.length;
}

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    console.error("[reference-data] DATABASE_URL is required");
    process.exit(2);
  }

  // Loaded here so the workflow table above stays importable without a DSN.
  const { db, pool } = (await import("@/db")) as {
    db: typeof DatabaseHandle;
    pool: typeof DatabasePool;
  };

  const before = await readCounts(db);

  if (checkOnly) {
    const gaps: string[] = (Object.keys(EXPECTED) as (keyof Counts)[]).filter((key) => {
      const expected = EXPECTED[key];
      return expected !== null && before[key] < expected;
    });
    const rbac = await inspectRbacMirror(db);
    const rbacDrift = Object.values(rbac).some((items) => items.length > 0);
    if (rbacDrift) gaps.push("rbac_matrix");
    const complete = gaps.length === 0;
    await pool.end().catch(() => {});
    console.log(JSON.stringify({ check: "reference_data", existing: before, expected: EXPECTED, gaps, rbac, complete }));
    process.exitCode = complete ? 0 : 3;
    return;
  }

  // One transaction: a partially synchronized catalog is not a valid state.
  const synced = await db.transaction(async (tx) => {
    const geography = await syncGeography(tx);
    const taxonomy = await syncTaxonomy(tx);
    const rbac = await syncRbac(tx);
    const featureFlagsAdded = await syncFlags(tx);
    return { ...geography, ...taxonomy, ...rbac, featureFlagsAdded };
  });

  try {
    const after = await readCounts(db);
    // Source mirror counts (not insert counts) plus actual missing feature flags
    // added in this transaction. Totals are read back from PostgreSQL.
    console.log(JSON.stringify({ status: "ok", synced, totals: after }));
  } finally {
    await pool.end().catch(() => {});
  }
}

if (!emitWorkflowTable) main().catch((error: unknown) => {
  // Bounded, secret-free failure reporting: a driver code, never a DSN.
  const raw = (error as { code?: unknown } | null)?.code;
  const code = typeof raw === "string" && /^[A-Z0-9_]{1,24}$/.test(raw) ? raw : "unavailable";
  console.error(`[reference-data] failed (code=${code})`);
  process.exitCode = 1;
});
