import { allowsBrowserMutation } from "../../../_lib/request-origin";
import { safeServiceErrorCode } from "@/core/observability/error-code";
import { NextRequest, NextResponse } from "next/server";
import { consumeRateLimit, RATE_LIMITS } from "@/core/security/rateLimiter";
import { createSession, sessionCookieOptions, SESSION_COOKIE, revokeSession } from "../../../_lib/session-manager";
import { logActivity } from "../../../_lib/activity";
import { resolveAuthRedirectPath } from "../../../_lib/auth-redirect";
import { PASSWORD_CHANGE_PATH } from "../../../_lib/page-guard";
import { requireStaffTotp } from "@/services/otp/totp";
import { authenticateStaff } from "@/services/auth/staff-auth-service";
import { normalizeUsername } from "@/core/auth/staff-credentials";
import { ensureSuperAdminFromEnv } from "@/services/auth/super-admin-bootstrap";
import {
  entryAllowsRole,
  isAuthEntryKey,
  isPasswordEntry,
  loginPathForRole,
  roleRequiresPassword,
  type AuthEntryKey,
} from "@/core/auth/entries";
import { extractIp } from "@/core/utils/userAgent";

// ─── ORGANIZATIONAL LOGIN (USERNAME + PASSWORD) ────────────────────────────
// The ONLY endpoint that can turn a staff credential into a session.
//
//   POST { username, password, entry, totp? }  →  { success, data: { redirectPath } }
//
// Deliberate properties:
//   • `entry` must name an organizational entry. The public entry is refused
//     here, and `/api/auth/otp/verify` refuses staff roles, so a phone number
//     can never be turned into a staff session and a password can never be
//     used on the public screen.
//   • Every failure returns the same code/message/status (`401
//     INVALID_CREDENTIALS`) whether the username is unknown, the password is
//     wrong, the account is locked, or the account is disabled. No enumeration
//     and no account-state oracle — the scrypt work is identical in all cases.
//   • Two independent throttles: per IP and per username (durable in
//     production), on top of the DB-backed per-account lockout inside the auth
//     service.
//   • The session token is regenerated on every login: an existing session
//     cookie presented with the request is revoked first (no session fixation).
//   • TOTP is checked AFTER the password (fail-closed for enrolled accounts).
//   • The redirect path is resolved by the SERVER from the DB role.

const MAX_BODY_BYTES = 4 * 1024;

const INVALID = {
  error: "INVALID_CREDENTIALS",
  message:
    "نام کاربری یا رمز عبور نادرست است. پس از چند تلاش ناموفق، حساب به‌طور موقت قفل می‌شود.",
};

