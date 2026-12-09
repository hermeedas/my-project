import { NextRequest, NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { disputes, escrows, ledgerEntries, payments, refunds, requests, transactions } from "@/db/schema";
import { withStaffAccess } from "../../../../_lib/authorization";
import { requireRecentStepUp } from "../../../../_lib/step-up";
import { logActivity } from "../../../../_lib/activity";
import { isUuid } from "@/core/validation/identifiers";

const nonFinancialStates = new Set(["created", "waiting_for_offers", "offers_received", "specialist_selected", "waiting_payment", "cancelled"]);
const closableDisputeStates = new Set(["opened", "under_review", "waiting_evidence", "evidence_requested", "decision_pending"]);

/** Administrative closure only. A verdict is not evidence of refund or release. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withStaffAccess(req, "disputes.manage", async (staff) => {
  const { id } = await params;
  const stepUp = await requireRecentStepUp(req, staff.ctx.user.id);
  if (!stepUp.ok) return stepUp.res;
  if (!isUuid(id)) return NextResponse.json({ error: "NOT_FOUND", message: "اختلاف یافت نشد" }, { status: 404 });

  const body = await req.json().catch(() => null);
  const action = body?.action;
  if ((action !== "close" && action !== "release" && action !== "refund") || (body.note != null && typeof body.note !== "string")) {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "عملیات یا متن تصمیم نامعتبر است" }, { status: 400 });
  }
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";

  try {
    const outcome = await db.transaction(async (tx) => {
      const [linked] = await tx.select({ requestId: disputes.requestId }).from(disputes).where(eq(disputes.id, id)).limit(1);
      if (!linked) return { kind: "not_found" as const };
      // Synchronize with marketplace payment reservation and confirmation.
      // Only lock the request and dispute here, never escrow/payment rows.
      const [request] = await tx.select({ status: requests.status }).from(requests)
        .where(eq(requests.id, linked.requestId)).for("update").limit(1);
      const [dispute] = await tx.select().from(disputes)
        .where(and(eq(disputes.id, id), eq(disputes.requestId, linked.requestId))).for("update").limit(1);
      if (!request || !dispute) return { kind: "not_found" as const };
      if (!closableDisputeStates.has(dispute.status)) return { kind: "state_conflict" as const };
      if (action !== "close" || !nonFinancialStates.has(request.status) || dispute.transactionId || dispute.resolution || dispute.decidedBy || dispute.decidedAt) {
        return { kind: "review_required" as const };
      }

      // A generic close could remove an existing dispute hold even without
      // updating money tables. Legacy, failed, ambiguous and terminal rows
      // are all footprints, not evidence that funds are safe to unblock.
      const { rows: [footprint] } = await tx.execute(sql`
        SELECT EXISTS (SELECT 1 FROM ${payments} WHERE ${payments.requestId} = ${linked.requestId})
            OR EXISTS (SELECT 1 FROM ${escrows} WHERE ${escrows.requestId} = ${linked.requestId})
            OR EXISTS (SELECT 1 FROM ${refunds} WHERE ${refunds.requestId} = ${linked.requestId})
            OR EXISTS (SELECT 1 FROM ${transactions} WHERE ${transactions.requestId} = ${linked.requestId})
            OR EXISTS (SELECT 1 FROM ${ledgerEntries} WHERE ${ledgerEntries.requestId} = ${linked.requestId}) AS present
      `);
      if (footprint?.present !== false) return { kind: "review_required" as const };

      const now = new Date();
      await tx.update(disputes).set({ status: "closed", resolution: "close", decision: note || dispute.decision,
        decidedBy: staff.ctx.user.id, decidedAt: now, updatedAt: now }).where(eq(disputes.id, id));
      return { kind: "closed" as const, requestId: linked.requestId };
    });

    if (outcome.kind === "not_found") return NextResponse.json({ error: "NOT_FOUND", message: "اختلاف یافت نشد" }, { status: 404 });
    if (outcome.kind === "state_conflict") return NextResponse.json({ error: "STATE_CONFLICT", message: "وضعیت فعلی اجازهٔ بستن اداری پرونده را نمی‌دهد" }, { status: 409 });
    if (outcome.kind === "review_required") return NextResponse.json({ error: "DISPUTE_FINANCIAL_REVIEW_REQUIRED",
      message: "این پرونده باید در فرایند مستقل بررسی مالی تعیین تکلیف شود. هیچ پرداخت، بازپرداخت یا آزادسازی ثبت نشد." }, { status: 409 });

    await logActivity({ userId: staff.ctx.user.id, action: "dispute_close", entityType: "dispute", entityId: id,
      metadata: { requestId: outcome.requestId, resolution: "close" } });
    return NextResponse.json({ success: true, message: "پرونده بدون اقدام مالی بسته شد", data: { id, status: "closed", resolution: "close" } });
  } catch {
    return NextResponse.json({ error: "DECISION_ERROR", message: "خطا در ثبت تصمیم" }, { status: 500 });
  }
  });
}
