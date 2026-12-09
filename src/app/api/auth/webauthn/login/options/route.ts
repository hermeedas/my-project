import { allowsBrowserMutation } from "@/app/api/_lib/request-origin";
import { NextRequest, NextResponse } from "next/server";
import { generateAuthenticationOptions } from "@simplewebauthn/server";
import { consumeRateLimit, RATE_LIMITS } from "@/core/security/rateLimiter";
import {
  createWebAuthnChallenge,
  isPasskeyLoginEnabled,
  webAuthnChallengeBytes,
  WEB_AUTHN_CHALLENGE_TTL_MS,
} from "@/services/webauthn/webauthn-service";
import { rpConfigForRequest } from "@/app/api/_lib/webauthn-rp";
import {
  PUBLIC_ENTRY_PATH,
  isAuthEntryKey,
  isStaffEntry,
  type AuthEntryKey,
} from "@/core/auth/entries";
import { extractIp } from "@/core/utils/userAgent";

// ─── PASSKEY LOGIN OPTIONS (Phase 5) ───────────────────────────────────────
// Unauthenticated. Issues a discoverable-credential authentication challenge
// WITHOUT requiring a phone. The challenge is unbound because the server does
// not know which passkey the user owns; it is bound on verify by looking up
// the credential id from the assertion.
//
// Passkeys are a STAFF credential (WEB_AUTHN_STAFF_ROLES), so a challenge is
// only issued to a staff auth entry. The public /login screen never offers
// this flow and therefore never reaches this endpoint.

export async function POST(req: NextRequest) {
  if (!allowsBrowserMutation(req)) {
    return NextResponse.json({ error: "ORIGIN_FORBIDDEN", message: "origin درخواست مجاز نیست" }, { status: 403 });
  }
  // Organizational login is username + password. A passkey can only start a
  // session when the deployment opts in explicitly; by default this endpoint
  // is a closed door rather than a password bypass.
  if (!isPasskeyLoginEnabled()) {
    return NextResponse.json(
      {
        error: "PASSWORD_LOGIN_REQUIRED",
        message: "ورود کارکنان فقط با نام کاربری و رمز عبور سازمانی انجام می‌شود",
        loginPath: "/admin/login",
      },
      { status: 403 }
    );
  }

  const body = await req.json().catch(() => ({}));
  const rawEntry = (body as { entry?: unknown }).entry;
  const entry: AuthEntryKey = isAuthEntryKey(rawEntry) ? rawEntry : "public";
  if (!isStaffEntry(entry)) {
    return NextResponse.json(
      {
        error: "WRONG_ENTRY",
        message: "ورود با کلید عبور فقط از ورودی کارکنان امکان‌پذیر است",
        loginPath: PUBLIC_ENTRY_PATH,
      },
      { status: 403 }
    );
  }

  const ip = extractIp(req.headers) || "unknown";
  const limit = await consumeRateLimit(
    `webauthn-login-options:${ip}`,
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
    const rp = rpConfigForRequest(req);
    const challenge = await createWebAuthnChallenge({ purpose: "login" });

    const options = await generateAuthenticationOptions({
      rpID: rp.rpID,
      challenge: webAuthnChallengeBytes(challenge),
      timeout: WEB_AUTHN_CHALLENGE_TTL_MS,
      userVerification: "required",
    });

    return NextResponse.json({
      success: true,
      message: "آماده ورود با کلید عبور",
      data: { options, rpID: rp.rpID },
    });
  } catch (err) {
    console.error(
      "[webauthn/login/options] error",
      err instanceof Error ? `${err.name}: ${err.message}` : err
    );
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "خطا در آماده‌سازی ورود با کلید عبور" },
      { status: 500 }
    );
  }
}
