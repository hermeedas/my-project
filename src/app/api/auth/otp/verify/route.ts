import { allowsBrowserMutation } from "../../../_lib/request-origin";
import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { consumeRateLimit, RATE_LIMITS } from "@/core/security/rateLimiter";
import { db } from "@/db";
import { users } from "@/db/schema";
import { recordPilotOtpProof } from "@/services/identity/otp-proof";
import { ensureAuthSchema } from "@/db/ensure-auth-schema";
import { enterRlsUserIdentity } from "@/db/rls-identity";
import { lookupAccountStateByPhone } from "@/services/auth/preauth-account";
import { createSession, sessionCookieOptions, SESSION_COOKIE } from "../../../_lib/session-manager";
import { logActivity } from "../../../_lib/activity";
import { createSpecialistProfileForUser } from "../../../_lib/slice";
import { verifyOtpChallenge } from "@/services/otp/otp-challenge-service";
import { normalizeIranianMobile } from "@/services/otp/otp-phone";
import { requireStaffTotp } from "@/services/otp/totp";
import { CURRENT_TERMS_VERSION } from "@/core/legal/terms";
import { isAccountUsable, isStaffRole } from "@/core/security/accountStatus";
import {
  resolveAuthRedirectPath,
  resolveSpecialistOnboardingComplete,
} from "../../../_lib/auth-redirect";
import {
  AUTH_ENTRIES,
  PUBLIC_ENTRY_PATH,
  entryAllowsRole,
  isAuthEntryKey,
  isPasswordEntry,
  isStaffEntry,
  loginPathForRole,
  type AuthEntryKey,
} from "@/core/auth/entries";
import { extractIp } from "@/core/utils/userAgent";

const ALLOWED_REGISTER_ROLES = ["client", "specialist"] as const;
const authUserProjection = {
  id: users.id,
  phone: users.phone,
  firstName: users.firstName,
  lastName: users.lastName,
  role: users.role,
  isActive: users.isActive,
  isVerified: users.isVerified,
  deletedAt: users.deletedAt,
  suspendedAt: users.suspendedAt,
  acceptedTerms: users.acceptedTerms,
  termsVersion: users.termsVersion,
};

const INVALID_OTP = {
  error: "INVALID_OTP",
  message: "کد تایید نامعتبر یا منقضی شده است",
};

