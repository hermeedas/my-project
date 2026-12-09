// ─── KARIXO RBAC DRIFT SUITE (P9) ──────────────────────────────────────────
// Invariant: the DB roles/permissions mirror EQUALS the static TS matrix
// (`src/core/auth/rbac.ts` — the single source of truth for enforcement).
// Production releases mirror both vocabularies through reference-data sync;
// `scripts/sync-rbac.mjs` remains the explicit repair tool for managed targets.
//
// Scope of equality (deliberate):
//   - EVERY matrix role exists in `roles` (as an active system role).
//   - For SYSTEM roles, the DB role_permissions links equal the matrix list
//     exactly. Custom roles and route-level permission keys that predate the
//     mirror are preserved by the sync script and are not part of this check.
//   - Every matrix permission key exists in `permissions`.
//
// Requires DATABASE_URL and migration 0003 applied.

import { db } from "@/db";
import { eq, inArray, sql } from "drizzle-orm";
import { roles, permissions, rolePermissions } from "@/db/schema";
import { rolePermissions as matrix } from "@/core/auth/rbac";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, extra?: unknown) {
  if (ok) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.log(`❌ ${name}`, extra ?? "");
  }
}

async function main() {
  console.log("\n🔀 Karixo RBAC Drift Tests (P9)");
  console.log("==================================================");

  if (!process.env.DATABASE_URL) {
    console.error("❌ DATABASE_URL is not set — this suite requires a real database.");
    process.exit(1);
  }

  const matrixRoles = Object.keys(matrix);
  const matrixPermKeys = [...new Set(Object.values(matrix).flat())];

  // ── 1. Every matrix permission key exists in the DB ─────────────────────
  const dbPerms = await db
    .select({ key: permissions.key })
    .from(permissions)
    .where(inArray(permissions.key, matrixPermKeys));
  const dbPermKeys = new Set(dbPerms.map((p) => p.key));
  const missingPerms = matrixPermKeys.filter((k) => !dbPermKeys.has(k));
  check(
    "every matrix permission key exists in permissions (run release/reference-data sync if missing)",
    missingPerms.length === 0,
    missingPerms
  );

  // ── 2. Every matrix role exists in roles, as a system role ──────────────
  const dbRoles = await db
    .select({ key: roles.key, id: roles.id, isSystem: roles.isSystem, isActive: roles.isActive })
    .from(roles)
    .where(inArray(roles.key, matrixRoles));
  const dbRoleByKey = new Map(dbRoles.map((r) => [r.key, r]));
  const missingRoles = matrixRoles.filter((k) => !dbRoleByKey.has(k));
  check(
    "every matrix role exists in roles",
    missingRoles.length === 0,
    missingRoles
  );
  const nonSystemMatrixRoles = dbRoles.filter((r) => !r.isSystem || !r.isActive).map((r) => r.key);
  check(
    "matrix roles are active and marked isSystem (only DB-side custom roles may be non-system)",
    nonSystemMatrixRoles.length === 0,
    nonSystemMatrixRoles
  );

  // ── 3. System-role links equal the matrix (the drift invariant) ─────────
  const dbLinks = await db
    .select({ roleId: rolePermissions.roleId, permissionKey: permissions.key })
    .from(rolePermissions)
    .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id));
  const linksByRole = new Map<string, Set<string>>();
  for (const l of dbLinks) {
    if (!linksByRole.has(l.roleId)) linksByRole.set(l.roleId, new Set());
    linksByRole.get(l.roleId)!.add(l.permissionKey);
  }

  const managedKeys = new Set<string>(matrixPermKeys);
  const drifted: Array<{ role: string; missing: string[]; extra: string[] }> = [];
  for (const role of matrixRoles) {
    const dbRole = dbRoleByKey.get(role);
    if (!dbRole) continue;
    const expected = new Set<string>(matrix[role as keyof typeof matrix] ?? []);
    const actual = linksByRole.get(dbRole.id) ?? new Set();
    const missing = [...expected].filter((k) => !actual.has(k as string));
    const extra = [...actual].filter((k) => managedKeys.has(k as string) && !expected.has(k as string));
    if (missing.length > 0 || extra.length > 0) {
      drifted.push({ role, missing, extra });
    }
  }
  check(
    "system-role matrix links equal the matrix (drift → run release/reference-data sync)",
    drifted.length === 0,
    drifted
  );

  // ── 4. Enforcement helpers still work off the matrix ────────────────────
  const { hasPermission, canAccessAdmin } = await import("@/core/auth/rbac");
  check(
    "matrix enforcement intact: super_admin has admin.settings.manage",
    hasPermission("super_admin", "admin.settings.manage")
  );
  check(
    "matrix enforcement intact: client lacks settlement.manage",
    !hasPermission("client", "settlement.manage")
  );
  check(
    "matrix enforcement intact: moderator cannot read finances",
    !hasPermission("moderator", "admin.finance.manage")
  );
  check(
    "admin-area gate covers all staff roles",
    ["moderator", "support_agent", "financial_manager", "admin", "super_admin"].every((r) =>
      canAccessAdmin(r as never)
    )
  );

  console.log(`\nRBAC drift suite: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("❌ RBAC drift suite crashed:", err);
  process.exit(1);
});
