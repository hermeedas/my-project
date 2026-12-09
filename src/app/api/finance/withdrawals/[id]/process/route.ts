import { requiresPayoutIdentity, withdrawalIdentityGate } from "@/services/identity/payout-gate";
import { NextRequest, NextResponse } from "next/server";
import { APPROVED_PAYOUT_BANK_CARD } from "@/core/finance/bank-card-status";
import { and, eq, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { runWithRlsUserIdentity, withRlsUserTransaction } from "@/db/rls-identity";
import { settlements, transactions, specialistProfiles, specialistBankCards, users } from "@/db/schema";
import { requireStaffAccess } from "../../../../_lib/authorization";
import { requireRecentStepUp } from "../../../../_lib/step-up";
import { walletService } from "@/services/wallet/wallet-service";
import { createNotification } from "../../../../_lib/notify";
import { logActivity } from "../../../../_lib/activity";
import { writeFinancialAudit } from "@/services/finance/ledger-service";
import { PLATFORM_CURRENCY, toMinor, toMinorAllowZero } from "@/core/finance/money";
import { captureShadowEnabled } from "@/services/finance/capture-shadow-journal";
import { parseManualTransferReference, postShadowPayoutAction } from "@/services/finance/payout-shadow-journal";
import { isUuid } from "@/core/validation/identifiers";

// ─── WITHDRAWAL PROCESSING (STAFF) ─────────────────────────────────────────
// POST /api/finance/withdrawals/[id]/process
//   approve → approve for manual bank transfer; status stays processing
//   complete → second staff member records the bank transfer reference
//   reject  → cancel and return the held amount to the specialist payable
//
// No transfer is performed by this endpoint. Completion requires a reference
// and a different staff member from the approver.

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
    return NextResponse.json({ error: "NOT_FOUND", message: "درخواست برداشت یافت نشد" }, { status: 404 });
  }

  try {
    const body = await req.json();
    const action = String(body.action ?? "");
    const providerReference = parseManualTransferReference(body.providerReference);

    if (action !== "approve" && action !== "reject" && action !== "complete") {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "عملیات باید approve، reject یا complete باشد" },
        { status: 400 }
      );
    }
    if (action === "complete" && providerReference === null) {
      return NextResponse.json(
        { error: "TRANSFER_REFERENCE_REQUIRED", message: "شماره پیگیری انتقال بانکی الزامی است" },
        { status: 400 }
      );
    }

    const result = await withRlsUserTransaction(db, { kind: "user", subject: staff.ctx.user.id }, async (tx) => {
      const [settlement] = await tx
        .select()
        .from(settlements)
        .where(eq(settlements.id, id))
        .for("update")
        .limit(1);
      if (!settlement) return { kind: "not_found" as const };

      if (action === "approve" && settlement.status !== "pending") {
        return { kind: "state_conflict" as const };
      }
      if (action === "complete" && settlement.status !== "processing") {
        return { kind: "state_conflict" as const };
      }
      // Once approved, money may have left the bank out of band. Do not
      // re-credit it through the ordinary rejection path.
      if (action === "reject" && settlement.status !== "pending") {
        return { kind: "state_conflict" as const };
      }
      if (settlement.providerReference !== null || settlement.processedAt !== null ||
          (settlement.status === "pending" && settlement.approvedBy !== null)) {
        return { kind: "state_conflict" as const };
      }
      if (action === "complete" && (!settlement.approvedBy || settlement.approvedBy === staff.ctx.user.id)) {
        return { kind: "same_approver" as const };
      }

      const [profile] = await tx
        .select({ id: specialistProfiles.id, userId: specialistProfiles.userId })
        .from(specialistProfiles)
        .where(eq(specialistProfiles.id, settlement.specialistId))
        .limit(1);
      if (!profile) return { kind: "not_found" as const };

      const [linked] = await tx.select().from(transactions).where(and(
        eq(transactions.id, settlement.transactionId), eq(transactions.userId, profile.userId),
        eq(transactions.type, "settlement"), eq(transactions.method, "manual_settlement"),
      )).for("update").limit(1);
      const amountMinor = toMinor(settlement.amount);
      if (!linked || linked.requestId !== null || linked.paymentId !== null || linked.gatewayRef !== null || linked.settledAt !== null ||
          linked.status !== (settlement.status === "pending" ? "created" : "payment_pending") ||
          settlement.currency !== PLATFORM_CURRENCY || (settlement.amountMinor !== null && BigInt(settlement.amountMinor) !== amountMinor) ||
          toMinor(linked.amount) !== amountMinor || toMinor(linked.settlementAmount) !== amountMinor ||
          toMinorAllowZero(linked.commissionAmount) !== 0n || toMinorAllowZero(settlement.platformFeeAmount) !== 0n) {
        return { kind: "state_conflict" as const };
      }

      if (action === "approve" || (action === "complete" && (requiresPayoutIdentity() || settlement.identityPayoutSnapshot !== null))) {
        const { cardId, iban } = settlement.bankInfo ?? {};
        if (!isUuid(cardId) || typeof iban !== "string") return { kind: "destination_changed" as const };
        const [destination] = await tx.select({ id: specialistBankCards.id }).from(specialistBankCards).where(and(
          eq(specialistBankCards.id, cardId), eq(specialistBankCards.specialistId, profile.id),
          eq(specialistBankCards.iban, iban), eq(specialistBankCards.verificationStatus, APPROVED_PAYOUT_BANK_CARD),
        )).for("share").limit(1);
        if (!destination) return { kind: "destination_changed" as const };
        if (!(await withdrawalIdentityGate(tx,profile.userId,cardId,iban,settlement.identityPayoutSnapshot)).allowed) return { kind: "destination_changed" as const };
      }

      if (action === "complete" && providerReference !== null) {
        // Same normalized reference across this route is serialized even on
        // legacy databases. Not a substitute for bank/merchant-scoped uniqueness.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${providerReference}, 61420991))`);
        const [duplicate] = await tx.select({ id: settlements.id }).from(settlements).where(and(
          eq(settlements.providerReference, providerReference), ne(settlements.id, id),
        )).limit(1);
        if (duplicate) return { kind: "duplicate_reference" as const };
      }

      // State and ledger reversal are committed together below.
      const now = new Date();
      const settledStatus = action === "approve" ? "processing" : action === "complete" ? "completed" : "failed";

      await tx
        .update(settlements)
        .set({
          status: settledStatus,
          approvedBy: action === "approve" ? staff.ctx.user.id : settlement.approvedBy,
          providerReference: action === "complete" ? providerReference : settlement.providerReference,
          processedAt: action === "approve" ? null : now,
          updatedAt: now,
        })
        .where(eq(settlements.id, settlement.id));

      const [ledger] = await tx
        .update(transactions)
        .set({
          status: action === "complete" ? "settled" : action === "approve" ? "payment_pending" : "cancelled",
          gatewayRef: action === "complete" ? providerReference : undefined,
          settledAt: action === "complete" ? now : null,
          description:
            action === "complete"
              ? "انتقال بانکی با شماره پیگیری ثبت شد"
              : action === "approve"
              ? "برداشت تایید شد و در انتظار انتقال بانکی است"
              : "درخواست برداشت رد شد",
          updatedAt: now,
        })
        .where(eq(transactions.id, settlement.transactionId))
        .returning();

      if (action === "reject") await walletService.reverseWithdrawal(settlement.id, profile.userId, tx);

      if (captureShadowEnabled("mock")) await postShadowPayoutAction(tx, id, staff.ctx.user.id, action);
      return { kind: "ok" as const, settlement, profile, ledger, processedAt: action === "approve" ? null : now };
    });

    switch (result.kind) {
      case "not_found":
        return NextResponse.json(
          { error: "NOT_FOUND", message: "درخواست برداشت یافت نشد" },
          { status: 404 }
        );
      case "state_conflict":
        return NextResponse.json(
          { error: "STATE_CONFLICT", message: "وضعیت فعلی اجازه این عملیات را نمی‌دهد" },
          { status: 409 }
        );
      case "destination_changed":
        return NextResponse.json({ error: "DESTINATION_CHANGED", message: "حساب مقصد با درخواست ثبت‌شده مطابقت ندارد یا تأیید نشده است" }, { status: 409 });
      case "duplicate_reference":
        return NextResponse.json({ error: "TRANSFER_REFERENCE_CONFLICT", message: "شماره پیگیری قبلاً ثبت شده است" }, { status: 409 });
      case "same_approver":
        return NextResponse.json(
          { error: "DUAL_CONTROL_REQUIRED", message: "تکمیل انتقال باید توسط کاربر دیگری غیر از تاییدکننده انجام شود" },
          { status: 403 }
        );
      case "ok": {
        const [user] = await db
          .select({ id: users.id, firstName: users.firstName, lastName: users.lastName })
          .from(users)
          .where(eq(users.id, result.profile.userId))
          .limit(1);

        const amount = Number(result.settlement.amount);
        await createNotification({
          userId: result.profile.userId,
          actorUserId: staff.ctx.user.id,
          operation: "payment_event",
          type: "payment",
          title:
            action === "complete" ? "انتقال برداشت ثبت شد"
              : action === "approve" ? "درخواست برداشت برای پرداخت تایید شد"
              : "درخواست برداشت رد شد",
          body:
            action === "complete"
              ? `انتقال ${amount.toLocaleString("fa-IR")} تومان برای بررسی با صورت‌حساب ثبت شد؛ واریز بانکی باید جداگانه مغایرت‌گیری شود.`
              : action === "approve"
              ? "درخواست برداشت تایید شد و در انتظار انجام انتقال بانکی است. این تایید به‌معنای واریز وجه نیست."
              : `مبلغ ${amount.toLocaleString("fa-IR")} تومان به مبالغ تسویه‌شده بازگشت`,
          link: "/specialist/earnings",
        });

        await logActivity({
          userId: staff.ctx.user.id,
          action: action === "complete" ? "withdrawal_completed" : action === "approve" ? "withdrawal_approved" : "withdrawal_rejected",
          entityType: "settlement",
          entityId: result.settlement.id,
          metadata: {
            specialistId: result.profile.id,
            amount,
            specialistName: user ? `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() : null,
          },
        });

        await writeFinancialAudit({
          actorId: staff.ctx.user.id,
          actorRole: staff.ctx.user.role,
          action: action === "complete" ? "withdrawal_completed" : action === "approve" ? "withdrawal_approved" : "withdrawal_rejected",
          entityType: "settlement",
          entityId: result.settlement.id,
          amountMinor: toMinorAllowZero(amount),
          metadata: { specialistId: result.profile.id, providerReference: action === "complete" ? providerReference : null },
        });

        return NextResponse.json({
          success: true,
          message:
            action === "complete"
              ? "شماره پیگیری انتقال ثبت شد؛ انجام واقعی واریز باید با صورت‌حساب بانکی تطبیق داده شود"
              : action === "approve"
              ? "برداشت تایید شد و در انتظار انتقال بانکی است؛ وجه هنوز پرداخت نشده است"
              : "درخواست برداشت رد شد و مبلغ به حسابداری تسویه بازگشت",
          data: {
            id: result.settlement.id,
            status: action === "approve" ? "processing" : action === "complete" ? "completed" : "failed",
            providerReference: action === "complete" ? providerReference : null,
            processedAt: result.processedAt?.toISOString() ?? null,
          },
        });
      }
    }
  } catch {
    return NextResponse.json(
      { error: "PROCESSING_ERROR", message: "خطا در پردازش درخواست برداشت" },
      { status: 500 }
    );
  }
  });
}
