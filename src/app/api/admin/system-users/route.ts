import { NextRequest, NextResponse } from "next/server";
import { withStaffAccess } from "../../_lib/authorization";
import { requireRecentStepUp } from "../../_lib/step-up";
import { and, desc, eq, ilike, isNull, notInArray, or } from "drizzle-orm";
import { db } from "@/db";
import { systemUsers, roles, users } from "@/db/schema";
import { recordAudit, resolveActor } from "@/core/services/auditService";
import { createStaffMember } from "@/services/auth/staff-provisioning";
import { RBAC_DEFAULT_ROLES, RBAC_DEFAULT_PERMISSIONS } from "@/db/rbacSeed";
import { permissions, rolePermissions } from "@/db/schema";
import { loadStaffCredentialMetadata } from "@/services/auth/staff-credential-metadata";

// The staff table is small by nature, but "small by nature" is not a bound.
const MAX_STAFF_PAGE_SIZE = 200;

async function bootstrapRolesIfEmpty() {
  const existing = await db.select({ id: roles.id }).from(roles).limit(1);
  if (existing.length > 0) return;

  const permRows = await db.insert(permissions).values(RBAC_DEFAULT_PERMISSIONS).onConflictDoNothing().returning({ id: permissions.id, key: permissions.key });
  const permIdByKey = new Map(permRows.map((p: { id: string; key: string }) => [p.key, p.id]));

  for (const seed of RBAC_DEFAULT_ROLES) {
    const [role] = await db.insert(roles).values({ key: seed.key, name: seed.name, description: seed.description, isSystem: seed.isSystem }).onConflictDoNothing().returning({ id: roles.id });
    if (role) {
      const links = seed.permissionKeys.map((k: string) => permIdByKey.get(k)).filter(Boolean).map((permissionId) => ({ roleId: role.id, permissionId: permissionId as string }));
      if (links.length) await db.insert(rolePermissions).values(links).onConflictDoNothing();
    }
  }
}

// Phone numbers written by the retired preview-only demo staff bootstrap.
// Hide legacy rows without deleting or mutating production data.
const LEGACY_DEMO_STAFF_PHONES = [
  "09120000001",
  "09120000002",
  "09120000003",
  "09120000004",
  "09120000005",
] as const;

export async function GET(req: NextRequest) {
  // system_users (and the joined users rows) are RLS-protected (0102): the
  // staff list only resolves when the caller's verified identity is carried
  // into the database scope.
  return withStaffAccess(req, "staff.manage", async () => {
    const url = new URL(req.url);
    const search = url.searchParams.get("search")?.toLowerCase();
    const roleKey = url.searchParams.get("role");

    await bootstrapRolesIfEmpty();
    const allRoles = await db.select().from(roles);
    // Every filter runs in SQL. This used to select every staff row with `*` and
    // sift it in JavaScript, which shipped the whole table — password hashes
    // included — to the app on each request: 9x slower end to end at 20k rows,
    // and unbounded by construction.
    const filters = [
      isNull(systemUsers.deletedAt),
      notInArray(systemUsers.phone, [...LEGACY_DEMO_STAFF_PHONES]),
    ];

    if (roleKey) {
      const role = allRoles.find((r) => r.key === roleKey);
      // An unknown role key must return nothing, not everything. The old code
      // compared against `role?.id` — undefined — so a typo'd filter silently
      // matched no rows only by accident of the comparison.
      if (!role) return NextResponse.json({ success: true, data: [] });
      filters.push(eq(systemUsers.roleId, role.id));
    }

    if (search) {
      // Escape LIKE wildcards so a literal % or _ in the box is not a wildcard.
      const term = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      filters.push(
        or(
          ilike(systemUsers.firstName, term),
          ilike(systemUsers.lastName, term),
          ilike(systemUsers.phone, term),
          ilike(users.username, term)
        )!
      );
    }

    // Columns are listed explicitly rather than spread from `*`, so passwordHash
    // can never reach the response — previously it was stripped after the fact
    // with `passwordHash: undefined`, which works only because JSON.stringify
    // drops undefined values, and which silently starts leaking any future
    // sensitive column added to the table.
    const rows = await db
      .select({
        id: systemUsers.id,
        phone: systemUsers.phone,
        email: systemUsers.email,
        firstName: systemUsers.firstName,
        lastName: systemUsers.lastName,
        roleId: systemUsers.roleId,
        isActive: systemUsers.isActive,
        mustResetPassword: systemUsers.mustResetPassword,
        status: systemUsers.status,
        suspendedAt: systemUsers.suspendedAt,
        suspendedReason: systemUsers.suspendedReason,
        lastLoginAt: systemUsers.lastLoginAt,
        lastLoginIp: systemUsers.lastLoginIp,
        createdAt: systemUsers.createdAt,
        updatedAt: systemUsers.updatedAt,
        roleName: roles.name,
        roleKey: roles.key,
        // ── Login identity (null username ⇒ the profile has no credential) ──
        // Only non-secret columns are exposed. `password_hash` is never listed,
        // so it cannot leak even if a future column is added to the table.
        identityUserId: users.id,
        username: users.username,
        mustChangePassword: users.mustChangePassword,
      })
      .from(systemUsers)
      .leftJoin(roles, eq(systemUsers.roleId, roles.id))
      .leftJoin(users, eq(users.id, systemUsers.userId))
      .where(and(...filters))
      .orderBy(desc(systemUsers.createdAt))
      .limit(MAX_STAFF_PAGE_SIZE);

    const credentialMeta = await loadStaffCredentialMetadata(rows.map((row) => row.identityUserId).filter((id): id is string => !!id));
    const data = rows.map((row) => ({
      ...row,
      roleName: row.roleName || "نامشخص",
      ...(row.identityUserId ? credentialMeta.get(row.identityUserId) : {}),
    }));

    return NextResponse.json({ success: true, data });
  });
}

