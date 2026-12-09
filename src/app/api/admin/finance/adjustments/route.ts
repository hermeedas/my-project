import { NextRequest, NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { db } from "@/db";
import { financialAdjustments } from "@/db/schema";
import { requireStaffAccess } from "../../../_lib/authorization";
import { requireRecentStepUp } from "../../../_lib/step-up";
import { toMinor } from "@/core/finance/money";
import { writeFinancialAudit } from "@/services/finance/ledger-service";

export async function GET(req: NextRequest) {
  const staff = await requireStaffAccess(req, "admin.finance.manage");
  if (!staff.ok) return staff.res;
  const rows = await db.select().from(financialAdjustments).orderBy(desc(financialAdjustments.createdAt)).limit(100);
  return NextResponse.json({
    success: true,
    data: rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      status: r.status,
      amountMinor: r.amountMinor,
      currency: r.currency,
      reason: r.reason,
      requestedBy: r.requestedBy,
      approvedBy: r.approvedBy,
      createdAt: r.createdAt.toISOString(),
    })),
  });
}

/**
 * Create an adjustment REQUEST. This never edits a balance.
 * Schema already has pending_approval → approved/rejected → posted plus
 * requestedBy/approvedBy/ledgerEntryId for two-person approval.
 * Execute/post is intentionally NOT implemented: posting without a second
 * actor would recreate admin-prints-money. Do not add a silent execute path.
 */
export async function POST(req: NextRequest) {
  const staff = await requireStaffAccess(req, "admin.finance.manage");
  if (!staff.ok) return staff.res;
  const stepUp = await requireRecentStepUp(req, staff.ctx.user.id);
  if (!stepUp.ok) return stepUp.res;

  let body: { userId?: string; amount?: number; reason?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "بدنه نامعتبر است" }, { status: 400 });
  }

  const userId = String(body.userId ?? "");
  const reason = String(body.reason ?? "").trim();
  if (!userId || reason.length < 10) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "شناسه کاربر و دلیل حداقل ۱۰ کاراکتر الزامی است" },
      { status: 400 }
    );
  }

  let amountMinor: bigint;
  try {
    amountMinor = toMinor(Number(body.amount));
  } catch {
    return NextResponse.json({ error: "INVALID_AMOUNT", message: "مبلغ تعدیل نامعتبر است" }, { status: 400 });
  }

  const [row] = await db
    .insert(financialAdjustments)
    .values({
      userId,
      requestedBy: staff.ctx.user.id,
      status: "pending_approval",
      amountMinor: Number(amountMinor),
      currency: "TOMAN",
      reason,
    })
    .returning();

  await writeFinancialAudit({
    actorId: staff.ctx.user.id,
    actorRole: staff.ctx.user.role,
    action: "adjustment_requested",
    entityType: "financial_adjustment",
    entityId: row.id,
    amountMinor,
    reason,
    metadata: { userId },
  });

  return NextResponse.json({
    success: true,
    message: "درخواست تعدیل ثبت شد و نیازمند تایید نفر دوم است. موجودی به‌صورت دستی تغییر نکرد.",
    data: { id: row.id, status: row.status },
  });
}
