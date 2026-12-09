import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { reports, users } from "@/db/schema";
import { requireStaffAccess } from "../../../_lib/authorization";
import { isUuid } from "@/core/validation/identifiers";
import { logAdminAction, clientIp } from "../../../_lib/audit";
import { runWithRlsUserIdentity } from "@/db/rls-identity";

// ─── KARIXO ADMIN REPORT DETAIL ────────────────────────────────────────────
// GET  /api/admin/reports/[id] — full report detail
// POST /api/admin/reports/[id] — take action (review/resolve/dismiss)
//
// Dedicated report-moderation permission for both reads and decisions.

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const staff = await requireStaffAccess(req, "reports.manage");
  if (!staff.ok) return staff.res;
  return runWithRlsUserIdentity({ kind: "user", subject: staff.ctx.user.id }, async () => {
  if (!isUuid(id)) {
    return NextResponse.json({ error: "NOT_FOUND", message: "گزارش یافت نشد" }, { status: 404 });
  }

  const [row] = await db
    .select({
      report: {
        id: reports.id,
        reporterId: reports.reporterId,
        entityType: reports.entityType,
        entityId: reports.entityId,
        reportedUserId: reports.reportedUserId,
        category: reports.category,
        description: reports.description,
        evidence: reports.evidence,
        status: reports.status,
        reviewedBy: reports.reviewedBy,
        reviewNote: reports.reviewNote,
        reviewedAt: reports.reviewedAt,
        createdAt: reports.createdAt,
      },
      reporterFirstName: users.firstName,
      reporterLastName: users.lastName,
      reporterPhone: users.phone,
    })
    .from(reports)
    .leftJoin(users, eq(reports.reporterId, users.id))
    .where(eq(reports.id, id))
    .limit(1);

  if (!row) {
    return NextResponse.json({ error: "NOT_FOUND", message: "گزارش یافت نشد" }, { status: 404 });
  }

  // Resolve reported user
  let reportedUserName: string | null = null;
  let reportedUserPhone: string | null = null;
  if (row.report.reportedUserId) {
    const [reported] = await db
      .select({ firstName: users.firstName, lastName: users.lastName, phone: users.phone })
      .from(users)
      .where(eq(users.id, row.report.reportedUserId))
      .limit(1);
    if (reported) {
      reportedUserName = `${reported.firstName ?? ""} ${reported.lastName ?? ""}`.trim() || null;
      reportedUserPhone = reported.phone;
    }
  }

  // Resolve reviewer name
  let reviewerName: string | null = null;
  if (row.report.reviewedBy) {
    const [reviewer] = await db
      .select({ firstName: users.firstName, lastName: users.lastName })
      .from(users)
      .where(eq(users.id, row.report.reviewedBy))
      .limit(1);
    if (reviewer) {
      reviewerName = `${reviewer.firstName ?? ""} ${reviewer.lastName ?? ""}`.trim() || null;
    }
  }

  return NextResponse.json({
    success: true,
    data: {
      id: row.report.id,
      reporterId: row.report.reporterId,
      reporterName: `${row.reporterFirstName ?? ""} ${row.reporterLastName ?? ""}`.trim() || null,
      reporterPhone: row.reporterPhone,
      entityType: row.report.entityType,
      entityId: row.report.entityId,
      reportedUserId: row.report.reportedUserId,
      reportedUserName,
      reportedUserPhone,
      category: row.report.category,
      description: row.report.description,
      evidence: row.report.evidence,
      status: row.report.status,
      reviewedBy: row.report.reviewedBy,
      reviewerName,
      reviewNote: row.report.reviewNote,
      reviewedAt: row.report.reviewedAt?.toISOString() ?? null,
      createdAt: row.report.createdAt.toISOString(),
    },
  });
  });
}

// ─── Take action on a report ────────────────────────────────────────────────

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const staff = await requireStaffAccess(req, "reports.manage");
  if (!staff.ok) return staff.res;
  return runWithRlsUserIdentity({ kind: "user", subject: staff.ctx.user.id }, async () => {
  if (!isUuid(id)) {
    return NextResponse.json({ error: "NOT_FOUND", message: "گزارش یافت نشد" }, { status: 404 });
  }

  try {
    const body = await req.json();
    const action = String(body.action ?? "");
    const reviewNote = body.reviewNote ? String(body.reviewNote).trim().slice(0, 500) : null;

    if (!["review", "resolve", "dismiss"].includes(action)) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "عملیات باید review، resolve یا dismiss باشد" },
        { status: 400 }
      );
    }

    const [report] = await db
      .select({
        status: reports.status,
        reportedUserId: reports.reportedUserId,
        category: reports.category,
      })
      .from(reports)
      .where(eq(reports.id, id))
      .limit(1);

    if (!report) {
      return NextResponse.json({ error: "NOT_FOUND", message: "گزارش یافت نشد" }, { status: 404 });
    }

    // State transitions
    const validTransitions: Record<string, string[]> = {
      review: ["pending"],
      resolve: ["pending", "under_review"],
      dismiss: ["pending", "under_review"],
    };

    if (!validTransitions[action]?.includes(report.status)) {
      return NextResponse.json(
        { error: "STATE_CONFLICT", message: "وضعیت فعلی اجازه این عملیات را نمی‌دهد" },
        { status: 409 }
      );
    }

    const now = new Date();
    const newStatus = action === "review" ? "under_review" : action === "resolve" ? "resolved" : "dismissed";

    await db
      .update(reports)
      .set({
        status: newStatus as never,
        reviewedBy: staff.ctx.user.id,
        reviewNote,
        reviewedAt: now,
      })
      .where(eq(reports.id, id));

    // Audit trail
    await logAdminAction({
      actorId: staff.ctx.user.id,
      actorName: `${staff.ctx.user.firstName ?? ""} ${staff.ctx.user.lastName ?? ""}`.trim() || staff.ctx.user.id,
      roleName: staff.ctx.user.role,
      action: `report_${action}`,
      module: "reports",
      entityType: "report",
      entityId: id,
      ip: clientIp(req),
      metadata: {
        previousStatus: report.status,
        newStatus,
        reportedUserId: report.reportedUserId,
        category: report.category,
      },
    });

    const actionLabels: Record<string, string> = {
      review: "بررسی",
      resolve: "حل شده",
      dismiss: "رد شده",
    };

    return NextResponse.json({
      success: true,
      message: `گزارش به وضعیت «${actionLabels[action]}» تغییر یافت`,
      data: { id, status: newStatus },
    });
  } catch {
    return NextResponse.json(
      { error: "ACTION_ERROR", message: "خطا در پردازش عملیات" },
      { status: 500 }
    );
  }  });
}
