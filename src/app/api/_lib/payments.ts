// ─── KARIXO PAYMENTS DB SLICE ──────────────────────────────────────────────
// Amount, currency and fees are ALWAYS server-derived from the contract
// snapshot (or the accepted offer). Client amounts are ignored.
// Confirmation is idempotent (gateway_ref unique + status short-circuit).
// Specialist payables are ledger-posted; KARIXO does not hold a custodial wallet.

import { and, eq, inArray } from "drizzle-orm";
import { randomBytes } from "crypto";
import { db } from "@/db";
import { setRlsUserIdentity, withRlsUserTransaction } from "@/db/rls-identity";
import {
  payments,
  transactions,
  escrows,
  offers,
  requests,
  clientProfiles,
  specialistProfiles,
  serviceContracts,
} from "@/db/schema";
import type { CallerUser } from "./slice";
import { createNotification } from "./notify";
import { logActivity } from "./activity";
import { walletService } from "@/services/wallet/wallet-service";
import { paymentGatewayService } from "@/services/payment/payment-service";
import {
  PLATFORM_CURRENCY,
  assertCurrency,
  requireSameCurrency,
  toDecimalString,
  toMinor,
  toMinorAllowZero,
  addMinor,
} from "@/core/finance/money";
import { quoteFees } from "@/core/finance/feeEngine";
import { DEFAULT_PAYMENT_POLICY } from "@/core/finance/paymentPolicy";
import {
  createContractFromAcceptance,
  getContractByRequest,
  quoteFromContractSnapshot,
  quoteForOffer,
} from "@/services/finance/contract-service";
import { allocateCapture, captureShadowEnabled, postShadowCapture } from "@/services/finance/capture-shadow-journal";
import { writeFinancialAudit } from "@/services/finance/ledger-service";
import { authorizePaymentMutation } from "@/services/finance/payment-mutation";
import { fromDbPaymentStatus, transitionPayment } from "@/core/finance/paymentStateMachine";

export interface PaymentOutput {
  id: string;
  requestId: string;
  userId: string;
  amount: number;
  commissionAmount: number;
  settlementAmount: number;
  status: string;
  gatewayRef: string | null;
  paidAt: string | null;
  createdAt: string;
  currency?: string;
  customerFeeAmount?: number;
  specialistFeeAmount?: number;
  platformFeeAmount?: number;
  customerPayable?: number;
  specialistNet?: number;
}

function paymentGatewayUrl(p: typeof payments.$inferSelect, requestId: string): string | null {
  if (p.gatewayUrl) return p.gatewayUrl;
  const ref = p.gatewayRef;
  if (p.provider === "mock") {
    return `/payment-gateway?txn=${encodeURIComponent(ref ?? p.id)}&amount=${Number(p.amount)}&request=${encodeURIComponent(requestId)}`;
  }
  if (!ref) return null;
  const provider = p.provider === "gateway" ? (process.env.PAYMENT_GATEWAY || "").toLowerCase() : p.provider;
  if (provider === "zibal") return `https://gateway.zibal.ir/start/${encodeURIComponent(ref)}`;
  if (provider === "zarinpal") {
    const base = process.env.ZARINPAL_SANDBOX === "true"
      ? "https://sandbox.zarinpal.com/pg/StartPay/"
      : "https://payment.zarinpal.com/pg/StartPay/";
    return `${base}${encodeURIComponent(ref)}`;
  }
  return null;
}

function serializePayment(p: typeof payments.$inferSelect): PaymentOutput {
  const amount = Number(p.amount);
  const commission = Number(p.commissionAmount);
  return {
    id: p.id,
    requestId: p.requestId,
    userId: p.userId,
    amount,
    commissionAmount: commission,
    settlementAmount: Number(p.settlementAmount),
    status: p.status,
    gatewayRef: p.gatewayRef,
    paidAt: p.paidAt?.toISOString() ?? null,
    createdAt: p.createdAt.toISOString(),
    currency: p.currency ?? PLATFORM_CURRENCY,
    customerFeeAmount: Number(p.customerFeeAmount ?? 0),
    specialistFeeAmount: Number(p.specialistFeeAmount ?? commission),
    platformFeeAmount: Number(p.platformFeeAmount ?? commission),
    customerPayable: amount + Number(p.customerFeeAmount ?? 0),
    specialistNet: Number(p.settlementAmount),
  };
}

