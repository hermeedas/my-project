import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { refunds, payments, escrows, requests } from "@/db/schema";
import { withCallerUser } from "../../_lib/slice";
import { toMinorAllowZero } from "@/core/finance/money";
import { refundWouldExceedPaid } from "@/core/finance/refundBounds";
import { createNotification } from "../../_lib/notify";
import { logActivity } from "../../_lib/activity";

// ─── KARIXO REFUND REQUEST (M14 hardening) ──────────────────────────────────
// POST /api/payments/refund
//
// Real, database-backed refunds: a `refunds` row is created with the amount
// DERIVED from the paid payment (never from the client). No fake responses,
// no localStorage — every state change lives in PostgreSQL.
//
// Eligible window: the request is paid and its escrow has not been settled,
// refunded, disputed or cancelled.

const ELIGIBLE_REQUEST_STATUSES = [
  "payment_confirmed",
  "contact_unlocked",
  "service_started",
  "service_completed",
  "customer_confirmed",
  "waiting_settlement",
];

export async function POST(req: NextRequest) {
  return withCallerUser(req, async (auth) => {
  try {
    const { requestId, reason, description } = await req.json();

    if (!requestId || !reason) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "شناسه درخواست و دلیل الزامی هستند" },
        { status: 400 }
      );
    }
    if (!description || String(description).trim().length < 20) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "شرح درخواست باید حداقل ۲۰ کاراکتر باشد" },
        { status: 400 }
      );
    }

    const [request] = await db
      .select()
      .from(requests)
      .where(eq(requests.id, String(requestId)))
      .limit(1);
    if (!request) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "درخواست یافت نشد" },
        { status: 404 }
      );
    }

    // Refund requests are owner-originated only; staff may review them but
    // cannot create a request on a customer's behalf.
    if (request.userId !== auth.callerUser.user.id) {
      return NextResponse.json(
        { error: "FORBIDDEN", message: "این درخواست متعلق به شما نیست" },
        { status: 403 }
      );
    }

    // Lifecycle window: paid, but not yet settled / disputed / cancelled.
    if (!ELIGIBLE_REQUEST_STATUSES.includes(request.status)) {
      return NextResponse.json(
        {
          error: "REFUND_NOT_ELIGIBLE",
          message: "در وضعیت فعلی امکان ثبت درخواست بازگشت وجه وجود ندارد",
        },
        { status: 409 }
      );
    }

    // The amount is derived from the paid payment — never client-supplied.
    const [payment] = await db
      .select()
      .from(payments)
      .where(eq(payments.requestId, request.id))
      .orderBy(payments.createdAt)
      .limit(1);
    if (!payment || !["paid", "held_in_escrow", "service_completed", "release_requested"].includes(payment.status)) {
      return NextResponse.json(
        { error: "NO_PAID_PAYMENT", message: "پرداخت موفقی برای این درخواست یافت نشد" },
        { status: 409 }
      );
    }

    const [escrow] = await db
      .select()
      .from(escrows)
      .where(eq(escrows.requestId, request.id))
      .limit(1);
    if (
      !escrow ||
      ["settled", "refunded", "disputed", "cancelled"].includes(escrow.status)
    ) {
      return NextResponse.json(
        { error: "ESCROW_NOT_REFUNDABLE", message: "پرداخت این درخواست طبق سیاست قابل بازگشت نیست" },
        { status: 409 }
      );
    }

    // The customer refund cap is the captured payable, including any customer fee.
    const amount = Number(payment.amount) + Number(payment.customerFeeAmount ?? 0);
    const completedRows = await db
      .select({ amount: refunds.amount, status: refunds.status })
      .from(refunds)
      .where(eq(refunds.paymentId, payment.id));
    const already = completedRows
      .filter((r) => r.status === "completed")
      .reduce((sum, r) => sum + Number(r.amount), 0);
    if (
      refundWouldExceedPaid(
        toMinorAllowZero(amount),
        toMinorAllowZero(already),
        toMinorAllowZero(amount)
      )
    ) {
      return NextResponse.json(
        { error: "REFUND_EXCEEDS_PAID", message: "جمع بازپرداخت‌ها نمی‌تواند از مبلغ پرداخت‌شده بیشتر شود" },
        { status: 409 }
      );
    }

    try {
      const [refund] = await db
        .insert(refunds)
        .values({
          requestId: request.id,
          paymentId: payment.id,
          customerId: auth.callerUser.user.id,
          amount: amount.toFixed(2),
          reason: String(reason).trim().slice(0, 200),
          description: String(description).trim(),
          status: "requested",
        })
        .returning();

      await logActivity({
        userId: auth.callerUser.user.id,
        action: "refund_requested",
        entityType: "refund",
        entityId: refund.id,
        metadata: { requestId: request.id, amount },
      });

      await createNotification({
        userId: auth.callerUser.user.id,
        actorUserId: auth.callerUser.user.id,
        operation: "payment_event",
        type: "payment",
        title: "درخواست بازگشت وجه ثبت شد",
        body: `مبلغ ${amount.toLocaleString("fa-IR")} تومان پس از بررسی تیم مالی بازگردانده می‌شود`,
        link: `/client/requests/${request.id}`,
      });

      return NextResponse.json({
        success: true,
        message: "درخواست بازگشت وجه ثبت شد و در انتظار بررسی است",
        data: {
          id: refund.id,
          requestId: refund.requestId,
          amount: Number(refund.amount),
          reason: refund.reason,
          status: refund.status,
          createdAt: refund.createdAt.toISOString(),
        },
      });
    } catch (err) {
      const dbErr = err as { code?: string; cause?: { code?: string } };
      // 23505 = idx_refunds_one_active_per_request (an active refund exists).
      if (dbErr.code === "23505" || dbErr.cause?.code === "23505") {
        return NextResponse.json(
          { error: "REFUND_ALREADY_EXISTS", message: "درخواست بازگشت وجه قبلاً برای این پروژه ثبت شده است" },
          { status: 409 }
        );
      }
      throw err;
    }
  } catch {
    return NextResponse.json(
      { error: "REFUND_ERROR", message: "خطا در ثبت درخواست بازگشت وجه" },
      { status: 500 }
    );
  }
  });
}
