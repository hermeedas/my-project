import { NextRequest, NextResponse } from "next/server";
import { and, count, eq, sql } from "drizzle-orm";
import { withStaffAccess } from "../../_lib/authorization";
import { guardStaffDashboard } from "../../_lib/guards";
import { pool, db } from "@/db";
import {
  users,
  specialistProfiles,
  requests,
  payments,
  escrows,
  disputes,
  tickets,
  reviews,
  verificationDocuments,
  settlements,
  refunds,
} from "@/db/schema";
import { identityApprovedFilter } from "@/db/identity-status";

export interface StaffKpi {
  label: string;
  value: string;
  tone: "blue" | "green" | "amber" | "red" | "purple";
  hint?: string;
}

const OPEN_DISPUTE_STATUSES = sql`${disputes.status} in ('opened','under_review','waiting_evidence','evidence_requested','decision_pending')`;

const STAFF_ENUM_ROLES = [
  "moderator",
  "support_agent",
  "financial_manager",
  "admin",
  "super_admin",
];

/** Format a count/amount with Persian digits. */
function faNum(n: number): string {
  return Number.isFinite(n) ? Math.round(n).toLocaleString("fa-IR") : "۰";
}

/** Live, role-scoped KPIs — every number is a real aggregate from PostgreSQL. */
async function kpisForRole(
  role: string,
  dbHealth: { ok: boolean; latencyMs: number }
): Promise<StaffKpi[]> {
  const countWhere = async (q: { value: string | number | null }) =>
    Number(q?.value ?? 0);

  switch (role) {
    case "support_agent": {
      const [openTickets] = await db
        .select({ value: count() })
        .from(tickets)
        .where(eq(tickets.status, "open"));
      const [urgentTickets] = await db
        .select({ value: count() })
        .from(tickets)
        .where(and(eq(tickets.status, "open"), eq(tickets.priority, "urgent")));
      const [openDisputes] = await db
        .select({ value: count() })
        .from(disputes)
        .where(OPEN_DISPUTE_STATUSES);
      const [reportedReviews] = await db
        .select({ value: count() })
        .from(reviews)
        .where(eq(reviews.isReported, true));
      return [
        { label: "تیکت‌های باز", value: faNum(await countWhere(openTickets)), tone: "blue" },
        { label: "تیکت اولویت بالا", value: faNum(await countWhere(urgentTickets)), tone: "red" },
        { label: "اختلافات در جریان", value: faNum(await countWhere(openDisputes)), tone: "amber" },
        { label: "نظرات گزارش‌شده", value: faNum(await countWhere(reportedReviews)), tone: "purple" },
      ];
    }
    case "financial_manager": {
      const [pendingSettlements] = await db
        .select({ value: count() })
        .from(settlements)
        .where(eq(settlements.status, "pending"));
      const [heldEscrows] = await db
        .select({ value: count() })
        .from(escrows)
        .where(eq(escrows.status, "held_in_escrow"));
      const [releaseRequested] = await db
        .select({ value: count() })
        .from(escrows)
        .where(eq(escrows.status, "release_requested"));
      const [commission] = await db
        .select({ value: sql<number>`coalesce(sum(${payments.commissionAmount}),0)` })
        .from(payments)
        .where(eq(payments.status, "paid"));
      const [pendingRefunds] = await db
        .select({ value: count() })
        .from(refunds)
        .where(sql`${refunds.status} in ('requested','under_review')`);
      return [
        { label: "در انتظار تسویه", value: faNum(await countWhere(pendingSettlements)), tone: "amber" },
        { label: "وجه در صندوق امانی", value: faNum(await countWhere(heldEscrows)), tone: "blue" },
        { label: "در انتظار آزادسازی", value: faNum(await countWhere(releaseRequested)), tone: "purple" },
        { label: "کارمزد دریافتی", value: `${faNum(Number(commission?.value ?? 0))} تومان`, tone: "green" },
        { label: "بازگشت وجه در صف", value: faNum(await countWhere(pendingRefunds)), tone: "red" },
      ];
    }
    case "moderator": {
      const [pendingDocs] = await db
        .select({ value: count() })
        .from(verificationDocuments)
        .where(eq(verificationDocuments.status, "pending"));
      const [pendingSpecialists] = await db
        .select({ value: count() })
        .from(specialistProfiles)
        .where(eq(specialistProfiles.verificationStatus, "pending"));
      const [expiredDocs] = await db
        .select({ value: count() })
        .from(verificationDocuments)
        .where(sql`${verificationDocuments.status}='approved' AND ${verificationDocuments.expiresAt} <= now()`);
      const [approvedSpecialists] = await db
        .select({ value: count() })
        .from(specialistProfiles)
        .where(identityApprovedFilter());
      const [reportedReviews] = await db
        .select({ value: count() })
        .from(reviews)
        .where(eq(reviews.isReported, true));
      return [
        { label: "مدارک در صف بررسی", value: faNum(await countWhere(pendingDocs)), tone: "amber" },
        { label: "مدارک منقضی‌شده", value: faNum(await countWhere(expiredDocs)), tone: "red" },
        { label: "متخصصان در انتظار تایید", value: faNum(await countWhere(pendingSpecialists)), tone: "blue" },
        { label: "متخصصان تاییدشده", value: faNum(await countWhere(approvedSpecialists)), tone: "green" },
        { label: "نظرات گزارش‌شده", value: faNum(await countWhere(reportedReviews)), tone: "red" },
      ];
    }
    case "super_admin": {
      const [totalUsers] = await db.select({ value: count() }).from(users);
      const [staffUsers] = await db
        .select({ value: count() })
        .from(users)
        .where(sql`${users.role} in ('moderator','support_agent','financial_manager','admin','super_admin')`);
      const [revenue] = await db
        .select({
          total: sql<number>`coalesce(sum(${payments.amount}),0)`,
          commission: sql<number>`coalesce(sum(${payments.commissionAmount}),0)`,
        })
        .from(payments)
        .where(eq(payments.status, "paid"));
      const [openDisputes] = await db
        .select({ value: count() })
        .from(disputes)
        .where(OPEN_DISPUTE_STATUSES);
      return [
        { label: "کل کاربران", value: faNum(await countWhere(totalUsers)), tone: "blue" },
        { label: "کارکنان فعال", value: faNum(await countWhere(staffUsers)), tone: "green" },
        { label: "درآمد کل", value: `${faNum(Number(revenue?.total ?? 0))} تومان`, tone: "green" },
        { label: "کارمزد کل", value: `${faNum(Number(revenue?.commission ?? 0))} تومان`, tone: "purple" },
        { label: "اختلافات باز", value: faNum(await countWhere(openDisputes)), tone: "red" },
        {
          label: "وضعیت دیتابیس",
          value: dbHealth.ok ? `سالم (${dbHealth.latencyMs}ms)` : "قطع",
          tone: dbHealth.ok ? "green" : "red",
        },
      ];
    }
    default: {
      // admin (and any future staff role) — mirrors the /admin/dashboard KPIs.
      const [totalUsers] = await db.select({ value: count() }).from(users);
      const [activeSpecialists] = await db
        .select({ value: count() })
        .from(specialistProfiles)
        .where(and(identityApprovedFilter(), eq(specialistProfiles.isAvailable, true)));
      const [activeRequests] = await db
        .select({ value: count() })
        .from(requests)
        .where(sql`${requests.status} not in ('settled','cancelled')`);
      const [openDisputes] = await db
        .select({ value: count() })
        .from(disputes)
        .where(OPEN_DISPUTE_STATUSES);
      const [openTickets] = await db
        .select({ value: count() })
        .from(tickets)
        .where(eq(tickets.status, "open"));
      const [pendingVerifications] = await db
        .select({ value: count() })
        .from(verificationDocuments)
        .where(eq(verificationDocuments.status, "pending"));
      const [expiredVerifications] = await db
        .select({ value: count() })
        .from(verificationDocuments)
        .where(sql`${verificationDocuments.status}='approved' AND ${verificationDocuments.expiresAt} <= now()`);
      return [
        { label: "کل کاربران", value: faNum(await countWhere(totalUsers)), tone: "blue" },
        { label: "متخصصان فعال", value: faNum(await countWhere(activeSpecialists)), tone: "green" },
        { label: "درخواست‌های فعال", value: faNum(await countWhere(activeRequests)), tone: "purple" },
        { label: "اختلافات باز", value: faNum(await countWhere(openDisputes)), tone: "red" },
        { label: "تیکت‌های بدون پاسخ", value: faNum(await countWhere(openTickets)), tone: "amber" },
        { label: "احراز در انتظار", value: faNum(await countWhere(pendingVerifications)), tone: "amber" },
        { label: "مدارک منقضی‌شده", value: faNum(await countWhere(expiredVerifications)), tone: "red" },
      ];
    }
  }
}

/**
 * Returns live KPIs scoped to the AUTHENTICATED staff role.
 * The role comes from the session — a `?role=` query parameter is never
 * trusted (a support agent could otherwise see the admin KPI set).
 */
export async function GET(req: NextRequest) {
  return withStaffAccess(req, "system.status.view", async (auth) => {

  const guard = await guardStaffDashboard(req);
  if (!guard.ok) return guard.res;

  const role = STAFF_ENUM_ROLES.includes(auth.ctx.user.role)
    ? auth.ctx.user.role
    : "admin";

  let dbOk = false;
  let dbLatency = 0;
  try {
    const start = Date.now();
    await pool.query("select 1");
    dbLatency = Date.now() - start;
    dbOk = true;
  } catch {
    dbOk = false;
  }

  try {
    const kpis = await kpisForRole(role, { ok: dbOk, latencyMs: dbLatency });
    return NextResponse.json({
      success: true,
      data: {
        role,
        kpis,
        systemOk: dbOk,
      },
    });
  } catch (err) {
    console.error("[staff/dashboard] error", err);
    return NextResponse.json(
      { error: "DASHBOARD_ERROR", message: "خطا در دریافت داشبورد" },
      { status: 500 }
    );
  }
  });
}
