import { NextRequest, NextResponse } from "next/server";
import { and, eq, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { runWithRlsUserIdentity, withRlsUserTransaction } from "@/db/rls-identity";
import { refunds, escrows, payments, transactions } from "@/db/schema";
import { requireStaffAccess } from "../../../_lib/authorization";
import { requireRecentStepUp } from "../../../_lib/step-up";
import { type CapturedPayable, walletService } from "@/services/wallet/wallet-service";
import { paymentGatewayService } from "@/services/payment/payment-service";
import { createNotification } from "../../../_lib/notify";
import { logActivity } from "../../../_lib/activity";
import { writeFinancialAudit } from "@/services/finance/ledger-service";
import { authorizePaymentMutation } from "@/services/finance/payment-mutation";
import { isUuid } from "@/core/validation/identifiers";
import { addMinor, toMinorAllowZero, PLATFORM_CURRENCY } from "@/core/finance/money";
import { readEscrowCapturedPayable } from "@/services/finance/escrow-capture-binding";
import { captureShadowEnabled } from "@/services/finance/capture-shadow-journal";
import { hasRefundableShadowCapture, postShadowOutcome, validRefundReference } from "@/services/finance/terminal-shadow-journal";
import { refundWouldExceedPaid } from "@/core/finance/refundBounds";

// ─── REFUND PROCESSING (STAFF) — M14 hardening ─────────────────────────────
// POST /api/refunds/[id]/process  { action: "approve" | "reject" | "complete" }
//
//   approve  → requested/under_review → approved (reviewer recorded)
//   reject   → requested/under_review → rejected (+ optional reviewNote)
//   complete → approved → completed AND the money actually moves:
//                escrow → refunded
//                specialist wallet locked balance reduced (walletService)
//                payment → refunded
//              All inside ONE DB transaction — no partial financial state.
//
// Requires finance.settlement.manage (financial_manager/admin/super_admin).

const ACTIVE_STATUSES = ["requested", "under_review"];

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const staff = await requireStaffAccess(req, "finance.settlement.manage");
  if (!staff.ok) return staff.res;
  const stepUp = await requireRecentStepUp(req, staff.ctx.user.id);
  if (!stepUp.ok) return stepUp.res;
  return runWithRlsUserIdentity({ kind: "user", subject: staff.ctx.user.id }, async () => {
  if (!isUuid(id)) {
    return NextResponse.json({ error: "NOT_FOUND", message: "درخواست بازپرداخت یافت نشد" }, { status: 404 });
  }

  try {
    const body = await req.json();
    const action = String(body.action ?? "");
    const reviewNote = body.reviewNote ? String(body.reviewNote).trim().slice(0, 500) : null;

    if (!["approve", "reject", "complete"].includes(action)) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "عملیات باید approve، reject یا complete باشد" },
        { status: 400 }
      );
    }

    let providerReference: string | null = null;
    let claimed: { escrowId: string; paymentId: string; provider: string; gatewayRef: string; amount: bigint; capture: CapturedPayable } | null = null;

    if (action === "complete") {
      // Claim the refund and freeze the escrow before touching a provider. If a
      // provider call times out, the row remains processing for reconciliation
      // and cannot be blindly submitted a second time.
      const claim = await withRlsUserTransaction(db, { kind: "user", subject: staff.ctx.user.id }, async (tx) => {
        const [refund] = await tx.select().from(refunds).where(eq(refunds.id, id)).for("update").limit(1);
        if (!refund) return { kind: "not_found" as const };
        if (refund.status !== "approved") return { kind: "state_conflict" as const };

        if (!refund.paymentId) return { kind: "provider_reference_missing" as const };
        const [match] = await tx.select({ row: escrows }).from(escrows)
          .innerJoin(transactions, eq(escrows.transactionId, transactions.id))
          .where(and(eq(escrows.requestId, refund.requestId), eq(transactions.requestId, refund.requestId),
            eq(transactions.paymentId, refund.paymentId), eq(transactions.userId, refund.customerId),
            eq(transactions.type, "payment")))
          .for("update", { of: escrows }).limit(1);
        const escrow = match?.row;
        if (!escrow || !["held_in_escrow", "service_completed", "release_requested"].includes(escrow.status)) {
          return { kind: "escrow_not_refundable" as const };
        }
        const [payment] = await tx.select().from(payments).where(eq(payments.id, refund.paymentId)).for("update").limit(1);
        if (!payment?.gatewayRef || !payment.provider || !["mock", "zarinpal", "zibal"].includes(payment.provider)) {
          return { kind: "provider_reference_missing" as const };
        }
        if (!paymentGatewayService.canSubmitRefund(payment.provider)) return { kind: "provider_disabled" as const };
        if (payment.requestId !== refund.requestId || payment.userId !== refund.customerId ||
          !["paid", "held_in_escrow", "refund_requested"].includes(payment.status) ||
          payment.currency !== PLATFORM_CURRENCY || refund.currency !== payment.currency) {
          return { kind: "state_conflict" as const };
        }

        const prior = await tx.select({ amount: refunds.amount, status: refunds.status, id: refunds.id })
          .from(refunds).where(eq(refunds.requestId, refund.requestId));
        const already = prior.filter((r) => r.status === "completed" && r.id !== refund.id)
          .reduce((sum, r) => addMinor(sum, toMinorAllowZero(r.amount)), 0n);
        const paidMinor = addMinor(toMinorAllowZero(payment.amount), toMinorAllowZero(payment.customerFeeAmount));
        const alreadyMinor = already;
        const refundMinor = toMinorAllowZero(refund.amount);
        if (refundWouldExceedPaid(paidMinor, alreadyMinor, refundMinor)) return { kind: "refund_exceeds" as const };
        // Partial allocations across specialist payable, platform fees and
        // customer fees are a commercial policy decision. Refuse them until an
        // approved allocation policy exists; never refund full internal funds
        // for a smaller provider refund.
        if (refund.isPartial || alreadyMinor > 0n || refundMinor !== paidMinor) return { kind: "partial_refund_unsupported" as const };
        if (refund.amountMinor !== null && BigInt(refund.amountMinor) !== refundMinor) return { kind: "state_conflict" as const };
        if (captureShadowEnabled(payment.provider) && !(await hasRefundableShadowCapture(tx, payment.id, escrow.id, refundMinor))) {
          return { kind: "state_conflict" as const };
        }

        const capture = await readEscrowCapturedPayable(tx, escrow, { expectedPaymentId: payment.id,
          allowedPaymentStates: ["paid", "held_in_escrow", "refund_requested"],
        });
        if (!capture || !(await walletService.hasCapturedPayable(capture, tx))) return { kind: "payable_unavailable" as const };

        await tx.update(refunds).set({ status: "processing", updatedAt: new Date() }).where(eq(refunds.id, refund.id));
        await tx.update(escrows).set({ status: "refund_processing", updatedAt: new Date() }).where(eq(escrows.id, escrow.id));
        await authorizePaymentMutation(tx, payment.id, "refund_start", staff.ctx.user.id);
        await tx.update(payments).set({ status: "refund_processing", updatedAt: new Date() }).where(eq(payments.id, payment.id));
        return { kind: "claimed" as const, refund, escrow, payment, capture };
      });

      if (claim.kind !== "claimed") {
        const status = claim.kind === "not_found" ? 404 : 409;
        const error = claim.kind === "not_found" ? "NOT_FOUND"
          : claim.kind === "state_conflict" ? "STATE_CONFLICT"
          : claim.kind === "refund_exceeds" ? "REFUND_EXCEEDS_PAID"
          : claim.kind === "partial_refund_unsupported" ? "PARTIAL_REFUND_UNSUPPORTED"
          : claim.kind === "provider_disabled" ? "REFUND_PROVIDER_DISABLED"
          : claim.kind === "provider_reference_missing" ? "PROVIDER_REFERENCE_MISSING"
          : claim.kind === "payable_unavailable" ? "PAYABLE_REVIEW_REQUIRED"
          : "ESCROW_NOT_REFUNDABLE";
        const message = claim.kind === "partial_refund_unsupported"
          ? "بازپرداخت جزئی تا زمان تصویب نحوه تخصیص کارمزد و سهم متخصص پشتیبانی نمی‌شود"
          : claim.kind === "payable_unavailable"
            ? "سهم در انتظار متخصص نیازمند بررسی مالی است؛ درخواستی به درگاه ارسال نشد"
            : claim.kind === "provider_disabled"
              ? "ارسال استرداد برای این درگاه فعال نیست؛ وضعیت پرونده تغییر نکرد"
              : "استرداد آماده ارسال به درگاه نیست؛ وضعیت و ارجاع پرداخت را بررسی کنید";
        return NextResponse.json({ error, message }, { status });
      }

      claimed = { escrowId: claim.escrow.id, paymentId: claim.payment.id, provider: claim.payment.provider!,
        gatewayRef: claim.payment.gatewayRef!, amount: toMinorAllowZero(claim.refund.amount),
        capture: claim.capture };
      const providerResult = await paymentGatewayService.refundPayment({
        gatewayRef: claimed.gatewayRef,
        amount: Number(claimed.amount),
        idempotencyKey: claim.refund.id,
      }, claimed.provider);

      if (!providerResult.success) {
        // Error codes do not prove that a submitted attempt had no effect.
        // Keep all three records frozen until independently reconciled.
        await writeFinancialAudit({
          actorId: staff.ctx.user.id, actorRole: staff.ctx.user.role,
          action: "refund_provider_uncertain", entityType: "refund", entityId: claim.refund.id,
          amountMinor: claimed.amount, currency: PLATFORM_CURRENCY,
          reason: providerResult.errorCode ?? "REFUND_UNCONFIRMED",
          metadata: { paymentId: claim.payment.id, provider: claim.payment.provider, idempotencyKey: claim.refund.id },
        });
        return NextResponse.json({ error: "REFUND_UNCONFIRMED",
          message: "نتیجه استرداد نیازمند تطبیق مستقل است؛ درخواست را دوباره ارسال نکنید" }, { status: 502 });
      }
      providerReference = providerResult.providerReference ?? null;
      if (!validRefundReference(providerReference) || providerReference === claimed.gatewayRef) {
        await writeFinancialAudit({
          actorId: staff.ctx.user.id, actorRole: staff.ctx.user.role, action: "refund_provider_uncertain",
          entityType: "refund", entityId: id, amountMinor: claimed.amount, currency: PLATFORM_CURRENCY,
          reason: "REFUND_EVIDENCE_MISSING",
        });
        return NextResponse.json({ error: "REFUND_EVIDENCE_MISSING", message: "نتیجه استرداد نیازمند بررسی است" }, { status: 502 });
      }
    }

    const result = await withRlsUserTransaction(db, { kind: "user", subject: staff.ctx.user.id }, async (tx) => {
      const [refund] = await tx
        .select()
        .from(refunds)
        .where(eq(refunds.id, id))
        .for("update")
        .limit(1);
      if (!refund) return { kind: "not_found" as const };

      const now = new Date();

      if (action === "complete") {
        // The row was atomically claimed as processing before the provider call.
        // Only this in-flight attempt may now complete the money movement.
        if (refund.status !== "processing" || !claimed || refund.paymentId !== claimed.paymentId) {
          return { kind: "state_conflict" as const };
        }

        // Money movement (atomic with the status change).
        const [escrow] = await tx
          .select()
          .from(escrows)
          .where(and(eq(escrows.id, claimed.escrowId), eq(escrows.requestId, refund.requestId)))
          .for("update")
          .limit(1);
        if (
          !escrow || escrow.status !== "refund_processing"
        ) {
          return { kind: "escrow_not_refundable" as const };
        }

        const [paid] = refund.paymentId
          ? await tx.select().from(payments).where(eq(payments.id, refund.paymentId)).for("update").limit(1)
          : [undefined];
        if (!paid || paid.status !== "refund_processing" || paid.requestId !== refund.requestId ||
          paid.userId !== refund.customerId || paid.provider !== claimed.provider || paid.gatewayRef !== claimed.gatewayRef ||
          paid.currency !== PLATFORM_CURRENCY || refund.currency !== paid.currency) {
          return { kind: "state_conflict" as const };
        }
        const paidAmount = addMinor(toMinorAllowZero(paid.amount), toMinorAllowZero(paid.customerFeeAmount));
        const prior = await tx
          .select({ amount: refunds.amount, status: refunds.status, id: refunds.id })
          .from(refunds)
          .where(eq(refunds.requestId, refund.requestId));
        const already = prior
          .filter((r) => r.status === "completed" && r.id !== refund.id)
          .reduce((sum, r) => addMinor(sum, toMinorAllowZero(r.amount)), 0n);
        const finalRefundAmount = toMinorAllowZero(refund.amount);
        if (refund.isPartial || already !== 0n || finalRefundAmount !== paidAmount || finalRefundAmount !== claimed.amount ||
          (refund.amountMinor !== null && BigInt(refund.amountMinor) !== finalRefundAmount) ||
          refundWouldExceedPaid(paidAmount, already, finalRefundAmount)) {
          return { kind: "refund_exceeds" as const };
        }

        // Prevent two compatible writers from accepting the same refund ref.
        // Only the mock scope is enabled; real uniqueness needs the provider contract.
        if (!validRefundReference(providerReference)) return { kind: "wallet_error" as const };
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${providerReference}, 61420992))`);
        const [duplicate] = await tx.select({ id: refunds.id }).from(refunds)
          .where(and(eq(refunds.providerReference, providerReference), ne(refunds.id, id))).limit(1);
        if (duplicate) return { kind: "duplicate_reference" as const };

        const capture = await readEscrowCapturedPayable(tx, escrow, { expectedPaymentId: claimed.capture.paymentId,
          allowedPaymentStates: ["refund_processing"],
        });
        if (!capture || capture.captureTransactionId !== claimed.capture.captureTransactionId ||
            capture.userId !== claimed.capture.userId || capture.requestId !== claimed.capture.requestId ||
            capture.amountMinor !== claimed.capture.amountMinor || !(await walletService.refund(capture, refund.id, tx))) {
          return { kind: "wallet_error" as const };
        }

        await tx
          .update(escrows)
          .set({ status: "refunded", updatedAt: now })
          .where(eq(escrows.id, escrow.id));

        await authorizePaymentMutation(tx, refund.paymentId ?? "", "refund_finish", staff.ctx.user.id);
        await tx
          .update(payments)
          .set({ status: "refunded", updatedAt: now })
          .where(eq(payments.id, refund.paymentId ?? ""));

        await tx
          .update(refunds)
          .set({
            status: "completed",
            reviewedBy: staff.ctx.user.id,
            reviewNote,
            reviewedAt: now,
            completedAt: now,
            providerReference,
            updatedAt: now,
          })
          .where(eq(refunds.id, refund.id));

        if (captureShadowEnabled(paid.provider)) {
          await postShadowOutcome(tx, escrow.id, { kind: "full_refund", id: refund.id });
        }

        return {
          kind: "ok" as const,
          status: "completed",
          amount: Number(refund.amount),
          customerId: refund.customerId,
          requestId: refund.requestId,
        };
      }

      // approve / reject
      if (!ACTIVE_STATUSES.includes(refund.status)) {
        return { kind: "state_conflict" as const };
      }
      const nextStatus = action === "approve" ? "approved" : "rejected";
      await tx
        .update(refunds)
        .set({
          status: nextStatus,
          reviewedBy: staff.ctx.user.id,
          reviewNote: reviewNote ?? refund.reviewNote,
          reviewedAt: now,
          updatedAt: now,
        })
        .where(eq(refunds.id, refund.id));

      return {
        kind: "ok" as const,
        status: nextStatus,
        amount: Number(refund.amount),
        customerId: refund.customerId,
        requestId: refund.requestId,
      };
    });

    switch (result.kind) {
      case "not_found":
        return NextResponse.json(
          { error: "NOT_FOUND", message: "درخواست بازگشت وجه یافت نشد" },
          { status: 404 }
        );
      case "state_conflict":
        return NextResponse.json(
          { error: "STATE_CONFLICT", message: "وضعیت فعلی اجازه این عملیات را نمی‌دهد" },
          { status: 409 }
        );
      case "escrow_not_refundable":
        return NextResponse.json(
          { error: "ESCROW_NOT_REFUNDABLE", message: "پرداخت این درخواست طبق سیاست قابل بازگشت نیست" },
          { status: 409 }
        );
      case "refund_exceeds":
        return NextResponse.json(
          { error: "REFUND_EXCEEDS_PAID", message: "جمع بازپرداخت‌ها نمی‌تواند از مبلغ پرداخت‌شده بیشتر شود" },
          { status: 409 }
        );
      case "duplicate_reference":
        return NextResponse.json({ error: "REFUND_REFERENCE_CONFLICT",
          message: "مرجع استرداد تکراری است؛ پرونده برای تطبیق مستقل در حال پردازش ماند" }, { status: 409 });
      case "wallet_error":
        return NextResponse.json(
          { error: "WALLET_ERROR", message: "ثبت داخلی تکمیل نشد؛ نتیجهٔ درگاه را بررسی کنید و درخواست را دوباره ارسال نکنید" },
          { status: 500 }
        );
      case "ok":
        await createNotification({
          userId: result.customerId,
          actorUserId: staff.ctx.user.id,
          operation: "payment_event",
          type: "payment",
          title:
            result.status === "completed"
              ? "بازگشت وجه انجام شد"
              : result.status === "approved"
              ? "درخواست بازگشت وجه تایید شد"
              : result.status === "rejected"
              ? "درخواست بازگشت وجه رد شد"
              : "وضعیت بازگشت وجه به‌روزرسانی شد",
          body:
            result.status === "completed"
              ? `مبلغ ${result.amount.toLocaleString("fa-IR")} تومان به حساب شما بازگشت`
              : "جزئیات در صفحه درخواست قابل مشاهده است",
          link: `/client/requests/${result.requestId}`,
        });

        await logActivity({
          userId: staff.ctx.user.id,
          action: `refund_${result.status}`,
          entityType: "refund",
          entityId: id,
          metadata: { requestId: result.requestId, amount: result.amount },
        });

        await writeFinancialAudit({
          actorId: staff.ctx.user.id,
          actorRole: staff.ctx.user.role,
          action: `refund_${result.status}`,
          entityType: "refund",
          entityId: id,
          amountMinor: toMinorAllowZero(result.amount),
          metadata: { requestId: result.requestId },
        });

        return NextResponse.json({
          success: true,
          message:
            result.status === "completed"
              ? "بازگشت وجه انجام شد و پرونده پرداخت بسته شد"
              : result.status === "approved"
              ? "درخواست بازگشت وجه تایید شد"
              : result.status === "rejected"
              ? "درخواست بازگشت وجه رد شد"
              : "وضعیت به‌روزرسانی شد",
          data: { id, status: result.status },
        });
    }
  } catch {
    return NextResponse.json(
      { error: "PROCESSING_ERROR", message: "خطا در پردازش درخواست بازگشت وجه" },
      { status: 500 }
    );
  }
  });
}