const PAYABLE_REQUEST_STATUSES = [
  "specialist_selected",
  "waiting_payment",
  "service_started",
  "service_completed",
  "customer_confirmed",
  "contact_unlocked",
];

export async function buildQuoteForRequest(requestId: string, scope: { ownerUserId: string } | { staff: true }) {
  const [request] = await db.select().from(requests).where(and(
    eq(requests.id, requestId), "ownerUserId" in scope ? eq(requests.userId, scope.ownerUserId) : undefined,
  )).limit(1);
  if (!request) return null;
  const contract = await getContractByRequest(requestId);
  if (contract) {
    const quote = quoteFromContractSnapshot(contract);
    const terms = contract.paymentTerms as Record<string, unknown> | null;
    const minPaymentMinor = terms?.minPaymentMinor == null
      ? DEFAULT_PAYMENT_POLICY.minPaymentMinor
      : BigInt(String(terms.minPaymentMinor));
    return {
      request,
      contract,
      quote,
      paymentPolicy: {
        paymentMode: contract.paymentMode,
        contactUnlockRule: contract.contactUnlockRule,
        minPaymentMinor,
        refundPolicyVersion: contract.refundPolicyVersion ?? DEFAULT_PAYMENT_POLICY.refundPolicyVersion,
        disputeWindowHours: Number(terms?.disputeWindowHours ?? DEFAULT_PAYMENT_POLICY.disputeWindowHours),
        reviewWindowHours: Number(terms?.reviewWindowHours ?? DEFAULT_PAYMENT_POLICY.reviewWindowHours),
      },
      currency: quote.currency,
    };
  }
  if (!request.selectedOfferId) return { request, contract: null, quote: null, paymentPolicy: null, currency: PLATFORM_CURRENCY };
  const [offer] = await db.select().from(offers).where(eq(offers.id, request.selectedOfferId)).limit(1);
  if (!offer || offer.requestId !== request.id || offer.status !== "accepted") {
    return { request, contract: null, quote: null, paymentPolicy: null, currency: PLATFORM_CURRENCY };
  }
  const { quote, policy } = await quoteForOffer({
    price: offer.price,
    categoryId: request.categoryId,
    serviceId: request.serviceId,
  });
  return { request, contract: null, quote, paymentPolicy: policy, currency: quote.currency };
}

export async function createPaymentForRequest(
  callerUser: CallerUser,
  requestId: string
): Promise<
  | { ok: true; payment: PaymentOutput; gatewayUrl: string }
  | { ok: false; status: number; error: string; message: string }
> {
  const [request] = await db.select().from(requests).where(eq(requests.id, requestId)).limit(1);
  if (!request) {
    return { ok: false, status: 404, error: "NOT_FOUND", message: "درخواست یافت نشد" };
  }

  const isStaff = ["admin", "super_admin"].includes(callerUser.user.role);
  if (!isStaff && request.userId !== callerUser.user.id) {
    return { ok: false, status: 403, error: "FORBIDDEN", message: "این درخواست متعلق به شما نیست" };
  }

  if (!PAYABLE_REQUEST_STATUSES.includes(request.status) || !request.selectedOfferId) {
    return {
      ok: false,
      status: 409,
      error: "REQUEST_STATE_CONFLICT",
      message: "در وضعیت فعلی امکان ایجاد پرداخت وجود ندارد",
    };
  }

  const [offer] = await db.select().from(offers).where(eq(offers.id, request.selectedOfferId)).limit(1);
  if (!offer || offer.status !== "accepted") {
    return {
      ok: false,
      status: 409,
      error: "OFFER_NOT_ACCEPTED",
      message: "پیشنهاد پذیرفته‌شده‌ای برای این درخواست یافت نشد",
    };
  }

  let contract = await getContractByRequest(request.id);
  if (!contract && request.selectedSpecialistId) {
    const created = await createContractFromAcceptance(db, {
      requestId: request.id,
      offerId: offer.id,
      customerUserId: request.userId,
      specialistId: request.selectedSpecialistId,
      price: offer.price,
      categoryId: request.categoryId,
      serviceId: request.serviceId,
    });
    contract = await getContractByRequest(request.id);
    if (!contract) {
      // Snapshot still available from the just-computed quote.
      const quote = created.quote;
      return persistPayment(callerUser, request, offer, quote, created.contractId);
    }
  }

  const quote = contract
    ? quoteFromContractSnapshot(contract)
    : (await quoteForOffer({ price: offer.price, categoryId: request.categoryId, serviceId: request.serviceId })).quote;

  return persistPayment(callerUser, request, offer, quote, contract?.id ?? null);
}