export async function POST(req: NextRequest) {
  try {
    if (!allowsBrowserMutation(req)) {
      return NextResponse.json({ error: "ORIGIN_FORBIDDEN", message: "origin درخواست مجاز نیست" }, { status: 403 });
    }
    const body = await req.json();
    const { phone, code, totp, next } = body as {
      phone: string;
      code: string;
      totp?: string;
      entry?: string;
      register?: boolean;
      firstName?: string;
      lastName?: string;
      role?: string;
      acceptedTerms?: boolean;
      termsVersion?: string;
      next?: string | null;
    };

    // ── Which login screen is this? ────────────────────────────────────────
    // Every login screen is a separate entry with its own audience. The entry
    // is decided by the SERVER from an explicit key — never inferred from the
    // phone, the client role or localStorage. Missing → public entry.
    const rawEntry = (body as { entry?: unknown }).entry;
    if (rawEntry !== undefined && rawEntry !== null && !isAuthEntryKey(rawEntry)) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "ورودی ورود معتبر نیست" },
        { status: 400 }
      );
    }
    const entry: AuthEntryKey = isAuthEntryKey(rawEntry) ? rawEntry : "public";

    // ── Credential separation ──────────────────────────────────────────────
    // Organizational entries authenticate with username + password only. A
    // phone code is refused here — BEFORE the challenge is touched — so an SMS
    // can never be turned into a staff session, even by a direct API call.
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

    // Accounts are only ever created through the public entry. Rejected before
    // the challenge is touched, so a staff entry can never mint an identity and
    // never consumes a legitimate OTP.
    if (isStaffEntry(entry) && (body as { register?: boolean }).register === true) {
      return NextResponse.json(
        {
          error: "WRONG_ENTRY",
          message: "این ورودی مخصوص کارکنان است و امکان ثبت‌نام ندارد",
          loginPath: PUBLIC_ENTRY_PATH,
        },
        { status: 403 }
      );
    }

    if (!phone || !code) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "شماره موبایل و کد تایید الزامی است" },
        { status: 400 }
      );
    }

    const cleanedPhone = normalizeIranianMobile(phone);
    if (!cleanedPhone) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "شماره موبایل معتبر نیست" },
        { status: 400 }
      );
    }

    const ip = extractIp(req.headers) || "unknown";
    const limit = await consumeRateLimit(
      `otp-verify:${cleanedPhone}:${ip}`,
      RATE_LIMITS.otpVerify.max,
      RATE_LIMITS.otpVerify.windowMs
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

    await ensureAuthSchema();

    const purpose = body.register === true ? "register" : "login";
    const challengeResult = await verifyOtpChallenge({
      phone: cleanedPhone,
      code: String(code).trim(),
      purpose,
    });

    if (!challengeResult.valid) {
      if (challengeResult.reason === "locked") {
        const retryAfterSec = Math.ceil((challengeResult.retryAfterMs ?? 30000) / 1000);
        return NextResponse.json(
          {
            error: "OTP_LOCKED",
            message: `به دلیل تلاش‌های ناموفق، لطفا ${retryAfterSec} ثانیه صبر کنید`,
            retryAfterSeconds: retryAfterSec,
          },
          { status: 429, headers: { "Retry-After": String(retryAfterSec) } }
        );
      }
      if (challengeResult.reason === "max_attempts") {
        return NextResponse.json(
          {
            error: "OTP_MAX_ATTEMPTS",
            message: "تعداد تلاش‌های مجاز تمام شد. لطفا کد جدید دریافت کنید",
          },
          { status: 429 }
        );
      }
      await logActivity({
        // Anonymous pre-session marker: the account is not resolved (or not
        // usable) at this point. The old "unknown" sentinel could never pass
        // the FK to users.id, so these rows were always lost (fixed in 0105).
        userId: null,
        action: "login_failed",
        entityType: "auth",
        metadata: { phone: cleanedPhone, reason: challengeResult.reason ?? "invalid_otp" },
      });
      return NextResponse.json(INVALID_OTP, { status: 400 });
    }

    // Pre-authentication resolution: `users` is row-level secured (0102) and
    // no session exists yet, so the account is resolved through the signed,
    // transaction-bound definer function (0103) — never an unscoped query.
    const otpUser = await lookupAccountStateByPhone(cleanedPhone);
    const isExplicitRegistration = body.register === true;

    if (otpUser && !isAccountUsable(otpUser)) {
      return NextResponse.json(INVALID_OTP, { status: 400 });
    }

    // The OTP challenge for this phone was verified server-side and the
    // account row was resolved server-side. From here the request acts for
    // exactly that one account; the identity scope makes every later read and
    // write fail closed at the database unless it belongs to this subject.
    // Body/header-supplied ids are never read.
    if (otpUser) {
      enterRlsUserIdentity({ kind: "user", subject: otpUser.id });
    }

    // ── Entry / role separation for an EXISTING identity ───────────────────
    // The public registration form may finish an unfinished public sign-up,
    // but it must never rewrite an organizational identity: doing so would let
    // a phone code replace a staff/super-admin role with the requested one
    // before the entry check runs. Verified here (after OTP verification, so
    // this cannot be used to discover staff numbers) and BEFORE any write, so
    // a refused attempt leaves the row exactly as it was.
    if (isExplicitRegistration && otpUser && isStaffRole(otpUser.role)) {
      await logActivity({
        userId: otpUser.id,
        action: "register_wrong_entry",
        entityType: "auth",
        metadata: { phone: cleanedPhone, entry, role: otpUser.role },
      });
      return NextResponse.json(
        {
          error: "WRONG_ENTRY",
          message: "این شماره متعلق به حساب سازمانی است؛ ثبت‌نام عمومی برای آن مجاز نیست",
          loginPath: loginPathForRole(otpUser.role),
        },
        { status: 403 }
      );
    }

    if (otpUser) {
      await db
        .update(users)
        .set({ phoneVerifiedAt: new Date(), updatedAt: new Date() })
        .where(eq(users.id, otpUser.id));
    }

    const existingUser = otpUser;
    const hadRealAccount = !!existingUser?.isVerified;

    if (isExplicitRegistration) {
      if (existingUser?.isVerified) {
        return NextResponse.json(
          { error: "ALREADY_REGISTERED", message: "این شماره قبلاً ثبت‌نام شده است؛ لطفاً وارد شوید" },
          { status: 409 }
        );
      }
      if (!body.firstName?.trim() || !body.lastName?.trim()) {
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "نام و نام خانوادگی الزامی است" },
          { status: 400 }
        );
      }
      if (body.role && !ALLOWED_REGISTER_ROLES.includes(body.role as never)) {
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "نقش انتخاب‌شده معتبر نیست" },
          { status: 400 }
        );
      }
      if (body.acceptedTerms !== true) {
        return NextResponse.json(
          {
            error: "TERMS_NOT_ACCEPTED",
            message: "برای ثبت‌نام باید شرایط و ضوابط کاریکسو را بپذیرید",
          },
          { status: 400 }
        );
      }
      if (body.termsVersion !== CURRENT_TERMS_VERSION) {
        return NextResponse.json(
          {
            error: "TERMS_VERSION_MISMATCH",
            message: `نسخه شرایط و ضوابط معتبر نیست. لطفا نسخه ${CURRENT_TERMS_VERSION} را بپذیرید`,
            currentVersion: CURRENT_TERMS_VERSION,
          },
          { status: 400 }
        );
      }
    }

    let user = existingUser;

    if (!user) {
      if (!isExplicitRegistration) {
        return NextResponse.json(
          { error: "REGISTRATION_REQUIRED", message: "این شماره هنوز ثبت‌نام نشده است؛ لطفاً ابتدا ثبت‌نام کنید" },
          { status: 409 }
        );
      }

      const firstName = body.firstName!.trim().slice(0, 100);
      const lastName = body.lastName!.trim().slice(0, 100);
      const requestedRole = body.role as typeof users.$inferInsert.role;
      const role =
        requestedRole && ALLOWED_REGISTER_ROLES.includes(requestedRole as never)
          ? requestedRole
          : "client";

      const now = new Date();
      const newUserId = `usr_${Date.now()}`;
      // Server-generated subject of the account being created under the
      // just-verified OTP. Entering its scope before the INSERT keeps the
      // registration write identity-bound (0102 policy: the new row's id must
      // equal the transaction subject or be a staff write).
      enterRlsUserIdentity({ kind: "user", subject: newUserId });
      await db
        .insert(users)
        .values({
          id: newUserId,
          phone: cleanedPhone,
          firstName,
          lastName,
          role,
          isActive: true,
          isVerified: true,
          acceptedTerms: true,
          termsVersion: CURRENT_TERMS_VERSION,
          termsAcceptedAt: now,
          phoneVerifiedAt: now,
        })
        .onConflictDoNothing();

      [user] = await db.select(authUserProjection).from(users).where(eq(users.phone, cleanedPhone)).limit(1);
    } else if (!user.isVerified) {
      if (!isExplicitRegistration) {
        return NextResponse.json(
          { error: "REGISTRATION_REQUIRED", message: "این شماره هنوز ثبت‌نام نشده است؛ لطفاً ابتدا ثبت‌نام کنید" },
          { status: 409 }
        );
      }
      await db
        .update(users)
        .set({
          firstName: body.firstName!.trim().slice(0, 100),
          lastName: body.lastName!.trim().slice(0, 100),
          role: (body.role as typeof users.$inferInsert.role) || "client",
          isVerified: true,
          acceptedTerms: true,
          termsVersion: CURRENT_TERMS_VERSION,
          termsAcceptedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id));
      [user] = await db.select(authUserProjection).from(users).where(eq(users.id, user.id)).limit(1);
    } else if (body.acceptedTerms === true && body.termsVersion === CURRENT_TERMS_VERSION) {
      if (!user.acceptedTerms || user.termsVersion !== CURRENT_TERMS_VERSION) {
        await db
          .update(users)
          .set({
            acceptedTerms: true,
            termsVersion: CURRENT_TERMS_VERSION,
            termsAcceptedAt: new Date(),
            updatedAt: new Date(),
            ...(body.firstName?.trim() ? { firstName: body.firstName.trim().slice(0, 100) } : {}),
            ...(body.lastName?.trim() ? { lastName: body.lastName.trim().slice(0, 100) } : {}),
          })
          .where(eq(users.id, user.id));
        [user] = await db.select(authUserProjection).from(users).where(eq(users.id, user.id)).limit(1);
      }
    }

    if (!user) {
      return NextResponse.json(
        { error: "USER_CREATION_FAILED", message: "خطا در ایجاد حساب کاربری" },
        { status: 500 }
      );
    }

    if (!isAccountUsable(user)) {
      return NextResponse.json(INVALID_OTP, { status: 400 });
    }

    // ── Entry / role separation ────────────────────────────────────────────
    // Runs AFTER the OTP has been verified, so it can never be used to probe
    // which phone numbers belong to staff. A staff account may only obtain a
    // session from a staff entry, and a client/specialist only from the public
    // entry. The response carries the correct login path so the UI can move
    // the (already phone-verified) person to the right screen.
    if (!entryAllowsRole(entry, user.role)) {
      await logActivity({
        userId: user.id,
        action: "login_wrong_entry",
        entityType: "auth",
        metadata: { phone: cleanedPhone, entry, role: user.role },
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

    if (user.role === "specialist") {
      await createSpecialistProfileForUser(user.id);
    }

    // P10: staff TOTP gate — an ENROLLED staff member must present a valid
    // TOTP code even after a correct OTP (fail-closed, no OTP-only fallback).
    // STAFF_TOTP_REQUIRED additionally blocks un-enrolled staff. The gate
    // runs AFTER the OTP is verified so the second factor is truly second.
    const totpGate = await requireStaffTotp(user, totp);
    if (!totpGate.allowed) {
      return NextResponse.json(
        {
          error: "TOTP_REQUIRED",
          reason: totpGate.reason,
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
    await recordPilotOtpProof({ userId: user.id, role: user.role, phone: cleanedPhone, token, challengeId: challengeResult.challengeId });

    await db
      .update(users)
      .set({ lastLoginAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, user.id));

    await logActivity({
      userId: user.id,
      action: hadRealAccount ? "login_success" : "register_success",
      entityType: "auth",
      metadata: {
        phone: cleanedPhone,
        isNewUser: !hadRealAccount,
        termsVersion: user.termsVersion,
        acceptedTerms: user.acceptedTerms,
      },
    });

    // ── Authoritative destination ──────────────────────────────────────────
    // The session row + cookie ALREADY exist at this point. The server resolves
    // the redirect, never the client. A `?next=` value is only honoured when the
    // role is allowed to enter that path; otherwise the role home wins.
    const specialistOnboardingComplete =
      user.role === "specialist"
        ? await resolveSpecialistOnboardingComplete(user.id)
        : undefined;
    const redirectPath = resolveAuthRedirectPath({
      role: user.role as never,
      requestedPath: next,
      isRegistration: isExplicitRegistration || !hadRealAccount,
      specialistOnboardingComplete,
    });

    const response = NextResponse.json({
      success: true,
      message: hadRealAccount ? "ورود موفقیت‌آمیز بود" : "ثبت‌نام با موفقیت انجام شد",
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
    console.error("[otp/verify] error", err instanceof Error ? `${err.name}: ${err.message}` : err);
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "خطا در تایید کد" },
      { status: 500 }
    );
  }
}
