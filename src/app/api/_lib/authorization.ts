// ─── KARIXO CENTRALIZED AUTHORIZATION ─────────────────────────────────────
// Production-grade RBAC enforcement for every protected route.
//
// Architecture:
//   Session token → users table (identity) → roles/permissions (database)
//   → permission evaluation → route execution
//
// Never trusted from the client: body.role, body.userId, body.permissions.
//
// Role model (enterprise):
//   - users.role enum: primary marketplace role (client/specialist/staff…)
//   - roles + permissions + role_permissions: permission sets
//   - user_roles: explicit role grants per user (enterprise RBAC layer)
//
// Route guards:
//   requireStaffAccess(routeKey) — any staff role (admin+) with the
//     matching permission key. Fallback: platform-staff enum roles are
//     granted their built-in permission set so the existing admin panel
//     keeps working without a user_roles row.

import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { roles, permissions, rolePermissions, userRoles } from "@/db/schema";
import { requireCallerUser, type CallerUser } from "./slice";
import { runWithRlsUserIdentity } from "@/db/rls-identity";

export interface StaffPermission {
  /** Route-level permission key (e.g. "admin.users.view"). */
  key: string;
}

const STAFF_ENUM_ROLES = [
  "moderator",
  "support_agent",
  "financial_manager",
  "admin",
  "super_admin",
];

/**
 * Built-in permission keys per platform staff role. These mirror the seeded
 * RBAC roles so a user whose enum role is admin/support/etc. is granted the
 * matching permission set even without an explicit user_roles row.
 */
const ROLE_BUILTIN_PERMISSIONS: Record<string, string[]> = {
  super_admin: ["*"],
  admin: ["*"],
  financial_manager: [
    "finance.transactions.view",
    "finance.commission.manage",
    "finance.settlement.manage",
    "finance.refund.manage",
    "requests.view",
    "system.status.view",
    "audit.view",
  ],
  moderator: [
    "admin.users.view",
    "admin.specialists.view",
    "admin.specialists.verify",
    "requests.view",
    "disputes.manage",
    "reports.manage",
    "reviews.moderate",
    "system.status.view",
  ],
  support_agent: [
    "admin.users.view",
    "requests.view",
    "support.tickets.manage",
    "system.status.view",
  ],
};

/** Result of a permission check with the resolved staff user info. */
export interface AuthorizationContext {
  user: CallerUser["user"];
  /** All permission keys granted to this user. */
  permissions: string[];
}

/**
 * Authenticates the caller and resolves their full permission set from the
 * database (roles → role_permissions, plus built-ins for staff enum roles).
 * Returns 401 when unauthenticated.
 */
export async function authenticateWithPermissions(
  req: NextRequest
): Promise<{ ok: true; ctx: AuthorizationContext } | { ok: false; res: NextResponse }> {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return { ok: false as const, res: auth.res };

  const permissions = await resolvePermissionsForUser(auth.callerUser.user);
  return { ok: true as const, ctx: { user: auth.callerUser.user, permissions } };
}

/** Resolves the permission key set for a user from the DB. */
export async function resolvePermissionsForUser(
  user: { id: string; role: string }
): Promise<string[]> {
  const granted = new Set<string>();

  // 1) Explicit user_roles → roles → role_permissions.
  try {
    const userRoleRows = await db
      .select({ roleId: userRoles.roleId })
      .from(userRoles)
      .where(eq(userRoles.userId, user.id));
    if (userRoleRows.length > 0) {
      const roleIds = userRoleRows.map((r) => r.roleId);
      const permRows = await db
        .select({ key: permissions.key, roleKey: roles.key })
        .from(rolePermissions)
        .innerJoin(roles, eq(rolePermissions.roleId, roles.id))
        .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
        .where(and(inArray(rolePermissions.roleId, roleIds), eq(roles.isActive, true)));
      permRows.forEach((p) => granted.add(p.key));
    }
  } catch {
    // A failed RBAC read is not equivalent to an absent user_roles row. Fail
    // closed so a transient permissions-table/query failure cannot silently
    // restore built-in staff access or wildcard admin permissions.
    return [];
  }

  // 2) Built-in permission set for staff enum roles.
  const builtin = ROLE_BUILTIN_PERMISSIONS[user.role];
  if (builtin) {
    if (builtin.includes("*")) {
      // Wildcard roles can do everything.
      granted.add("*");
    }
    builtin.forEach((k) => granted.add(k));
  }

  return [...granted];
}