export async function POST(req: NextRequest) {
  return withStaffAccess(req, "staff.manage", async (auth) => {
    // Sensitive action: creating staff accounts requires fresh assurance.
    const stepUp = await requireRecentStepUp(req, auth.ctx.user.id);
    if (!stepUp.ok) return stepUp.res;

    const actor = resolveActor(req.headers);

    try {
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

      const firstName = typeof body.firstName === "string" ? body.firstName.trim() : "";
      const lastName = typeof body.lastName === "string" ? body.lastName.trim() : "";
      const rawPhone = typeof body.phone === "string" ? body.phone : "";
      const email = typeof body.email === "string" ? body.email.trim() : "";
      const roleId = typeof body.roleId === "string" ? body.roleId : "";
      const username = typeof body.username === "string" ? body.username : "";
      const password = typeof body.password === "string" ? body.password : "";

      if (!firstName || !lastName || !roleId || !rawPhone || !username || !password) {
        return NextResponse.json(
          {
            error: "VALIDATION_ERROR",
            message: "نام، نام خانوادگی، شماره موبایل، نقش، نام کاربری و رمز عبور الزامی هستند",
          },
          { status: 400 }
        );
      }

      if (firstName.length > 100 || lastName.length > 100) {
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "نام و نام خانوادگی حداکثر ۱۰۰ کاراکتر است" },
          { status: 400 }
        );
      }

      const phone = rawPhone.replace(/[\s\-()]+/g, "");
      if (!/^09\d{9}$/.test(phone)) {
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "شماره موبایل معتبر نیست" },
          { status: 400 }
        );
      }

      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "ایمیل معتبر نیست" },
          { status: 400 }
        );
      }

      // Every rule that decides *who may exist* lives in the provisioning
      // service (role rank, super-admin protection, public-account collision),
      // so the panel and any future caller share one implementation.
      const result = await createStaffMember({
        firstName,
        lastName,
        phone,
        email: email || null,
        roleId,
        username,
        password,
        mustChangePassword: body.mustChangePassword !== false,
        actorRole: auth.ctx.user.role,
        actorUserId: auth.ctx.user.id,
      });

      if (!result.ok) {
        return NextResponse.json(
          { error: result.code, message: result.message, ...(result.details ? { details: result.details } : {}) },
          { status: result.status }
        );
      }

      await recordAudit({
        userName: actor.userName,
        roleName: actor.roleName,
        action: `ایجاد حساب سازمانی «${firstName} ${lastName}» با نام کاربری «${result.staff.username}» و نقش «${result.staff.roleKey}»`,
        module: "staff",
        systemUserId: result.staff.userId,
        headers: req.headers,
      });

      return NextResponse.json({
        success: true,
        // The password itself is never echoed back — the person who typed it
        // already knows it, and a response is the easiest place to leak it.
        message: "حساب سازمانی ایجاد شد و می‌تواند با نام کاربری و رمز عبور وارد شود",
        data: {
          id: result.staff.systemUserId,
          userId: result.staff.userId,
          username: result.staff.username,
          roleKey: result.staff.roleKey,
        },
      });
    } catch (err) {
      console.error(
        "[admin/system-users] create failed",
        err instanceof Error ? `${err.name}: ${err.message}` : err
      );
      return NextResponse.json({ error: "STAFF_ERROR", message: "خطا در ایجاد کاربر" }, { status: 500 });
    }
  });
}