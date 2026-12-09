import { NextRequest, NextResponse } from "next/server";
import { guardAdminDashboard } from "../../_lib/guards";
import { pool } from "@/db";
import { db } from "@/db";
import { runWithRlsUserIdentity } from "@/db/rls-identity";
import { and, count, eq, gte, inArray, sql } from "drizzle-orm";
import {
  users,
  specialistProfiles,
  requests,
  payments,
  escrows,
  disputes,
  tickets,
  verificationDocuments,
} from "@/db/schema";
import { identityApprovedFilter } from "@/db/identity-status";

const CAPTURED_PAYMENT_STATUSES = [
  "paid", "held_in_escrow", "service_completed", "release_requested", "settled",
  "refund_processing", "partially_refunded", "refunded",
] as const;

export async function GET(req: NextRequest) {
  const guard = await guardAdminDashboard(req);
  if (!guard.ok) return guard.res;

  // users and user_activity_logs are row-level secured (0102): the KPI
  // counts and the audit feed only resolve under the caller's verified
  // platform-admin identity.
  return runWithRlsUserIdentity({ kind: "user", subject: guard.ctx.user.id }, async () => {
  let database = { ok: false, latencyMs: 0 };
  try {
    const start = Date.now();
    await pool.query("select 1");
    database = { ok: true, latencyMs: Date.now() - start };
  } catch {
    database = { ok: false, latencyMs: 0 };
  }

  try {
    // Real KPIs from PostgreSQL — no mock figures
    const [usersCount] = await db.select({ value: count() }).from(users);
    const [activeSpecialists] = await db
      .select({ value: count() })
      .from(specialistProfiles)
      .where(and(identityApprovedFilter(), eq(specialistProfiles.isAvailable, true)));
    const [activeRequests] = await db
      .select({ value: count() })
      .from(requests)
      .where(sql`${requests.status} not in ('settled','cancelled')`);
    const [revenue] = await db
      .select({
        total: sql<number>`coalesce(sum(${payments.amount}),0)`,
        commission: sql<number>`coalesce(sum(${payments.commissionAmount}),0)`,
      })
      .from(payments)
.where(inArray(payments.status, CAPTURED_PAYMENT_STATUSES));
    const [pendingSettlements] = await db
      .select({ value: count() })
      .from(escrows)
      .where(eq(escrows.status, "release_requested"));
    const [openDisputes] = await db
      .select({ value: count() })
      .from(disputes)
      .where(sql`${disputes.status} in ('opened','under_review','waiting_evidence')`);
    const [pendingVerifications] = await db
      .select({ value: count() })
      .from(verificationDocuments)
      .where(eq(verificationDocuments.status, "pending"));
    // Approved-but-expired evidence is invisible to the pending queue — count
    // it explicitly so moderators can chase re-uploads.
    const [expiredVerifications] = await db
      .select({ value: count() })
      .from(verificationDocuments)
      .where(sql`${verificationDocuments.status}='approved' AND ${verificationDocuments.expiresAt} <= now()`);
    const [unansweredTickets] = await db
      .select({ value: count() })
      .from(tickets)
      .where(eq(tickets.status, "open"));

    const totalUsers = Number(usersCount?.value ?? 0);
    const activeSpecialistsCount = Number(activeSpecialists?.value ?? 0);
    const activeRequestsCount = Number(activeRequests?.value ?? 0);
    const totalRevenue = Number(revenue?.total ?? 0);
    const totalCommission = Number(revenue?.commission ?? 0);
    const pendingSettlementsCount = Number(pendingSettlements?.value ?? 0);
    const openDisputesCount = Number(openDisputes?.value ?? 0);
    const pendingVerificationsCount = Number(pendingVerifications?.value ?? 0);
    const expiredVerificationsCount = Number(expiredVerifications?.value ?? 0);
    const unansweredTicketsCount = Number(unansweredTickets?.value ?? 0);

    // Charts — real last 6 months aggregated from payments/requests
    // For simplicity, we generate last 6 months labels and query per month
    const now = new Date();
    const monthsFa = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];
    // Use last 6 months from Jalali? For simplicity use last 6 calendar months
    const last6 = Array.from({ length: 6 }).map((_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - 5 + i, 1);
      return d;
    });

    const revenueTrend = await Promise.all(
      last6.map(async (d) => {
        const start = new Date(d.getFullYear(), d.getMonth(), 1);
        const end = new Date(d.getFullYear(), d.getMonth() + 1, 1);
        const [row] = await db
          .select({ total: sql<number>`coalesce(sum(${payments.amount}),0)` })
          .from(payments)
          .where(and(inArray(payments.status, CAPTURED_PAYMENT_STATUSES), gte(payments.paidAt, start), sql`${payments.paidAt} < ${end}`));
        return { label: monthsFa[d.getMonth()] ?? `${d.getMonth() + 1}`, value: Number(row?.total ?? 0) };
      })
    );

    const requestTrend = await Promise.all(
      last6.map(async (d) => {
        const start = new Date(d.getFullYear(), d.getMonth(), 1);
        const end = new Date(d.getFullYear(), d.getMonth() + 1, 1);
        const [row] = await db
          .select({ value: count() })
          .from(requests)
          .where(and(gte(requests.createdAt, start), sql`${requests.createdAt} < ${end}`));
        return { label: monthsFa[d.getMonth()] ?? `${d.getMonth() + 1}`, value: Number(row?.value ?? 0) };
      })
    );

    // User growth last 6 months
    const userGrowth = await Promise.all(
      last6.map(async (d) => {
        const start = new Date(d.getFullYear(), d.getMonth(), 1);
        const end = new Date(d.getFullYear(), d.getMonth() + 1, 1);
        const [row] = await db
          .select({ value: count() })
          .from(users)
          .where(and(gte(users.createdAt, start), sql`${users.createdAt} < ${end}`));
        return { label: monthsFa[d.getMonth()] ?? `${d.getMonth() + 1}`, value: Number(row?.value ?? 0) };
      })
    );

    // Conversion funnel — real counts
    const [totalRequests] = await db.select({ value: count() }).from(requests);
    const [withOffers] = await db
      .select({ value: count() })
      .from(requests)
      .where(sql`${requests.offerCount} > 0`);
    const [paidRequests] = await db
      .select({ value: sql<number>`count(distinct ${payments.requestId})` })
      .from(payments)
      .where(inArray(payments.status, CAPTURED_PAYMENT_STATUSES));
    const [completed] = await db
      .select({ value: count() })
      .from(requests)
      .where(sql`${requests.status} in ('service_completed','customer_confirmed','waiting_settlement','settled')`);

    const conversion = [
      { label: "درخواست", value: Number(totalRequests?.value ?? 0) },
      { label: "پیشنهاد", value: Number(withOffers?.value ?? 0) },
      { label: "پرداخت", value: Number(paidRequests?.value ?? 0) },
      { label: "خدمت تکمیل‌شده", value: Number(completed?.value ?? 0) },
    ];

    // Recent activity — real from user_activity_logs if available, else empty
    let recentActivity: Array<{ id: string; title: string; detail: string; at: string; type: string }> = [];
    try {
      const { userActivityLogs } = await import("@/db/schema");
      const { desc } = await import("drizzle-orm");
      const logs = await db.select().from(userActivityLogs).orderBy(desc(userActivityLogs.createdAt)).limit(5);
      recentActivity = logs.map((l) => ({
        id: l.id,
        title: l.action,
        detail: `${l.entityType} ${l.entityId ?? ""}`.trim(),
        at: l.createdAt.toISOString(),
        type: l.entityType,
      }));
    } catch {
      recentActivity = [];
    }

    return NextResponse.json({
      success: true,
      data: {
        kpis: {
          totalUsers,
          activeSpecialists: activeSpecialistsCount,
          activeRequests: activeRequestsCount,
          totalRevenue,
          totalCommission,
          pendingSettlements: pendingSettlementsCount,
          openDisputes: openDisputesCount,
          pendingVerifications: pendingVerificationsCount,
          expiredVerifications: expiredVerificationsCount,
        },
        charts: {
          revenueTrend,
          requestTrend,
          userGrowth,
          conversion,
        },
        recentActivity,
        urgentActions: {
          pendingVerifications: pendingVerificationsCount,
          expiredVerifications: expiredVerificationsCount,
          openDisputes: openDisputesCount,
          pendingSettlements: pendingSettlementsCount,
          unansweredTickets: unansweredTicketsCount,
        },
        systemHealth: {
          api: { ok: true, label: "این مسیر پاسخ‌گو است؛ پایش کلی انجام نشده" },
          database: { ok: database.ok, label: database.ok ? "query موفق" : "اتصال ناموفق", latencyMs: database.latencyMs },
          storage: {
            ok: false,
            label: ((process.env.STORAGE_PROVIDER === "arvan" && process.env.ARVAN_S3_ENDPOINT) || (process.env.STORAGE_PROVIDER === "s3" && process.env.KARIXO_S3_ENDPOINT)) || (process.env.STORAGE_PROVIDER === "supabase" && process.env.SUPABASE_URL && (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY))
              ? "تنظیم شده؛ اتصال آزمون نشده"
              : "ذخیره‌سازی پایدار در دسترس نیست",
          },
          sms: {
            ok: false,
            label: process.env.MELIPAYAMAK_USERNAME && process.env.MELIPAYAMAK_PASSWORD && process.env.MELIPAYAMAK_PATTERN_ID
              ? "تنظیم شده؛ ارسال آزمون نشده"
              : "تنظیم نشده یا الگوی پیامک ناقص است",
          },
          payment: { ok: false, label: "پرداخت واقعی تا تأیید قرارداد provider غیرفعال است" },
          email: { ok: false, label: "provider ارسال ایمیل پیاده‌سازی نشده است" },
          cache: { ok: false, label: "سرویس cache مستقل پیکربندی نشده است" },
          queue: { ok: false, label: process.env.KARIXO_MANAGED_RUNTIME === "true" ? "نتیجهٔ heartbeat در پایش خصوصی وابستگی‌ها بررسی می‌شود" : "صف/worker مستقل در این deployment پیکربندی نشده است" },
        },
      },
    });
  } catch (err) {
    console.error("[admin/dashboard] real KPI error", err);
    return NextResponse.json(
      {
        success: false,
        error: "ADMIN_DASHBOARD_UNAVAILABLE",
        message: "داده‌های داشبورد مدیریت موقتاً در دسترس نیست",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  });
}
