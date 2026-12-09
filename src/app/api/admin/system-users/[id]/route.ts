import { NextRequest, NextResponse } from "next/server";
import { withStaffAccess } from "../../../_lib/authorization";
import { requireRecentStepUp } from "../../../_lib/step-up";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { systemUsers, roles, users } from "@/db/schema";
import { recordAudit, resolveActor } from "@/core/services/auditService";
import { revokeAllUserSessions } from "../../../_lib/session-manager";
import { isUuid } from "@/core/validation/identifiers";
import {
  canManageRole,
  loadManageableStaff,
  retireStaffIdentity,
  setStaffPassword,
  syncStaffIdentity,
  unlockStaffIdentity,
} from "@/services/auth/staff-provisioning";
import { checkPassword, checkUsername, generateStrongPassword } from "@/core/auth/staff-credentials";
import { isUsernameTaken } from "@/services/auth/staff-auth-service";
import { isStaffRole } from "@/core/security/accountStatus";
import { loadStaffCredentialMetadata } from "@/services/auth/staff-credential-metadata";

// ─── STAFF ACCOUNT MANAGEMENT (ONE STAFF MEMBER) ───────────────────────────
// Every mutation writes through to the linked `users` identity, because THAT
// row — not `system_users` — decides whether a login succeeds. A panel action
// that only touched `system_users` would leave the credential live, which is
// exactly the class of bug this endpoint is built to prevent.
//
// Guards:
//   • `staff.manage` + a fresh second factor (step-up) for every write;
//   • the role-rank rules and the immutable super-admin account live in
//     `staff-provisioning.ts`, not here;
//   • a temporary password is returned exactly once and never persisted in
//     plaintext, never audited;
//   • suspend / disable / password-reset revoke every live session immediately.

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // system_users and the joined users row are RLS-protected (0102): the
  // detail lookup only resolves under the caller's verified staff identity.
  return withStaffAccess(req, "staff.manage", async () => {
  const { id } = await params;
  if (!isUuid(id)) {
    return NextResponse.json({ error: "NOT_FOUND", message: "کاربر سیستمی یافت نشد" }, { status: 404 });
  }

  const [row] = await db
    .select({
      id: systemUsers.id,
      userId: systemUsers.userId,
      phone: systemUsers.phone,
      email: systemUsers.email,
      firstName: systemUsers.firstName,
      lastName: systemUsers.lastName,
      roleId: systemUsers.roleId,
      isActive: systemUsers.isActive,
      status: systemUsers.status,
      mustResetPassword: systemUsers.mustResetPassword,
      suspendedAt: systemUsers.suspendedAt,
      suspendedReason: systemUsers.suspendedReason,
      lastLoginAt: systemUsers.lastLoginAt,
      lastLoginIp: systemUsers.lastLoginIp,
      createdAt: systemUsers.createdAt,
      updatedAt: systemUsers.updatedAt,
      roleName: roles.name,
      roleKey: roles.key,
      username: users.username,
      mustChangePassword: users.mustChangePassword,
    })
    .from(systemUsers)
    .leftJoin(roles, eq(systemUsers.roleId, roles.id))
    .leftJoin(users, eq(users.id, systemUsers.userId))
    .where(eq(systemUsers.id, id))
    .limit(1);

  if (!row) {
    return NextResponse.json({ error: "NOT_FOUND", message: "کارمند یافت نشد" }, { status: 404 });
  }

  // Explicit projection — `password_hash` is never selected, so it can never
  // reach the response even if a future column is added to the table.
  const credentialMeta = row.userId ? await loadStaffCredentialMetadata([row.userId]) : new Map();
  return NextResponse.json({ success: true, data: { ...row, ...(row.userId ? credentialMeta.get(row.userId) : {}) } });
  });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withStaffAccess(req, "staff.manage", async (auth) => {
  const stepUp = await requireRecentStepUp(req, auth.ctx.user.id);
  if (!stepUp.ok) return stepUp.res;

  const { id } = await params;
  if (!isUuid(id)) {
    return NextResponse.json({ error: "NOT_FOUND", message: "کاربر سیستمی یافت نشد" }, { status: 404 });
  }
  const actor = resolveActor(req.headers);

  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

    const manageable = await loadManageableStaff(id, auth.ctx.user.role);
    if (!manageable.ok) {
      return NextResponse.json(
        { error: manageable.code, message: manageable.message },
        { status: manageable.status }
      );
    }
    const target = manageable.target;
    const staffName = `${target.firstName} ${target.lastName}`;

    const updates: Partial<typeof systemUsers.$inferInsert> = { updatedAt: new Date() };
    const messages: string[] = [];
    const auditActions: string[] = [];
    let revokeSessions = false;
    let temporaryPassword: string | null = null;

    // ── Validate the ENTIRE request before writing anything ────────────────
    // One request can carry a username, a role and a password together. Every
    // check runs first so a rejected field cannot leave a half-applied update
    // (username stored, role refused) while the caller is told it failed.
    let normalizedUsername: string | null = null;
    if (typeof body.username === "string" && body.username.trim()) {
      if (!target.userId) {
        return NextResponse.json(
          {
            error: "NO_IDENTITY",
            message: "این حساب هنوز ورودی ندارد؛ برای ساخت ورود، رمز عبور تعیین کنید",
          },
          { status: 400 }
        );
      }
      const check = checkUsername(body.username);
      if (!check.ok) {
        return NextResponse.json(
          { error: "INVALID_USERNAME", message: check.error ?? "نام کاربری نامعتبر است" },
          { status: 400 }
        );
      }
      if (await isUsernameTaken(check.normalized, target.userId)) {
        return NextResponse.json(
          { error: "USERNAME_TAKEN", message: "این نام کاربری قبلاً استفاده شده است" },
          { status: 409 }
        );
      }
      normalizedUsername = check.normalized;
    }

    let newRole: typeof roles.$inferSelect | null = null;
    if (typeof body.roleId === "string" && body.roleId) {
      const [candidate] = await db.select().from(roles).where(eq(roles.id, body.roleId)).limit(1);
      if (!candidate) {
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "نقش انتخاب شده معتبر نیست" },
          { status: 400 }
        );
      }
      if (!isStaffRole(candidate.key) || candidate.key === "super_admin") {
        return NextResponse.json(
          { error: "FORBIDDEN", message: "این نقش از طریق پنل قابل تخصیص نیست" },
          { status: 403 }
        );
      }
      // The caller may not grant a role above their own (the same rule that
      // governs creation, so the two paths cannot diverge).
      if (!canManageRole(auth.ctx.user.role, candidate.key)) {
        return NextResponse.json(
          { error: "FORBIDDEN", message: "شما مجاز به تخصیص این نقش نیستید" },
          { status: 403 }
        );
      }
      newRole = candidate;
    }

    const passwordInput = typeof body.password === "string" ? body.password : "";
    const wantsReset = body.resetPassword === true;
    const newPassword = passwordInput || (wantsReset ? generateStrongPassword(24) : "");
    const mustChange = body.mustChangePassword !== false;
    if (newPassword) {
      if (!target.userId) {
        return NextResponse.json(
          {
            error: "NO_IDENTITY",
            message: "این حساب ورودی ندارد؛ ابتدا نام کاربری و رمز عبور تعیین کنید",
          },
          { status: 400 }
        );
      }
      const policy = checkPassword(newPassword, {
        username: target.username ?? undefined,
        firstName: target.firstName,
        lastName: target.lastName,
      });
      if (!policy.ok) {
        return NextResponse.json(
          {
            error: "WEAK_PASSWORD",
            message: policy.errors[0] ?? "رمز عبور به‌اندازه کافی قوی نیست",
            details: policy.errors,
          },
          { status: 400 }
        );
      }
    }

    // ── Descriptive fields ────────────────────────────────────────────────
    if (typeof body.firstName === "string" && body.firstName.trim()) {
      updates.firstName = body.firstName.trim().slice(0, 100);
    }
    if (typeof body.lastName === "string" && body.lastName.trim()) {
      updates.lastName = body.lastName.trim().slice(0, 100);
    }
    if (typeof body.email === "string") {
      updates.email = body.email.trim() || null;
    }

    // ── Username ──────────────────────────────────────────────────────────
    if (normalizedUsername && target.userId) {
      await db
        .update(users)
        .set({ username: normalizedUsername, updatedAt: new Date() })
        .where(eq(users.id, target.userId));
      messages.push("نام کاربری تغییر کرد");
      auditActions.push(`تغییر نام کاربری «${staffName}» به «${normalizedUsername}»`);
    }

    // ── Role (already validated above) ────────────────────────────────────
    // The identity's `role` is written together with the profile row below, so
    // a failed profile write cannot leave the login carrying a new role the
    // panel never recorded.
    if (newRole) {
      updates.roleId = newRole.id;
      revokeSessions = true;
      messages.push("نقش کاربر تغییر کرد");
      auditActions.push(`تغییر نقش «${staffName}» به «${newRole.name}»`);
    }

    // ── Activation ────────────────────────────────────────────────────────
    if (body.isActive === false) {
      updates.isActive = false;
      updates.status = "inactive";
      messages.push("کاربر غیرفعال شد");
      auditActions.push(`غیرفعال‌سازی کارمند «${staffName}»`);
      revokeSessions = true;
      await syncStaffIdentity({ userId: target.userId, isActive: false });
    } else if (body.isActive === true) {
      updates.isActive = true;
      updates.status = "active";
      updates.suspendedAt = null;
      updates.suspendedReason = null;
      messages.push("کاربر فعال شد");
      auditActions.push(`فعال‌سازی کارمند «${staffName}»`);
      await syncStaffIdentity({ userId: target.userId, isActive: true, suspended: false });
    }

    // ── Suspension ────────────────────────────────────────────────────────
    if (body.suspend === true) {
      updates.status = "suspended";
      updates.isActive = false;
      updates.suspendedAt = new Date();
      updates.suspendedReason = typeof body.reason === "string" ? body.reason.slice(0, 500) : null;
      updates.forcedLogoutAt = new Date();
      messages.push("کاربر تعلیق شد");
      auditActions.push(`تعلیق کارمند «${staffName}»${body.reason ? ` — دلیل: ${body.reason}` : ""}`);
      revokeSessions = true;
      await syncStaffIdentity({ userId: target.userId, suspended: true });
    } else if (body.suspend === false) {
      updates.status = "active";
      updates.isActive = true;
      updates.suspendedAt = null;
      updates.suspendedReason = null;
      messages.push("تعلیق برداشته شد");
      auditActions.push(`رفع تعلیق کارمند «${staffName}»`);
      await syncStaffIdentity({ userId: target.userId, isActive: true, suspended: false });
    }

    // ── Password (already policy-checked above) ───────────────────────────
    // Two modes:
    //   • `password` supplied → the super admin chose it;
    //   • `resetPassword: true` with no password → one is generated here and
    //     returned exactly once (never stored, never audited).
    if (newPassword) {
      const applied = await setStaffPassword({
        target,
        password: newPassword,
        mustChangePassword: mustChange,
      });
      if (!applied.ok) {
        return NextResponse.json(
          {
            error: applied.code ?? "WEAK_PASSWORD",
            message: applied.message ?? "رمز عبور تعیین نشد",
            ...(applied.details ? { details: applied.details } : {}),
          },
          { status: applied.status ?? 400 }
        );
      }
      // A newly issued password invalidates every existing session.
      revokeSessions = true;
      if (!passwordInput) temporaryPassword = newPassword;
      messages.push("رمز عبور بازنشانی شد و نشست‌های فعال خاتمه یافت");
      auditActions.push(
        `بازنشانی رمز عبور کارمند «${staffName}»${mustChange ? " با تغییر اجباری در ورود بعدی" : ""}`
      );
    }

    // ── Forced logout / unlock ────────────────────────────────────────────
    if (body.forceLogout === true) {
      updates.forcedLogoutAt = new Date();
      messages.push("کاربر از همه دستگاه‌ها خارج شد");
      auditActions.push(`خروج اجباری کارمند «${staffName}» از تمام دستگاه‌ها`);
      revokeSessions = true;
    }

    if (body.unlock === true) {
      const cleared = await unlockStaffIdentity(target.userId);
      messages.push(
        cleared ? "قفل ورود حساب برداشته شد" : "این حساب ورودی ندارد"
      );
      if (cleared) auditActions.push(`رفع قفل ورود کارمند «${staffName}»`);
    }

    // ── Persist the profile row ───────────────────────────────────────────
    await db.update(systemUsers).set(updates).where(eq(systemUsers.id, id));

    if (newRole) {
      await syncStaffIdentity({ userId: target.userId, roleKey: newRole.key });
    }

    if (updates.firstName || updates.lastName || updates.email !== undefined) {
      await syncStaffIdentity({
        userId: target.userId,
        firstName: typeof updates.firstName === "string" ? updates.firstName : undefined,
        lastName: typeof updates.lastName === "string" ? updates.lastName : undefined,
        email: updates.email as string | null | undefined,
      });
    }

    if (revokeSessions && target.userId) {
      await revokeAllUserSessions(target.userId);
    }

    if (auditActions.length === 0) auditActions.push(`ویرایش اطلاعات کارمند «${staffName}»`);
    for (const action of auditActions) {
      await recordAudit({
        userName: actor.userName,
        roleName: actor.roleName,
        action,
        module: "staff",
        systemUserId: id,
        headers: req.headers,
      });
    }

    const response = NextResponse.json({
      success: true,
      message: messages.length ? messages.join("، ") : "اطلاعات کارمند به‌روزرسانی شد",
      // Returned exactly once, only when the server generated it.
      ...(temporaryPassword ? { data: { temporaryPassword } } : {}),
    });
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (err) {
    console.error(
      "[admin/system-users/:id] patch failed",
      err instanceof Error ? `${err.name}: ${err.message}` : err
    );
    await recordAudit({
      userName: actor.userName,
      roleName: actor.roleName,
      action: "تلاش ناموفق برای ویرایش کارمند",
      module: "staff",
      result: "failure",
      systemUserId: id,
      headers: req.headers,
    });
    return NextResponse.json({ error: "STAFF_ERROR", message: "خطا در به‌روزرسانی کارمند" }, { status: 500 });
  }
  });
}

