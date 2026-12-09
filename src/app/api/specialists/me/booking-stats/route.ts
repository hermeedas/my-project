import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { specialistBookingStats, bookings } from "@/db/schema";
import { eq, count, and, sql } from "drizzle-orm";
import { withCallerUser, getSpecialistProfileForUser } from "../../../_lib/slice";
import { calculateReliability, getTrustLevel } from "@/core/booking/bookingReliability";

export async function GET(req: NextRequest) {
  return withCallerUser(req, async (auth) => {
  if (auth.callerUser.user.role !== "specialist") {
    return NextResponse.json({ error: "FORBIDDEN", message: "مخصوص متخصصین" }, { status: 403 });
  }
  const profile = await getSpecialistProfileForUser(auth.callerUser.user.id);
  if (!profile) return NextResponse.json({ error: "NOT_FOUND", message: "پروفایل یافت نشد" }, { status: 404 });

  let [stats] = await db.select().from(specialistBookingStats).where(eq(specialistBookingStats.specialistId, profile.id)).limit(1);

  if (!stats) {
    // Create default
    const [inserted] = await db.insert(specialistBookingStats).values({
      id: profile.id,
      specialistId: profile.id,
      totalBookings: 0,
    } as any).returning();
    stats = inserted as any;
  }

  // Aggregated in SQL. This used to load every booking the specialist has ever
  // had into memory just to produce four counts, so the request got linearly
  // slower and heavier for exactly the specialists who use the product most.
  const [agg] = await db
    .select({
      total: count(),
      completed: sql<number>`count(*) filter (where ${bookings.status} in ('completed','customer_confirmed','waiting_settlement','settled'))::int`,
      cancelledBySpec: sql<number>`count(*) filter (where ${bookings.status} = 'cancelled' and ${bookings.cancellationReason} like '%متخصص%')::int`,
      noShow: sql<number>`count(*) filter (where ${bookings.status} = 'no_show')::int`,
      activeBookings: sql<number>`count(*) filter (where ${bookings.status} in ('pending','confirmed','payment_pending','paid','in_progress','waiting_confirmation'))::int`,
      totalIncome: sql<number>`coalesce(sum(${bookings.price}) filter (where ${bookings.status} in ('paid','in_progress','waiting_confirmation','customer_confirmed','settled')), 0)::float8`,
    })
    .from(bookings)
    .where(eq(bookings.specialistId, profile.id));

  const total = Number(agg?.total ?? 0);
  const completed = Number(agg?.completed ?? 0);
  const cancelledBySpec = Number(agg?.cancelledBySpec ?? 0); // approximation
  const noShow = Number(agg?.noShow ?? 0);

  const reliability = calculateReliability({
    totalBookings: stats.totalBookings || total,
    completedBookings: stats.completedBookings || completed,
    cancelledBySpecialist: stats.cancelledBySpecialist,
    cancelledByClient: stats.cancelledByClient,
    noShowCount: stats.noShowCount || noShow,
    delayedStartCount: (stats as any).delayedStartCount || 0,
    avgResponseMinutes: stats.avgResponseMinutes || 30,
    rating: Number(profile.rating || 0),
    avgRating: Number((stats as any).avgRating || profile.rating || 0),
  });

  const trust = getTrustLevel(reliability.reliabilityScore);

  // Booking income, summed in SQL alongside the counts above.
  const totalIncome = Number(agg?.totalIncome ?? 0);

  return NextResponse.json({
    success: true,
    data: {
      stats,
      calculated: {
        totalBookings: total,
        completedBookings: completed,
        totalIncome,
        activeBookings: Number(agg?.activeBookings ?? 0),
      },
      reliability,
      trustLevel: trust,
    }
  });
  });
}
