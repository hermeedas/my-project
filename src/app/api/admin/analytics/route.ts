import { NextRequest, NextResponse } from "next/server";
import { withPlatformAdminAccess } from "../../_lib/authorization";
import { db } from "@/db";
import { and, count, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { payments, requests, categories, offers, users, specialistProfiles } from "@/db/schema";
import { identityApprovedFilter } from "@/db/identity-status";

const CAPTURED_PAYMENT_STATUSES = [
  "paid", "held_in_escrow", "service_completed", "release_requested", "settled",
  "refund_processing", "partially_refunded", "refunded",
] as const;

export async function GET(req: NextRequest) {
  return withPlatformAdminAccess(req, async (_auth) => {
  try {
    const now = new Date();
    // Last 7 days
    const last7 = Array.from({ length: 7 }).map((_, i) => {
      const d = new Date(now);
      d.setDate(now.getDate() - 6 + i);
      return d;
    });
    const dayNames = ["یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه", "شنبه"];

    const revenueByDay = await Promise.all(
      last7.map(async (d) => {
        const start = new Date(d.getFullYear(), d.getMonth(), d.getDate());
        const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
        const [row] = await db
          .select({ total: sql<number>`coalesce(sum(${payments.amount} + coalesce(${payments.customerFeeAmount}, 0)), 0)` })
          .from(payments)
          .where(and(
            inArray(payments.status, CAPTURED_PAYMENT_STATUSES),
            gte(payments.paidAt, start),
            sql`${payments.paidAt} < ${end}`
          ));
        return { day: dayNames[d.getDay()] ?? `${d.getDate()}`, value: Number(row?.total ?? 0) };
      })
    );

    // Requests by category — real from DB
    const catRows = await db
      .select({ categoryId: requests.categoryId, categoryName: categories.name, count: count() })
      .from(requests)
      .leftJoin(categories, eq(requests.categoryId, categories.id))
      .groupBy(requests.categoryId, categories.name)
      .orderBy(desc(count()))
      .limit(20);

    const colors = ["#3b82f6", "#22c55e", "#f59e0b", "#ef4444", "#a855f7", "#71717a"];
    const requestsByCategory = catRows.map((r, i) => ({
      label: r.categoryName || r.categoryId,
      value: Number(r.count),
      color: colors[i % colors.length],
    }));

    // Funnel — real counts
    const [totalUsers] = await db.select({ value: count() }).from(users);
    const [totalRequests] = await db.select({ value: count() }).from(requests);
    const [requestsWithOffer] = await db.select({ value: sql<number>`count(distinct ${offers.requestId})` }).from(offers);
    const [requestsWithAcceptedOffer] = await db.select({
      value: sql<number>`count(distinct ${offers.requestId})`,
    }).from(offers).where(eq(offers.status, "accepted"));
    const [paymentAttempts] = await db.select({ value: count() }).from(payments);
    const [successfulPayments] = await db.select({ value: count() }).from(payments).where(inArray(payments.status, CAPTURED_PAYMENT_STATUSES));
    const [paidRequests] = await db.select({
      value: sql<number>`count(distinct ${payments.requestId})`,
    }).from(payments).where(inArray(payments.status, CAPTURED_PAYMENT_STATUSES));
    const [completed] = await db
      .select({ value: count() })
      .from(requests)
      .where(sql`${requests.status} in ('service_completed','customer_confirmed','waiting_settlement','settled')`);

    const funnel = [
      { label: "ثبت‌نام", value: Number(totalUsers?.value ?? 0) },
      { label: "درخواست", value: Number(totalRequests?.value ?? 0) },
      { label: "دریافت پیشنهاد", value: Number(requestsWithOffer?.value ?? 0) },
      { label: "پذیرش پیشنهاد", value: Number(requestsWithAcceptedOffer?.value ?? 0) },
      { label: "پرداخت موفق", value: Number(paidRequests?.value ?? 0) },
      { label: "تکمیل", value: Number(completed?.value ?? 0) },
    ];

    // KPIs — real
    const [activeSpecialists] = await db
      .select({ value: count() })
      .from(specialistProfiles)
      .where(and(identityApprovedFilter(), eq(specialistProfiles.isAvailable, true)));
    const [avgTicket] = await db
      .select({ avg: sql<number>`coalesce(avg(${payments.amount}),0)` })
      .from(payments)
      .where(inArray(payments.status, CAPTURED_PAYMENT_STATUSES));

    const totalReq = Number(totalRequests?.value ?? 0);
    const acceptedRequests = Number(requestsWithAcceptedOffer?.value ?? 0);
    const attemptCount = Number(paymentAttempts?.value ?? 0);
    const successfulAttemptCount = Number(successfulPayments?.value ?? 0);
    const offerConversion = totalReq > 0 ? Math.round((acceptedRequests / totalReq) * 1000) / 10 : 0;
    const paymentSuccess = attemptCount > 0 ? Math.round((successfulAttemptCount / attemptCount) * 1000) / 10 : 0;

    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const [thirtyDayPaid] = await db.select({
      total: sql<number>`coalesce(sum(${payments.amount} + coalesce(${payments.customerFeeAmount}, 0)), 0)`,
    }).from(payments).where(and(
      inArray(payments.status, CAPTURED_PAYMENT_STATUSES),
      gte(payments.paidAt, thirtyDaysAgo)
    ));

    return NextResponse.json({
      success: true,
      data: {
        revenueByDay,
        requestsByCategory,
        funnel,
        kpis: {
          registrationRate: null, // No visit/session denominator exists; do not fabricate a rate.
          offerConversion,
          paymentSuccess,
          avgTicketSize: Number(avgTicket?.avg ?? 0),
          activeSpecialists: Number(activeSpecialists?.value ?? 0),
          monthlyRevenue: Number(thirtyDayPaid?.total ?? 0),
        },
      },
    });
  } catch (err) {
    console.error("[admin/analytics] real query error", err);
    return NextResponse.json({
      success: false,
      error: "ANALYTICS_UNAVAILABLE",
      message: "گزارش تحلیلی موقتاً در دسترس نیست",
    });
  }
  });
}