export async function POST(req: NextRequest) {
  try {
    if (!allowsBrowserMutation(req)) {
      return NextResponse.json({ error: "ORIGIN_FORBIDDEN", message: "origin درخواست مجاز نیست" }, { status: 403 });
    }
    // ── Body (bounded before parsing) ─────────────────────────────────────
    const rawBody = await req.text();
    if (rawBody.length > MAX_BODY_BYTES) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "درخواست نامعتبر است" },
        { status: 400 }
      );
    }

    let body: Record<string, unknown> = {};
    try {
      const parsed = rawBody ? JSON.parse(rawBody) : {};
      body = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
    } catch {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "درخواست نامعتبر است" },
        { status: 400 }
      );
    }

    // ── Entry ─────────────────────────────────────────────────────────────
    // Required and explicit. Never inferred from the username: that would make
    // this endpoint usable from the public screen.
    const rawEntry = body.entry;
    if (!isAuthEntryKey(rawEntry) || !isPasswordEntry(rawEntry)) {
      return NextResponse.json(
        {
          error: "WRONG_ENTRY",
          message: "این ورودی برای ورود سازمانی تعریف نشده است",
          loginPath: "/admin/login",
        },
        { status: 403 }
      );
    }
    const entry: AuthEntryKey = rawEntry;

    const username = typeof body.username === "string" ? body.username : "";
    const password = typeof body.password === "string" ? body.password : "";
    const totp = typeof body.totp === "string" ? body.totp.trim() : "";
    const next = typeof body.next === "string" ? body.next : null;

    if (!username || !password) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "نام کاربری و رمز عبور الزامی است" },
        { status: 400 }
      );
    }

    // ── Throttling (IP + username, both counted BEFORE any work) ───────────
    const ip = extractIp(req.headers) || "unknown";
    const ipLimit = await consumeRateLimit(
      `staff-login-ip:${ip}`,
      RATE_LIMITS.staffLoginIp.max,
      RATE_LIMITS.staffLoginIp.windowMs
    );
    if (!ipLimit.allowed) {
      return NextResponse.json(
        {
          error: "RATE_LIMITED",
          message: `تلاش‌های شما بیش از حد مجاز است. لطفا ${ipLimit.retryAfterSeconds} ثانیه صبر کنید.`,
        },
        { status: 429, headers: { "Retry-After": String(ipLimit.retryAfterSeconds) } }
      );
    }

    // Keyed by the CANONICAL username only (not per entry): spreading attempts
    // across the five staff screens must not multiply the guesses per account.
    const userLimit = await consumeRateLimit(
      `staff-login-user:${normalizeUsername(username).slice(0, 64)}`,
      RATE_LIMITS.staffLoginUser.max,
      RATE_LIMITS.staffLoginUser.windowMs
    );
    if (!userLimit.allowed) {
      return NextResponse.json(
        {
          error: "RATE_LIMITED",
          message: `تلاش‌های شما بیش از حد مجاز است. لطفا ${userLimit.retryAfterSeconds} ثانیه صبر کنید.`,
        },
        { status: 429, headers: { "Retry-After": String(userLimit.retryAfterSeconds) } }
      );
    }

    // ── Environment-defined super admin (idempotent, once per instance) ────
    await ensureSuperAdminFromEnv();

    // ── Credential verification ───────────────────────────────────────────
    const result = await authenticateStaff({ username, password });

    if (!result.ok) {
      await logActivity({
        // Anonymous pre-session marker (the username may not resolve to an
        // account at all). The old "unknown" sentinel violated the FK and was
        // always dropped — nullable user_id since 0105.
        userId: null,
        action: "staff_login_failed",
        entityType: "auth",
        metadata: { entry, username: normalizeUsername(username).slice(0, 64), reason: result.reason, ip },
      });
      // Uniform response: no oracle for existence, lock state or role.
      return NextResponse.json(INVALID, { status: 401 });
    }

    const user = result.user;

    // Defence in depth: the service already refuses non-staff roles, but the
    // entry/role contract is re-asserted here so a future role can never slip
    // through with a stale password hash.
    if (!roleRequiresPassword(user.role)) {
      await logActivity({
        userId: user.id,
        action: "staff_login_wrong_entry",
        entityType: "auth",
        metadata: { entry, role: user.role, reason: "not_staff_role" },
      });
      return NextResponse.json(INVALID, { status: 401 });
    }

    // The credential is proven at this point, so naming the correct entry is
    // safe (and it is the same information the person's own dashboard exposes).
    if (!entryAllowsRole(entry, user.role)) {
      await logActivity({
        userId: user.id,
        action: "staff_login_wrong_entry",
        entityType: "auth",
        metadata: { entry, role: user.role },
      });
      return NextResponse.json(
        {
          error: "WRONG_ENTRY",
          message: "این حساب در این ورودی مجاز نیست؛ از ورودی اختصاصی نقش خود وارد شوید",
          loginPath: loginPathForRole(user.role),
        },
        { status: 403 }
      );
    }

    // ── Second factor (TOTP) ──────────────────────────────────────────────
    // Enrolled staff must always present a code; un-enrolled staff are barred
    // when STAFF_TOTP_REQUIRED=true. A correct password alone is never enough
    // for an account that has an authenticator.
    const totpGate = await requireStaffTotp(user, totp);
    if (!totpGate.allowed) {
      await logActivity({
        userId: user.id,
        action: "staff_login_totp_required",
        entityType: "auth",
        metadata: { entry, reason: totpGate.reason },
      });
      return NextResponse.json(
        {
          error: "TOTP_REQUIRED",
          reason: totpGate.reason,
          message:
            totpGate.reason === "totp_enrollment_required"
              ? "برای ورود به این حساب ابتدا احراز دومرحله‌ای (TOTP) را فعال کنید"
              : "کد احراز دومرحله‌ای نامعتبر است",
        },
        { status: 403 }
      );
    }

    // ── Session (always regenerated) ──────────────────────────────────────
    // A cookie presented by the client is revoked before the new session is
    // issued: a pre-seeded/forged token can never be "adopted" by a login.
    const presented = req.cookies.get(SESSION_COOKIE)?.value;
    if (presented) {
      await revokeSession(presented).catch(() => undefined);
    }

    const { token, expiresAt } = await createSession({
      userId: user.id,
      ip,
      userAgent: req.headers.get("user-agent") ?? undefined,
    });

    await logActivity({
      userId: user.id,
      action: "staff_login_success",
      entityType: "auth",
      metadata: {
        entry,
        role: user.role,
        ip,
        rehashed: result.rehashed,
        mustChangePassword: user.mustChangePassword,
      },
    });

    // A password issued by the super admin must be replaced before the panel
    // is usable. The flag is enforced by the redirect, by the UI banner and by
    // the API guard on sensitive routes.
    const redirectPath = user.mustChangePassword
      ? PASSWORD_CHANGE_PATH
      : resolveAuthRedirectPath({ role: user.role as never, requestedPath: next });

    const response = NextResponse.json({
      success: true,
      message: "ورود موفقیت‌آمیز بود",
      data: {
        user: {
          id: user.id,
          username: user.username,
          firstName: user.firstName,
          lastName: user.lastName,
          role: user.role,
          mustChangePassword: user.mustChangePassword,
        },
        expiresAt: expiresAt.toISOString(),
        redirectPath,
        entry,
      },
    });

    response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
    // Login responses are per-user and must never be cached anywhere.
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (err) {
    console.error(
      "[staff/login] error",
      { code: safeServiceErrorCode(err) }
    );
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "خطا در ورود به حساب" },
      { status: 500 }
    );
  }
}
