import { NextRequest, NextResponse } from "next/server";
import { and, count, eq, inArray, sum } from "drizzle-orm";
import { db } from "@/db";
import { users, requests, payments, specialistProfiles, clientProfiles } from "@/db/schema";
import { withPlatformAdminAccess } from "../../../_lib/authorization";
import { requireRecentStepUp } from "../../../_lib/step-up";
import { logAdminAction, clientIp } from "../../../_lib/audit";
import { createSpecialistProfileForUser } from "../../../_lib/slice";
import { revokeAllUserSessions } from "../../../_lib/session-manager";
import { isStaffRole } from "@/core/security/accountStatus";

// ─── KARIXO ADMIN USER DETAIL / UPDATE ─────────────────────────────────────
// GET   /api/admin/users/[id] → full profile of a REAL user from PostgreSQL
// PATCH /api/admin/users/[id] → marketplace role / activation / verification
//
// This route used to serve a hardcoded in-memory USERS map: real accounts
// answered 404 and every change was lost on the next deploy (and silently
// mutated shared module state in the meantime). Everything below is backed by
// the database and written to the admin audit trail.
//
// SECURITY: this editor only manages the two MARKETPLACE roles. Staff identities
// (moderator … super_admin) carry provisioning, password and profile rows and
// are managed exclusively by `/api/admin/system-users`, which enforces the
// role-rank rules and a fresh step-up. Letting this endpoint write staff roles
// would duplicate a weaker path around those safeguards. Every mutation here
// also requires a fresh second factor.

const ASSIGNABLE_MARKETPLACE_ROLES = ["client", "specialist"] as const;

type MarketplaceRole = (typeof ASSIGNABLE_MARKETPLACE_ROLES)[number];

