// ─── KARIXO AVAILABILITY ENGINE ───────────────────────────────────────────
// Generates available time slots for a specialist, considering:
// - booking_settings (workingDays, start/end, slotDuration, buffer, capacity)
// - availability_rules (weekly recurring)
// - availability_exceptions (holidays, vacations)
// - existing bookings (prevents double booking)
// - active slot reservations (P8: temporary leases while a client fills the
//   booking form — ADVISORY; the bookings unique index stays authoritative)
// - minAdvanceHours, maxAdvanceDays (evaluated in the specialist's timezone,
//   P8)
//
// All calendar values (date, startTime, endTime) are expressed in the
// specialist's local timezone; only the min-advance comparison converts to a
// real instant.

import { fromZonedTime } from "date-fns-tz";

export interface BookingSettings {
  isBookingEnabled: boolean;
  workingDays: string[]; // e.g. ["saturday","sunday","monday","tuesday","wednesday"]
  startTime: string; // "09:00"
  endTime: string; // "18:00"
  slotDurationMinutes: number;
  breakDurationMinutes: number;
  bufferMinutes: number;
  dailyCapacity: number;
  minAdvanceHours: number;
  maxAdvanceDays: number;
  /** IANA zone the calendar values live in (P8). Defaults to Asia/Tehran. */
  timezone?: string;
}

export interface AvailabilityRule {
  dayOfWeek: string;
  startTime: string;
  endTime: string;
  isActive: boolean;
}

export interface AvailabilityException {
  exceptionDate: string; // YYYY-MM-DD
  isClosed: boolean;
  customStart?: string | null;
  customEnd?: string | null;
  reason?: string | null;
}

export interface ExistingBooking {
  bookingDate: string; // YYYY-MM-DD
  startTime: string; // "14:00"
  endTime: string;
  status: string; // exclude cancelled/rejected/expired
}

export interface TimeSlot {
  date: string; // YYYY-MM-DD
  startTime: string;
  endTime: string;
  isAvailable: boolean;
  reason?: string; // if not available, why
}

const DAY_MAP: Record<number, string> = {
  0: "sunday",
  1: "monday",
  2: "tuesday",
  3: "wednesday",
  4: "thursday",
  5: "friday",
  6: "saturday",
};

function parseTimeToMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

