import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  bookings,
  bookingEvents,
  bookingSettings,
  availabilityRules,
  availabilityExceptions,
  customerBookingStats,
  clientProfiles,
  services,
  systemSettings,
  conversations,
  specialistProfiles,
  bookingRiskAssessments,
} from "@/db/schema";
import { eq, and, desc, count, sql } from "drizzle-orm";
import { requireCallerUser, getSpecialistProfileForUser, withCallerUser } from "../_lib/slice";
import { runWithRlsUserIdentity } from "@/db/rls-identity";
import { generateAvailableSlots } from "@/core/booking/availabilityEngine";
import {
  getActiveReservationsForSpecialist,
  consumeSlotReservations,
} from "@/core/booking/slotReservation";

// The statuses that occupy one of a customer's active-booking slots. Declared
// once so the advisory pre-check and the authoritative in-transaction check can
// never drift apart and disagree about what "active" means.
const ACTIVE_BOOKING_STATUSES = ["pending","confirmed","payment_pending","paid","in_progress","waiting_confirmation"] as const;

/** Thrown to roll the booking transaction back when the limit is hit under lock. */
class ActiveBookingLimitError extends Error {}
import { checkCustomerActiveBookingLimit, detectSpamBooking } from "@/core/booking/bookingReliability";
import { calculateCustomerReliability, shouldRequireDepositForCustomer, getCustomerBookingLimit } from "@/core/booking/customerReliability";
import { assessBookingRisk } from "@/core/booking/riskEngine";
import { calculateDeposit } from "@/core/booking/depositSystem";
import { bookingTypeForMode } from "@/db/service-workflow";
import { resolveServiceBookingProfile } from "@/db/service-booking-db";
import { resolveSpecialistPermission } from "@/core/booking/permissionContext";
import { checkServiceEligibility } from "@/core/trust/qualification-db";
import { isIdentityApproved } from "@/core/trust/qualification";
import { extractIp } from "@/core/utils/userAgent";

