import { allowsBrowserMutation } from "../../../_lib/request-origin";
import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { consumeRateLimit, RATE_LIMITS } from "@/core/security/rateLimiter";
import { db } from "@/db";
import { users } from "@/db/schema";
import { enterRlsUserIdentity } from "@/db/rls-identity";
import { lookupAccountStateByPhone } from "@/services/auth/preauth-account";
import { createSession, sessionCookieOptions, SESSION_COOKIE } from "../../../_lib/session-manager";
import { logActivity } from "../../../_lib/activity";
import { normalizeIranianMobile } from "@/services/otp/otp-phone";
import { claimRecoveryCode } from "@/services/otp/recovery-codes";
import { requireStaffTotp } from "@/services/otp/totp";
import { isAccountUsable } from "@/core/security/accountStatus";
import {
  resolveAuthRedirectPath,
  resolveSpecialistOnboardingComplete,
} from "../../../_lib/auth-redirect";
import {
  AUTH_ENTRIES,
  entryAllowsRole,
  isAuthEntryKey,
  isPasswordEntry,
  isStaffEntry,
  loginPathForRole,
  type AuthEntryKey,
} from "@/core/auth/entries";
import { extractIp } from "@/core/utils/userAgent";

// ─── RECOVERY CODE VERIFY (P10) ────────────────────────────────────────────
// Login with a single-use backup code — behaves exactly like OTP verify
// (creates a session) with the same enumeration-safe generic errors and the
// same 5 / 2 min rate limit. Staff members who enrolled TOTP must still
// present a valid TOTP code here (fail-closed — recovery codes never bypass
// an enrolled second factor).

const INVALID_RECOVERY = {
  error: "INVALID_CODE",
  message: "کد بازیابی نامعتبر یا قبلاً استفاده شده است",
};

export async function POST(req: NextRequest) {
  try {
    if (!allowsBrowserMutation(req)) {
      return NextResponse.json({ error: "ORIGIN_FORBIDDEN", message: "origin درخواست مجاز نیست" }, { status: 403 });
    }
    const body = await req.json().catch(() => ({}));
    const { phone, code, totp, next } = body as {
      phone?: string;
      code?: string;
      totp?: string;
      entry?: string;
      next?: string | null;
    };

    // Which login screen is this? Missing → public entry (most restrictive for
    // staff accounts: they must name their own entry explicitly).
    const rawEntry = (body as { entry?: unknown }).entry;
    if (rawEntry !== undefined && rawEntry !== null && !isAuthEntryKey(rawEntry)) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "ورودی ورود معتبر نیست" },
        { status: 400 }
      );
    }
    const entry: AuthEntryKey = isAuthEntryKey(rawEntry) ? rawEntry : "public";

    // Organizational entries authenticate with username + password only. A
    // recovery code is a phone-based fallback and must never mint a staff
    // session — otherwise it would be a password bypass.
    if (isPasswordEntry(entry)) {
      return NextResponse.json(
        {
          error: "PASSWORD_LOGIN_REQUIRED",
          message: "ورود کارکنان فقط با نام کاربری و رمز عبور سازمانی انجام می‌شود",
          loginPath: AUTH_ENTRIES[entry].path,
        },
        { status: 403 }
      );
    }

    if (!phone || !code) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "شماره موبایل و کد بازیابی الزامی است" },
        { status: 400 }
      );
    }

    const cleanedPhone = normalizeIranianMobile(phone);
    if (!cleanedPhone) {
      return NextResponse.json(INVALID_RECOVERY, { status: 400 });
    }

    const ip = extractIp(req.headers) || "unknown";
    const limit = await consumeRateLimit(
      `recovery-verify:${cleanedPhone}:${ip}`,
      RATE_LIMITS.recoveryVerify.max,
      RATE_LIMITS.recoveryVerify.windowMs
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

    // Pre-authentication resolution through the signed, transaction-bound
    // definer function (0103): `users` is row-level secured (0102) and no
    // session exists yet at this point.
    const user = await lookupAccountStateByPhone(cleanedPhone);
    if (!user || !isAccountUsable(user)) {
      // Generic response — no user-existence oracle (same posture as OTP).
      return NextResponse.json(INVALID_RECOVERY, { status: 400 });
    }

    // The recovery code holder is proven server-side; bind the rest of this
    // request to exactly this account so later writes stay identity-scoped.
    enterRlsUserIdentity({ kind: "user", subject: user.id });

    // Atomic single-use claim.
    const claimed = await claimRecoveryCode(user.id, code);
    if (!claimed) {
      return NextResponse.json(INVALID_RECOVERY, { status: 400 });
    }

    // Entry / role separation, checked only AFTER a code has actually been
    // proven — otherwise the response would become a staff-phone oracle for
    // callers who never had a valid recovery code.
    if (!entryAllowsRole(entry, user.role)) {
      await logActivity({
        userId: user.id,
        action: "login_wrong_entry",
        entityType: "auth",
        metadata: { phone: cleanedPhone, entry, role: user.role, method: "recovery_code" },
      });
      return NextResponse.json(
        {
          error: "WRONG_ENTRY",
          message: isStaffEntry(entry)
            ? "این حساب کاربری عادی است؛ لطفاً از صفحه ورود عمومی وارد شوید"
            : "این حساب از نوع کارکنان است؛ لطفاً از ورودی اختصاصی نقش خود وارد شوید",
          loginPath: loginPathForRole(user.role),
        },
        { status: 403 }
      );
    }

    // Staff with enrolled TOTP still need their second factor (fail-closed).
    const totpGate = await requireStaffTotp(user, totp);
    if (!totpGate.allowed) {
      return NextResponse.json(
        {
          error: "TOTP_REQUIRED",
          message:
            totpGate.reason === "totp_enrollment_required"
              ? "برای ورود به حساب کارمندی ابتدا احراز دومرحله‌ای (TOTP) را فعال کنید"
              : "کد احراز دومرحله‌ای نامعتبر است",
        },
        { status: 403 }
      );
    }

    const { token, expiresAt } = await createSession({
      userId: user.id,
      ip,
      userAgent: req.headers.get("user-agent") ?? undefined,
    });

    await db
      .update(users)
      .set({ lastLoginAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, user.id));

    await logActivity({
      userId: user.id,
      action: "login_recovery_code",
      entityType: "auth",
      metadata: { phone: cleanedPhone },
    });

    const specialistOnboardingComplete =
      user.role === "specialist"
        ? await resolveSpecialistOnboardingComplete(user.id)
        : undefined;
    const redirectPath = resolveAuthRedirectPath({
      role: user.role as never,
      requestedPath: next,
      specialistOnboardingComplete,
    });

    const response = NextResponse.json({
      success: true,
      message: "ورود موفقیت‌آمیز بود",
      data: {
        user: {
          id: user.id,
          phone: user.phone,
          firstName: user.firstName,
          lastName: user.lastName,
          role: user.role,
          isActive: user.isActive,
          isVerified: user.isVerified,
          acceptedTerms: user.acceptedTerms,
          termsVersion: user.termsVersion,
        },
        expiresAt: expiresAt.toISOString(),
        redirectPath,
      },
    });
    response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
    return response;
  } catch (err) {
    console.error("[recovery/verify] error", err instanceof Error ? `${err.name}: ${err.message}` : err);
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "خطا در بررسی کد بازیابی" },
      { status: 500 }
    );
  }
}