/** Soft delete — preserves audit history while removing the staff member. */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withStaffAccess(req, "staff.manage", async (auth) => {
  const stepUp = await requireRecentStepUp(req, auth.ctx.user.id);
  if (!stepUp.ok) return stepUp.res;

  const { id } = await params;
  if (!isUuid(id)) {
    return NextResponse.json({ error: "NOT_FOUND", message: "کاربر سیستمی یافت نشد" }, { status: 404 });
  }
  const actor = resolveActor(req.headers);

  const manageable = await loadManageableStaff(id, auth.ctx.user.role);
  if (!manageable.ok) {
    return NextResponse.json(
      { error: manageable.code, message: manageable.message },
      { status: manageable.status }
    );
  }
  const target = manageable.target;

  // Revoke first: a deleted account must lose its sessions even if the row
  // update below fails.
  if (target.userId) await revokeAllUserSessions(target.userId);

  await db
    .update(systemUsers)
    .set({
      deletedAt: new Date(),
      isActive: false,
      status: "deleted",
      forcedLogoutAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(systemUsers.id, id));

  // Free the username and make the identity unusable for login, while keeping
  // the row (and its audit references) intact.
  await retireStaffIdentity(target.userId);

  await recordAudit({
    userName: actor.userName,
    roleName: actor.roleName,
    action: `حذف کارمند «${target.firstName} ${target.lastName}»`,
    module: "staff",
    systemUserId: id,
    headers: req.headers,
  });

  return NextResponse.json({ success: true, message: "کارمند حذف شد" });
  });
}
