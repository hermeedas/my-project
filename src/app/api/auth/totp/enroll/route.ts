import { NextRequest, NextResponse } from "next/server";
import { requireCallerUser } from "../../../_lib/slice";
import { logActivity } from "../../../_lib/activity";
import { enrollTotp, isTotpEnrolled, isStaffRole } from "@/services/otp/totp";

// ─── STAFF TOTP ENROLLMENT (P10) ───────────────────────────────────────────
// Authenticated STAFF user starts TOTP enrollment. Returns the plaintext
// secret + otpauth URL exactly once; the row stays pending until the first
// valid code is verified (POST /api/auth/totp/verify). Enrolled users cannot
// re-enroll without going through the (audit-logged) reset path.

export async function POST(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  if (!isStaffRole(auth.callerUser.user.role)) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "احراز دومرحله‌ای مخصوص نقش‌های کارمندی است" },
      { status: 403 }
    );
  }

  if (await isTotpEnrolled(auth.callerUser.user.id)) {
    return NextResponse.json(
      { error: "ALREADY_ENROLLED", message: "احراز دومرحله‌ای قبلاً فعال شده است" },
      { status: 409 }
    );
  }

  const body = await req.json().catch(() => ({}));
  const label =
    typeof body.label === "string" && body.label.trim()
      ? body.label.trim().slice(0, 64)
      : `${auth.callerUser.user.firstName ?? ""} ${auth.callerUser.user.lastName ?? ""}`.trim() || auth.callerUser.user.phone;

  const { secret, otpauthUrl } = await enrollTotp(auth.callerUser.user.id, label);

  await logActivity({
    userId: auth.callerUser.user.id,
    action: "totp_enrollment_started",
    entityType: "auth",
    metadata: { role: auth.callerUser.user.role },
  });

  return NextResponse.json({
    success: true,
    message: "احراز دومرحله‌ای در حال فعال‌سازی است — کد امنیتی را یک‌بار ذخیره و سپس تایید کنید",
    data: {
      secret,
      otpauthUrl,
      // The secret is shown once; the row is pending until first verify.
      note: "این کد امنیتی فقط یک‌بار نمایش داده می‌شود.",
    },
  });
}
