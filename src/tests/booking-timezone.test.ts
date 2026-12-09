// ─── KARIXO BOOKING TIMEZONE SUITE (P8) ────────────────────────────────────
// Unit tests for the timezone-aware availability engine:
//   - min-advance is computed in the SPECIALIST's zone, not the server's
//     (the exact bug P8 fixes: server-UTC interpretation of a wall-clock slot
//     value was off by the zone offset — for Asia/Tehran by +03:30).
//   - past slots and invalid IANA zones fail closed, independent of server TZ.
//   - calendar day-of-week is timezone-invariant and must not depend on the
//     server's local date (UTC-parse regression guard).
//   - calendar arithmetic across month boundaries.
//
// No database required — pure engine tests.

import { generateAvailableSlots, type BookingSettings } from "@/core/booking/availabilityEngine";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

const fixedNow = new Date("2026-07-15T12:15:00Z");

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, extra?: unknown) {
  if (ok) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.log(`❌ ${name}`, extra ?? "");
  }
}

function baseSettings(overrides: Partial<BookingSettings> = {}): BookingSettings {
  return {
    isBookingEnabled: true,
    workingDays: ["saturday", "sunday", "monday", "tuesday", "wednesday", "thursday", "friday"],
    startTime: "00:00",
    endTime: "24:00",
    slotDurationMinutes: 60,
    breakDurationMinutes: 0,
    bufferMinutes: 0,
    dailyCapacity: 40,
    minAdvanceHours: 0,
    maxAdvanceDays: 60,
    timezone: "Asia/Tehran",
    ...overrides,
  };
}

function slotOn(slots: Array<{ date: string; startTime: string; isAvailable: boolean; reason?: string }>, date: string, startTime: string) {
  return slots.find((s) => s.date === date && s.startTime === startTime);
}

