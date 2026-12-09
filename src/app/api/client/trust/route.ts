import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { customerBookingStats, clientProfiles } from "@/db/schema";
import { eq, sql } from "drizzle-orm";
import { withCallerUser } from "../../_lib/slice";
import { calculateCustomerReliability } from "@/core/booking/customerReliability";

// ─── CUSTOMER TRUST CENTER — SERVER-SIDE, NO INTERNAL RISK EXPOSED ────────

export async function GET(req: NextRequest) {
  return withCallerUser(req, async (auth) => {
  if (auth.callerUser.user.role !== "client" && auth.callerUser.user.role !== "admin" && auth.callerUser.user.role !== "super_admin") {
    return NextResponse.json({ error: "FORBIDDEN", message: "مخصوص مشتریان" }, { status: 403 });
  }

  const [clientProfile] = await db.select({ id: clientProfiles.id }).from(clientProfiles).where(eq(clientProfiles.userId, auth.callerUser.user.id)).limit(1);
  if (!clientProfile) return NextResponse.json({ error: "NOT_FOUND", message: "پروفایل یافت نشد" }, { status: 404 });

  await db.execute(sql`SELECT public.karixo_rls_ensure_customer_booking_stats(${clientProfile.id})`);
  const [stats] = await db.select().from(customerBookingStats)
    .where(eq(customerBookingStats.clientId, clientProfile.id)).limit(1);

  const reliability = calculateCustomerReliability({
    totalBookings: stats.totalBookings,
    completedBookings: stats.completedBookings,
    cancelledByCustomer: stats.cancelledByCustomer,
    noShowCount: stats.noShowCount,
    fakeBookingsCount: stats.fakeBookingsCount,
    activeBookingsCount: stats.activeBookingsCount,
  });

  // User-friendly display, not internal fraud score
  let displayStatus = "مشتری قابل اعتماد";
  let depositRequired = false;
  let activeLimit = 5;

  if (reliability.trustLevel === "limited") {
    displayStatus = "نیاز به پیش‌پرداخت";
    depositRequired = true;
    activeLimit = 2;
  } else if (reliability.trustLevel === "blocked") {
    displayStatus = "حساب نیاز به بررسی — محدودیت رزرو";
    depositRequired = true;
    activeLimit = 1;
  } else if (reliability.trustLevel === "trusted") {
    displayStatus = "مشتری قابل اعتماد عالی";
  }

  return NextResponse.json({
    success: true,
    data: {
      reliabilityScore: reliability.reliabilityScore,
      trustLevel: reliability.trustLevel,
      trustLabelFa: reliability.trustLabelFa,
      displayStatus, // user-friendly, not fraud score
      completedBookings: stats.completedBookings,
      totalBookings: stats.totalBookings,
      cancellationRate: reliability.cancellationRate,
      noShowRate: reliability.noShowRate,
      activeBookingLimit: activeLimit,
      depositRequired,
      restrictions: {
        isLimited: stats.isLimited,
        isBlocked: stats.isBlocked,
        reason: stats.limitedReason,
      },
      // DO NOT expose: internal fraud score, rule IDs, hidden thresholds, IP/device, fraud signals
    }
  });
  });
}
