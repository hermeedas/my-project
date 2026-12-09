import { stepUpAccountLimit, stepUpBinding } from "../../_intent";
import { NextRequest, NextResponse } from "next/server";
import { verifyAuthenticationResponse } from "@simplewebauthn/server";
import { consumeRateLimit, RATE_LIMITS } from "@/core/security/rateLimiter";
import { requireCallerUser } from "@/app/api/_lib/slice";
import { rpConfigForRequest } from "@/app/api/_lib/webauthn-rp";
import {
  consumeWebAuthnChallenge,
  findWebAuthnCredential,
  isWebAuthnBase64UrlId,
  isWebAuthnEligibleRole,
  shouldAcceptWebAuthnCounter,
  toSimpleWebAuthnCredential,
  updateWebAuthnCredentialCounter,
} from "@/services/webauthn/webauthn-service";
import { recordBoundStepUp, passkeyStepUpBinding } from "@/services/auth/step-up-service";
import { logActivity } from "@/app/api/_lib/activity";
import { extractIp } from "@/core/utils/userAgent";

// ─── STEP-UP PASSKEY VERIFY (Phase 7) ──────────────────────────────────────
// Authenticated caller completes a fresh passkey assertion. The challenge was
// user-bound and purpose `stepup`; the credential lookup is ownership-obligated
// so another user's passkey cannot grant this user an assurance record.

export async function POST(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  const user = auth.callerUser.user;
  if (!isWebAuthnEligibleRole(user.role)) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "برای این نقش از کد امنیتی (TOTP) برای احراز مجدد استفاده کنید" },
      { status: 403 }
    );
  }

  const accountLimit = await stepUpAccountLimit(req,"webauthn-verify",auth.callerUser.user.id,8);
  if (accountLimit) return accountLimit;
  const ip = extractIp(req.headers) || "unknown";
  const limit = await consumeRateLimit(
    `stepup-webauthn-verify:${user.id}:${ip}`,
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
    const body = (await req.json().catch(() => ({}))) ?? {};
    const bound = stepUpBinding(req,user,body);
    if (bound.response) return bound.response;
    const response = body.response;
    if (!response || typeof response.id !== "string" || !isWebAuthnBase64UrlId(response.id) || typeof response.response !== "object") {
      return NextResponse.json(
        { error: "INVALID_CREDENTIAL", message: "احراز مجدد ناموفق بود" },
        { status: 400 }
      );
    }

    const credentialRow = await findWebAuthnCredential(response.id);
    if (!credentialRow || credentialRow.userId !== user.id) {
      return NextResponse.json(
        { error: "INVALID_CREDENTIAL", message: "احراز مجدد ناموفق بود" },
        { status: 400 }
      );
    }

    const rp = rpConfigForRequest(req);
    const verified = await verifyAuthenticationResponse({
      response,
      expectedChallenge: async (challenge) =>
        !!await consumeWebAuthnChallenge({
          challenge,
          purpose: "stepup",
          userId: user.id,
          stepUpBinding: passkeyStepUpBinding(bound.actor.tokenHash,user.role,bound.intent),
        }),
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpID,
      credential: toSimpleWebAuthnCredential(credentialRow),
      requireUserVerification: true,
    });

    if (!verified.verified) {
      return NextResponse.json(
        { error: "INVALID_CREDENTIAL", message: "احراز مجدد ناموفق بود" },
        { status: 400 }
      );
    }

    const { newCounter, credentialBackedUp, credentialDeviceType } = verified.authenticationInfo;
    if (
      !shouldAcceptWebAuthnCounter(
        newCounter,
        credentialRow.counter,
        credentialRow.deviceType,
        credentialDeviceType,
        credentialBackedUp
      )
    ) {
      return NextResponse.json(
        { error: "INVALID_CREDENTIAL", message: "احراز مجدد ناموفق بود" },
        { status: 400 }
      );
    }

    await updateWebAuthnCredentialCounter(credentialRow.id, newCounter);
    if (!(await recordBoundStepUp(bound.actor,"webauthn",bound.intent))) return NextResponse.json({error:"SESSION_CHANGED"},{status:403});
    await logActivity({
      userId: user.id,
      action: "step_up_webauthn",
      entityType: "auth",
      metadata: { role: user.role },
    });

    return NextResponse.json({ success: true, message: "احراز مجدد با موفقیت انجام شد" });
  } catch (err) {
    console.error(
      "[stepup/webauthn/verify] error",
      err instanceof Error ? `${err.name}: ${err.message}` : err
    );
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "خطا در احراز مجدد" },
      { status: 500 }
    );
  }
}