async function loadUser(id: string) {
  const [row] = await db
    .select({
      user: {
        id: users.id,
        phone: users.phone,
        email: users.email,
        firstName: users.firstName,
        lastName: users.lastName,
        avatarUrl: users.avatarUrl,
        role: users.role,
        isActive: users.isActive,
        isVerified: users.isVerified,
        acceptedTerms: users.acceptedTerms,
        termsVersion: users.termsVersion,
        createdAt: users.createdAt,
        lastLoginAt: users.lastLoginAt,
        phoneVerifiedAt: users.phoneVerifiedAt,
      },
      specialistProfileId: specialistProfiles.id,
      verificationStatus: specialistProfiles.verificationStatus,
      clientProfileId: clientProfiles.id,
    })
    .from(users)
    .leftJoin(specialistProfiles, eq(specialistProfiles.userId, users.id))
    .leftJoin(clientProfiles, eq(clientProfiles.userId, users.id))
    .where(eq(users.id, id))
    .limit(1);
  if (!row) return null;

  const [requestStats] = await db
    .select({ total: count() })
    .from(requests)
    .where(eq(requests.userId, id));

  // "Spent" = money that actually left the client's hands (escrow included).
  const [spentStats] = await db
    .select({ total: sum(payments.amount) })
    .from(payments)
    .where(
      and(
        eq(payments.userId, id),
        inArray(payments.status, [
          "paid",
          "held_in_escrow",
          "release_requested",
          "service_completed",
          "settled",
        ]),
      ),
    );

  return {
    id: row.user.id,
    phone: row.user.phone,
    email: row.user.email,
    firstName: row.user.firstName,
    lastName: row.user.lastName,
    avatarUrl: row.user.avatarUrl,
    role: row.user.role,
    isActive: row.user.isActive,
    isVerified: row.user.isVerified,
    acceptedTerms: row.user.acceptedTerms,
    termsVersion: row.user.termsVersion,
    registeredAt: row.user.createdAt.toISOString(),
    lastLoginAt: row.user.lastLoginAt?.toISOString() ?? null,
    phoneVerifiedAt: row.user.phoneVerifiedAt?.toISOString() ?? null,
    specialistProfileId: row.specialistProfileId,
    verificationStatus: row.verificationStatus,
    clientProfileId: row.clientProfileId,
    totalRequests: requestStats?.total ?? 0,
    totalSpent: Number(spentStats?.total ?? 0),
  };
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withPlatformAdminAccess(req, async (_auth) => {
  const { id } = await params;
  const user = await loadUser(id);
  if (!user) {
    return NextResponse.json({ error: "NOT_FOUND", message: "کاربر یافت نشد" }, { status: 404 });
  }
  return NextResponse.json({ success: true, data: user });
  });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withPlatformAdminAccess(req, async (auth) => {

  // Same fresh-factor requirement as the staff panel: holding an admin session
  // is not, on its own, authority to change another account.
  const stepUp = await requireRecentStepUp(req, auth.ctx.user.id);
  if (!stepUp.ok) return stepUp.res;

  const { id } = await params;

  let body: { role?: unknown; isActive?: unknown; isVerified?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "بدنه درخواست معتبر نیست" },
      { status: 400 }
    );
  }

  const [existing] = await db
    .select({ id: users.id, role: users.role, isActive: users.isActive, isVerified: users.isVerified, suspendedAt: users.suspendedAt })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  if (!existing) {
    return NextResponse.json({ error: "NOT_FOUND", message: "کاربر یافت نشد" }, { status: 404 });
  }

  // Organizational identities are never edited from the general user editor.
  // Refused before any field is validated so a mixed payload cannot partially
  // apply: use the staff panel, which owns their profile, credentials and
  // hierarchy checks.
  if (isStaffRole(existing.role)) {
    return NextResponse.json(
      {
        error: "STAFF_ACCOUNT",
        message:
          "این حساب سازمانی است؛ نقش، وضعیت و تایید آن فقط از مسیر مدیریت کارکنان قابل تغییر است",
      },
      { status: 403 }
    );
  }

  const patch: Partial<typeof users.$inferInsert> = {};

  if (body.role !== undefined) {
    // Explicit refusal (not a validation error) for an organizational role:
    // this is a hierarchy boundary, not a typo.
    if (typeof body.role === "string" && isStaffRole(body.role)) {
      return NextResponse.json(
        {
          error: "FORBIDDEN",
          message: "اعطای نقش سازمانی فقط از مسیر مدیریت کارکنان امکان‌پذیر است",
        },
        { status: 403 }
      );
    }
    if (
      typeof body.role !== "string" ||
      !ASSIGNABLE_MARKETPLACE_ROLES.includes(body.role as MarketplaceRole)
    ) {
      return NextResponse.json(
        {
          error: "VALIDATION_ERROR",
          message: "در این مسیر فقط نقش کارفرما یا متخصص قابل تخصیص است",
        },
        { status: 400 }
      );
    }
    patch.role = body.role as MarketplaceRole;
  }

  if (body.isActive !== undefined) {
    if (typeof body.isActive !== "boolean") {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "وضعیت فعال‌بودن باید بولین باشد" },
        { status: 400 }
      );
    }
    // An operator must not be able to lock themselves out.
    if (!body.isActive && id === auth.ctx.user.id) {
      return NextResponse.json(
        { error: "FORBIDDEN", message: "غیرفعال‌کردن این حساب مجاز نیست" },
        { status: 403 }
      );
    }
    patch.isActive = body.isActive;
    patch.suspendedAt = body.isActive ? null : existing.suspendedAt ?? new Date();
  }

  if (body.isVerified !== undefined) {
    if (typeof body.isVerified !== "boolean") {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "وضعیت تایید باید بولین باشد" },
        { status: 400 }
      );
    }
    patch.isVerified = body.isVerified;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "هیچ تغییری ارسال نشده است" },
      { status: 400 }
    );
  }

  patch.updatedAt = new Date();
  await db.update(users).set(patch).where(eq(users.id, id));

  // SECURITY: When a user's role changes or they are deactivated, revoke all
  // existing sessions. This prevents privilege escalation through stale sessions
  // and ensures deactivated users cannot continue accessing the platform.
  const roleChanged = patch.role !== undefined && patch.role !== existing.role;
  const deactivated = patch.isActive === false && existing.isActive === true;
  if (roleChanged || deactivated) {
    await revokeAllUserSessions(id);
  }

  // Promoting an account to specialist must also give it the profile row the
  // whole specialist workspace is bound to.
  if (patch.role === "specialist") {
    await createSpecialistProfileForUser(id);
  }

  const updated = await loadUser(id);

  await logAdminAction({
    actorId: auth.ctx.user.id,
    actorName: `${auth.ctx.user.firstName ?? ""} ${auth.ctx.user.lastName ?? ""}`.trim() || auth.ctx.user.id,
    roleName: auth.ctx.user.role,
    action: "user.update",
    module: "users",
    entityType: "user",
    entityId: id,
    ip: clientIp(req),
    metadata: {
      before: { role: existing.role, isActive: existing.isActive, isVerified: existing.isVerified },
      after: { role: updated?.role, isActive: updated?.isActive, isVerified: updated?.isVerified },
    },
  });

  return NextResponse.json({
    success: true,
    message: "اطلاعات کاربر به‌روزرسانی شد",
    data: updated,
  });
  });
}
