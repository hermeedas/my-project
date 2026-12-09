// ─── AUTO-RELEASE AFTER SAFETY WINDOW ───────────────────────────────────
// Checks bookings in waiting_confirmation past autoReleaseAt and auto-confirms.
// Should be run via cron (e.g. every hour) or via system API.
//
// Financial safety (P2 hardening):
//   - The UPDATE is guarded by the SAME status predicate as the SELECT
//     (`status = 'waiting_confirmation' AND auto_release_at <= now`), so two
//     overlapping runs cannot double-release: the second run's UPDATE matches
//     0 rows because the row is no longer `waiting_confirmation`.
//   - The bookingEvents audit row is inserted ONLY when the UPDATE actually
//     flipped a row (checked via RETURNING), so a lost race never produces a
//     duplicate auto_release event.
//   - `disputed` rows are never touched (they are not `waiting_confirmation`).
//   - This service only flips booking status; it never touches ledger, wallet,
//     escrow, or settlement (settlement stays staff-approved elsewhere).

import { db } from "@/db";
import type { MaintenanceConnection } from "@/db/maintenance-connection";
import { bookings, bookingEvents, systemSettings } from "@/db/schema";
import { eq, and, lte, asc, sql } from "drizzle-orm";

export async function autoReleaseExpiredConfirmations(conn: MaintenanceConnection = db, callerOwnsTransaction = false): Promise<{ processed: number; bookings: string[] }> {
  // Get safety window hours from system settings
  let safetyHours = 24;
  try {
    const [setting] = await conn.select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, "booking.auto_release_hours")).limit(1);
    if (setting) {
      const val = setting.value as any;
      safetyHours = typeof val === "number" ? val : parseInt(val) || 24;
    }
  } catch (err) {
    // An error on a locked session must abort its savepoint before continuing.
    if (conn !== db) throw err;
  }

  const now = new Date();
  const due = and(eq(bookings.status, "waiting_confirmation"), lte(bookings.autoReleaseAt, now));
  const apply = async (tx: MaintenanceConnection) => {
    const expired = await tx.select({ id: bookings.id, autoReleaseAt: bookings.autoReleaseAt }).from(bookings)
      .where(due).orderBy(asc(bookings.autoReleaseAt), asc(bookings.id))
      .limit(100).for("update", { skipLocked: true });
    const processedIds: string[] = [];

    for (const booking of expired) {
      const flipped = await tx.update(bookings).set({
        status: "customer_confirmed",
        customerConfirmedAt: now,
        autoReleaseAt: null,
        updatedAt: now,
      }).where(and(eq(bookings.id, booking.id), due)).returning({ id: bookings.id });
      if (flipped.length === 0) continue;

      // Status and audit event commit or roll back together; no money moves here.
      const [event] = await tx.insert(bookingEvents).values({
        bookingId: booking.id,
        actorId: null,
        actorRole: "system",
        fromStatus: "waiting_confirmation",
        toStatus: "customer_confirmed",
        action: "auto_release",
        description: `تایید خودکار پس از Safety Window ${safetyHours} ساعت — مشتری در مهلت اعتراض نکرد`,
        metadata: { safetyHours, autoReleaseAt: booking.autoReleaseAt },
      }).returning({ id: bookingEvents.id });
      await tx.execute(sql`SELECT public.karixo_rls_apply_booking_stats_event(${event.id}::uuid)`);
      processedIds.push(booking.id);
    }
    return { processed: processedIds.length, bookings: processedIds };
  };
  return callerOwnsTransaction ? apply(conn) : conn.transaction(apply);
}
