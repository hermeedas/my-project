import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { bookings, bookingEvents, systemSettings } from "@/db/schema";
import { eq, and, sql } from "drizzle-orm";
import { getSpecialistProfileForUser, withCallerUser } from "../../_lib/slice";
import { requireCapability } from "../../_lib/capability";
import { transitionBooking, BookingAction } from "@/core/booking/bookingStateMachine";
import { withRlsUserTransaction } from "@/db/rls-identity";
import { extractIp } from "@/core/utils/userAgent";

/** Internal: a payment landed while this transition waited for the row lock. */
class BookingPaymentRaceError extends Error {
  constructor() { super("BOOKING_PAYMENT_REVIEW_REQUIRED"); this.name = "BookingPaymentRaceError"; }
}

const bookingResponseFields = {
  id:bookings.id,specialistId:bookings.specialistId,clientId:bookings.clientId,serviceId:bookings.serviceId,
  bookingDate:bookings.bookingDate,startTime:bookings.startTime,endTime:bookings.endTime,status:bookings.status,
  bookingType:bookings.bookingType,serviceCategory:bookings.serviceCategory,bookingMode:bookings.bookingMode,
  price:bookings.price,depositAmount:bookings.depositAmount,remainingAmount:bookings.remainingAmount,
  isDepositRequired:bookings.isDepositRequired,clientNotes:bookings.clientNotes,
  confirmationDeadline:bookings.confirmationDeadline,autoReleaseAt:bookings.autoReleaseAt,
  customerConfirmedAt:bookings.customerConfirmedAt,checkInAt:bookings.checkInAt,
  confirmedAt:bookings.confirmedAt,completedAt:bookings.completedAt,cancelledAt:bookings.cancelledAt,
  createdAt:bookings.createdAt,updatedAt:bookings.updatedAt,
};

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withCallerUser(req, async (auth) => {
  const { id } = await params;

  const [booking] = await db.select({
    ...bookingResponseFields,userId:bookings.userId,
  }).from(bookings).where(eq(bookings.id, id)).limit(1);
  if (!booking) return NextResponse.json({ error: "NOT_FOUND", message: "رزرو یافت نشد" }, { status: 404 });

  if (auth.callerUser.user.role === "client" && booking.userId !== auth.callerUser.user.id) {
    return NextResponse.json({ error: "FORBIDDEN", message: "دسترسی غیرمجاز" }, { status: 403 });
  }
  if (auth.callerUser.user.role === "specialist") {
    const profile = await getSpecialistProfileForUser(auth.callerUser.user.id);
    if (!profile || profile.id !== booking.specialistId) {
      return NextResponse.json({ error: "FORBIDDEN", message: "دسترسی غیرمجاز" }, { status: 403 });
    }
  }
  if (
    auth.callerUser.user.role !== "client" &&
    auth.callerUser.user.role !== "specialist" &&
    !["admin", "super_admin", "moderator", "support_agent", "financial_manager"].includes(
      auth.callerUser.user.role
    )
  ) {
    return NextResponse.json({ error: "FORBIDDEN", message: "دسترسی غیرمجاز" }, { status: 403 });
  }

  const { userId: _ownerId, ...publicBooking } = booking;
  const events = await db.select({
    id:bookingEvents.id,bookingId:bookingEvents.bookingId,actorId:bookingEvents.actorId,
    actorRole:bookingEvents.actorRole,fromStatus:bookingEvents.fromStatus,toStatus:bookingEvents.toStatus,
    action:bookingEvents.action,description:bookingEvents.description,createdAt:bookingEvents.createdAt,
  }).from(bookingEvents).where(eq(bookingEvents.bookingId, id)).orderBy(bookingEvents.createdAt as any);
  return NextResponse.json({ success: true, data: { booking:publicBooking, events } });
  });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withCallerUser(req, async (auth) => {
  const { id } = await params;

  const [booking] = await db.select({
    id:bookings.id,specialistId:bookings.specialistId,userId:bookings.userId,status:bookings.status,
    isDepositRequired:bookings.isDepositRequired,depositAmount:bookings.depositAmount,
  }).from(bookings).where(eq(bookings.id, id)).limit(1);
  if (!booking) return NextResponse.json({ error: "NOT_FOUND", message: "رزرو یافت نشد" }, { status: 404 });

  const callerRole = auth.callerUser.user.role;
  if (callerRole === "client" && booking.userId !== auth.callerUser.user.id) {
    return NextResponse.json({ error: "FORBIDDEN", message: "دسترسی غیرمجاز" }, { status: 403 });
  }
  if (callerRole === "specialist") {
    const profile = await getSpecialistProfileForUser(auth.callerUser.user.id);
    if (!profile || profile.id !== booking.specialistId) {
      return NextResponse.json({ error: "FORBIDDEN", message: "دسترسی غیرمجاز" }, { status: 403 });
    }
    // §I.3.4 (fixes F-13): the capability is re-resolved at ACTION time, never
    // cached from the page load that rendered the button. Ownership alone used
    // to be the whole check here, so a specialist suspended mid-project could
    // still `start_service` / `complete_service` — and completing a job is what
    // releases escrow. `jobs` re-runs identity + per-service eligibility on
    // every transition.
    const capGate = await requireCapability(auth.callerUser, "jobs");
    if (!capGate.ok) return capGate.res;
  }
  if (
    callerRole !== "client" &&
    callerRole !== "specialist" &&
    !["admin", "super_admin", "moderator", "support_agent", "financial_manager"].includes(callerRole)
  ) {
    return NextResponse.json({ error: "FORBIDDEN", message: "دسترسی غیرمجاز" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const { action, reason, location, qrCode } = (body ?? {}) as { action: BookingAction; reason?: string; location?: { lat: number; lng: number }; qrCode?: string };

  if (typeof action !== "string" || !action) {
    return NextResponse.json({ error: "VALIDATION", message: "action الزامی است" }, { status: 400 });
  }

  if ((reason != null && typeof reason !== "string") || (qrCode != null && typeof qrCode !== "string") ||
      (location != null && (!Number.isFinite(location.lat) || !Number.isFinite(location.lng) ||
        Math.abs(location.lat) > 90 || Math.abs(location.lng) > 180))) {
    return NextResponse.json({ error: "VALIDATION", message: "اطلاعات عملیات نامعتبر است" }, { status: 400 });
  }

  const moneyBoundary = await withRlsUserTransaction(db,
    { kind:"user",subject:auth.callerUser.user.id },
    async tx => (await tx.execute(sql`SELECT public.karixo_rls_booking_payment_boundary(${id},${action}) AS boundary`))
      .rows[0]?.boundary as "SERVER_OWNED_ACTION" | "BOOKING_PAYMENT_REVIEW_REQUIRED" | null | undefined,
  );
  if (moneyBoundary) return NextResponse.json({
    error: moneyBoundary, message: "این عملیات به مسیر مالی جداگانه و بررسی پرداخت نیاز دارد",
  }, { status: 409 });

  const role = auth.callerUser.user.role as any;

  // Security: Prevent fake completion without service start
  if (action === "complete_service" && booking.status !== "in_progress") {
    return NextResponse.json({ error: "INVALID_STATE", message: "برای تکمیل، ابتدا باید خدمت آغاز شده باشد (Proof of Service)" }, { status: 400 });
  }

  const result = transitionBooking(booking.status as any, action, role);
  if (!result.allowed) {
    return NextResponse.json({ error: "TRANSITION_NOT_ALLOWED", message: result.message }, { status: 400 });
  }

  // Build updates with secure escrow logic
  const updates: any = {
    status: result.nextStatus,
    updatedAt: new Date(),
  };

  if (action === "approve") updates.confirmedAt = new Date();
  if (result.nextStatus === "completed") updates.completedAt = new Date();

  // Phase 2: Secure Escrow — when specialist marks completed, go to waiting_confirmation with deadline
  if (action === "complete_service" && result.nextStatus === "waiting_confirmation") {
    // Get safety window from system settings (default 24h)
    let safetyHours = 24;
    try {
      const [setting] = await db.select().from(systemSettings).where(eq(systemSettings.key, "booking.auto_release_hours")).limit(1);
      if (setting) {
        const val = setting.value as any;
        safetyHours = typeof val === "number" ? val : parseInt(val) || 24;
      }
    } catch {}
    const now = new Date();
    const deadline = new Date(now.getTime() + safetyHours * 60 * 60 * 1000);
    updates.confirmationDeadline = deadline;
    updates.autoReleaseAt = deadline;
    updates.completedAt = now;
  }

  if (result.nextStatus === "customer_confirmed") {
    updates.customerConfirmedAt = new Date();
  }

  if (result.nextStatus === "cancelled") {
    updates.cancelledAt = new Date();
    updates.cancellationReason = reason || null;
  }

  // Phase 3: Proof of Service — check_in
  if (action === "check_in") {
    updates.checkInAt = new Date();
    if (location) updates.checkInLocation = location;
    if (qrCode) updates.qrCode = qrCode;
    // check_in does not change status, but we log the event
    updates.status = booking.status; // keep same
  }

  // The status change, its audit event and the reliability stats are one unit
  // of work, and the whole thing is guarded against concurrent transitions.
  //
  // The booking was read at the top of this handler without a lock, so two
  // simultaneous PATCHes could both see "confirmed" and both be allowed
  // through the state machine -- cancelling and completing the same booking,
  // each writing one stats increment. The UPDATE below is therefore a
  // compare-and-swap: it only matches while the row still holds the status we
  // validated against. If another request won the race it matches nothing and
  // we report 409 instead of silently applying a transition from stale state.
  let txResult: { conflict: true } | { conflict: false; updated: { id: string; status: string; updatedAt: Date } };
  try {
    txResult = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(bookings)
      .set(updates)
      .where(and(eq(bookings.id, id), eq(bookings.status, booking.status as any),
        eq(bookings.isDepositRequired, booking.isDepositRequired),
        eq(bookings.depositAmount, booking.depositAmount),
      ))
      .returning({id:bookings.id,status:bookings.status,updatedAt:bookings.updatedAt});
    if (!updated) return { conflict: true as const };

    // The runtime role cannot read the booking's payment columns (0093), so the
    // compare-and-swap above cannot include them: a payment may have committed
    // while this statement waited for the row lock. Re-read the money state from
    // the row just locked and refuse the transition instead of cancelling a paid
    // booking. The throw rolls back the status change, the event and its stats.
    const [money] = (await tx.execute(sql`SELECT public.karixo_rls_booking_payment_dirty(${id}) AS dirty`))
      .rows as Array<{ dirty?: boolean }>;
    if (money?.dirty !== false) throw new BookingPaymentRaceError();

    // Event log — mandatory
    const [bookingEvent] = await tx.insert(bookingEvents).values({
      bookingId: id,
      actorId: auth.callerUser.user.id,
      actorRole: role,
      fromStatus: booking.status as any,
      toStatus: updated.status,
      action,
      description: result.message,
      metadata: {
        reason,
        location,
        qrCode,
        confirmationDeadline: updates.confirmationDeadline,
        autoReleaseAt: updates.autoReleaseAt,
        ip: extractIp(req.headers),
      },
    } as any).returning({ id: bookingEvents.id });
    await tx.execute(sql`SELECT public.karixo_rls_apply_booking_stats_event(${bookingEvent.id}::uuid)`);

    return { conflict: false as const, updated };
    });
  } catch (error) {
    if (!(error instanceof BookingPaymentRaceError)) throw error;
    return NextResponse.json({
      error: "BOOKING_PAYMENT_REVIEW_REQUIRED",
      message: "این عملیات به مسیر مالی جداگانه و بررسی پرداخت نیاز دارد",
    }, { status: 409 });
  }

  if (txResult.conflict) {
    return NextResponse.json(
      { error: "CONFLICT", message: "وضعیت این رزرو همزمان توسط کاربر دیگری تغییر کرد — دوباره تلاش کنید" },
      { status: 409 }
    );
  }

  return NextResponse.json({ success: true, data: txResult.updated, message: result.message });
  });
}
