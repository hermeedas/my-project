import { NextRequest, NextResponse } from "next/server";
import { withCallerUser } from "../../../_lib/slice";
import { enforceRateLimit } from "../../../_lib/rate-limit";
import { RATE_LIMITS } from "@/core/security/rateLimiter";
import { releaseSlotReservation } from "@/core/booking/slotReservation";

// ─── BOOKING SLOT RELEASE (P8) ─────────────────────────────────────────────
// Releases the caller's OWN lease (ownership enforced in the WHERE clause).
// No-op when the caller holds no such lease (booking already created /
// lease already consumed / never reserved) → 200 with released:false.

export async function POST(req: NextRequest) {
  return withCallerUser(req, async (auth) => {

  const rateLimitResponse = await enforceRateLimit(
    req,
    "booking:slot-release",
    RATE_LIMITS.bookingSlotRelease ?? { max: 60, windowMs: 60_000 },
    auth.callerUser.user.id
  );
  if (rateLimitResponse) return rateLimitResponse;

  const body = await req.json().catch(() => ({}));
  const specialistId = String(body.specialistId ?? "");
  const bookingDate = String(body.bookingDate ?? "");
  const startTime = String(body.startTime ?? "");

  if (!specialistId || !bookingDate || !startTime) {
    return NextResponse.json(
      { error: "VALIDATION", message: "specialistId, bookingDate, startTime الزامی هستند" },
      { status: 400 }
    );
  }

  const released = await releaseSlotReservation({
    specialistId,
    bookingDate,
    startTime,
    reservedBy: auth.callerUser.user.id,
  });

  return NextResponse.json({ success: true, data: { released: released !== null } });
  });
}
