import { pool } from "@/db";
import { identityTransaction } from "@/services/identity/transactions";
import { stepUpAccountLimit, stepUpBinding } from "../../_intent";
import { NextRequest, NextResponse } from "next/server";
import { consumeRateLimit, RATE_LIMITS } from "@/core/security/rateLimiter";
import { requireCallerUser } from "@/app/api/_lib/slice";
import { claimTotpStepUp, isTotpEnrolled } from "@/services/otp/totp";
import { recordBoundStepUp } from "@/services/auth/step-up-service";
import { logActivity } from "@/app/api/_lib/activity";
import { extractIp } from "@/core/utils/userAgent";

// ─── STEP-UP TOTP VERIFY (Phase 7) ─────────────────────────────────────────
// Authenticated staff confirms a valid TOTP code from their authenticator app
// and receives a server-side fresh assurance record. Rate-limited per user.

export async function POST(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  const user = auth.callerUser.user;
  const accountLimit = await stepUpAccountLimit(req,"totp-verify",auth.callerUser.user.id,8);
  if (accountLimit) return accountLimit;
  const ip = extractIp(req.headers) || "unknown";

  const limit = await consumeRateLimit(
    `stepup-totp-verify:${user.id}:${ip}`,
    RATE_LIMITS.totpVerify.max,
    RATE_LIMITS.totpVerify.windowMs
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
    const token = typeof body.token === "string" ? body.token.trim() : "";
    if (!token) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "کد امنیتی الزامی است" },
        { status: 400 }
      );
    }

    if (!(await isTotpEnrolled(user.id))) {
      return NextResponse.json(
        {
          error: "TOTP_ENROLLMENT_REQUIRED",
          message: "برای احراز مجدد ابتدا کد امنیتی (TOTP) را فعال کنید",
        },
        { status: 403 }
      );
    }

    const ok = await identityTransaction(pool, async (c) => {
      if (!(await claimTotpStepUp(c,user.id,token))) return false;
      return recordBoundStepUp(bound.actor,"totp",bound.intent,c);
    });
    if (!ok) {
      return NextResponse.json(
        { error: "INVALID_TOTP", message: "کد امنیتی نامعتبر است" },
        { status: 400 }
      );
    }

    await logActivity({
      userId: user.id,
      action: "step_up_totp",
      entityType: "auth",
      metadata: { role: user.role },
    });

    return NextResponse.json({ success: true, message: "احراز مجدد با موفقیت انجام شد" });
  } catch (err) {
    console.error(
      "[stepup/totp/verify] error",
      err instanceof Error ? `${err.name}: ${err.message}` : err
    );
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "خطا در احراز مجدد" },
      { status: 500 }
    );
  }
}