function isStaffRole(role: string): boolean {
  return STAFF_ENUM_ROLES.includes(role);
}

/**
 * Requires an authenticated STAFF user (moderator/support/finance/admin/
 * super_admin) whose permission set contains `permissionKey` (or the
 * wildcard "*").
 */
export async function requireStaffAccess(
  req: NextRequest,
  permissionKey: string
): Promise<{ ok: true; ctx: AuthorizationContext } | { ok: false; res: NextResponse }> {
  const auth = await authenticateWithPermissions(req);
  if (!auth.ok) return { ok: false as const, res: auth.res };

  if (!isStaffRole(auth.ctx.user.role)) {
    return {
      ok: false,
      res: NextResponse.json(
        { error: "FORBIDDEN", message: "دسترسی غیرمجاز — این عملیات نیازمند نقش کارمندی است" },
        { status: 403 }
      ),
    };
  }

  // A password the platform issued (panel reset / new account) must be
  // replaced before the account can act. The page guard already bounces the
  // UI here; this is the API half, so a temp password known to the operator
  // who set it cannot be used to drive privileged endpoints directly.
  // `/api/auth/staff/password` deliberately uses `requireCallerUser` instead,
  // which is how the account gets out of this state.
  if (auth.ctx.user.mustChangePassword === true) {
    return {
      ok: false,
      res: NextResponse.json(
        {
          error: "PASSWORD_CHANGE_REQUIRED",
          message: "برای ادامه ابتدا رمز عبور موقت خود را تغییر دهید",
          data: { required: true, redirectPath: "/admin/account/password" },
        },
        { status: 403 }
      ),
    };
  }

  const perms = auth.ctx.permissions;
  const allowed = perms.includes("*") || perms.includes(permissionKey);
  if (!allowed) {
    return {
      ok: false,
      res: NextResponse.json(
        { error: "FORBIDDEN", message: "شما مجوز انجام این عملیات را ندارید" },
        { status: 403 }
      ),
    };
  }

  return { ok: true, ctx: auth.ctx };
}

/** Global business analytics include cross-user and financial aggregates; only
 * the platform admin roles may read them, even if another staff permission is
 * granted elsewhere. */
/** Execute staff route work inside the verified database identity scope.
 * Authentication/permission lookup happens first; only successful route work
 * receives the identity-bound context consumed by the RLS pool adapter. */
export async function withStaffAccess<T>(
  req: NextRequest,
  permissionKey: string,
  work: (staff: { ok: true; ctx: AuthorizationContext }) => Promise<T>,
): Promise<T | NextResponse> {
  const staff = await requireStaffAccess(req, permissionKey);
  if (!staff.ok) return staff.res;
  return runWithRlsUserIdentity({ kind: "user", subject: staff.ctx.user.id }, () => work(staff));
}

export async function withPlatformAdminAccess<T>(
  req: NextRequest,
  work: (staff: { ok: true; ctx: AuthorizationContext }) => Promise<T>,
): Promise<T | NextResponse> {
  const staff = await requirePlatformAdminAccess(req);
  if (!staff.ok) return staff.res;
  return runWithRlsUserIdentity({ kind: "user", subject: staff.ctx.user.id }, () => work(staff));
}

export async function requirePlatformAdminAccess(
  req: NextRequest
): Promise<{ ok: true; ctx: AuthorizationContext } | { ok: false; res: NextResponse }> {
  const auth = await requireStaffAccess(req, "admin.users.view");
  if (!auth.ok) return auth;
  if (auth.ctx.user.role !== "admin" && auth.ctx.user.role !== "super_admin") {
    return {
      ok: false,
      res: NextResponse.json(
        { error: "FORBIDDEN", message: "این گزارش فقط برای مدیران پلتفرم در دسترس است" },
        { status: 403 }
      ),
    };
  }
  return auth;
}

/**
 * Convenience guard for the admin area. The permission key is derived from
 * the route path when not supplied (admin/users → admin.users.view fallback
 * is handled by callers passing explicit keys).
 */
export async function requireAdmin(
  req: NextRequest,
  permissionKey = "admin.users.view"
): Promise<{ ok: true; ctx: AuthorizationContext } | { ok: false; res: NextResponse }> {
  return requireStaffAccess(req, permissionKey);
}
