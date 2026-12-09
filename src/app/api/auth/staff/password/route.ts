import { NextRequest, NextResponse } from "next/server";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { systemUsers, users } from "@/db/schema";
import { consumeRateLimit, RATE_LIMITS } from "@/core/security/rateLimiter";
import { requireCallerUser } from "../../../_lib/slice";
import {
  createSession,
  revokeAllUserSessions,
  sessionCookieOptions,
  SESSION_COOKIE,
  ownStaffPasswordVerifier,
} from "../../../_lib/session-manager";
import { logActivity } from "../../../_lib/activity";
import { recordAudit } from "@/core/services/auditService";
import { resolveAuthRedirectPath } from "../../../_lib/auth-redirect";
import { checkPassword } from "@/core/auth/staff-credentials";
import { hashPassword, verifyPassword } from "@/core/security/password";
import { isStaffRole } from "@/core/security/accountStatus";
import { signedAuthTxCall } from "@/services/auth/signed-auth-db";
import { extractIp } from "@/core/utils/userAgent";

// ─── STAFF PASSWORD CHANGE (SELF-SERVICE) ──────────────────────────────────
// POST { currentPassword, newPassword }
//
// Used both for a voluntary rotation and for the forced change that follows a
// super-admin-issued temporary password.
//
//   • the CURRENT password is required — a hijacked session alone cannot
//     silently take over the account;
//   • the new password is validated with the same policy the server enforces
//     at provisioning time;
//   • every OTHER session is revoked (the device that changed the password gets
//     a freshly minted token), so a stolen cookie dies with the old password;
//   • the linked `system_users` row is synchronised (`must_reset_password`
//     cleared) and the change is audited.

export async function POST(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;
  const { user } = auth.callerUser;

  if (!isStaffRole(user.role)) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "این بخش فقط برای حساب‌های سازمانی است" },
      { status: 403 }
    );
  }

  const limit = await consumeRateLimit(
    `staff-password-change:${user.id}`,
    RATE_LIMITS.staffPasswordChange.max,
    RATE_LIMITS.staffPasswordChange.windowMs
  );
  if (!limit.allowed) {
    return NextResponse.json(
      {
        error: "RATE_LIMITED",
        message: `تلاش‌های شما بیش از حد مجاز است. لطفا ${limit.retryAfterSeconds} ثانیه صبر کنید.`,
      },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  let body: Record<string, unknown> = {};
  try {
    const parsed = await req.json();
    body = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "درخواست نامعتبر است" },
      { status: 400 }
    );
  }

  const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";

  if (!currentPassword || !newPassword) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "رمز عبور فعلی و رمز عبور جدید الزامی است" },
      { status: 400 }
    );
  }

  const currentVerifier = await ownStaffPasswordVerifier(user.id);
  if (!(await verifyPassword(currentPassword, currentVerifier))) {
    await recordAudit({
      userName: `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || user.username || user.id,
      roleName: user.role,
      action: "تلاش ناموفق برای تغییر رمز عبور (رمز فعلی نادرست)",
      module: "security",
      result: "failure",
      systemUserId: user.id,
      headers: req.headers,
    });
    return NextResponse.json(
      { error: "INVALID_CREDENTIALS", message: "رمز عبور فعلی نادرست است" },
      { status: 400 }
    );
  }

  if (currentPassword === newPassword) {
    return NextResponse.json(
      { error: "SAME_PASSWORD", message: "رمز عبور جدید باید با رمز فعلی متفاوت باشد" },
      { status: 400 }
    );
  }

  const policy = checkPassword(newPassword, {
    username: user.username ?? undefined,
    firstName: user.firstName ?? undefined,
    lastName: user.lastName ?? undefined,
  });
  if (!policy.ok) {
    return NextResponse.json(
      {
        error: "WEAK_PASSWORD",
        message: policy.errors[0] ?? "رمز عبور جدید به‌اندازه کافی قوی نیست",
        details: policy.errors,
      },
      { status: 400 }
    );
  }

  const passwordHash = await hashPassword(newPassword);
  const now = new Date();

  await db.transaction(async (tx) => {
    await tx.update(users).set({ mustChangePassword: false, updatedAt: now }).where(eq(users.id, user.id));
    const updatedAtMs = now.getTime();
    await signedAuthTxCall(tx,
      (xid, nonce) => `karixo.auth.staff.store.v1|${xid}|${nonce}|${user.id}|${passwordHash}|${updatedAtMs}`,
      (xid, nonce, signature) => sql`SELECT public.karixo_auth_staff_store_verifier(${user.id},${passwordHash},${updatedAtMs}::bigint,${xid}::bigint,${nonce}::uuid,${signature})`,
    );
    // Clear the panel flag too (the two tables must never disagree).
    await tx.update(systemUsers).set({ mustResetPassword: false, updatedAt: now }).where(eq(systemUsers.userId, user.id)).catch(() => undefined);
  });

  // Kill every session, then re-issue one for THIS device.
  const ip = extractIp(req.headers) || "unknown";
  await revokeAllUserSessions(user.id);
  const { token, expiresAt } = await createSession({
    userId: user.id,
    ip,
    userAgent: req.headers.get("user-agent") ?? undefined,
  });

  await recordAudit({
    userName: `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || user.username || user.id,
    roleName: user.role,
    action: "تغییر رمز عبور توسط خود کاربر (سایر نشست‌ها خاتمه یافت)",
    module: "security",
    systemUserId: user.id,
    headers: req.headers,
  });
  await logActivity({
    userId: user.id,
    action: "staff_password_changed",
    entityType: "auth",
    metadata: { ip },
  });

  const response = NextResponse.json({
    success: true,
    message: "رمز عبور تغییر کرد و سایر دستگاه‌ها از حساب خارج شدند",
    data: {
      expiresAt: expiresAt.toISOString(),
      redirectPath: resolveAuthRedirectPath({ role: user.role as never }),
    },
  });
  response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
  response.headers.set("Cache-Control", "no-store");
  return response;
}
