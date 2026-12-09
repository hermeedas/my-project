import { NextRequest, NextResponse } from "next/server";
import { consumeRateLimit, RATE_LIMITS } from "@/core/security/rateLimiter";
import { requireCallerUser } from "../../../_lib/slice";
import { logActivity } from "../../../_lib/activity";
import { verifyTotpCode } from "@/services/otp/totp";

// ─── STAFF TOTP VERIFY (P10) ───────────────────────────────────────────────
// Confirms a TOTP code for the authenticated user. For a PENDING enrollment
// this ACTIVATES it (sets enabled_at). Also usable as a live "test my code"
// for an already-enrolled user. Rate-limited (5 / 2 min) per user.

export async function POST(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  const limit = await consumeRateLimit(
    `totp-verify:${auth.callerUser.user.id}`,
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

  const body = await req.json().catch(() => ({}));
  const token = String(body.token ?? "").trim();
  if (!token) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "کد احراز دومرحله‌ای الزامی است" },
      { status: 400 }
    );
  }

  const ok = await verifyTotpCode(auth.callerUser.user.id, token);
  if (!ok) {
    return NextResponse.json(
      { error: "INVALID_TOTP", message: "کد احراز دومرحله‌ای نامعتبر است" },
      { status: 400 }
    );
  }

  await logActivity({
    userId: auth.callerUser.user.id,
    action: "totp_verified",
    entityType: "auth",
    metadata: { role: auth.callerUser.user.role },
  });

  return NextResponse.json({ success: true, message: "احراز دومرحله‌ای فعال شد" });
}
