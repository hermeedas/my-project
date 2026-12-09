import { passkeyStepUpBinding } from "@/services/auth/step-up-service";
import { stepUpAccountLimit, stepUpBinding } from "../../_intent";
import { NextRequest, NextResponse } from "next/server";
import { generateAuthenticationOptions } from "@simplewebauthn/server";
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

// ─── STEP-UP PASSKEY OPTIONS (Phase 7) ─────────────────────────────────────
// Authenticated member requests a challenge bound to their OWN user id so a
// fresh step-up assertion can only come from a credential they registered.

export async function POST(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  if (!isWebAuthnEligibleRole(auth.callerUser.user.role)) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "برای این نقش از کد امنیتی (TOTP) برای احراز مجدد استفاده کنید" },
      { status: 403 }
    );
  }

  const accountLimit = await stepUpAccountLimit(req,"webauthn-options",auth.callerUser.user.id,12);
  if (accountLimit) return accountLimit;
  const ip = extractIp(req.headers) || "unknown";
  const limit = await consumeRateLimit(
    `stepup-webauthn-options:${auth.callerUser.user.id}:${ip}`,
    RATE_LIMITS.webauthnLoginOptions.max,
    RATE_LIMITS.webauthnLoginOptions.windowMs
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
    const user = auth.callerUser.user;
    const body = await req.json().catch(() => ({}));
    const bound = stepUpBinding(req,user,body ?? {});
    if (bound.response) return bound.response;
    const creds = await listWebAuthnCredentials(user.id);
    if (creds.length === 0) {
      return NextResponse.json(
        { error: "NO_CREDENTIALS", message: "کلید عبوری برای این حساب ثبت نشده است" },
        { status: 403 }
      );
    }

    const rp = rpConfigForRequest(req);
    const challenge = await createWebAuthnChallenge({ userId: user.id, purpose: "stepup", stepUpBinding: passkeyStepUpBinding(bound.actor.tokenHash,user.role,bound.intent) });
    const options = await generateAuthenticationOptions({
      rpID: rp.rpID,
      challenge: webAuthnChallengeBytes(challenge),
      timeout: WEB_AUTHN_CHALLENGE_TTL_MS,
      userVerification: "required",
      allowCredentials: creds.map((c) => ({
        id: c.id,
        transports: c.transports,
      })),
    });

    return NextResponse.json({ success: true, data: { options, rpID: rp.rpID } });
  } catch (err) {
    console.error(
      "[stepup/webauthn/options] error",
      err instanceof Error ? `${err.name}: ${err.message}` : err
    );
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "خطا در آماده‌سازی احراز مجدد" },
      { status: 500 }
    );
  }
}
