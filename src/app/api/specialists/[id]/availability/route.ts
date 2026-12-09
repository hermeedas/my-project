import { NextRequest, NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  availabilityExceptions,
  availabilityRules,
  bookingSettings,
  serviceBookingConfigs,
  specialistProfiles,
  users,
  marketplaceSpecialistAccounts,
} from "@/db/schema";
import { identityApprovedFilter } from "@/db/identity-status";
import { generateAvailableSlots, getNextAvailableSlot } from "@/core/booking/availabilityEngine";
import { isDevelopmentOnlySpecialistId } from "@/core/dev/testData";

const MAX_RANGE_DAYS = 31;

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function error(message: string, status: number) {
  return NextResponse.json({ success: false, error: "INVALID_AVAILABILITY_QUERY", message }, { status });
}

// ─── PUBLIC AVAILABILITY — CUSTOMER VIEW ──────────────────────────────────
// GET /api/specialists/[id]/availability?from=YYYY-MM-DD&to=YYYY-MM-DD&serviceId=...
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: specialistId } = await params;
  if (isDevelopmentOnlySpecialistId(specialistId)) {
    return NextResponse.json({ success: false, error: "NOT_FOUND" }, { status: 404 });
  }
  const url = new URL(req.url);
  const today = new Date().toISOString().slice(0, 10);
  const defaultEnd = new Date(`${today}T00:00:00.000Z`);
  defaultEnd.setUTCDate(defaultEnd.getUTCDate() + 7);
  const from = url.searchParams.get("from") || today;
  const to = url.searchParams.get("to") || defaultEnd.toISOString().slice(0, 10);
  const serviceId = url.searchParams.get("serviceId")?.trim() || "";

  if (!isCalendarDate(from) || !isCalendarDate(to)) {
    return error("تاریخ باید با قالب YYYY-MM-DD و مقدار معتبر ارسال شود", 400);
  }
  const rangeDays = (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000;
  if (rangeDays < 0 || rangeDays > MAX_RANGE_DAYS) {
    return error(`بازهٔ جست‌وجو باید بین صفر تا ${MAX_RANGE_DAYS} روز باشد`, 400);
  }

  // A specialist's private calendar is only exposed after identity approval
  // and while the public profile is available in the marketplace.
  const [profile] = await db
    .select({ isAvailable: specialistProfiles.isAvailable, isActive: marketplaceSpecialistAccounts.isActive })
    .from(specialistProfiles)
    .innerJoin(marketplaceSpecialistAccounts, eq(specialistProfiles.userId, marketplaceSpecialistAccounts.userId))
    .where(and(eq(specialistProfiles.id, specialistId), identityApprovedFilter()))
    .limit(1);
  if (!profile || !profile.isActive || !profile.isAvailable) {
    return NextResponse.json({ success: false, error: "NOT_FOUND" }, { status: 404 });
  }

  const [settings] = await db
    .select()
    .from(bookingSettings)
    .where(eq(bookingSettings.specialistId, specialistId))
    .limit(1);
  if (!settings || !settings.isBookingEnabled) {
    return NextResponse.json({
      success: true,
      data: { isBookingEnabled: false, slots: [], nextAvailable: null },
      message: "رزرو آنلاین برای این متخصص فعال نیست",
    });
  }

  if (serviceId) {
    const [config] = await db
      .select({ bookingType: serviceBookingConfigs.bookingType })
      .from(serviceBookingConfigs)
      .where(and(
        eq(serviceBookingConfigs.specialistId, specialistId),
        eq(serviceBookingConfigs.serviceId, serviceId),
        eq(serviceBookingConfigs.isActive, true),
      ))
      .limit(1);
    if (!config) {
      return NextResponse.json({ success: false, error: "SERVICE_NOT_BOOKABLE" }, { status: 404 });
    }
    if (config.bookingType === "no_booking") {
      return NextResponse.json({
        success: true,
        data: { isBookingEnabled: true, bookingType: "no_booking", slots: [], nextAvailable: null },
        message: "این خدمت قابل رزرو مستقیم نیست",
      });
    }
  }

  const [rules, exceptions, existing] = await Promise.all([
    db.select().from(availabilityRules).where(eq(availabilityRules.specialistId, specialistId)),
    db.select().from(availabilityExceptions).where(eq(availabilityExceptions.specialistId, specialistId)),
    db.execute(sql`SELECT booking_date,start_time,end_time
      FROM public.karixo_rls_booked_slot_availability(${specialistId},${from}::date,${to}::date)`),
  ]);

  // Active leases keep a concurrently selected slot unavailable.
  const { getActiveReservationsForSpecialist } = await import("@/core/booking/slotReservation");
  const activeLeases = await getActiveReservationsForSpecialist(specialistId);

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
    rules: rules.map((rule) => ({
      dayOfWeek: rule.dayOfWeek,
      startTime: rule.startTime,
      endTime: rule.endTime,
      isActive: rule.isActive,
    })),
    exceptions: exceptions.map((exception) => ({
      exceptionDate: exception.exceptionDate as string,
      isClosed: exception.isClosed,
      customStart: exception.customStart,
      customEnd: exception.customEnd,
      reason: exception.reason,
    })),
    existingBookings: existing.rows.map((booking) => ({
      bookingDate: String(booking.booking_date),
      startTime: String(booking.start_time),
      endTime: String(booking.end_time),
      status: "confirmed",
    })),
    activeReservations: activeLeases.map((reservation) => ({
      bookingDate: reservation.bookingDate,
      startTime: reservation.startTime,
    })),
    fromDate: from,
    toDate: to,
  });

  const availableSlots = slots.filter((slot) => slot.isAvailable).slice(0, 50);
  return NextResponse.json({
    success: true,
    data: {
      isBookingEnabled: true,
      slots: availableSlots,
      nextAvailable: getNextAvailableSlot(availableSlots),
      settings: {
        slotDurationMinutes: settings.slotDurationMinutes,
        dailyCapacity: settings.dailyCapacity,
      },
    },
  }, { headers: { "Cache-Control": "no-store" } });
}