function generateBookingId(): string {
  return `bk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export async function GET(req: NextRequest) {
  return withCallerUser(req, async (auth) => {

  const url = new URL(req.url);
  const status = url.searchParams.get("status");
  const specialistId = url.searchParams.get("specialistId");

  let conditions: any[] = [];

  if (auth.callerUser.user.role === "client") {
    conditions.push(eq(bookings.userId, auth.callerUser.user.id));
  } else if (auth.callerUser.user.role === "specialist") {
    const profile = await getSpecialistProfileForUser(auth.callerUser.user.id);
    if (!profile) return NextResponse.json({ success: true, data: [] });
    conditions.push(eq(bookings.specialistId, profile.id));
  } else {
    if (specialistId) conditions.push(eq(bookings.specialistId, specialistId));
  }

  if (status) conditions.push(eq(bookings.status, status as any));

  const rows = await db.select({
    id:bookings.id,specialistId:bookings.specialistId,clientId:bookings.clientId,serviceId:bookings.serviceId,
    bookingDate:bookings.bookingDate,startTime:bookings.startTime,endTime:bookings.endTime,status:bookings.status,
    price:bookings.price,clientNotes:bookings.clientNotes,createdAt:bookings.createdAt,
  }).from(bookings)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(bookings.createdAt))
    .limit(50);

  return NextResponse.json({ success: true, data: rows });
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;
  return runWithRlsUserIdentity({ kind: "user", subject: auth.callerUser.user.id }, async () => {
  if (auth.callerUser.user.role !== "client" && auth.callerUser.user.role !== "admin" && auth.callerUser.user.role !== "super_admin") {
    return NextResponse.json({ error: "FORBIDDEN", message: "فقط مشتری می‌تواند رزرو ثبت کند" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  // `serviceCategory` and `bookingMode` are deliberately NOT destructured: both
  // are server-derived (see "Service Booking Configs" below) and a value in the
  // request body must have no effect. Same contract as
  // assertNoClientPaymentAuthority for payment mode.
  const { specialistId, serviceId, bookingDate, startTime, clientNotes } = body;

  if (!specialistId || !serviceId || !bookingDate || !startTime) {
    return NextResponse.json({ error: "VALIDATION", message: "فیلدهای specialistId, serviceId, bookingDate, startTime الزامی هستند" }, { status: 400 });
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(bookingDate)) {
    return NextResponse.json({ error: "VALIDATION", message: "فرمت تاریخ باید YYYY-MM-DD باشد" }, { status: 400 });
  }
  if (!/^\d{2}:\d{2}$/.test(startTime)) {
    return NextResponse.json({ error: "VALIDATION", message: "فرمت ساعت باید HH:MM باشد" }, { status: 400 });
  }

  // ── Fetch client profile and customer stats (Phase 4) ──────────────────
  const [clientProfile] = await db.select({ id: clientProfiles.id }).from(clientProfiles).where(eq(clientProfiles.userId, auth.callerUser.user.id)).limit(1);
  if (!clientProfile) {
    return NextResponse.json({ error: "NOT_FOUND", message: "پروفایل کارفرما یافت نشد" }, { status: 404 });
  }

  await db.execute(sql`SELECT public.karixo_rls_ensure_customer_booking_stats(${clientProfile.id})`);
  const [customerStats] = await db.select().from(customerBookingStats)
    .where(eq(customerBookingStats.clientId, clientProfile.id)).limit(1);

  // Check if customer blocked
  if (customerStats.isBlocked) {
    return NextResponse.json({ error: "CUSTOMER_BLOCKED", message: `حساب شما به دلیل ${customerStats.limitedReason || "رفتار غیرعادی"} مسدود است` }, { status: 403 });
  }

  const customerReliability = calculateCustomerReliability({
    totalBookings: customerStats.totalBookings,
    completedBookings: customerStats.completedBookings,
    cancelledByCustomer: customerStats.cancelledByCustomer,
    noShowCount: customerStats.noShowCount,
    fakeBookingsCount: customerStats.fakeBookingsCount,
    activeBookingsCount: customerStats.activeBookingsCount,
  });

  // ── Anti-Abuse: active bookings limit (Phase 7) ────────────────────────
  let maxActive = getCustomerBookingLimit(customerReliability.reliabilityScore);
  try {
    const [setting] = await db.select().from(systemSettings).where(eq(systemSettings.key, "booking.max_active_per_customer")).limit(1);
    if (setting) {
      const val = setting.value as any;
      maxActive = Math.min(maxActive, typeof val === "number" ? val : parseInt(val) || 5);
    }
  } catch {}

  // Both counts are computed in SQL. This previously selected every booking
  // the user had ever made — unbounded, and growing with account age — only to
  // count two subsets of it in JavaScript.
  const oneHourAgo = new Date(Date.now() - 60*60*1000);
  const [abuseCounts] = await db
    .select({
      active: count(sql`case when ${bookings.status} in ${ACTIVE_BOOKING_STATUSES} then 1 end`),
      recent: count(sql`case when ${bookings.createdAt} > ${oneHourAgo} then 1 end`),
    })
    .from(bookings)
    .where(eq(bookings.userId, auth.callerUser.user.id));

  // Advisory: this is the fast, friendly rejection. It is NOT the enforcement
  // point — concurrent requests can all pass it. The authoritative check runs
  // under a per-user lock inside the write transaction below.
  const limitCheck = checkCustomerActiveBookingLimit(Number(abuseCounts?.active ?? 0), maxActive);
  if (!limitCheck.allowed) {
    return NextResponse.json({ error: "LIMIT_EXCEEDED", message: limitCheck.message }, { status: 429 });
  }

  // Spam detection
  const spamCheck = detectSpamBooking(Number(abuseCounts?.recent ?? 0), 1, 3);
  if (spamCheck.isSpam) {
    return NextResponse.json({ error: "SPAM_DETECTED", message: spamCheck.message }, { status: 429 });
  }

  // ── Specialist Permission Check (Phase 1) ───────────────────────────────
  const [specialistProfile] = await db.select({ id: specialistProfiles.id, userId: specialistProfiles.userId, rating: specialistProfiles.rating, verificationStatus: specialistProfiles.verificationStatus })
    .from(specialistProfiles).where(eq(specialistProfiles.id, specialistId)).limit(1);
  if (!specialistProfile) {
    return NextResponse.json({ error: "NOT_FOUND", message: "پروفایل متخصص یافت نشد" }, { status: 404 });
  }

  // ── Per-service qualification gate (identity ≠ qualification) ──────────
  // The specialist must hold an approved qualification for THIS service
  // (server-side, from specialist_service_qualifications). Identity approval
  // alone is not enough to be booked for a service the specialist is not
  // qualified for — even for LOW-risk services the claim must exist.
  const bookingEligibility = await checkServiceEligibility(db, {
    specialistId: specialistProfile.id,
    identityApproved: isIdentityApproved(specialistProfile.verificationStatus),
    serviceId,
  });
  if (!bookingEligibility.allowed) {
    return NextResponse.json(
      {
        error:
          bookingEligibility.code === "LICENSE_REQUIRED"
            ? "LICENSE_REQUIRED"
            : "QUALIFICATION_REQUIRED",
        message: bookingEligibility.messageFa,
      },
      { status: 403 }
    );
  }

  // Booking ladder + no-show kill-switch, resolved through the ONE shared
  // server-side context (`@/core/booking/permissionContext`) — the same resolver
  // `POST /api/specialists/me/booking-settings` uses. The completion input is
  // the real 8-item score read from the DB, not the hard-coded `70` that used to
  // be passed here (and always cleared the ladder's ≥60 bar, so the completion
  // requirement was never enforced at either booking gate).
  const ladder = await resolveSpecialistPermission(db, specialistId);
  if (!ladder) {
    return NextResponse.json({ error: "SPECIALIST_NOT_FOUND", message: "متخصص یافت نشد" }, { status: 404 });
  }
  const specStats = ladder.stats;
  const permission = ladder.permission;

  if (specStats?.isBookingDisabled) {
    return NextResponse.json({ error: "SPECIALIST_BOOKING_DISABLED", message: `رزرو این متخصص به دلیل ${specStats.limitedReason || "No Show"} غیرفعال است` }, { status: 403 });
  }

  if (permission.level === "new") {
    return NextResponse.json({
      error: "PERMISSION_DENIED",
      message: "متخصص جدید فقط از طریق درخواست پروژه قابل رزرو است — رزرو مستقیم برای متخصصین تایید شده فعال است",
      permission,
    }, { status: 403 });
  }

  // ── Booking Settings & Availability ─────────────────────────────────────
  const [settings] = await db.select().from(bookingSettings).where(eq(bookingSettings.specialistId, specialistId)).limit(1);
  if (!settings || !settings.isBookingEnabled) {
    return NextResponse.json({ error: "BOOKING_DISABLED", message: "این متخصص رزرو آنلاین را فعال نکرده است" }, { status: 400 });
  }

  if (settings.dailyCapacity > 30) {
    return NextResponse.json({ error: "UNREALISTIC_CAPACITY", message: "ظرفیت روزانه متخصص غیرواقعی است — با پشتیبانی تماس بگیرید" }, { status: 400 });
  }

  const rules = await db.select().from(availabilityRules).where(eq(availabilityRules.specialistId, specialistId));
  const exceptions = await db.select().from(availabilityExceptions).where(eq(availabilityExceptions.specialistId, specialistId));
  const existingSlots = await db.execute(sql`SELECT booking_date,start_time,end_time
    FROM public.karixo_rls_booked_slot_availability(${specialistId},${bookingDate}::date,${bookingDate}::date)`);
  const existing = existingSlots.rows.map((slot) => ({
    bookingDate: String(slot.booking_date), startTime: String(slot.start_time),
    endTime: String(slot.end_time), status: "confirmed" as const,
  }));

  // P8: active slot leases hide the slot from OTHER clients (the caller's own
  // lease stays visible so they can complete their own booking).
  const activeLeases = await getActiveReservationsForSpecialist(specialistId);
  const otherReservations = activeLeases
    .filter((r) => !r.heldByCaller)
    .map((r) => ({ bookingDate: r.bookingDate, startTime: r.startTime }));

  const slots = generateAvailableSlots({
    settings: {
      isBookingEnabled: settings.isBookingEnabled,
      workingDays: settings.workingDays as string[],
      startTime: settings.startTime,
      endTime: settings.endTime,
      slotDurationMinutes: settings.slotDurationMinutes,
      breakDurationMinutes: settings.breakDurationMinutes,
      bufferMinutes: settings.bufferMinutes,
      dailyCapacity: settings.dailyCapacity,
      minAdvanceHours: settings.minAdvanceHours,
      maxAdvanceDays: settings.maxAdvanceDays,
      timezone: (settings.timezone as string) || "Asia/Tehran",
    },
    rules: rules.map(r => ({ dayOfWeek: r.dayOfWeek, startTime: r.startTime, endTime: r.endTime, isActive: r.isActive })),
    exceptions: exceptions.map(e => ({ exceptionDate: e.exceptionDate as any, isClosed: e.isClosed, customStart: e.customStart, customEnd: e.customEnd, reason: e.reason })),
    existingBookings: existing.map(b => ({ bookingDate: b.bookingDate as any, startTime: b.startTime, endTime: b.endTime, status: b.status })),
    activeReservations: otherReservations,
    fromDate: bookingDate,
    toDate: bookingDate,
  });

  const targetSlot = slots.find(s => s.date === bookingDate && s.startTime === startTime);
  if (!targetSlot) {
    return NextResponse.json({ error: "SLOT_NOT_FOUND", message: "این بازه در برنامه کاری متخصص وجود ندارد" }, { status: 400 });
  }
  if (!targetSlot.isAvailable) {
    return NextResponse.json({ error: "SLOT_UNAVAILABLE", message: targetSlot.reason || "این زمان قابل رزرو نیست" }, { status: 409 });
  }

  // ── Service Booking Configs (Phase 4 & 5) ───────────────────────────────
  const { serviceBookingConfigs } = await import("@/db/schema");
  const [serviceConfig] = await db.select().from(serviceBookingConfigs)
    .where(and(eq(serviceBookingConfigs.specialistId, specialistId), eq(serviceBookingConfigs.serviceId, serviceId)))
    .limit(1);

  // Precedence: the specialist's stored config (itself server-derived and
  // risk-validated by /api/specialists/me/service-booking-configs) → the
  // workflow profile derived from the canonical taxonomy + risk classifier.
  // The REQUEST BODY is never consulted. These three used to fall back to
  // `serviceCategory` / `bookingMode` from the client and to `"direct"` /
  // `"direct_booking"` when no config row existed, so a caller could attempt to
  // downgrade a MEDIUM-risk service from approval_required to direct_booking.
  // An unclassifiable service now fails closed to `no_booking`.
  // DB-authoritative workflow resolution (seeded or admin-created service).
  // Risk is fail-closed — an unclassifiable service can never be booked
  // directly. The service tree must be active too.
  const resolvedBooking = await resolveServiceBookingProfile(db, serviceId);
  if (!resolvedBooking || !resolvedBooking.selectable) {
    return NextResponse.json({ error: "NO_BOOKING", message: "این خدمت قابل رزرو مستقیم نیست، لطفا درخواست عادی ثبت کنید" }, { status: 400 });
  }
  const workflow = resolvedBooking.profile;
  const serviceCat = serviceConfig?.serviceCategory ?? workflow.defaultServiceCategory;
  const bMode = serviceConfig?.bookingMode ?? workflow.defaultBookingMode;
  const bookingType =
    serviceConfig?.bookingType ?? bookingTypeForMode(workflow.defaultBookingMode);

  if (bookingType === "no_booking" || bMode === "disabled") {
    return NextResponse.json({ error: "NO_BOOKING", message: "این خدمت قابل رزرو مستقیم نیست، لطفا درخواست عادی ثبت کنید" }, { status: 400 });
  }

  // ── Risk Engine (Phase 5) ───────────────────────────────────────────────
  const riskAssessment = assessBookingRisk(
    {
      totalBookings: customerStats.totalBookings,
      completedBookings: customerStats.completedBookings,
      cancelledByCustomer: customerStats.cancelledByCustomer,
      noShowCount: customerStats.noShowCount,
      fakeBookingsCount: customerStats.fakeBookingsCount,
      activeBookingsCount: customerStats.activeBookingsCount,
    } as any,
    specStats ? {
      totalBookings: specStats.totalBookings,
      completedBookings: specStats.completedBookings,
      cancelledBySpecialist: specStats.cancelledBySpecialist,
      noShowCount: specStats.noShowCount,
      delayedStartCount: (specStats as any).delayedStartCount || 0,
      avgResponseMinutes: specStats.avgResponseMinutes,
      rating: Number(specialistProfile.rating || 0),
    } as any : null
  );

  // If HIGH risk, block or require review
  if (riskAssessment.overallRiskLevel === "HIGH") {
    return NextResponse.json({
      error: "HIGH_RISK",
      message: "این درخواست برای بررسی بیشتر ثبت نشد. لطفاً با پشتیبانی تماس بگیرید.",
    }, { status: 403 });
  }

  let finalBookingType = bookingType;
  let finalBookingMode = bMode;

  // If MEDIUM risk, force approval_required
  if (riskAssessment.overallRiskLevel === "MEDIUM") {
    if (riskAssessment.actionTaken === "require_approval") {
      finalBookingType = "approval_required";
    } else if (riskAssessment.actionTaken === "require_deposit") {
      // Force deposit required
    }
  }

  // ── Deposit System (Phase 2) ────────────────────────────────────────────
  const [service] = await db.select().from(services).where(eq(services.id, resolvedBooking.serviceId)).limit(1);
  const basePrice = serviceConfig?.priceOverride ? Number(serviceConfig.priceOverride) : Number(service?.minPrice || 0);

  let isDepositRequired = (serviceConfig as any)?.isDepositRequired || false;
  let depositPercentage = (serviceConfig as any)?.depositPercentage || 0;
  let depositAmountConfig = (serviceConfig as any)?.depositAmount ? Number((serviceConfig as any).depositAmount) : 0;

  // Service-intrinsic default. Derived from the canonical taxonomy slug + the
  // shared risk classifier — NOT from a keyword scan of the service's Persian
  // display name, and NOT from `serviceCat` (which is the booking_service_category
  // ENUM: appointment|consultation|inspection|project_meeting, an unrelated
  // vocabulary that the old matcher accidentally collided with).
  if (!isDepositRequired && service) {
    isDepositRequired = resolvedBooking.depositRequired;
    if (isDepositRequired) depositPercentage = resolvedBooking.depositPercentage;
  }

  // Customer low reliability => mandatory deposit
  if (shouldRequireDepositForCustomer(customerReliability.reliabilityScore)) {
    isDepositRequired = true;
    if (depositPercentage === 0) depositPercentage = 30;
  }

  // Risk MEDIUM with require_deposit action
  if (riskAssessment.actionTaken === "require_deposit") {
    isDepositRequired = true;
    if (depositPercentage === 0) depositPercentage = 50;
  }

  const depositCalc = calculateDeposit(basePrice, {
    isDepositRequired,
    depositPercentage,
    depositAmount: depositAmountConfig,
    serviceCategory: serviceCat,
  });

  const id = generateBookingId();
  const endTime = targetSlot.endTime;

  try {
    // The booking, its audit event, its risk log, the conversation and both
    // stats counters are one unit of work. Previously these were six separate
    // autocommitted statements: a failure partway through left a booking with
    // no audit trail, or stats that disagreed with the bookings table forever.
    const inserted = await db.transaction(async (tx) => {
    // Re-check the active-booking limit here, under a lock, because the check
    // above is not enforcement. Between that check and this insert the request
    // does slot generation, permission and risk scoring — a window wide enough
    // to drive a fleet through. Measured against a real database: 10 requests
    // fired simultaneously with a limit of 3 all passed the outer check and
    // created 10 bookings, defeating the anti-abuse control entirely.
    //
    // pg_advisory_xact_lock serializes only the requests of one user and is
    // released automatically when the transaction ends, including on rollback.
    // Counting inside the lock means every competing request sees the rows its
    // predecessors committed.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`booking:${auth.callerUser.user.id}`}))`);

    const [liveCount] = await tx
      .select({ active: count() })
      .from(bookings)
      .where(and(
        eq(bookings.userId, auth.callerUser.user.id),
        sql`${bookings.status} in ${ACTIVE_BOOKING_STATUSES}`
      ));

    const liveLimit = checkCustomerActiveBookingLimit(Number(liveCount?.active ?? 0), maxActive);
    if (!liveLimit.allowed) throw new ActiveBookingLimitError(liveLimit.message);

    const [inserted] = await tx.insert(bookings).values({
      id,
      specialistId,
      clientId: clientProfile.id,
      userId: auth.callerUser.user.id,
      serviceId,
      bookingDate: bookingDate as any,
      startTime,
      endTime,
      status: finalBookingType === "direct" ? "confirmed" : "pending",
      bookingType: finalBookingType as any,
      serviceCategory: serviceCat as any,
      bookingMode: finalBookingMode as any,
      price: String(basePrice),
      depositAmount: String(depositCalc.depositAmount),
      remainingAmount: String(depositCalc.remainingAmount),
      isDepositRequired: depositCalc.isDepositRequired,
      riskLevel: riskAssessment.overallRiskLevel as any,
      riskScore: riskAssessment.overallRiskScore,
      riskReasons: [...riskAssessment.customerReasons, ...riskAssessment.specialistReasons] as any,
      clientNotes: clientNotes || null,
    } as any).returning({
      id:bookings.id,specialistId:bookings.specialistId,clientId:bookings.clientId,userId:bookings.userId,
      serviceId:bookings.serviceId,bookingDate:bookings.bookingDate,startTime:bookings.startTime,endTime:bookings.endTime,
      status:bookings.status,bookingType:bookings.bookingType,price:bookings.price,clientNotes:bookings.clientNotes,
      serviceCategory:bookings.serviceCategory,bookingMode:bookings.bookingMode,depositAmount:bookings.depositAmount,
      remainingAmount:bookings.remainingAmount,isDepositRequired:bookings.isDepositRequired,
      createdAt:bookings.createdAt,updatedAt:bookings.updatedAt,
    });

    const [bookingEvent] = await tx.insert(bookingEvents).values({
      bookingId: id,
      actorId: auth.callerUser.user.id,
      actorRole: auth.callerUser.user.role,
      fromStatus: null,
      toStatus: finalBookingType === "direct" ? "confirmed" as any : "pending" as any,
      action: "request",
      description: finalBookingType === "direct" ? "رزرو مستقیم ثبت شد" : "درخواست رزرو ثبت شد",
      metadata: {
        bookingDate,
        startTime,
        serviceId,
        serviceCategory: serviceCat,
        bookingMode: finalBookingMode,
        deposit: depositCalc,
        ip: extractIp(req.headers),
      },
    } as any).returning({ id: bookingEvents.id });
    await tx.execute(sql`SELECT public.karixo_rls_apply_booking_stats_event(${bookingEvent.id}::uuid)`);

    // P8: consume the caller's slot lease inside the SAME transaction so the
    // lease can never be reused after a successful booking. Best-effort — the
    // bookings unique index remains the authoritative double-booking guard.
    await consumeSlotReservations(
      tx,
      [{ specialistId, bookingDate, startTime }],
      auth.callerUser.user.id
    );

    // Risk assessment log
    await tx.insert(bookingRiskAssessments).values({
      bookingId: id,
      specialistId,
      clientId: clientProfile.id,
      customerRiskScore: riskAssessment.customerRiskScore,
      specialistRiskScore: riskAssessment.specialistRiskScore,
      overallRiskLevel: riskAssessment.overallRiskLevel,
      customerReasons: riskAssessment.customerReasons as any,
      specialistReasons: riskAssessment.specialistReasons as any,
      actionTaken: riskAssessment.actionTaken,
    } as any);

    // Chat integration. Deliberately non-fatal: a booking must not be lost
    // because its conversation could not be created. Inside a transaction a
    // swallowed error is not enough -- the first failed statement aborts the
    // whole transaction and every later statement dies with "current
    // transaction is aborted". The nested transaction issues a SAVEPOINT, so
    // only this insert rolls back and the booking still commits.
    try {
      await tx.transaction(async (chatTx) => {
      const convId = `conv_${id}`;
      await chatTx.insert(conversations).values({
        id: convId,
        bookingId: id,
        customerId: auth.callerUser.user.id,
        specialistId: specialistId,
        participantIds: [auth.callerUser.user.id, specialistProfile.userId],
        status: "active",
        lastMessagePreview: "گفتگوی رزرو",
      } as any).onConflictDoNothing();
      });
    } catch (e) {
      console.warn("Failed to create booking conversation", e);
    }

    // Customer booking counters are updated by the private event-receipt trigger
    // in the same transaction; application SQL cannot self-edit trust counters.
    return inserted;
    });

    return NextResponse.json({
      success: true,
      data: {
        ...inserted,
        deposit: depositCalc,
        permission,
      },
      message: finalBookingType === "direct" ? "رزرو با موفقیت ثبت و تایید شد" : "درخواست رزرو ثبت شد و در انتظار تایید متخصص است",
    }, { status: 201 });
  } catch (e: any) {
    // The limit was hit under the lock: a real rejection, not a server fault.
    // Mirrors the status and shape of the advisory check above so the client
    // cannot tell which of the two stopped it.
    if (e instanceof ActiveBookingLimitError) {
      return NextResponse.json({ error: "LIMIT_EXCEEDED", message: e.message }, { status: 429 });
    }
    if (e?.code === "23505" || e?.message?.includes("idx_bookings_no_double_booking")) {
      return NextResponse.json({ error: "DOUBLE_BOOKING", message: "این زمان همزمان توسط کاربر دیگری رزرو شد" }, { status: 409 });
    }
    console.error("Booking creation error:", e);
    return NextResponse.json({ error: "INTERNAL", message: "خطا در ثبت رزرو" }, { status: 500 });
  }
  });
}
