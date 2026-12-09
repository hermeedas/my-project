import { NextRequest, NextResponse } from "next/server";
import { verifyRegistrationResponse } from "@simplewebauthn/server";
import { consumeRateLimit, RATE_LIMITS } from "@/core/security/rateLimiter";
import { requireCallerUser } from "@/app/api/_lib/slice";
import { logActivity } from "@/app/api/_lib/activity";
import {
  consumeWebAuthnChallenge,
  isWebAuthnBase64UrlId,
  isWebAuthnEligibleRole,
  saveWebAuthnCredential,
} from "@/services/webauthn/webauthn-service";
import { rpConfigForRequest } from "@/app/api/_lib/webauthn-rp";
import { extractIp } from "@/core/utils/userAgent";

// ─── PASSKEY REGISTRATION VERIFY (Phase 5) ────────────────────────────────
// Authenticated admin/super_admin completes the browser registration ceremony.
// The server validates origin/rpID/challenge via SimpleWebAuthn and persists
// ONLY the public key material.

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
    `webauthn-verify:${auth.callerUser.user.id}:${ip}`,
    RATE_LIMITS.webauthnVerify.max,
    RATE_LIMITS.webauthnVerify.windowMs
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
    const body = await req.json().catch(() => ({}));
    const response = body.response;
    const name = typeof body.name === "string" ? body.name : "";
    if (!response || typeof response.id !== "string" || !isWebAuthnBase64UrlId(response.id) || typeof response.response !== "object") {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "پاسخ کلید عبور معتبر نیست" },
        { status: 400 }
      );
    }

    const rp = rpConfigForRequest(req);
    const user = auth.callerUser.user;

    const verified = await verifyRegistrationResponse({
      response,
      // The raw challenge is only known inside SimpleWebAuthn's parse of the
      // clientDataJSON. The predicate atomically consumes the matching stored
      // challenge (hash lookup) so a replay can never succeed.
      expectedChallenge: async (challenge) =>
        !!await consumeWebAuthnChallenge({
          challenge,
          purpose: "register",
          userId: user.id,
        }),
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpID,
      requireUserPresence: true,
      requireUserVerification: true,
    });

    if (!verified.verified || !verified.registrationInfo) {
      return NextResponse.json(
        { error: "INVALID_CREDENTIAL", message: "اعتبارسنجی کلید عبور ناموفق بود" },
        { status: 400 }
      );
    }

    const info = verified.registrationInfo;
    // Only public key material is persisted. id is the opaque credential id;
    // the private key and biometric data never leave the authenticator.
    await saveWebAuthnCredential({
      credential: info.credential,
      userId: user.id,
      deviceType: info.credentialDeviceType,
      backedUp: info.credentialBackedUp,
      name,
    });

    await logActivity({
      userId: user.id,
      action: "webauthn_credential_registered",
      entityType: "auth",
      metadata: { role: user.role, deviceType: info.credentialDeviceType, backedUp: info.credentialBackedUp },
    });

    return NextResponse.json({
      success: true,
      message: "کلید عبور با موفقیت ثبت شد",
      data: { credentialId: info.credential.id },
    });
  } catch (err) {
    console.error(
      "[webauthn/register/verify] error",
      err instanceof Error ? `${err.name}: ${err.message}` : err
    );
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "خطا در ثبت کلید عبور" },
      { status: 500 }
    );
  }
}