async function persistPayment(
  callerUser: CallerUser,
  request: typeof requests.$inferSelect,
  offer: typeof offers.$inferSelect,
  quote: ReturnType<typeof quoteFees>,
  contractId: string | null
) {
  const providerName = paymentGatewayService.providerName;
  const id = `pay_${Date.now()}_${randomBytes(8).toString("hex")}`;
  const idempotencyKey = `pay:${request.id}:full:${id}`;

  // Reserve one active payment under a request-row lock before calling the
  // external provider. Concurrent requests therefore reuse the same attempt
  // instead of creating two live gateway sessions.
  const reservation = await db.transaction(async (tx) => {
    await setRlsUserIdentity(tx, { kind: "user", subject: callerUser.user.id });
    const [lockedRequest] = await tx
      .select({ id: requests.id, owner: requests.userId, selectedOffer: requests.selectedOfferId, status: requests.status })
      .from(requests)
      .where(eq(requests.id, request.id))
      .for("update")
      .limit(1);
    if (!lockedRequest) return { kind: "not_found" as const };
    if (lockedRequest.owner !== request.userId || lockedRequest.selectedOffer !== offer.id || !PAYABLE_REQUEST_STATUSES.includes(lockedRequest.status)) {
      return { kind: "request_changed" as const };
    }

    const [existing] = await tx
      .select()
      .from(payments)
      // No payment-row lock: confirmation locks that row before the request.
      // This read does not mutate the existing attempt. The request row still
      // serializes competing reservations.
      .where(and(eq(payments.requestId, request.id), inArray(payments.status, ["created", "payment_pending"])))
      .limit(1);
    if (existing) return { kind: "existing" as const, payment: existing };

    const [alreadyPaid] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.requestId, request.id), inArray(payments.status, ["paid", "held_in_escrow", "settled", "refund_requested", "refund_processing", "partially_refunded", "refunded", "disputed"])))
      .limit(1);
    if (alreadyPaid) return { kind: "already_paid" as const };

    const [payment] = await tx
      .insert(payments)
      .values({
        id,
        requestId: request.id,
        userId: callerUser.user.id,
        amount: toDecimalString(quote.contractAmountMinor),
        commissionAmount: toDecimalString(quote.specialistFeeMinor),
        settlementAmount: toDecimalString(quote.specialistNetMinor),
        status: "payment_pending",
        gatewayRef: null,
        gatewayUrl: null,
        currency: quote.currency,
        amountMinor: Number(quote.contractAmountMinor),
        idempotencyKey,
        contractId,
        provider: providerName,
        feePolicyVersion: quote.feePolicyVersion,
        customerFeeAmount: toDecimalString(quote.customerFeeMinor),
        specialistFeeAmount: toDecimalString(quote.specialistFeeMinor),
        platformFeeAmount: toDecimalString(quote.platformFeeMinor),
      })
      .returning();
    return { kind: "created" as const, payment };
  });

  if (reservation.kind === "not_found") {
    return { ok: false as const, status: 404, error: "NOT_FOUND", message: "درخواست یافت نشد" };
  }
  if (reservation.kind === "request_changed") {
    return { ok: false as const, status: 409, error: "REQUEST_STATE_CONFLICT", message: "وضعیت درخواست تغییر کرده است" };
  }
  if (reservation.kind === "already_paid") {
    return { ok: false as const, status: 409, error: "ALREADY_PAID", message: "برای این قرارداد پرداخت موفقی ثبت شده است" };
  }
  if (reservation.kind === "existing") {
    const gatewayUrl = paymentGatewayUrl(reservation.payment, request.id);
    if (!gatewayUrl) {
      return {
        ok: false as const,
        status: 409,
        error: "PAYMENT_ATTEMPT_UNRESOLVED",
        message: "تلاش قبلی پرداخت هنوز از درگاه نتیجه قابل بازیابی ندارد؛ از تلاش مجدد خودکار خودداری کنید",
      };
    }
    return { ok: true as const, payment: serializePayment(reservation.payment), gatewayUrl };
  }

  const callbackUrl = new URL(
    "/api/payments/callback",
    process.env.NEXT_PUBLIC_SITE_URL || "https://karixo.ir"
  );
  callbackUrl.searchParams.set("provider", providerName);
  callbackUrl.searchParams.set("requestId", request.id);
  callbackUrl.searchParams.set("paymentId", reservation.payment.id);

  await writeFinancialAudit({
    actorId: callerUser.user.id,
    actorRole: callerUser.user.role,
    action: "payment_attempt_reserved",
    entityType: "payment",
    entityId: reservation.payment.id,
    amountMinor: quote.customerPayableMinor,
    currency: quote.currency,
    metadata: { requestId: request.id, offerId: offer.id, provider: providerName },
  });

  const gateway = await paymentGatewayService.createPayment(
    {
      amount: Number(quote.customerPayableMinor),
      requestId: request.id,
      attemptId: reservation.payment.id,
      callbackUrl: callbackUrl.toString(),
      idempotencyKey,
      description: `KARIXO ${request.id}`,
    },
    providerName
  );

  if (!gateway.success || !gateway.gatewayRef || !gateway.redirectUrl) {
    // Keep the reservation active on timeout/outage: the gateway may have
    // created a payment despite a lost response. Never issue a second create
    // until the attempt is resolved by callback or reconciliation.
    const definitive = providerName === "fail_closed" || gateway.errorCode === "invalid_request";
    if (definitive) {
      await db.transaction(async (tx) => {
        await authorizePaymentMutation(tx, reservation.payment.id, "provider_outcome", callerUser.user.id);
        await tx.update(payments).set({ status: "failed", updatedAt: new Date() })
          .where(eq(payments.id, reservation.payment.id));
      });
    }
    await writeFinancialAudit({
      actorId: callerUser.user.id,
      actorRole: callerUser.user.role,
      action: definitive ? "payment_attempt_rejected" : "payment_attempt_uncertain",
      entityType: "payment",
      entityId: reservation.payment.id,
      amountMinor: quote.customerPayableMinor,
      currency: quote.currency,
      reason: gateway.errorCode ?? "PROVIDER_ERROR",
      metadata: { requestId: request.id, provider: providerName, outcome: definitive ? "definitive_failure" : "uncertain" },
    });
    return {
      ok: false as const,
      status: 502,
      error: gateway.errorCode ?? "PROVIDER_ERROR",
      message: gateway.message || "درگاه پرداخت نتیجه قطعی برنگرداند؛ برای جلوگیری از پرداخت تکراری وضعیت در حال بررسی است",
    };
  }

  const [payment] = await db.transaction(async (tx) => {
    await authorizePaymentMutation(tx, reservation.payment.id, "provider_outcome", callerUser.user.id);
    return tx.update(payments)
      .set({ status: "created", gatewayRef: gateway.gatewayRef, gatewayUrl: gateway.redirectUrl,
        provider: providerName, updatedAt: new Date() })
      .where(eq(payments.id, reservation.payment.id)).returning();
  });

  return { ok: true as const, payment: serializePayment(payment), gatewayUrl: gateway.redirectUrl };
}