async function main() {
  console.log("\n🕐 Karixo Booking Timezone Tests (P8)");
  console.log("==================================================");

  const now = fixedNow;

  // ── 1. minAdvanceHours evaluated in the specialist's zone ───────────────
  // Same wall-clock slot, two zones with a 1.5h offset (Berlin +02:00 summer,
  // Tehran +03:30 — Tehran is AHEAD, so the same wall clock is an EARLIER
  // instant there). With target = +6h and minAdvance = 4.6:
  //   Berlin instant ≥ 5.0h away → accepted (zoned math matters!)
  //   Tehran instant ≤ 4.5h away → rejected
  const target = new Date("2026-07-15T18:00:00Z");
  const dateStr = formatInTimeZone(target, "Europe/Berlin", "yyyy-MM-dd");
  const startTime = formatInTimeZone(target, "Europe/Berlin", "HH:00");

  const berlinSlots = generateAvailableSlots({
    settings: baseSettings({ timezone: "Europe/Berlin", minAdvanceHours: 4.6 }),
    rules: [],
    exceptions: [],
    existingBookings: [],
    fromDate: dateStr,
    toDate: dateStr,
  });
  const berlinSlot = slotOn(berlinSlots, dateStr, startTime);
  check(
    "minAdvance accepts a slot ≥5.0h away in Europe/Berlin (4.6h required)",
    !!berlinSlot && berlinSlot.isAvailable,
    berlinSlot
  );

  const tehranSlots = generateAvailableSlots({
    settings: baseSettings({ timezone: "Asia/Tehran", minAdvanceHours: 4.6 }),
    rules: [],
    exceptions: [],
    existingBookings: [],
    fromDate: dateStr,
    toDate: dateStr,
  });
  const tehranSlot = slotOn(tehranSlots, dateStr, startTime);
  check(
    "the SAME wall-clock slot is ≤4.5h away in Asia/Tehran → rejected",
    !!tehranSlot && !tehranSlot.isAvailable,
    tehranSlot
  );

  // ── 2. Server-UTC naive parse would call a past Tehran slot "available" ──
  // A wall time 1h ago in Tehran, interpreted as UTC, is 2.5h in the FUTURE.
  // The engine must interpret it in the specialist's zone → unavailable.
  const hourAgo = new Date(now.getTime() - 3600_000);
  const tehranDate = formatInTimeZone(hourAgo, "Asia/Tehran", "yyyy-MM-dd");
  const tehranStart = formatInTimeZone(hourAgo, "Asia/Tehran", "HH:00");

  const zonedSlots = generateAvailableSlots({
    settings: baseSettings({ timezone: "Asia/Tehran", minAdvanceHours: 1 }),
    rules: [],
    exceptions: [],
    existingBookings: [],
    fromDate: tehranDate,
    toDate: tehranDate,
  });
  const zonedSlot = slotOn(zonedSlots, tehranDate, tehranStart);
  check(
    "past slot in Asia/Tehran is unavailable (zoned interpretation)",
    !!zonedSlot && !zonedSlot.isAvailable,
    zonedSlot
  );

  const invalidZoneSlots = generateAvailableSlots({
    settings: baseSettings({ timezone: "Invalid/Zone", minAdvanceHours: 1 }),
    rules: [],
    exceptions: [],
    existingBookings: [],
    fromDate: tehranDate,
    toDate: tehranDate,
  });
  const invalidPast = slotOn(invalidZoneSlots, tehranDate, tehranStart);
  const invalidFuture = slotOn(invalidZoneSlots, tehranDate, "23:00");
  check("invalid IANA zone cannot make a past slot available", invalidPast?.isAvailable === false, invalidPast);
  check("invalid IANA zone cannot make an otherwise future slot available", invalidFuture?.isAvailable === false, invalidFuture);

  // ── 3. Day-of-week: timezone-invariant, UTC-parsed (no server-local drift) ──
  // 2027-01-01 is a Friday, 2027-01-02 a Saturday (asserted via Date.UTC, so
  // the test never depends on the runner's local zone).
  const jan1 = new Date(Date.UTC(2027, 0, 1)).getUTCDay(); // 5 = Friday
  const jan2 = new Date(Date.UTC(2027, 0, 2)).getUTCDay(); // 6 = Saturday
  const fridayIdx = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][jan1];
  const saturdayIdx = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][jan2];

  const fridaySlots = generateAvailableSlots({
    settings: baseSettings({ workingDays: [fridayIdx], minAdvanceHours: -100 }),
    rules: [],
    exceptions: [],
    existingBookings: [],
    fromDate: "2027-01-01",
    toDate: "2027-01-02",
  });
  check(
    `workingDays=[${fridayIdx}] → slots on Friday 2027-01-01, none on Saturday 2027-01-02`,
    slotOn(fridaySlots, "2027-01-01", "09:00")?.isAvailable === true &&
      slotOn(fridaySlots, "2027-01-02", "09:00") === undefined,
    fridaySlots.slice(0, 3)
  );

  const saturdaySlots = generateAvailableSlots({
    settings: baseSettings({ workingDays: [saturdayIdx], minAdvanceHours: -100 }),
    rules: [],
    exceptions: [],
    existingBookings: [],
    fromDate: "2027-01-01",
    toDate: "2027-01-02",
  });
  check(
    `workingDays=[${saturdayIdx}] → slots on Saturday 2027-01-02, none on Friday 2027-01-01`,
    slotOn(saturdaySlots, "2027-01-02", "09:00")?.isAvailable === true &&
      slotOn(saturdaySlots, "2027-01-01", "09:00") === undefined,
    saturdaySlots.slice(0, 3)
  );

  // ── 4. Calendar arithmetic across a month boundary ───────────────────────
  const monthBoundary = generateAvailableSlots({
    settings: baseSettings({ workingDays: ["sunday", "monday", "tuesday"], minAdvanceHours: -100 }),
    rules: [],
    exceptions: [],
    existingBookings: [],
    fromDate: "2027-02-27",
    toDate: "2027-03-02", // 27 Sat … 1 Mar Mon
  });
  const feb28 = new Date(Date.UTC(2027, 1, 28)).getUTCDay(); // 0 = Sunday
  const mar1 = new Date(Date.UTC(2027, 2, 1)).getUTCDay(); // 1 = Monday
  const feb28Idx = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][feb28];
  const mar1Idx = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][mar1];
  check(
    `addDays crosses Feb→Mar: 2027-02-28 (${feb28Idx}) and 2027-03-01 (${mar1Idx}) both generated`,
    slotOn(monthBoundary, "2027-02-28", "09:00")?.isAvailable === true &&
      slotOn(monthBoundary, "2027-03-01", "09:00")?.isAvailable === true,
    monthBoundary.map((s) => s.date).filter((d, i, a) => a.indexOf(d) === i)
  );

  // ── 5. Active reservations hide a slot (P8 lease advisory filter) ────────
  const reservedDate = formatInTimeZone(new Date(now.getTime() + 48 * 3600_000), "Asia/Tehran", "yyyy-MM-dd");
  const withoutReservation = generateAvailableSlots({
    settings: baseSettings({ minAdvanceHours: 0 }),
    rules: [],
    exceptions: [],
    existingBookings: [],
    activeReservations: [],
    fromDate: reservedDate,
    toDate: reservedDate,
  });
  const withReservation = generateAvailableSlots({
    settings: baseSettings({ minAdvanceHours: 0 }),
    rules: [],
    exceptions: [],
    existingBookings: [],
    activeReservations: [{ bookingDate: reservedDate, startTime: "10:00" }],
    fromDate: reservedDate,
    toDate: reservedDate,
  });
  check(
    "slot available without a lease, hidden with an active lease",
    slotOn(withoutReservation, reservedDate, "10:00")?.isAvailable === true &&
      slotOn(withReservation, reservedDate, "10:00")?.isAvailable === false,
    {
      without: slotOn(withoutReservation, reservedDate, "10:00"),
      with: slotOn(withReservation, reservedDate, "10:00"),
    }
  );

  console.log(`\nBooking timezone suite: ${passed} passed, ${failed} failed`);
  process.exitCode = failed > 0 ? 1 : 0;
}

const originalDateNow = Date.now;
Date.now = () => fixedNow.getTime();
main().catch((err) => {
  console.error("❌ booking timezone suite crashed:", err);
  process.exitCode = 1;
}).finally(() => {
  Date.now = originalDateNow;
});
