import { allowsBrowserMutation } from "../../../_lib/request-origin";
import { identityFingerprint, recordAcceptedIdentitySms } from "@/services/identity/otp-proof";
import { identityTargetAttested, pilotFingerprintKey, pilotUser } from "@/services/identity/pilot-config";
import { MelipayamakProvider } from "@/services/otp/melipayamak-provider";
import { randomInt } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { consumeRateLimit, RATE_LIMITS } from "@/core/security/rateLimiter";
import { otpService } from "@/services/otp/otp-service";
import { createOtpChallenge, invalidateActiveOtpChallenges } from "@/services/otp/otp-challenge-service";
import { normalizeIranianMobile } from "@/services/otp/otp-phone";
import { pool } from "@/db";
import { ensureAuthSchema } from "@/db/ensure-auth-schema";
import { isAccountUsable } from "@/core/security/accountStatus";
import { signedAuthCall } from "@/services/auth/signed-auth-db";
import { lookupAccountStateByPhone } from "@/services/auth/preauth-account";
import { isProductionRuntime } from "@/core/dev/devMode";
import {
  AUTH_ENTRIES,
  isAuthEntryKey,
  isPasswordEntry,
  type AuthEntryKey,
} from "@/core/auth/entries";
import { extractIp } from "@/core/utils/userAgent";

const GENERIC_OK = {
  success: true,
  message: "اگر این شماره مجاز باشد، کد تایید ارسال می‌شود",
  data: { expiresIn: 120 },
};

export async function POST(req: NextRequest) {
  try {
    if (!allowsBrowserMutation(req)) {
      return NextResponse.json({ error: "ORIGIN_FORBIDDEN", message: "origin درخواست مجاز نیست" }, { status: 403 });
    }
    const body = await req.json().catch(() => ({}));

    // ── Credential separation ──────────────────────────────────────────────
    // Staff entries issue no SMS codes at all: their credential is a username
    // + password. Refused before any challenge/SMS work is done.
    const rawEntry = (body as { entry?: unknown }).entry;
    if (rawEntry !== undefined && rawEntry !== null && !isAuthEntryKey(rawEntry)) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "ورودی ورود معتبر نیست" },
        { status: 400 }
      );
    }
    if (isPasswordEntry(isAuthEntryKey(rawEntry) ? rawEntry : "public")) {
      return NextResponse.json(
        {
          error: "PASSWORD_LOGIN_REQUIRED",
          message: "ورود کارکنان فقط با نام کاربری و رمز عبور سازمانی انجام می‌شود",
          loginPath: AUTH_ENTRIES[rawEntry as AuthEntryKey].path,
        },
        { status: 403 }
      );
    }

    const normalizedPhone = normalizeIranianMobile(String((body as { phone?: string }).phone ?? ""));

    if (!normalizedPhone) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "شماره موبایل معتبر نیست" },
        { status: 400 }
      );
    }

    const ip = extractIp(req.headers) || "unknown";
    const limit = await consumeRateLimit(
      `otp:${normalizedPhone}:${ip}`,
      RATE_LIMITS.otpRequest.max,
      RATE_LIMITS.otpRequest.windowMs
    );
    if (!limit.allowed) {
      return NextResponse.json(
        {
          error: "RATE_LIMITED",
          message: `تعداد درخواست‌های شما بیش از حد مجاز است. لطفا ${limit.retryAfterSeconds} ثانیه صبر کنید.`,
        },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
      );
    }

    await ensureAuthSchema();
    // Pre-authentication account resolution. `users` is row-level secured
    // (0102), so this read goes through the signed, transaction-bound definer
    // function (0103) — never through an unscoped direct query.
    const existingUser = await lookupAccountStateByPhone(normalizedPhone);

    // Enumeration-safe: blocked / deleted / suspended accounts get the same
    // 200 as everyone else, but no SMS and no usable challenge.
    if (existingUser && !isAccountUsable(existingUser)) {
      return NextResponse.json(GENERIC_OK);
    }

    // Always a fresh cryptographically random code. There is deliberately no
    // fixed/test code and no per-phone exception — the challenge is stored as
    // a digest, never plaintext, and the code only travels to the user's phone.
    const generatedCode = String(randomInt(100000, 1000000));

    const purpose = (body as { register?: boolean }).register === true ? "register" : "login";

    const challenge = await createOtpChallenge({
      phone: normalizedPhone,
      code: generatedCode,
      purpose,
    });

    // Persist a pending user row so registration can complete, but NEVER store
    // the plaintext OTP on the users table. The phone is not verified yet, so
    // no RLS identity is entered; the inert row is written through the purpose-
    // bound signed definer function instead.
    if (!existingUser) {
      const pendingId = `pending_${Date.now()}_${randomInt(1_000_000, 9_999_999)}`;
      await signedAuthCall(
        (xid, nonce) => `karixo.auth.pending_account.v1|${xid}|${nonce}|${pendingId}|${normalizedPhone}`,
        (xid, nonce, signature) => sql`SELECT public.karixo_auth_pending_account_create(${pendingId},${normalizedPhone},${xid}::bigint,${nonce}::uuid,${signature})`,
      );
    }

    const pilotLogin = existingUser && pilotUser(process.env,existingUser.id,existingUser.role);
    const key = pilotLogin && pilotFingerprintKey(process.env);
    if (pilotLogin && (!key || !isProductionRuntime() || process.env.NODE_ENV!=="production" || process.env.OTP_PROVIDER!=="melipayamak" || process.env.NODE_TLS_REJECT_UNAUTHORIZED==="0" || process.env.IDENTITY_STAGING_OTP_CONFIRMATION!=="owner-approved-fixtures-only" || !(process.env.IDENTITY_STAGING_OTP_PHONE_HMACS??"").split(",").some((digest)=>digest.trim()===identityFingerprint(key,"phone",normalizedPhone)) || !(await identityTargetAttested(process.env)))) {
      await invalidateActiveOtpChallenges({phone:normalizedPhone,purpose});
      return NextResponse.json(GENERIC_OK);
    }
    const result = pilotLogin ? await new MelipayamakProvider().sendOTP(normalizedPhone,generatedCode,true) : await otpService.sendOTP(normalizedPhone, generatedCode);
    if (result.success && pilotLogin) {
      await recordAcceptedIdentitySms(pool,challenge.id);
    }
    if (!result.success) {
      await invalidateActiveOtpChallenges({ phone: normalizedPhone, purpose });
      return NextResponse.json(
        {
          error: "SMS_SEND_FAILED",
          message: result.message || "ارسال پیامک با خطا مواجه شد؛ لطفا دوباره تلاش کنید",
        },
        { status: 502 }
      );
    }

    // The challenge code never appears in any response — not even in a
    // development runtime. The SMS channel is the only way the user learns it.
    return NextResponse.json({ ...GENERIC_OK });
  } catch (err) {
    console.error(
      "[otp/request] failed:",
      err instanceof Error ? `${err.name}: ${err.message}` : err
    );
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "خطا در ارسال کد تایید" },
      { status: 500 }
    );
  }
}
