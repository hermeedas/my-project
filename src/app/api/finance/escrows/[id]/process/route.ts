import { NextRequest, NextResponse } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { db } from "@/db";
import { runWithRlsUserIdentity, withRlsUserTransaction } from "@/db/rls-identity";
import { escrows, requests, specialistProfiles, users, transactions, disputes } from "@/db/schema";
import { requireStaffAccess } from "../../../../_lib/authorization";
import { requireRecentStepUp } from "../../../../_lib/step-up";
import { lockPayableAccount, walletService } from "@/services/wallet/wallet-service";
import { createNotification } from "../../../../_lib/notify";
import { logActivity } from "../../../../_lib/activity";
import { writeFinancialAudit } from "@/services/finance/ledger-service";
import { toMinorAllowZero } from "@/core/finance/money";
import { readEscrowCapturedPayable } from "@/services/finance/escrow-capture-binding";
import { captureShadowEnabled } from "@/services/finance/capture-shadow-journal";
import { postShadowOutcome } from "@/services/finance/terminal-shadow-journal";
import { isUuid } from "@/core/validation/identifiers";

// ─── ESCROW SETTLEMENT PROCESSING (STAFF) ──────────────────────────────────
// POST /api/finance/escrows/[id]/process  { action: "approve" | "reject" }
//
// approve → escrow settled + funds released from the specialist's locked
//           balance to their available balance + ledger row + request settled
// reject  → escrow returns to service_completed (specialist may re-request)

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
    return NextResponse.json({ error: "NOT_FOUND", message: "تراکنش امانی یافت نشد" }, { status: 404 });
  }

  try {
    const body = await req.json();
    const action = String(body.action ?? "");
    if (!["approve", "reject"].includes(action)) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "عملیات باید approve یا reject باشد" },
        { status: 400 }
      );
    }

    const result = await withRlsUserTransaction(db, { kind: "user", subject: staff.ctx.user.id }, async (tx) => {
      // Resolve the parent without locking the escrow, then lock request →
      // escrow, the same order used when a specialist requests settlement.
      const [locator] = await tx.select({ requestId: escrows.requestId }).from(escrows)
        .where(eq(escrows.id, id)).limit(1);
      if (!locator) return { kind: "not_found" as const };

      const [request] = await tx.select({ id: requests.id }).from(requests)
        .where(eq(requests.id, locator.requestId)).for("update").limit(1);
      if (!request) return { kind: "request_not_found" as const };

      const [escrow] = await tx.select().from(escrows)
        .where(and(eq(escrows.id, id), eq(escrows.requestId, request.id))).for("update").limit(1);
      if (!escrow) return { kind: "not_found" as const };

      if (action === "approve" && escrow.status === "settled") {
        return { kind: "already_settled" as const, releasedAt: escrow.releasedAt };
      }

      if (escrow.status !== "release_requested" && escrow.status !== "service_completed") {
        return { kind: "state_conflict" as const };
      }

      const [profile] = await tx
        .select({ id: specialistProfiles.id, userId: specialistProfiles.userId })
        .from(specialistProfiles)
        .where(eq(specialistProfiles.id, escrow.specialistId))
        .limit(1);
      if (!profile) return { kind: "specialist_not_found" as const };

      const now = new Date();
      const settlementAmount = Number(escrow.settlementAmount);

      // Match the database's one-nonclosed-case constraint, including legacy
      // verdict statuses that are not payment or release evidence.
      const [openDispute] = await tx.select({ id: disputes.id }).from(disputes)
        .where(and(eq(disputes.requestId, escrow.requestId), ne(disputes.status, "closed"))).limit(1);
      if (openDispute) return { kind: "disputed" as const };

      if (action === "approve") {
        // Lock and validate the authoritative capture before changing escrow state.
        const capture = await readEscrowCapturedPayable(tx, escrow, { allowedPaymentStates: ["paid", "held_in_escrow"] });
        if (!capture) return { kind: "payable_unavailable" as const };
        await lockPayableAccount(tx, profile.userId);
        if (!(await walletService.hasCapturedPayable(capture, tx))) return { kind: "payable_unavailable" as const };

        await tx
          .update(escrows)
          .set({ status: "settled", releasedAt: now, updatedAt: now })
          .where(eq(escrows.id, escrow.id));

        await tx
          .update(requests)
          .set({ status: "settled", updatedAt: now })
          .where(eq(requests.id, escrow.requestId));

        const [ledger] = await tx
          .insert(transactions)
          .values({
            userId: profile.userId,
            requestId: escrow.requestId,
            paymentId: capture.paymentId,
            // `amount` = money actually moved to the specialist (net of the
            // platform fee). The gross face value and fee stay in the
            // commission/settlement columns so the row is fully reconcilable,
            // and `amount` means the same thing for every settlement-type row
            // (escrow release AND withdrawal payout).
            amount: escrow.settlementAmount,
            commissionAmount: escrow.commissionAmount,
            settlementAmount: escrow.settlementAmount,
            type: "settlement",
            method: "manual_settlement",
            status: "settled",
            settledAt: now,
            description: "تسویه پروژه طبق سیاست قرارداد",
          })
          .returning();

        if (!(await walletService.release(capture, escrow.id, ledger.id, tx))) {
          throw new Error("PAYABLE_RELEASE_POST_FAILED");
        }

        if (captureShadowEnabled("mock")) {
          await postShadowOutcome(tx, escrow.id, { kind: "payable_release", id: ledger.id });
        }

        return {
          kind: "ok" as const,
          action,
          amount: settlementAmount,
          specialistUserId: profile.userId,
          requestId: escrow.requestId,
          ledgerId: ledger.id,
        };
      }

      // Reject: back to a neutral completed state; the specialist can
      // request the release again after resolving the objection.
      await tx
        .update(escrows)
        .set({ status: "service_completed", releaseRequestedAt: null, updatedAt: now })
        .where(eq(escrows.id, escrow.id));
      await tx
        .update(requests)
        .set({ status: "service_completed", updatedAt: now })
        .where(eq(requests.id, escrow.requestId));

      return {
        kind: "ok" as const,
        action,
        amount: settlementAmount,
        specialistUserId: profile.userId,
        requestId: escrow.requestId,
        ledgerId: null,
      };
    });

    switch (result.kind) {
      case "not_found":
      case "specialist_not_found":
        return NextResponse.json(
          { error: "NOT_FOUND", message: "پرونده پرداخت یافت نشد" },
          { status: 404 }
        );
      case "request_not_found":
        return NextResponse.json(
          { error: "NOT_FOUND", message: "درخواست مرتبط یافت نشد" },
          { status: 404 }
        );
      case "disputed":
        return NextResponse.json(
          { error: "DISPUTE_HOLD", message: "تا تعیین تکلیف اختلاف، تسویه متوقف است" },
          { status: 409 }
        );
      case "payable_unavailable":
        return NextResponse.json({ error: "PAYABLE_REVIEW_REQUIRED", message: "سهم همین پرداخت برای آزادسازی قابل احراز نیست؛ بررسی مالی لازم است" }, { status: 409 });
      case "state_conflict":
        return NextResponse.json(
          { error: "STATE_CONFLICT", message: "وضعیت پرداخت محافظت‌شده اجازه پردازش را نمی‌دهد" },
          { status: 409 }
        );
      case "already_settled":
        return NextResponse.json({ success: true, data: {
          escrowId: id, status: "settled", releasedAt: result.releasedAt?.toISOString() ?? null, ledgerId: null,
        } });
      case "ok": {
        const [specialist] = await db
          .select({ firstName: users.firstName, lastName: users.lastName })
          .from(users)
          .where(eq(users.id, result.specialistUserId))
          .limit(1);

        await createNotification({
          userId: result.specialistUserId,
          actorUserId: staff.ctx.user.id,
          operation: "payment_event",
          type: "payment",
          title: action === "approve" ? "تسویه پروژه انجام شد" : "درخواست تسویه رد شد",
          body:
            action === "approve"
              ? `مبلغ ${result.amount.toLocaleString("fa-IR")} تومان به‌عنوان مبلغ تسویه‌شده ثبت شد`
              : "درخواست تسویه بررسی شد و به حالت تکمیل‌شده بازگشت",
          link: "/specialist/earnings",
        });

        await logActivity({
          userId: staff.ctx.user.id,
          action: action === "approve" ? "escrow_settled" : "escrow_release_rejected",
          entityType: "escrow",
          entityId: id,
          metadata: {
            requestId: result.requestId,
            amount: result.amount,
            specialistName: specialist
              ? `${specialist.firstName ?? ""} ${specialist.lastName ?? ""}`.trim()
              : null,
          },
        });

        await writeFinancialAudit({
          actorId: staff.ctx.user.id,
          actorRole: staff.ctx.user.role,
          action: action === "approve" ? "escrow_settled" : "escrow_release_rejected",
          entityType: "escrow",
          entityId: id,
          amountMinor: toMinorAllowZero(result.amount),
          metadata: { requestId: result.requestId, ledgerId: result.ledgerId },
        });

        return NextResponse.json({
          success: true,
          message:
            action === "approve"
              ? "تسویه انجام شد و مبلغ خالص متخصص ثبت شد"
              : "درخواست تسویه رد شد",
          data: {
            escrowId: id,
            status: action === "approve" ? "settled" : "service_completed",
            releasedAt: new Date().toISOString(),
            ledgerId: result.ledgerId,
          },
        });
      }
    }
  } catch {
    return NextResponse.json(
      { error: "PROCESSING_ERROR", message: "خطا در پردازش تسویه" },
      { status: 500 }
    );
  }
  });
}