export async function confirmPaymentForRequest(
  callerUser: CallerUser,
  paymentId: string,
  gatewayRef: string,
  callback?: { provider?: string; currency?: string }
): Promise<
  | {
      ok: true;
      idempotent: boolean;
      message: string;
      payment: PaymentOutput;
      specialistUserId?: string | null;
      requestId?: string;
      requestTitle?: string | null;
    }
  | { ok: false; status: number; error: string; message: string }
> {
  try {
    return await withRlsUserTransaction(db, { kind: "user", subject: callerUser.user.id }, async (tx) => {
      const [payment] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for("update").limit(1);
      if (!payment) {
        return { ok: false, status: 404, error: "NOT_FOUND", message: "پرداخت یافت نشد" };
      }

      const isStaff = ["admin", "super_admin", "financial_manager"].includes(callerUser.user.role);
      if (!isStaff && payment.userId !== callerUser.user.id) {
        return { ok: false, status: 403, error: "FORBIDDEN", message: "این پرداخت متعلق به شما نیست" };
      }

      if (!payment.gatewayRef || payment.gatewayRef !== gatewayRef) {
        return {
          ok: false,
          status: 409,
          error: "PAYMENT_CONFLICT",
          message: "ارجاع پرداخت با تلاش ثبت‌شده مطابقت ندارد",
        };
      }

      if (callback?.provider && payment.provider !== callback.provider) {
        return { ok: false, status: 409, error: "PROVIDER_MISMATCH", message: "درگاه با تلاش ثبت‌شده مطابقت ندارد" };
      }

      if (payment.status === "paid" || payment.status === "held_in_escrow") {
        return {
          ok: true,
          idempotent: true,
          message: "این پرداخت قبلاً تایید شده است",
          payment: serializePayment(payment),
          specialistUserId: null,
          requestId: payment.requestId,
          requestTitle: null,
        };
      }

      const lifecycle = fromDbPaymentStatus(payment.status);
      const jump = transitionPayment(lifecycle, "succeed");
      if (!jump.allowed && payment.status !== "created") {
        return {
          ok: false,
          status: 409,
          error: "PAYMENT_STATE_CONFLICT",
          message: "وضعیت پرداخت اجازه تایید را نمی‌دهد",
        };
      }

      const contractAmountMinor = toMinorAllowZero(payment.amountMinor ?? Number(payment.amount));
      const expectedMinor = addMinor(
        contractAmountMinor,
        toMinorAllowZero(Number(payment.customerFeeAmount ?? 0))
      );
      const currency = payment.currency || PLATFORM_CURRENCY;
      try {
        assertCurrency(currency);
        if (callback?.currency) requireSameCurrency(currency, callback.currency);
      } catch {
        return { ok: false, status: 409, error: "CURRENCY_MISMATCH", message: "واحد پول با قرارداد یکسان نیست" };
      }

      // Neither a browser return nor a webhook is independent evidence of
      // the amount. Do not route legacy/unknown attempts via current config.
      const effectiveProvider = payment.provider;
      if (!effectiveProvider || !["mock", "zarinpal", "zibal"].includes(effectiveProvider)) {
        return { ok: false, status: 409, error: "PROVIDER_UNBOUND", message: "درگاه تلاش ثبت‌شده قابل تأیید نیست" };
      }
      if (currency !== PLATFORM_CURRENCY) {
        return { ok: false, status: 409, error: "CURRENCY_MISMATCH", message: "واحد پول درگاه پشتیبانی نمی‌شود" };
      }
      const verified = await paymentGatewayService.verifyPayment(
        { gatewayRef, amount: Number(expectedMinor), attemptId: payment.id },
        effectiveProvider
      );
      if (!verified.success) {
        // A failed server-to-server query can mean timeout or provider outage,
        // not that the customer was not charged. Keep the payment retryable;
        // a later verification or reconciliation can resolve it safely.
        await writeFinancialAudit({
          actorId: callerUser.user.id,
          actorRole: callerUser.user.role,
          action: "payment_verification_pending",
          entityType: "payment",
          entityId: paymentId,
          amountMinor: expectedMinor,
          currency,
          reason: verified.errorCode ?? "VERIFICATION_FAILED",
          metadata: { gatewayRef, provider: effectiveProvider },
        });
        return {
          ok: false,
          status: verified.errorCode === "provider_timeout" || verified.errorCode === "provider_unavailable" ? 503 : 409,
          error: verified.errorCode ?? "VERIFICATION_FAILED",
          message: verified.message || "وضعیت پرداخت هنوز از درگاه تایید نشده است؛ بعداً دوباره بررسی کنید",
        };
      }
      const paidAmount = verified.paidAmount;
      if (typeof paidAmount !== "number" || !Number.isSafeInteger(paidAmount) || paidAmount <= 0) {
        await writeFinancialAudit({
          actorId: callerUser.user.id, actorRole: callerUser.user.role,
          action: "payment_verification_pending", entityType: "payment", entityId: paymentId,
          amountMinor: expectedMinor, currency, reason: "AMOUNT_UNVERIFIED",
          metadata: { gatewayRef, provider: effectiveProvider },
        });
        return { ok: false, status: 409, error: "AMOUNT_UNVERIFIED", message: "مبلغ پرداخت هنوز از درگاه تأیید نشده است" };
      }
      if (BigInt(paidAmount) !== expectedMinor) {
        return { ok: false, status: 409, error: "AMOUNT_MISMATCH", message: "مبلغ تاییدشده با مبلغ قرارداد یکسان نیست" };
      }

      const [request] = await tx.select().from(requests).where(eq(requests.id, payment.requestId)).for("update").limit(1);
      if (!request) {
        return { ok: false, status: 404, error: "NOT_FOUND", message: "درخواست یافت نشد" };
      }
      if (!PAYABLE_REQUEST_STATUSES.includes(request.status) && request.status !== "waiting_payment") {
        return {
          ok: false,
          status: 409,
          error: "REQUEST_STATE_CONFLICT",
          message: "وضعیت درخواست اجازه تایید پرداخت را نمی‌دهد",
        };
      }

      const now = new Date();
      await authorizePaymentMutation(tx, paymentId, "capture", callerUser.user.id);
      await tx
        .update(payments)
        .set({ status: "paid", gatewayRef, paidAt: now, updatedAt: now })
        .where(eq(payments.id, paymentId));

      const [txn] = await tx
        .insert(transactions)
        .values({
          userId: payment.userId,
          requestId: payment.requestId,
          offerId: request.selectedOfferId,
          paymentId: payment.id,
          amount: payment.amount,
          commissionAmount: payment.commissionAmount,
          settlementAmount: payment.settlementAmount,
          type: "payment",
          method: "online_gateway",
          status: "paid",
          gatewayRef,
          paidAt: now,
          description: "پرداخت محافظت‌شده کاریکسو",
        })
        .returning();

      const feeMinor = toMinorAllowZero(Number(payment.platformFeeAmount ?? payment.commissionAmount));

      const [clientProfile] = await tx
        .select({ id: clientProfiles.id })
        .from(clientProfiles)
        .where(eq(clientProfiles.userId, payment.userId))
        .limit(1);
      const [specialistProfile] = await tx
        .select({ id: specialistProfiles.id, userId: specialistProfiles.userId })
        .from(specialistProfiles)
        .where(eq(specialistProfiles.id, request.selectedSpecialistId ?? ""))
        .limit(1);

      if (captureShadowEnabled(payment.provider)) {
        if (!specialistProfile) throw new Error("SHADOW_CAPTURE_SPECIALIST_MISSING");
        const allocation = allocateCapture({
          principal: contractAmountMinor,
          customerFee: payment.customerFeeAmount,
          specialistFee: payment.specialistFeeAmount,
          quotedPlatformFee: payment.platformFeeAmount,
          quotedSpecialistPayable: payment.settlementAmount,
          verifiedGross: BigInt(paidAmount),
        });
        await postShadowCapture(tx, { paymentId, transactionId: txn.id, specialistUserId: specialistProfile.userId, allocation });
      }

      if (clientProfile && specialistProfile) {
        await tx
          .insert(escrows)
          .values({
            transactionId: txn.id,
            requestId: payment.requestId,
            clientId: clientProfile.id,
            specialistId: specialistProfile.id,
            amount: payment.amount,
            commissionRate: String(
              contractAmountMinor > 0n
                ? Number((feeMinor * 10000n) / contractAmountMinor) / 100
                : 10
            ),
            commissionAmount: payment.commissionAmount,
            settlementAmount: payment.settlementAmount,
            status: "held_in_escrow",
          })
          .onConflictDoNothing();
      }

      if (!specialistProfile) throw new Error("CAPTURE_SPECIALIST_MISSING");
      await walletService.recordCapture({ userId: specialistProfile.userId, requestId: request.id,
        paymentId: payment.id, captureTransactionId: txn.id, amountMinor: toMinor(payment.settlementAmount),
      }, tx);

      const [contract] = payment.contractId
        ? await tx.select().from(serviceContracts).where(eq(serviceContracts.id, payment.contractId)).limit(1)
        : [null];
      const unlockOnPayment = !contract || contract.contactUnlockRule === "on_payment" || contract.contactUnlockRule === "on_first_milestone";

      if (request.status === "specialist_selected" || request.status === "waiting_payment") {
        await tx
          .update(requests)
          .set({
            status: unlockOnPayment ? "payment_confirmed" : request.status,
            updatedAt: now,
          })
          .where(eq(requests.id, payment.requestId));
      }

      const [fresh] = await tx.select().from(payments).where(eq(payments.id, paymentId)).limit(1);

      await writeFinancialAudit({
        actorId: callerUser.user.id,
        actorRole: callerUser.user.role,
        action: "payment_succeeded",
        entityType: "payment",
        entityId: paymentId,
        amountMinor: expectedMinor,
        currency,
        metadata: { requestId: payment.requestId, gatewayRef },
      });

      return {
        ok: true,
        idempotent: false,
        message: unlockOnPayment
          ? "پرداخت با موفقیت تایید شد. اطلاعات تماس طبق سیاست قرارداد قابل مشاهده است."
          : "پرداخت با موفقیت تایید شد.",
        payment: serializePayment(fresh),
        specialistUserId: specialistProfile?.userId ?? null,
        requestId: payment.requestId,
        requestTitle: request.title,
      };
    });
  } catch (err) {
    const dbErr = err as { code?: string; cause?: { code?: string } };
    if (dbErr.code === "23505" || dbErr.cause?.code === "23505") {
      const [payment] = await db.select().from(payments).where(eq(payments.id, paymentId)).limit(1);
      if (payment && (payment.status === "paid" || payment.status === "held_in_escrow")) {
        return {
          ok: true,
          idempotent: true,
          message: "این پرداخت قبلاً تایید شده است",
          payment: serializePayment(payment),
        };
      }
    }
    return { ok: false, status: 500, error: "CONFIRM_ERROR", message: "خطا در تایید پرداخت" };
  }
}

export async function notifyPaymentConfirmed(input: {
  actorUserId: string;
  paymentId: string;
  customerUserId: string;
  specialistUserId: string | null;
  requestId: string;
  requestTitle: string;
}) {
  await createNotification({
    userId: input.customerUserId,
    actorUserId: input.actorUserId,
    operation: "payment_event",
    type: "payment",
    title: "پرداخت با موفقیت انجام شد",
    body: `پرداخت محافظت‌شده برای درخواست «${input.requestTitle}» ثبت شد`,
    link: `/client/requests/${input.requestId}`,
  });
  if (input.specialistUserId) {
    await createNotification({
      userId: input.specialistUserId,
      actorUserId: input.actorUserId,
      operation: "payment_event",
      type: "payment",
      title: "پرداخت مشتری تایید شد",
      body: "پرداخت مشتری ثبت شد. پروژه طبق قرارداد فعال است.",
      link: `/specialist/projects`,
    });
  }
  await logActivity({
    userId: input.customerUserId,
    action: "payment_confirmed",
    entityType: "payment",
    entityId: input.paymentId,
    metadata: { requestId: input.requestId },
  });
}
