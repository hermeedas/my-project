import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { consumeRateLimit, RATE_LIMITS } from "@/core/security/rateLimiter";
import { db } from "@/db";
import { users } from "@/db/schema";
import { requireCallerUser } from "../../../_lib/slice";
import { logActivity } from "../../../_lib/activity";
import { generateRecoveryCodes, countActiveRecoveryCodes } from "@/services/otp/recovery-codes";
import { isStaffRole } from "@/services/otp/totp";

// ─── RECOVERY CODE GENERATION (P10) ────────────────────────────────────────
// Authenticated user generates a fresh set of single-use backup codes. The
// plaintext codes are returned exactly once (the only time they exist); only
// HMAC digests are stored. Rotating revokes any outstanding set. Rate-limited
// per user (3 / 10 min) and audit-logged.

const RECOVERY_CODES_ENABLED = !["false", "0", "no"].includes(
  String(process.env.RECOVERY_CODES_ENABLED ?? "true").toLowerCase()
);

export async function POST(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  if (!RECOVERY_CODES_ENABLED) {
    return NextResponse.json(
      { error: "DISABLED", message: "کدهای بازیابی فعلاً غیرفعال هستند" },
      { status: 403 }
    );
  }

  const limit = await consumeRateLimit(
    `recovery-generate:${auth.callerUser.user.id}`,
    RATE_LIMITS.recoveryGenerate.max,
    RATE_LIMITS.recoveryGenerate.windowMs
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

  const codes = await generateRecoveryCodes(auth.callerUser.user.id);
  const activeCount = await countActiveRecoveryCodes(auth.callerUser.user.id);

  await logActivity({
    userId: auth.callerUser.user.id,
    action: "recovery_codes_generated",
    entityType: "auth",
    metadata: { count: codes.length, staffRole: isStaffRole(auth.callerUser.user.role) },
  });

  return NextResponse.json({
    success: true,
    message: "کدهای بازیابی ساخته شدند — آن‌ها را همین حالا در جای امنی ذخیره کنید",
    data: {
      codes,
      activeCount,
      // The codes are single-use and rotate the previous set.
      note: "این کدها فقط یک‌بار نمایش داده می‌شوند و هر کد فقط یک‌بار قابل استفاده است.",
    },
  });
}

// GET: how many usable codes remain (never the codes themselves).
export async function GET(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  const activeCount = await countActiveRecoveryCodes(auth.callerUser.user.id);
  return NextResponse.json({ success: true, data: { activeCount } });
}
