// ─── KARIXO SLOT RESERVATION LEASE (P8) ───────────────────────────────────
// Temporary slot leases (Cal.diy pattern). A client reserves a slot while
// filling the booking form so two clients don't both see the same free slot.
//
// The lease is ADVISORY: the authoritative double-booking guard stays the
// bookings unique index (idx_bookings_no_double_booking). Lease expiry NEVER
// cancels a booking or payment — leases are pre-booking state only.
//
// Integrity:
//   - The partial unique index (specialist_id, booking_date, start_time)
//     WHERE status='active' makes concurrent reserve attempts on the same
//     slot resolve to exactly one winner (the loser sees a 23505).
//   - A user can only release their own lease (ownership check by reservedBy).
//   - Expired leases are filtered at read time and purged by the scheduled
//     cleanup job (idempotent DELETE).

import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import type { MaintenanceConnection } from "@/db/maintenance-connection";
import { slotReservations } from "@/db/schema";

export const SLOT_RESERVATION_TTL_MS = 10 * 60 * 1000; // 10 minutes, renewable

export interface SlotReservationInput {
  specialistId: string;
  bookingDate: string; // YYYY-MM-DD
  startTime: string; // "HH:MM"
  reservedBy: string; // user id
  expiresAt?: Date;
}

export interface ActiveSlotReservation {
  id: string;
  specialistId: string;
  bookingDate: string;
  startTime: string;
  reservedBy: string;
  expiresAt: Date;
  status: string;
}

/** Availability projection intentionally excludes lease IDs and user IDs. */
export interface AvailabilitySlotReservation {
  specialistId: string;
  bookingDate: string;
  startTime: string;
  heldByCaller: boolean;
  status: "active";
}

/**
 * Creates (or renews) an active lease for the caller. Idempotent per
 * (specialist, date, time, user): if the caller already holds the active
 * lease, it is renewed and returned. If another user holds it, the partial
 * unique index rejects the insert (23505) and null is returned.
 */
export async function createSlotReservation(
  input: SlotReservationInput
): Promise<ActiveSlotReservation | null> {
  const expiresAt = input.expiresAt ?? new Date(Date.now() + SLOT_RESERVATION_TTL_MS);

  // Renew-first: if the caller already holds the active lease, extend it.
  const [existing] = await db
    .select()
    .from(slotReservations)
    .where(
      and(
        eq(slotReservations.specialistId, input.specialistId),
        eq(slotReservations.bookingDate, input.bookingDate),
        eq(slotReservations.startTime, input.startTime),
        eq(slotReservations.reservedBy, input.reservedBy),
        eq(slotReservations.status, "active")
      )
    )
    .limit(1);
  if (existing) {
    await db
      .update(slotReservations)
      .set({ expiresAt })
      .where(eq(slotReservations.id, existing.id));
    return { ...existing, expiresAt };
  }

  try {
    const [row] = await db
      .insert(slotReservations)
      .values({
        specialistId: input.specialistId,
        bookingDate: input.bookingDate,
        startTime: input.startTime,
        reservedBy: input.reservedBy,
        expiresAt,
      })
      .returning();
    return row as unknown as ActiveSlotReservation;
  } catch (err) {
    // Unique violation on the partial index → another user holds the lease.
    // Drizzle wraps the PG error in a DrizzleQueryError whose `.cause` carries
    // the driver code.
    const code =
      (err as { code?: string })?.code ??
      (err as { cause?: { code?: string } })?.cause?.code;
    if (code === "23505") return null;
    throw err;
  }
}

/**
 * Releases the caller's own active lease for a slot. Only the lease holder
 * can release it (ownership enforced in the WHERE clause). Returns the
 * released row, or null when the caller holds no such lease.
 */
export async function releaseSlotReservation(input: {
  specialistId: string;
  bookingDate: string;
  startTime: string;
  reservedBy: string;
}): Promise<ActiveSlotReservation | null> {
  const [row] = await db
    .update(slotReservations)
    .set({ status: "released" })
    .where(
      and(
        eq(slotReservations.specialistId, input.specialistId),
        eq(slotReservations.bookingDate, input.bookingDate),
        eq(slotReservations.startTime, input.startTime),
        eq(slotReservations.reservedBy, input.reservedBy),
        eq(slotReservations.status, "active")
      )
    )
    .returning();
  return (row as unknown as ActiveSlotReservation | undefined) ?? null;
}

/**
 * Marks every active lease for the given slots as consumed (booking created).
 * Call this inside the SAME transaction that inserts the booking so the lease
 * can never be reused after a successful booking.
 */
export async function consumeSlotReservations(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  slots: Array<{ specialistId: string; bookingDate: string; startTime: string }>,
  reservedBy: string
): Promise<void> {
  if (slots.length === 0) return;
  for (const slot of slots) {
    await tx
      .update(slotReservations)
      .set({ status: "consumed" })
      .where(
        and(
          eq(slotReservations.specialistId, slot.specialistId),
          eq(slotReservations.bookingDate, slot.bookingDate),
          eq(slotReservations.startTime, slot.startTime),
          eq(slotReservations.reservedBy, reservedBy),
          eq(slotReservations.status, "active")
        )
      );
  }
}

/**
 * Active (unexpired) leases for a set of (specialist, date) — advisory
 * availability input for the slot generator.
 */
export async function getActiveReservations(
  specialistId: string,
  dates: string[]
): Promise<AvailabilitySlotReservation[]> {
  if (dates.length === 0) return [];
  const result = await db.execute(sql`SELECT booking_date,start_time,held_by_caller
    FROM public.karixo_rls_active_slot_reservations(${specialistId},${dates}::date[])`);
  return result.rows.map((row) => ({
    specialistId,
    bookingDate: String(row.booking_date),
    startTime: String(row.start_time),
    heldByCaller: Boolean(row.held_by_caller),
    status: "active",
  })) as AvailabilitySlotReservation[];
}

/** All active leases (for slot generation on arbitrary ranges). */
export async function getActiveReservationsForSpecialist(
  specialistId: string
): Promise<AvailabilitySlotReservation[]> {
  const result = await db.execute(sql`SELECT booking_date,start_time,held_by_caller
    FROM public.karixo_rls_active_slot_reservations(${specialistId},NULL::date[])`);
  return result.rows.map((row) => ({
    specialistId,
    bookingDate: String(row.booking_date),
    startTime: String(row.start_time),
    heldByCaller: Boolean(row.held_by_caller),
    status: "active",
  })) as AvailabilitySlotReservation[];
}

/**
 * Purges expired/released/consumed leases. Idempotent and bounded (resumable
 * via the same predicate — the WHERE only ever matches rows that SHOULD go,
 * and the batch CTE keeps each pass within a few hundred rows) — safe to run
 * from the scheduled cleanup job.
 */
export async function purgeExpiredSlotReservations(limit = 500, conn: MaintenanceConnection = db): Promise<number> {
  const result = await conn.execute(sql`SELECT public.karixo_rls_purge_slot_reservations(${limit}) AS deleted`);
  return Number((result.rows[0] as { deleted?: number | string } | undefined)?.deleted ?? 0);
}