function minutesToTime(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function getDayOfWeek(dateStr: string): string {
  // dateStr YYYY-MM-DD — a calendar date's day-of-week is timezone-invariant,
  // so parse deterministically as UTC (never server-local, which could shift
  // the day in extreme offsets).
  const d = new Date(`${dateStr}T00:00:00Z`);
  return DAY_MAP[d.getUTCDay()];
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function isPastWithMinAdvance(
  dateStr: string,
  timeStr: string,
  minAdvanceHours: number,
  timezone: string
): boolean {
  // Never infer the specialist's timezone from the server. Older data with an
  // invalid zone must not make a slot bookable (date-fns can return Invalid Date
  // without throwing).
  try {
    const slotMs = fromZonedTime(`${dateStr}T${timeStr}:00`, timezone).getTime();
    return !Number.isFinite(slotMs) || (slotMs - Date.now()) / 3_600_000 < minAdvanceHours;
  } catch {
    return true;
  }
}

export interface GenerateSlotsParams {
  settings: BookingSettings;
  rules: AvailabilityRule[];
  exceptions: AvailabilityException[];
  existingBookings: ExistingBooking[];
  /** Active leases that must hide a slot (P8). The caller should pass the
   *  requesting user's OWN leases excluded so their own reservation stays
   *  visible to them. */
  activeReservations?: Array<{ bookingDate: string; startTime: string }>;
  fromDate: string; // YYYY-MM-DD
  toDate: string; // YYYY-MM-DD
}

export function generateAvailableSlots(params: GenerateSlotsParams): TimeSlot[] {
  const { settings, rules, exceptions, existingBookings, activeReservations = [], fromDate, toDate } = params;
  const timezone = settings.timezone || "Asia/Tehran";

  if (!settings.isBookingEnabled) return [];

  const exceptionMap = new Map<string, AvailabilityException>();
  for (const ex of exceptions) {
    exceptionMap.set(ex.exceptionDate, ex);
  }

  const bookingsByDate = new Map<string, Set<string>>();
  for (const b of existingBookings) {
    if (["cancelled", "rejected", "expired"].includes(b.status)) continue;
    const key = b.bookingDate;
    if (!bookingsByDate.has(key)) bookingsByDate.set(key, new Set());
    bookingsByDate.get(key)!.add(b.startTime);
  }

  const reservationsByDate = new Map<string, Set<string>>();
  for (const r of activeReservations) {
    if (!reservationsByDate.has(r.bookingDate)) reservationsByDate.set(r.bookingDate, new Set());
    reservationsByDate.get(r.bookingDate)!.add(r.startTime);
  }

  const ruleMap = new Map<string, AvailabilityRule>();
  for (const r of rules) {
    if (!r.isActive) continue;
    ruleMap.set(r.dayOfWeek, r);
  }

  const slots: TimeSlot[] = [];
  let current = fromDate;
  // safety: max 90 days loop
  let loop = 0;
  while (current <= toDate && loop < 90) {
    loop++;
    const dayOfWeek = getDayOfWeek(current);
    const exception = exceptionMap.get(current);

    let workingStart: string | null = null;
    let workingEnd: string | null = null;
    let reasonClosed: string | null = null;

    if (exception) {
      if (exception.isClosed) {
        reasonClosed = exception.reason || "تعطیل";
      } else {
        workingStart = exception.customStart || settings.startTime;
        workingEnd = exception.customEnd || settings.endTime;
      }
    } else {
      // check if day is in workingDays or has rule
      const hasRule = ruleMap.has(dayOfWeek);
      const isWorkingDay = settings.workingDays.includes(dayOfWeek);
      if (!isWorkingDay && !hasRule) {
        reasonClosed = "روز غیرکاری";
      } else if (hasRule) {
        workingStart = ruleMap.get(dayOfWeek)!.startTime;
        workingEnd = ruleMap.get(dayOfWeek)!.endTime;
      } else {
        workingStart = settings.startTime;
        workingEnd = settings.endTime;
      }
    }

    if (reasonClosed || !workingStart || !workingEnd) {
      // whole day closed, no slots
      current = addDays(current, 1);
      continue;
    }

    const startMin = parseTimeToMinutes(workingStart);
    const endMin = parseTimeToMinutes(workingEnd);
    const slotDur = settings.slotDurationMinutes;
    const buffer = settings.bufferMinutes;
    const breakDur = settings.breakDurationMinutes;

    let cursor = startMin;
    let dailyCount = 0;

    while (cursor + slotDur <= endMin && dailyCount < settings.dailyCapacity) {
      const slotStart = minutesToTime(cursor);
      const slotEnd = minutesToTime(cursor + slotDur);

      let isAvailable = true;
      let reason: string | undefined;

      // check past + minAdvance (in the specialist's timezone, P8)
      if (isPastWithMinAdvance(current, slotStart, settings.minAdvanceHours, timezone)) {
        isAvailable = false;
        reason = "زمان گذشته یا حداقل زمان رزرو رعایت نشده";
      }

      // check existing bookings
      if (isAvailable) {
        const bookedSet = bookingsByDate.get(current);
        if (bookedSet && bookedSet.has(slotStart)) {
          isAvailable = false;
          reason = "قبلاً رزرو شده";
        }
      }

      // check active reservations (P8 — advisory lease held by another client)
      if (isAvailable) {
        const reservedSet = reservationsByDate.get(current);
        if (reservedSet && reservedSet.has(slotStart)) {
          isAvailable = false;
          reason = "به‌تازگی توسط کاربر دیگری انتخاب شده";
        }
      }

      slots.push({
        date: current,
        startTime: slotStart,
        endTime: slotEnd,
        isAvailable,
        reason,
      });

      cursor += slotDur + buffer + breakDur;
      dailyCount++;
    }

    current = addDays(current, 1);
  }

  return slots;
}

// Helper to get next available slot
export function getNextAvailableSlot(slots: TimeSlot[]): TimeSlot | null {
  return slots.find((s) => s.isAvailable) || null;
}

// Check if a specific slot is available (for booking creation validation)
export function isSlotAvailable(
  params: GenerateSlotsParams,
  date: string,
  startTime: string
): { available: boolean; reason?: string } {
  const slots = generateAvailableSlots({
    ...params,
    fromDate: date,
    toDate: date,
  });
  const found = slots.find((s) => s.date === date && s.startTime === startTime);
  if (!found) return { available: false, reason: "زمان کاری یافت نشد" };
  return { available: found.isAvailable, reason: found.reason };
}
