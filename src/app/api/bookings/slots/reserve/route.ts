import { NextRequest, NextResponse } from "next/server";
import { withCallerUser } from "../../../_lib/slice";
import { enforceRateLimit } from "../../../_lib/rate-limit";
import { RATE_LIMITS } from "@/core/security/rateLimiter";
import { createSlotReservation, SLOT_RESERVATION_TTL_MS } from "@/core/booking/slotReservation";

// ─── BOOKING SLOT RESERVE (P8) ─────────────────────────────────────────────
// Creates a temporary lease on a slot while the client fills the booking
// form. ADVISORY: the bookings unique index remains the authoritative
// double-booking guard. Ownership + rate limit + validation below.
//
// Idempotent: the caller's own active lease is renewed and returned; another
// user's lease on the same slot → 409 (the caller should re-render slots).

export async function POST(req: NextRequest) {
  return withCallerUser(req, async (auth) => {

  if (auth.callerUser.user.role !== "client") {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "فقط مشتری می‌تواند بازه را رزرو کند" },
      { status: 403 }
    );
  }

  const rateLimitResponse = await enforceRateLimit(
    req,
    "booking:slot-reserve",
    RATE_LIMITS.bookingSlotReserve ?? { max: 60, windowMs: 60_000 },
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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(bookingDate)) {
    return NextResponse.json({ error: "VALIDATION", message: "فرمت تاریخ باید YYYY-MM-DD باشد" }, { status: 400 });
  }
  if (!/^\d{2}:\d{2}$/.test(startTime)) {
    return NextResponse.json({ error: "VALIDATION", message: "فرمت ساعت باید HH:MM باشد" }, { status: 400 });
  }

  const reservation = await createSlotReservation({
    specialistId,
    bookingDate,
    startTime,
    reservedBy: auth.callerUser.user.id,
  });

  if (!reservation) {
    return NextResponse.json(
      { error: "SLOT_TAKEN", message: "این بازه همین حالا توسط کاربر دیگری انتخاب شده است — بازه دیگری را انتخاب کنید" },
      { status: 409 }
    );
  }

  return NextResponse.json({
    success: true,
    data: {
      id: reservation.id,
      expiresAt: reservation.expiresAt.toISOString(),
      ttlMs: SLOT_RESERVATION_TTL_MS,
    },
  });
  });
}
