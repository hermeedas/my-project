import { NextRequest, NextResponse } from "next/server";
import { requireStaffAccess } from "../../_lib/authorization";
import { requireRecentStepUp } from "../../_lib/step-up";
import { runAndRecordReconciliation } from "@/services/finance/reconciliation-service";
import { logAdminAction, clientIp } from "../../_lib/audit";

// ─── KARIXO FINANCIAL RECONCILIATION ENDPOINT ─────────────────────────────
// POST /api/admin/reconciliation
//
// Runs a read-only reconciliation check across all financial tables.
// Discrepancies are recorded in reconciliation_records for human review.
//
// Requires finance.settlement.manage permission (financial_manager/admin/super_admin).
//
// This endpoint does NOT:
//   - Modify any financial records
//   - Create fake payments or settlements
//   - Move money between accounts
//   - Auto-correct discrepancies

export async function POST(req: NextRequest) {
  const staff = await requireStaffAccess(req, "finance.settlement.manage");
  if (!staff.ok) return staff.res;
  const stepUp = await requireRecentStepUp(req, staff.ctx.user.id);
  if (!stepUp.ok) return stepUp.res;

  try {
    const report = await runAndRecordReconciliation();

    await logAdminAction({
      actorId: staff.ctx.user.id,
      actorName: `${staff.ctx.user.firstName ?? ""} ${staff.ctx.user.lastName ?? ""}`.trim() || staff.ctx.user.id,
      roleName: staff.ctx.user.role,
      action: "reconciliation.run",
      module: "finance",
      ip: clientIp(req),
      metadata: {
        totalChecks: report.totalChecks,
        discrepancyCount: report.discrepancies.length,
        summary: report.summary,
      },
    });

    return NextResponse.json({
      success: true,
      message: report.discrepancies.length === 0
        ? "بررسی مالی انجام شد — مغایرتی یافت نشد"
        : `بررسی مالی انجام شد — ${report.discrepancies.length} مغایرت یافت شد`,
      data: report,
    });
  } catch (err) {
    console.error("[reconciliation] Error:", err);
    return NextResponse.json(
      { error: "RECONCILIATION_ERROR", message: "خطا در بررسی مالی" },
      { status: 500 }
    );
  }
}
