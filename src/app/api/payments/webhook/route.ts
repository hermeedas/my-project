import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { runWithRlsUserIdentity } from "@/db/rls-identity";
import { paymentGatewayService } from "@/services/payment/payment-service";
import { allowMockPaymentProvider } from "@/services/payment/payment-provider";
import { confirmPaymentForRequest } from "../../_lib/payments";
import { writeFinancialAudit } from "@/services/finance/ledger-service";
import { PLATFORM_CURRENCY } from "@/core/finance/money";
import { enforceRateLimit } from "../../_lib/rate-limit";
import { RATE_LIMITS } from "@/core/security/rateLimiter";
import { extractIp } from "@/core/utils/userAgent";

/**
 * Provider webhook. The optional shared-secret header authenticates this
 * endpoint's configured sender; provider payload parsing itself is only an
 * untrusted signal. A persisted gateway reference and server-to-server
 * verification are still required before capture. Duplicate deliveries are
 * harmless because confirmPaymentForRequest is idempotent on gateway_ref / paid status.
 *
 * SECURITY HARDENING (production fail-closed):
 *   In production, PAYMENT_WEBHOOK_SECRET is REQUIRED. If it is not configured,
 *   the webhook rejects ALL requests — it never accepts unauthenticated calls.
 *   In development/test, the secret is optional so mock gateways can work.
 */
export async function POST(req: NextRequest) {
  // Rate limit: 100 webhook calls per minute per IP (providers may retry)
  const rateLimitResponse = await enforceRateLimit(
    req,
    "payment:webhook",
    { max: 100, windowMs: 60_000 },
    extractIp(req.headers)
  );
  if (rateLimitResponse) return rateLimitResponse;

  let payload: Record<string, unknown>;
  try {
    payload = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "INVALID_PAYLOAD", message: "بدنه وب‌هوک نامعتبر است" }, { status: 400 });
  }

  const isProduction = process.env.NODE_ENV === "production";
  const webhookSecret = process.env.PAYMENT_WEBHOOK_SECRET;

  // ── Production fail-closed: secret is REQUIRED ────────────────────────
  if (isProduction && !webhookSecret) {
    console.error("[webhook] CRITICAL: PAYMENT_WEBHOOK_SECRET is not configured in production — rejecting all webhooks");
    return NextResponse.json(
      { error: "WEBHOOK_UNCONFIGURED", message: "وب‌هوک پرداخت پیکربندی نشده است" },
      { status: 503 }
    );
  }

  if (webhookSecret) {
    const provided =
      req.headers.get("x-webhook-secret") ||
      req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
      "";
    const { constantTimeEqual } = await import("@/core/security/securityHelpers");
    if (!constantTimeEqual(provided, webhookSecret)) {
      return NextResponse.json(
        { error: "SIGNATURE_INVALID", message: "امضای وب‌هوک نامعتبر است" },
        { status: 401 }
      );
    }
  }

  if (!allowMockPaymentProvider()) {
    const name = paymentGatewayService.providerName;
    if (name === "mock" || name === "fail_closed") {
      return NextResponse.json(
        { error: "PROVIDER_UNAVAILABLE", message: "در محیط تولید درگاه آزمایشی مجاز نیست" },
        { status: 503 }
      );
    }
  }

  const requestedProvider = typeof payload.provider === "string" ? payload.provider.toLowerCase() : undefined;
  if (requestedProvider && !["zarinpal", "zibal", "mock"].includes(requestedProvider)) {
    return NextResponse.json({ error: "UNSUPPORTED_PROVIDER" }, { status: 400 });
  }
  const parsed = await paymentGatewayService.handleCallback(payload, requestedProvider);
  if (parsed.errorCode === "signature_invalid") {
    return NextResponse.json({ error: "SIGNATURE_INVALID", message: "امضای وب‌هوک نامعتبر است" }, { status: 401 });
  }
  if (!parsed.gatewayRef) {
    return NextResponse.json({ error: "UNKNOWN_REF", message: "شناسه درگاه یافت نشد" }, { status: 400 });
  }

  const lookup = await db.execute(sql`SELECT * FROM public.karixo_rls_payment_by_gateway_ref(${parsed.gatewayRef})`);
  const payment = lookup.rows[0] as { id: string; user_id: string; request_id: string; provider: string | null;
    currency: string; gateway_ref: string | null; status: string } | undefined;
  if (!payment || (requestedProvider && payment.provider !== requestedProvider)) {
    return NextResponse.json({ error: "NOT_FOUND", message: "پرداخت متناظر یافت نشد" }, { status: 404 });
  }

  if (!parsed.success) {
    // Provider callback state is not terminal evidence. Keep the attempt pending
    // and let a later authenticated provider verification/reconciliation decide.
    await writeFinancialAudit({
      actorId: payment.user_id,
      action: "webhook_payment_failed",
      entityType: "payment",
      entityId: payment.id,
      metadata: { gatewayRef: parsed.gatewayRef },
    });
    return NextResponse.json({ success: true, data: { status: "failed", idempotent: true } });
  }

  const result = await runWithRlsUserIdentity({ kind: "user", subject: payment.user_id }, () =>
    confirmPaymentForRequest(
      {
        caller: { id: payment.user_id, role: "client" },
        user: { id: payment.user_id, role: "client" } as never,
      },
      payment.id,
      parsed.gatewayRef,
      { provider: requestedProvider, currency: PLATFORM_CURRENCY }
    )
  );

  if (!result.ok) {
    await writeFinancialAudit({
      actorId: payment.user_id,
      action: "webhook_rejected",
      entityType: "payment",
      entityId: payment.id,
      reason: result.error,
      metadata: { gatewayRef: parsed.gatewayRef },
    });
    return NextResponse.json({ error: result.error, message: result.message }, { status: result.status });
  }

  return NextResponse.json({
    success: true,
    data: { status: "paid", idempotent: result.idempotent, paymentId: payment.id },
  });
}
