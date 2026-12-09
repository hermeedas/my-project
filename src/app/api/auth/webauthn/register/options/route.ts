import { NextRequest, NextResponse } from "next/server";
import { generateRegistrationOptions } from "@simplewebauthn/server";
import { consumeRateLimit, RATE_LIMITS } from "@/core/security/rateLimiter";
import { requireCallerUser } from "@/app/api/_lib/slice";
import {
  createWebAuthnChallenge,
  isWebAuthnEligibleRole,
  listWebAuthnCredentials,
  webAuthnChallengeBytes,
  WEB_AUTHN_CHALLENGE_TTL_MS,
} from "@/services/webauthn/webauthn-service";
import { rpConfigForRequest } from "@/app/api/_lib/webauthn-rp";
import { extractIp } from "@/core/utils/userAgent";

// ─── PASSKEY REGISTRATION OPTIONS (Phase 5) ────────────────────────────────
// Authenticated admin/super_admin only. Issues a server-generated, one-time,
// 5-minute challenge and returns the SimpleWebAuthn RegistrationOptionsJSON
// for the browser's `navigator.credentials.create()` ceremony.

export async function POST(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  if (!isWebAuthnEligibleRole(auth.callerUser.user.role)) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "کلید عبور فقط برای نقش‌های مدیر و مدیر ارشد است" },
      { status: 403 }
    );
  }

  const ip = extractIp(req.headers) || "unknown";
  const limit = await consumeRateLimit(
    `webauthn-register-options:${auth.callerUser.user.id}:${ip}`,
    RATE_LIMITS.webauthnRegisterOptions.max,
    RATE_LIMITS.webauthnRegisterOptions.windowMs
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

  try {
    const rp = rpConfigForRequest(req);
    const user = auth.callerUser.user;
    const existing = await listWebAuthnCredentials(user.id);

    // Create the challenge BEFORE generating options so the exact random
    // challenge is what we persist (only its SHA-256 digest).
    const challenge = await createWebAuthnChallenge({
      userId: user.id,
      purpose: "register",
    });

    const options = await generateRegistrationOptions({
      rpName: rp.rpName,
      rpID: rp.rpID,
      userName: user.phone,
      userID: new TextEncoder().encode(`karixo:${user.id}`),
      userDisplayName: `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || user.phone,
      challenge: webAuthnChallengeBytes(challenge),
      timeout: WEB_AUTHN_CHALLENGE_TTL_MS,
      attestationType: "none",
      excludeCredentials: existing.map((c) => ({
        id: c.id,
        transports: c.transports,
      })),
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "required",
      },
    });

    return NextResponse.json({
      success: true,
      message: "آماده ثبت کلید عبور",
      data: { options, rpID: rp.rpID },
    });
  } catch (err) {
    console.error(
      "[webauthn/register/options] error",
      err instanceof Error ? `${err.name}: ${err.message}` : err
    );
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "خطا در آماده‌سازی کلید عبور" },
      { status: 500 }
    );
  }
}
