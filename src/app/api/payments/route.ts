import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { payments, requests, escrows, refunds } from "@/db/schema";
import { withCallerUser } from "../_lib/slice";

// ─── KARIXO PAYMENT HISTORY (final completion) ──────────────────────────────
// GET /api/payments
//   - customer → their own payment history (with escrow + refund status)
//   - staff    → all payments (optional requestId filter)
// Real data from PostgreSQL — no mock transactions.

export async function GET(req: NextRequest) {
  return withCallerUser(req, async (auth) => {

  const url = new URL(req.url);
  const requestId = url.searchParams.get("requestId");

  const isStaff = ["financial_manager", "admin", "super_admin"].includes(
    auth.callerUser.user.role
  );

  const conditions = [];
  if (!isStaff) conditions.push(eq(payments.userId, auth.callerUser.user.id));
  if (requestId) conditions.push(eq(payments.requestId, requestId));

  const rows = await db
    .select({
      payment: payments,
      requestTitle: requests.title,
    })
    .from(payments)
    .leftJoin(requests, eq(payments.requestId, requests.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(payments.createdAt));

  // Escrow + refund status per request (batched).
  const requestIds = [...new Set(rows.map((r) => r.payment.requestId))];
  const escrowRows = requestIds.length
    ? await db
        .select()
        .from(escrows)
        .where(inArray(escrows.requestId, requestIds))
    : [];
  const refundRows = requestIds.length
    ? await db
        .select()
        .from(refunds)
        .where(inArray(refunds.requestId, requestIds))
    : [];
  const escrowByReq = new Map(escrowRows.map((e) => [e.requestId, e]));
  const refundByReq = new Map<string, (typeof refunds.$inferSelect)[]>();
  for (const r of refundRows) {
    const list = refundByReq.get(r.requestId) ?? [];
    list.push(r);
    refundByReq.set(r.requestId, list);
  }

  return NextResponse.json({
    success: true,
    data: rows.map((row) => {
      const escrow = escrowByReq.get(row.payment.requestId);
      const requestRefunds = refundByReq.get(row.payment.requestId) ?? [];
      const latestRefund = requestRefunds[0];
      return {
        id: row.payment.id,
        requestId: row.payment.requestId,
        requestTitle: row.requestTitle,
        amount: Number(row.payment.amount) + Number(row.payment.customerFeeAmount ?? 0),
        serviceAmount: Number(row.payment.amount),
        customerFeeAmount: Number(row.payment.customerFeeAmount ?? 0),
        commissionAmount: Number(row.payment.commissionAmount),
        settlementAmount: Number(row.payment.settlementAmount),
        status: row.payment.status,
        gatewayRef: row.payment.gatewayRef,
        provider: row.payment.provider,
        paidAt: row.payment.paidAt?.toISOString() ?? null,
        createdAt: row.payment.createdAt.toISOString(),
        escrowStatus: escrow?.status ?? null,
        refundStatus: latestRefund?.status ?? null,
      };
    }),
  });
  });
}
