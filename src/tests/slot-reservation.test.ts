// ─── KARIXO SLOT RESERVATION SUITE (P8) ────────────────────────────────────
// Integration tests for the advisory slot lease (Cal.diy pattern):
//   - migration 0026 applied (slot_reservations table + booking_settings.timezone)
//   - create → renew (same holder) → second holder rejected (partial unique
//     index → the concurrent-winner guarantee)
//   - release ownership (only the holder can release)
//   - consume inside the booking transaction (lease can never be reused)
//   - expiry: unexpired visible to the availability query, expired purged
//   - scheduled purge (idempotent, bounded) — the P8 scheduler hook
//
// Talks to a real database (same pattern as the other suites): requires
// DATABASE_URL and migration 0026 applied.

import { db } from "@/db";
import { runWithRlsUserIdentity } from "@/db/rls-identity";
import { eq, sql } from "drizzle-orm";
import { users, specialistProfiles, bookingSettings, slotReservations } from "@/db/schema";
import {
  createSlotReservation,
  releaseSlotReservation,
  consumeSlotReservations,
  getActiveReservationsForSpecialist,
  purgeExpiredSlotReservations,
  SLOT_RESERVATION_TTL_MS,
} from "@/core/booking/slotReservation";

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

/** Deterministic pseudo-phone from an id — unique per seed. */
function phoneFromId(id: string, prefix: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 1_000_000;
  return `${prefix}${String(h).padStart(7, "0")}`;
}

