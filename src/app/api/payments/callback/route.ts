import { sql } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { runWithRlsUserIdentity } from "@/db/rls-identity";
import { paymentGatewayService } from "@/services/payment/payment-service";
import { confirmPaymentForRequest } from "../../_lib/payments";

const SUPPORTED_PROVIDERS = new Set(["zarinpal", "zibal", "mock"]);

function clientReturnUrl(req: NextRequest, requestId: string, result: "success" | "failed") {
  const configuredSite = process.env.NEXT_PUBLIC_SITE_URL;
  const base = configuredSite ? new URL(configuredSite) : new URL(req.nextUrl.origin);
  return new URL(
    `/client/requests/${encodeURIComponent(requestId)}?payment=${result}`,
    base.origin
  );
}

/**
 * Gateway browser-return endpoint. All query parameters are untrusted. The
 * callback only identifies a candidate payment; confirmPaymentForRequest then
 * performs the provider's server-to-server verification before any money state
 * is changed. Do not add a success path that trusts callback status alone.
 */
export async function GET(req: NextRequest) {
  const provider = (req.nextUrl.searchParams.get("provider") || "").toLowerCase();
  if (!SUPPORTED_PROVIDERS.has(provider)) {
    return NextResponse.json({ error: "UNSUPPORTED_PROVIDER" }, { status: 400 });
  }

  const payload = Object.fromEntries(req.nextUrl.searchParams.entries());
  const parsed = await paymentGatewayService.handleCallback(payload, provider);
  if (!parsed.gatewayRef) {
    return NextResponse.json({ error: "UNKNOWN_REFERENCE" }, { status: 400 });
  }

  const lookup = await db.execute(sql`SELECT * FROM public.karixo_rls_payment_by_gateway_ref(${parsed.gatewayRef})`);
  const payment = lookup.rows[0] as { id: string; user_id: string; request_id: string; provider: string | null;
    currency: string; gateway_ref: string | null; status: string } | undefined;

  const callbackPaymentId = req.nextUrl.searchParams.get("paymentId");
  if (
    !payment ||
    payment.provider !== provider ||
    (callbackPaymentId && payment.id !== callbackPaymentId)
  ) {
    return NextResponse.json({ error: "PAYMENT_NOT_FOUND" }, { status: 404 });
  }

  // A cancellation/failure callback is not proof of a terminal provider state.
  // Leave the payment retryable/reconcilable; do not mutate a financial status.
  if (!parsed.success) {
    return NextResponse.redirect(clientReturnUrl(req, payment.request_id, "failed"));
  }

  const result = await runWithRlsUserIdentity({ kind: "user", subject: payment.user_id }, () =>
    confirmPaymentForRequest(
      {
        caller: { id: payment.user_id, role: "client" },
        user: { id: payment.user_id, role: "client" } as never,
      },
      payment.id,
      parsed.gatewayRef,
      { provider, currency: payment.currency }
    )
  );

  return NextResponse.redirect(
    clientReturnUrl(req, payment.request_id, result.ok ? "success" : "failed")
  );
}