async function main() {
  console.log("\n🗓️  Karixo Slot Reservation Tests (P8)");
  console.log("==================================================");

  if (!process.env.DATABASE_URL) {
    console.error("❌ DATABASE_URL is not set — this suite requires a real database.");
    process.exit(1);
  }

  const stamp = Date.now().toString(36);
  const specialistUserId = `usr_p8_spec_${stamp}`;
  const specialistId = `sp_p8_${stamp}`;
  const clientA = `usr_p8_a_${stamp}`;
  const clientB = `usr_p8_b_${stamp}`;
  const dateA = "2027-03-06"; // a Saturday
  const timeA = "10:00";
  const timeB = "11:00";
  const createdIds: string[] = [];
  const asUser = <T>(subject: string, work: () => Promise<T>) =>
    runWithRlsUserIdentity({ kind: "user", subject }, work);

  try {
    // ── 0. Migration applied ──────────────────────────────────────────────
    const tbl = await db.execute(sql`SELECT 1 AS x FROM information_schema.tables
      WHERE table_schema='public' AND table_name='slot_reservations'`);
    check("migration 0026 applied: slot_reservations table exists", tbl.rows.length === 1);

    const tzCol = await db.execute(sql`SELECT column_default FROM information_schema.columns
      WHERE table_name='booking_settings' AND column_name='timezone'`);
    check(
      "migration 0026 applied: booking_settings.timezone defaults to Asia/Tehran",
      tzCol.rows[0]?.column_default === "'Asia/Tehran'::character varying",
      tzCol.rows
    );

    // ── Seed: specialist + two clients ────────────────────────────────────
    await db.insert(users).values([
      { id: specialistUserId, phone: phoneFromId(specialistUserId, "0932"), role: "specialist", isActive: true, isVerified: true },
      { id: clientA, phone: phoneFromId(clientA, "0933"), role: "client", isActive: true, isVerified: true },
      { id: clientB, phone: phoneFromId(clientB, "0934"), role: "client", isActive: true, isVerified: true },
    ]).onConflictDoNothing();
    await db.insert(specialistProfiles).values({
      id: specialistId,
      userId: specialistUserId,
      verificationStatus: "verified",
      rating: "4.5",
      trustScore: 80,
      verificationLevel: "VERIFIED",
      workHours: { days: ["saturday", "sunday"], start: "09:00", end: "18:00" },
    }).onConflictDoNothing();
    await db.insert(bookingSettings).values({
      specialistId,
      isBookingEnabled: true,
      workingDays: ["saturday"],
      startTime: "09:00",
      endTime: "18:00",
      slotDurationMinutes: 60,
      timezone: "Asia/Tehran",
    }).onConflictDoNothing();

    // ── 1. Create + visibility ────────────────────────────────────────────
    const lease = await asUser(clientA, () => createSlotReservation({
      specialistId,
      bookingDate: dateA,
      startTime: timeA,
      reservedBy: clientA,
    }));
    check("createSlotReservation returns an active lease", !!lease && lease.status === "active", lease);
    if (lease) createdIds.push(lease.id);

    const visible = await asUser(clientA, () => getActiveReservationsForSpecialist(specialistId));
    check(
      "unexpired lease hides its slot from availability without exposing lease identity",
      visible.some((r) => r.bookingDate === dateA && r.startTime === timeA) &&
        visible.filter((r) => r.bookingDate === dateA && r.startTime === timeA)
          .every((r) => Object.keys(r).sort().join(",") === "bookingDate,heldByCaller,specialistId,startTime,status"),
      visible
    );

    // ── 2. Renew by same holder (idempotent) ───────────────────────────────
    const renewed = await asUser(clientA, () => createSlotReservation({
      specialistId,
      bookingDate: dateA,
      startTime: timeA,
      reservedBy: clientA,
      expiresAt: new Date(Date.now() + SLOT_RESERVATION_TTL_MS * 2),
    }));
    check(
      "same holder re-reserve renews the SAME lease (no second row)",
      !!renewed && renewed.id === lease?.id && renewed.expiresAt > lease!.expiresAt,
      renewed
    );

    // ── 3. Concurrent winner: second holder rejected ──────────────────────
    const other = await asUser(clientB, () => createSlotReservation({
      specialistId,
      bookingDate: dateA,
      startTime: timeA,
      reservedBy: clientB,
    }));
    check("second holder on the same slot gets null (partial unique index wins)", other === null, other);
    const count = await asUser(clientA, () => db
      .select({ n: sql<number>`count(*)::int` })
      .from(slotReservations)
      .where(eq(slotReservations.specialistId, specialistId)));
    check("exactly one active lease row for the contended slot", count[0]?.n === 1, count);

    // ── 4. Release: only the holder ───────────────────────────────────────
    const releaseByOther = await asUser(clientB, () => releaseSlotReservation({
      specialistId,
      bookingDate: dateA,
      startTime: timeA,
      reservedBy: clientB,
    }));
    check("non-holder release is a no-op (ownership enforced)", releaseByOther === null, releaseByOther);

    const released = await asUser(clientA, () => releaseSlotReservation({
      specialistId,
      bookingDate: dateA,
      startTime: timeA,
      reservedBy: clientA,
    }));
    check("holder release succeeds and returns the row", !!released && released.status === "released", released);

    const releasedAgain = await asUser(clientA, () => releaseSlotReservation({
      specialistId,
      bookingDate: dateA,
      startTime: timeA,
      reservedBy: clientA,
    }));
    check("double release returns null (already released)", releasedAgain === null, releasedAgain);

    // ── 5. Consume inside the booking transaction ─────────────────────────
    const lease2 = await asUser(clientA, () => createSlotReservation({
      specialistId,
      bookingDate: dateA,
      startTime: timeB,
      reservedBy: clientA,
    }));
    if (lease2) createdIds.push(lease2.id);
    check("second slot leased", !!lease2, lease2);

    await asUser(clientA, () => db.transaction(async (tx) => {
      await consumeSlotReservations(tx, [{ specialistId, bookingDate: dateA, startTime: timeB }], clientA);
    }));
    const afterConsume = await asUser(clientA, () => getActiveReservationsForSpecialist(specialistId));
    check(
      "consumed lease disappears from active availability (cannot be reused)",
      !afterConsume.some((r) => r.bookingDate === dateA && r.startTime === timeB),
      afterConsume
    );

    // ── 6. Expiry: invisible to availability, purged by the cleanup job ───
    const lease3 = await asUser(clientA, () => createSlotReservation({
      specialistId,
      bookingDate: "2027-03-07",
      startTime: "12:00",
      reservedBy: clientA,
      expiresAt: new Date(Date.now() - 1000), // already expired
    }));
    if (lease3) createdIds.push(lease3.id);
    const afterExpired = await asUser(clientA, () => getActiveReservationsForSpecialist(specialistId));
    check("expired lease is invisible to the availability query", !afterExpired.some((r) => r.bookingDate === "2027-03-07"), afterExpired);

    // Recreate one expired + keep the released row; purge should delete both
    // expired-active and old terminal rows, and leave nothing behind.
    const purged = await asUser(clientA, () => purgeExpiredSlotReservations(100));
    check("purge deletes the expired lease (and terminal rows older than TTL)", purged >= 1, purged);

    const allRows = await asUser(clientA, () => db
      .select({ status: slotReservations.status, id: slotReservations.id })
      .from(slotReservations)
      .where(eq(slotReservations.specialistId, specialistId)));
    check("no active leases remain after purge for this specialist", allRows.every((r) => r.status !== "active"), allRows);

    // ── 7. Purge idempotent + bounded ─────────────────────────────────────
    const purged2 = await asUser(clientA, () => purgeExpiredSlotReservations(100));
    check("second purge pass is a no-op (idempotent)", purged2 === 0, purged2);

    // ── 8. booking_settings.timezone persists (settings path) ─────────────
    await asUser(specialistUserId, () => db
      .update(bookingSettings)
      .set({ timezone: "Europe/Berlin" })
      .where(eq(bookingSettings.specialistId, specialistId)));
    const [updatedSettings] = await asUser(specialistUserId, () => db
      .select({ timezone: bookingSettings.timezone })
      .from(bookingSettings)
      .where(eq(bookingSettings.specialistId, specialistId))
      .limit(1));
    check("booking_settings.timezone update persists", updatedSettings?.timezone === "Europe/Berlin", updatedSettings);
  } catch (err) {
    console.error("❌ slot reservation suite crashed:", err);
    failed++;
  } finally {
    // Cleanup: explicit deletes (FK cascades also remove slot_reservations).
    await db
      .delete(slotReservations)
      .where(eq(slotReservations.specialistId, specialistId))
      .catch(() => {});
    await db.delete(bookingSettings).where(eq(bookingSettings.specialistId, specialistId)).catch(() => {});
    await db.delete(specialistProfiles).where(eq(specialistProfiles.id, specialistId)).catch(() => {});
    for (const id of [clientA, clientB, specialistUserId]) {
      await db.delete(users).where(eq(users.id, id)).catch(() => {});
    }
    console.log(`\nSlot reservation suite: ${passed} passed, ${failed} failed`);
    process.exit(failed > 0 ? 1 : 0);
  }
}

main();
